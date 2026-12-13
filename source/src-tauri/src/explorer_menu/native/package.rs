use super::{MenuResult, INSTALL_ERROR};
use std::{
    env,
    ffi::{OsStr, OsString},
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    mem::{size_of, zeroed},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr::null_mut,
};
use windows::{
    core::{HSTRING, PWSTR},
    Foundation::Uri,
    Management::Deployment::{AddPackageOptions, PackageManager},
};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_CANCELLED, WAIT_OBJECT_0},
    Storage::FileSystem::FILE_SHARE_READ,
    System::{
        Com::CoTaskMemFree,
        Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE},
    },
    UI::{Shell::*, WindowsAndMessaging::SW_HIDE},
};

const PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/explorer-menu.msix"));

pub(super) fn elevate(exe: &Path, owner: isize) -> MenuResult<()> {
    let wide = |s: &OsStr| s.encode_wide().chain(Some(0)).collect::<Vec<_>>();
    let file = wide(exe.as_os_str());
    let verb = wide(OsStr::new("runas"));
    let args = wide(OsStr::new("--install-explorer-menu"));
    unsafe {
        let mut info: SHELLEXECUTEINFOW = zeroed();
        info.cbSize = size_of::<SHELLEXECUTEINFOW>() as u32;
        info.hwnd = owner as _;
        info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
        info.lpFile = file.as_ptr();
        info.lpVerb = verb.as_ptr();
        info.lpParameters = args.as_ptr();
        info.nShow = SW_HIDE;
        if ShellExecuteExW(&mut info) == 0 {
            return Err(if GetLastError() == ERROR_CANCELLED {
                "MENU_CANCELLED"
            } else {
                INSTALL_ERROR
            });
        }
        if info.hProcess.is_null() {
            return Err(INSTALL_ERROR);
        }
        let child = OwnedHandle::from_raw_handle(info.hProcess);
        let mut exit = 1;
        if WaitForSingleObject(child.as_raw_handle(), INFINITE) != WAIT_OBJECT_0
            || GetExitCodeProcess(child.as_raw_handle(), &mut exit) == 0
            || exit != 0
        {
            return Err(INSTALL_ERROR);
        }
    }
    Ok(())
}

// Do not deploy unsigned code from a user-provided path or the caller's TEMP.
// Stage it under the OS's admin-writable Program Files directory.
fn admin_root() -> MenuResult<PathBuf> {
    unsafe {
        let mut raw = null_mut();
        if SHGetKnownFolderPath(&FOLDERID_ProgramFiles, 0, null_mut(), &mut raw) < 0
            || raw.is_null()
        {
            return Err(INSTALL_ERROR);
        }
        let path = PathBuf::from(OsString::from_wide(PWSTR(raw).as_wide()));
        CoTaskMemFree(raw.cast());
        Ok(path)
    }
}

fn with_payload(root: &Path, operation: impl FnOnce(&Uri) -> MenuResult<()>) -> MenuResult<()> {
    let dir = root.join(format!("um-menu-{}", uuid::Uuid::new_v4()));
    crate::vault::no_links(root).map_err(|_| INSTALL_ERROR)?;
    fs::create_dir(&dir).map_err(|_| INSTALL_ERROR)?;
    let path = dir.join("ExplorerMenu.msix");
    let result = (|| {
        File::create_new(&path)
            .and_then(|mut f| f.write_all(PAYLOAD))
            .map_err(|_| INSTALL_ERROR)?;
        crate::vault::no_links(&path).map_err(|_| INSTALL_ERROR)?;
        // Permit the deployment service to read the package, but keep it
        // locked against writes and replacement until deployment completes.
        let mut file = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&path)
            .map_err(|_| INSTALL_ERROR)?;
        let mut data = Vec::with_capacity(PAYLOAD.len());
        (&mut file)
            .take(PAYLOAD.len() as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|_| INSTALL_ERROR)?;
        if data != PAYLOAD {
            return Err(INSTALL_ERROR);
        }
        // WinRT treats escaped non-ASCII octets in file: URIs as individual
        // characters. Keep Unicode as UTF-16 and escape only URI delimiters.
        let local = path.to_str().ok_or(INSTALL_ERROR)?;
        if !local
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphabetic)
            || local.as_bytes().get(1..3) != Some(b":\\")
        {
            return Err(INSTALL_ERROR);
        }
        let url = format!(
            "file:///{}",
            local
                .replace('\\', "/")
                .replace('%', "%25")
                .replace('#', "%23")
                .replace(' ', "%20")
        );
        let uri = Uri::CreateUri(&HSTRING::from(url.as_str())).map_err(|_| INSTALL_ERROR)?;
        operation(&uri)
    })();
    let _ = fs::remove_file(&path);
    let _ = fs::remove_dir(&dir);
    result
}

pub(super) fn deploy(manager: &PackageManager, unsigned: bool) -> MenuResult<()> {
    let root = if unsigned {
        admin_root()?
    } else {
        env::temp_dir()
    };
    with_payload(&root, |uri| {
        let options = AddPackageOptions::new().map_err(|_| INSTALL_ERROR)?;
        if unsigned {
            options.SetAllowUnsigned(true).map_err(|_| INSTALL_ERROR)?;
        }
        manager
            .AddPackageByUriAsync(uri, &options)
            .and_then(|job| job.get())
            .and_then(|result| result.ExtendedErrorCode())
            .and_then(|hr| hr.ok())
            .map_err(|_| INSTALL_ERROR)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stages_only_embedded_msix_and_cleans_up_even_on_error() {
        let _apartment = super::super::Apartment::start().unwrap();
        let root = env::temp_dir().join(format!("menu # %20 тест 💼 {}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        assert!(PAYLOAD.starts_with(b"PK\x03\x04"));
        let result = with_payload(&root, |uri| {
            let url = tauri::Url::parse(&uri.AbsoluteUri().unwrap().to_string()).unwrap();
            let path = url.to_file_path().unwrap();
            assert!(path.starts_with(&root));
            assert_eq!(fs::read(&path).unwrap(), PAYLOAD);
            assert!(OpenOptions::new().write(true).open(&path).is_err());
            Err("MENU_CANCELLED")
        });
        assert_eq!(result, Err("MENU_CANCELLED"));
        fs::remove_dir(root).unwrap();
    }
}
