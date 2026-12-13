//! Read a project without launching Unreal and edit only its top-level association.
use std::{
    collections::BTreeSet,
    fs::{File, OpenOptions},
    io::Read,
    ops::Range,
    path::{Component, Path, PathBuf},
};

const LIMIT: usize = 2 * 1024 * 1024;
const KEY: &str = "EngineAssociation";
const INVALID: &str = "Некорректный файл .uproject";
const TOO_LARGE: &str = "Размер файла .uproject превышает 2 МиБ";
const LINKS: &str = "Нельзя изменить версию движка через ссылку на проект";

pub(crate) struct Descriptor {
    pub(crate) association: Option<String>,
    path: PathBuf,
    bytes: Vec<u8>,
    value: Option<Range<usize>>,
}

fn contents(file: &File) -> Result<Vec<u8>, String> {
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(INVALID.into());
    }
    if meta.len() > LIMIT as u64 {
        return Err(TOO_LARGE.into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT as u64 + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() > LIMIT {
        return Err(TOO_LARGE.into());
    }
    Ok(bytes)
}

fn whitespace(bytes: &[u8], mut pos: usize) -> usize {
    while matches!(bytes.get(pos), Some(b' ' | b'\t' | b'\n' | b'\r')) {
        pos += 1;
    }
    pos
}

// Ask serde for the exact end of each JSON token. Re-serializing the complete
// object could reorder fields or round numbers in unrelated plugin settings.
fn token<T: serde::de::DeserializeOwned>(bytes: &[u8], pos: &mut usize) -> Result<T, String> {
    let mut stream = serde_json::Deserializer::from_slice(&bytes[*pos..]).into_iter::<T>();
    let value = stream.next().ok_or(INVALID)?.map_err(|e| format!("{INVALID}. {e}"))?;
    *pos += stream.byte_offset();
    Ok(value)
}

pub(crate) fn read(path: &Path) -> Result<Descriptor, String> {
    if !path.is_absolute()
        || !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("uproject"))
        || path.components().any(|part| match part {
            Component::ParentDir => true,
            Component::Normal(name) => name.to_string_lossy().contains([':', '\0']),
            _ => false,
        })
    {
        return Err("Выберите файл .uproject".into());
    }
    let bytes = contents(&File::open(path).map_err(|e| format!("{}: {e}", path.display()))?)?;
    let start = whitespace(&bytes, if bytes.starts_with(b"\xef\xbb\xbf") { 3 } else { 0 });
    if bytes.get(start) != Some(&b'{') {
        return Err(INVALID.into());
    }
    let mut pos = whitespace(&bytes, start + 1);
    let mut keys = BTreeSet::new();
    let mut association = None;
    let mut value = None;
    while bytes.get(pos) != Some(&b'}') {
        if !keys.is_empty() {
            if bytes.get(pos) != Some(&b',') {
                return Err(INVALID.into());
            }
            pos = whitespace(&bytes, pos + 1);
        }
        let key: String = token(&bytes, &mut pos)?;
        pos = whitespace(&bytes, pos);
        if bytes.get(pos) != Some(&b':') || !keys.insert(key.clone()) {
            return Err(INVALID.into());
        }
        pos = whitespace(&bytes, pos + 1);
        let begin = pos;
        let field: serde_json::Value = token(&bytes, &mut pos)?;
        if key == KEY {
            association = Some(field.as_str().ok_or("Некорректное поле EngineAssociation")?.to_owned());
            value = Some(begin..pos);
        }
        pos = whitespace(&bytes, pos);
    }
    if whitespace(&bytes, pos + 1) != bytes.len() {
        return Err(INVALID.into());
    }
    Ok(Descriptor { association, path: path.into(), bytes, value })
}

impl Descriptor {
    fn edited(&self, association: &str) -> Result<Vec<u8>, String> {
        let encoded = serde_json::to_string(association).map_err(|e| e.to_string())?;
        let mut out = self.bytes.clone();
        if let Some(range) = &self.value {
            out.splice(range.clone(), encoded.bytes());
        } else {
            // Insert before the first field and mirror its indentation, including CRLF.
            let start = out.iter().position(|b| *b == b'{').ok_or(INVALID)? + 1;
            let first = whitespace(&out, start);
            let mut field = format!("\"{KEY}\": {encoded}").into_bytes();
            if out[first] != b'}' {
                field.push(b',');
                field.extend_from_slice(&out[start..first]);
            } else if out[start..first].contains(&b'\n') {
                field.insert(0, b'\t');
                field.extend_from_slice(&out[start..first]);
            }
            out.splice(first..first, field);
        }
        if out.len() > LIMIT {
            return Err(TOO_LARGE.into());
        }
        Ok(out)
    }
}

#[cfg(windows)]
fn single_file(file: &File) -> Result<(), String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT,
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    if info.nNumberOfLinks != 1 || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(LINKS.into());
    }
    Ok(())
}

