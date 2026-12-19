//! Permanent removal of a confirmed installation. Temporary-file cleanup and
//! the Epic registration have different rules and never use this traversal.
use super::{fs, install, no_links, version, Path, PathBuf};
use std::io;
#[cfg(windows)]
use std::mem::size_of_val;
use std::time::{Duration, Instant};

// Keep the minimum discoverable installation until all other entries are gone.
// Each directory precedes its children so the final pass can go in reverse.
const DIRECTORIES: &[&str] = &[
    "",
    "Engine",
    "Engine/Binaries",
    "Engine/Binaries/Win64",
    "Engine/Build",
];
const MARKERS: &[&str] = &[
    "Engine/Build/Build.version",
    "Engine/Binaries/Win64/UnrealEditor.exe",
];

struct Entry {
    path: PathBuf,
    meta: fs::Metadata,
    #[cfg(windows)]
    handle: fs::File,
}

impl Entry {
    fn open(path: &Path) -> io::Result<Self> {
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::*;
            // Pin directory names while visiting children. Open the reparse point
            // itself, never its target. Ask only for metadata and deletion.
            let handle = fs::OpenOptions::new()
                .access_mode(DELETE | FILE_READ_ATTRIBUTES)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
                .open(path)?;
            let meta = handle.metadata()?;
            Ok(Self {
                path: path.into(),
                meta,
                handle,
            })
        }
        #[cfg(not(windows))]
        {
            Ok(Self {
                path: path.into(),
                meta: fs::symlink_metadata(path)?,
            })
        }
    }

    fn link(&self) -> bool {
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            self.meta.file_attributes()
                & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
                != 0
        }
        #[cfg(not(windows))]
        {
            self.meta.file_type().is_symlink()
        }
    }

    #[cfg(windows)]
    fn unlink(&self) -> io::Result<()> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::*;
        let handle = self.handle.as_raw_handle();
        // Ignore the attribute for this one deletion only. Never clear it on
        // the shared file object: another hard link may live outside the engine.
        let ok = if self.meta.permissions().readonly() {
            let info = FILE_DISPOSITION_INFO_EX {
                Flags: FILE_DISPOSITION_FLAG_DELETE
                    | FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE,
            };
            unsafe {
                SetFileInformationByHandle(
                    handle,
                    FileDispositionInfoEx,
                    (&info as *const FILE_DISPOSITION_INFO_EX).cast(),
                    size_of_val(&info) as u32,
                )
            }
        } else {
            let info = FILE_DISPOSITION_INFO { DeleteFile: true };
            unsafe {
                SetFileInformationByHandle(
                    handle,
                    FileDispositionInfo,
                    (&info as *const FILE_DISPOSITION_INFO).cast(),
                    size_of_val(&info) as u32,
                )
            }
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    #[cfg(not(windows))]
    fn unlink(&self) -> io::Result<()> {
        if self.meta.is_dir() {
            fs::remove_dir(&self.path)
        } else {
            fs::remove_file(&self.path)
        }
    }
}

#[derive(Default, serde::Serialize)]
struct Report {
    removed: u64,
    failed: u64,
    problems: Vec<Problem>,
    #[serde(skip)]
    bytes: u64,
}

#[derive(serde::Serialize)]
struct Problem {
    path: String,
    reason: &'static str,
    detail: String,
}

impl Report {
    fn record(&mut self, path: &Path, error: io::Error) {
        self.failed += 1;
        if self.problems.len() < 3 {
            let reason = match error.raw_os_error() {
                Some(32 | 33 | 1224) => "locked",
                _ if error.kind() == io::ErrorKind::PermissionDenied => "access",
                _ => "other",
            };
            self.problems.push(Problem {
                path: path.display().to_string(),
                reason,
                detail: error.to_string(),
            });
        }
    }

    fn check(&self) -> Result<(), String> {
        if self.failed == 0 {
            return Ok(());
        }
        Err(format!("UM_DELETE_REMAINING:{}", serde_json::json!(self)))
    }

    fn remove(&mut self, entry: Entry) {
        match entry.unlink() {
            Ok(()) => {
                self.removed += 1;
                if entry.meta.is_file() && !entry.link() {
                    self.bytes = self.bytes.saturating_add(entry.meta.len());
                }
            }
            Err(e) => self.record(&entry.path, e),
        }
    }
}

struct Frame {
    dir: fs::ReadDir,
    // None for the five pinned directories. Only remove these at the end.
    owner: Option<Entry>,
    failed_at_start: u64,
}

