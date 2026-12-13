use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64")
    {
        build_explorer_menu();
    }
    tauri_build::build()
}

fn build_explorer_menu() {
    for path in [
        "../explorer/BUILD.ps1",
        "../explorer/AppxManifest.xml",
        "../explorer/Menu.cpp",
        "../explorer/Launcher.cpp",
        "icons/Square44x44Logo.png",
        "icons/Square150x150Logo.png",
        "icons/StoreLogo.png",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    for key in [
        "UM_EXPLORER_CERT_THUMBPRINT",
        "UM_EXPLORER_TIMESTAMP_URL",
        "UM_EXPLORER_MACHINE_STORE",
    ] {
        println!("cargo:rerun-if-env-changed={key}");
    }

    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let shell = PathBuf::from(env::var_os("SystemRoot").expect("Build the x64 MSIX on Windows"))
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut cmd = Command::new(shell);
    cmd.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-File"])
        .arg(root.parent().unwrap().join("explorer/BUILD.ps1"))
        .arg("-ForCargo");
    let cert = env::var_os("UM_EXPLORER_CERT_THUMBPRINT");
    let unsigned = cert.is_none();
    if let Some(thumbprint) = cert {
        cmd.arg("-CertificateThumbprint").arg(thumbprint);
    } else {
        cmd.arg("-UnsignedPreview");
    }
    if let Some(url) = env::var_os("UM_EXPLORER_TIMESTAMP_URL") {
        cmd.arg("-TimestampUrl").arg(url);
    }
    if env::var("UM_EXPLORER_MACHINE_STORE").as_deref() == Ok("1") {
        cmd.arg("-MachineStore");
    }

    // MakeAppx packs the entire staging folder. Never reuse files from an earlier build.
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let temp = env::temp_dir();
    let stage = temp.join(format!("um-explorer-{}-{nonce}", std::process::id()));
    fs::create_dir(&stage).expect("Create Explorer staging directory");
    let result = package(&mut cmd, &stage);
    if stage.canonicalize().unwrap().parent() == Some(temp.canonicalize().unwrap().as_path()) {
        fs::remove_dir_all(&stage).expect("Clean Explorer staging directory");
    }
    let (version, publisher) = result.expect("Build the Windows 11 Explorer menu");
    println!("cargo:rustc-env=UM_EXPLORER_VERSION={version}");
    println!("cargo:rustc-env=UM_EXPLORER_PUBLISHER={publisher}");
    println!(
        "cargo:rustc-env=UM_EXPLORER_UNSIGNED={}",
        u8::from(unsigned)
    );
}

fn package(cmd: &mut Command, stage: &Path) -> std::io::Result<(String, String)> {
    let output = cmd.arg("-OutputDirectory").arg(stage).output()?;
    if !output.status.success() {
        eprintln!("{}", String::from_utf8_lossy(&output.stdout));
        eprintln!("{}", String::from_utf8_lossy(&output.stderr));
        return Err(std::io::Error::other("explorer/BUILD.ps1 failed"));
    }
    let identity = fs::read_to_string(stage.join("identity.txt"))?;
    let mut lines = identity.lines();
    let version = lines.next().unwrap_or_default();
    let publisher = lines.next().unwrap_or_default();
    if version.is_empty() || publisher.is_empty() || lines.next().is_some() {
        return Err(std::io::Error::other("Invalid Explorer package identity"));
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::copy(
        stage.join("explorer-menu.msix"),
        out.join("explorer-menu.msix"),
    )?;
    Ok((version.to_owned(), publisher.to_owned()))
}