pub(crate) fn switch(path: &Path, original: &Descriptor, new_association: &str) -> Result<(), String> {
    if path != original.path
        || new_association.trim().is_empty()
        || new_association.len() > 1024
        || new_association.chars().any(char::is_control)
    {
        return Err("Некорректная привязка проекта к движку".into());
    }
    let edited = original.edited(new_association)?;
    crate::vault::no_links(path)?;
    let mut options = OpenOptions::new();
    options.read(true);
    // Exclude competing writes and switches while still allowing the final rename.
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE};
        options.share_mode(FILE_SHARE_DELETE).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    #[cfg(windows)]
    single_file(&file)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if file.metadata().map_err(|e| e.to_string())?.nlink() != 1 {
            return Err(LINKS.into());
        }
    }
    if contents(&file)? != original.bytes {
        return Err("Файл проекта изменился. Откройте выбор версии ещё раз.".into());
    }
    if original.association.as_deref() == Some(new_association) {
        return Ok(());
    }
    if file.metadata().map_err(|e| e.to_string())?.permissions().readonly() {
        return Err("Файл проекта доступен только для чтения".into());
    }
    crate::engine::install::atomic(path, &edited)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new(bytes: &[u8]) -> Self {
            let dir = std::env::temp_dir().join(format!("um-association-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();
            let path = dir.join("Мой проект.UPROJECT");
            fs::write(&path, bytes).unwrap();
            Self(path)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.0.parent().unwrap());
        }
    }

    #[test]
    fn updates_only_the_top_level_value_and_preserves_original_bytes() {
        let text = concat!(
            "\u{feff}{\r\n\t\"Plugin\": {\"EngineAssociation\":\"5.3\",\"v\":1.200e+03},\r\n",
            "\t\"Engine\\u0041ssociation\" : \"5.3\",\r\n\t\"Name\":\"雪\\\"}\"}\r\n"
        );
        let fixture = Fixture::new(text.as_bytes());
        let project = read(&fixture.0).unwrap();
        assert_eq!(project.association.as_deref(), Some("5.3"));
        let id = "{9AB6742C-9B3A-4573-AF98-0C4455A87624}";
        switch(&fixture.0, &project, id).unwrap();
        assert_eq!(
            fs::read_to_string(&fixture.0).unwrap(),
            text.replace(" : \"5.3\"", &format!(" : \"{id}\""))
        );
        assert_eq!(read(&fixture.0).unwrap().association.as_deref(), Some(id));
    }

    #[test]
    fn adds_missing_association_and_escapes_an_engine_alias() {
        for text in ["{}", "{\n}\n", "{\r\n\t\"FileVersion\": 3\r\n}", r#"{"Extra":[true,null,{}]}"#] {
            let fixture = Fixture::new(text.as_bytes());
            let descriptor = read(&fixture.0).unwrap();
            assert_eq!(descriptor.association, None);
            let alias = "Studio \"Custom\" UE 5.9";
            switch(&fixture.0, &descriptor, alias).unwrap();
            let mut expected: serde_json::Value = serde_json::from_str(text).unwrap();
            expected[KEY] = alias.into();
            let saved = fs::read(&fixture.0).unwrap();
            assert_eq!(serde_json::from_slice::<serde_json::Value>(&saved).unwrap(), expected);
            let updated = read(&fixture.0).unwrap();
            switch(&fixture.0, &updated, alias).unwrap();
            assert_eq!(fs::read(&fixture.0).unwrap(), saved);
        }
    }

    #[test]
    fn rejects_invalid_duplicate_and_oversized_descriptors() {
        for text in [
            "[]",
            "",
            "{",
            "{}x",
            r#"{"x":3,}"#,
            r#"{"x":1 "y":2}"#,
            r#"{"EngineAssociation":5.3}"#,
            r#"{"EngineAssociation":"5.2","Engine\u0041ssociation":"5.3"}"#,
            r#"{"a":1,"a":2}"#,
        ] {
            let fixture = Fixture::new(text.as_bytes());
            assert!(read(&fixture.0).is_err(), "{text}");
        }
        let fixture = Fixture::new(&vec![b' '; LIMIT + 1]);
        assert!(read(&fixture.0).is_err());
        assert!(read(Path::new("relative.uproject")).is_err());
    }

    #[test]
    fn prevents_stale_writes_and_link_replacements() {
        let fixture = Fixture::new(b"{}");
        let project = read(&fixture.0).unwrap();
        fs::write(&fixture.0, b"{ }").unwrap();
        assert!(switch(&fixture.0, &project, "5.9").is_err());
        assert_eq!(fs::read(&fixture.0).unwrap(), b"{ }");
        let current = read(&fixture.0).unwrap();
        let alias = fixture.0.with_file_name("Alias.uproject");
        fs::hard_link(&fixture.0, &alias).unwrap();
        assert!(switch(&fixture.0, &current, "5.9").is_err());
        assert_eq!(fs::read(&fixture.0).unwrap(), b"{ }");
        assert_eq!(fs::read(&alias).unwrap(), b"{ }");
    }
}