fn is_pinned(path: &Path, pinned: &[Entry]) -> bool {
    pinned.iter().any(|p| {
        #[cfg(windows)]
        {
            p.path == path
                || (p.path.parent() == path.parent()
                    && p.path
                        .file_name()
                        .zip(path.file_name())
                        .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b)))
        }
        #[cfg(not(windows))]
        {
            p.path == path
        }
    })
}

// Walk one directory at a time. Memory and open handles grow with the depth
// of the tree, not with the hundreds of thousands of files in an installation.
fn sweep(parent: &Entry, pinned: &[Entry], report: &mut Report, tick: &mut impl FnMut(&Report)) {
    let mut stack = match fs::read_dir(&parent.path) {
        Ok(dir) => vec![Frame {
            dir,
            owner: None,
            failed_at_start: report.failed,
        }],
        Err(e) => {
            report.record(&parent.path, e);
            return;
        }
    };
    while let Some(frame) = stack.last_mut() {
        let item = match frame.dir.next() {
            Some(Ok(item)) => item,
            Some(Err(e)) => {
                let path = frame.owner.as_ref().unwrap_or(parent);
                report.record(&path.path, e);
                // An enumeration error can persist. Never loop on the same directory.
                stack.pop();
                continue;
            }
            None => {
                let Frame {
                    dir,
                    owner,
                    failed_at_start,
                } = stack.pop().unwrap();
                drop(dir);
                // Do not report a second failure for each ancestor of a locked file.
                if report.failed == failed_at_start {
                    if let Some(entry) = owner {
                        report.remove(entry);
                    }
                }
                tick(report);
                continue;
            }
        };
        let path = item.path();
        if frame.owner.is_none() && is_pinned(&path, pinned) {
            continue;
        }
        let entry = match Entry::open(&path) {
            Ok(entry) => entry,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => {
                report.record(&path, e);
                continue;
            }
        };
        if entry.meta.is_dir() && !entry.link() {
            match fs::read_dir(&path) {
                Ok(dir) => stack.push(Frame {
                    dir,
                    owner: Some(entry),
                    failed_at_start: report.failed,
                }),
                Err(e) => report.record(&path, e),
            }
        } else {
            report.remove(entry);
        }
        tick(report);
    }
}

pub(super) fn remove_engine(
    root: &Path,
    expected: &str,
    mut progress: impl FnMut(u64, u64),
) -> Result<(), String> {
    no_links(root)?;
    let mut report = Report::default();
    let mut pinned = Vec::new();
    for &name in DIRECTORIES.iter().chain(MARKERS) {
        let path = if name.is_empty() {
            root.to_owned()
        } else {
            root.join(name.split('/').collect::<PathBuf>())
        };
        no_links(&path)?;
        match Entry::open(&path) {
            Ok(entry) if !entry.link() && entry.meta.is_dir() == DIRECTORIES.contains(&name) => {
                pinned.push(entry)
            }
            Ok(_) => {
                return Err(format!(
                    "Изменился тип объекта установки: {}",
                    path.display()
                ))
            }
            Err(e) => {
                report.record(&path, e);
                return report.check();
            }
        }
    }
    if version(root)?.0 != expected
        || root
            .join(".um-engine-update.json")
            .try_exists()
            .map_err(super::io)?
    {
        return Err("Установка изменилась. Повторите подтверждение.".into());
    }
    install::idle(root)?;
    progress(0, 0);
    let mut last = Instant::now();
    let mut first = true;
    for parent in &pinned[..DIRECTORIES.len()] {
        sweep(parent, &pinned, &mut report, &mut |r| {
            if (first && r.removed > 0) || last.elapsed() >= Duration::from_millis(200) {
                progress(r.removed, r.bytes);
                first = false;
                last = Instant::now();
            }
        });
    }
    if report.failed > 0 {
        progress(report.removed, report.bytes);
        return report.check();
    }
    // A late writer or a delete-pending handle must not strand the installation
    // without its identifying files. At this point only the pinned paths remain.
    for parent in &pinned[..DIRECTORIES.len()] {
        for item in fs::read_dir(&parent.path).map_err(super::io)? {
            let path = item.map_err(super::io)?.path();
            if !is_pinned(&path, &pinned) {
                report.record(&path, io::Error::other("Объект остался в папке движка."));
            }
        }
    }
    report.check()?;
    for entry in pinned.into_iter().rev() {
        report.remove(entry);
        report.check()?;
    }
    progress(report.removed, report.bytes);
    match fs::symlink_metadata(root) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(super::super::access::contextual(
            "Проверка удаления папки",
            root,
            e,
        )),
        Ok(_) => Err("Папка движка осталась на диске.".into()),
    }
}
