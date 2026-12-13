use super::*;
use std::fs;

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("um-project-launch-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn install(&self, folder: &str, major: u32, minor: u32, alias: Option<&str>) -> Engine {
        let root = self.0.join(folder);
        let bin = root.join("Engine/Binaries/Win64");
        fs::create_dir_all(&bin).unwrap();
        fs::create_dir_all(root.join("Engine/Build")).unwrap();
        fs::write(
            bin.join(if major == 4 {
                "UE4Editor.exe"
            } else {
                "UnrealEditor.exe"
            }),
            b"fixture",
        )
        .unwrap();
        fs::write(
            root.join("Engine/Build/Build.version"),
            format!(r#"{{"MajorVersion":{major},"MinorVersion":{minor},"PatchVersion":1}}"#),
        )
        .unwrap();
        let custom: Vec<_> = alias
            .into_iter()
            .map(|id| (id.to_string(), root.clone()))
            .collect();
        Engine::installed(root, &custom).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn explorer_verbs_and_bare_project_bypass_gui_but_normal_startup_does_not() {
    let file = r"E:\Мои проекты\World & ocean\Sky.UPROJECT";
    let parse = |mode: &str, args: &[&str]| {
        request(Some(OsStr::new(mode)), &mut args.iter().map(OsString::from))
    };
    assert!(request(None, &mut std::iter::empty()).is_none());
    assert!(parse("--apply-app-update", &["job"]).is_none());
    assert!(parse("--scan-report", &["result"]).is_none());
    assert_eq!(
        parse(file, &[]).unwrap().unwrap(),
        (Action::Open, file.into())
    );
    for (flag, expected) in [
        ("--open-project", Action::Open),
        ("--run-project", Action::Game),
        ("--generate-project-files", Action::Generate),
        ("--switch-project-engine", Action::Switch),
    ] {
        assert_eq!(
            parse(flag, &[file]).unwrap().unwrap(),
            (expected, file.into())
        );
        assert!(parse(flag, &[]).unwrap().is_err());
        assert!(parse(flag, &[file, "-other"]).unwrap().is_err());
    }
}

#[test]
fn chooses_matching_build_for_every_launch_and_never_silently_upgrades() {
    let f = Fixture::new();
    let engines = [
        f.install("new", 5, 10, None),
        f.install("preferred", 5, 9, None),
        f.install("source", 5, 9, Some("{FDEF1234}")),
    ];
    for action in [Action::Open, Action::Game, Action::Generate] {
        for (id, target) in [("5.9", 1), ("5.9.1", 1), ("{fdef1234}", 2)] {
            assert_eq!(
                select(action, id, &engines, |_| panic!(
                    "matched project must not prompt"
                ))
                .unwrap(),
                Some(target)
            );
        }
        for id in ["5.8", "5.9.2", "", "{unknown}", r"C:\Other\Tool.exe"] {
            assert_eq!(
                select(action, id, &engines, |index| {
                    assert_eq!(index, None);
                    Ok(None)
                })
                .unwrap(),
                None
            );
        }
        assert_eq!(
            select(action, "", &engines[..1], |_| panic!()).unwrap(),
            Some(0)
        );
        assert_eq!(
            select(action, "5.1", &engines[..1], |_| Ok(None)).unwrap(),
            None
        );
    }
    assert_eq!(
        select(Action::Switch, "5.9", &engines, |selected| {
            assert_eq!(selected, Some(1));
            Ok(Some(2))
        })
        .unwrap(),
        Some(2)
    );
    assert_eq!(engines[2].id(), "{FDEF1234}");
    assert_eq!(
        select(Action::Switch, "5.9", &engines, |_| Ok(None)).unwrap(),
        None
    );
}

#[test]
fn ambiguous_or_pending_install_never_becomes_an_automatic_target() {
    let f = Fixture::new();
    let list = [f.install("UE A", 5, 8, None), f.install("UE B", 5, 8, None)];
    assert_eq!(matched(&list, "5.8"), None);
    fs::write(list[0].root.join(".um-engine-update.json"), "{}").unwrap();
    assert!(Engine::installed(list[0].root.clone(), &[]).is_none());
    assert!(list[0].check().is_err());
    assert!(list[1].check().is_ok());
}

#[test]
fn editor_game_and_ubt_pass_the_absolute_project_as_one_argument() {
    let f = Fixture::new();
    let project = f.0.join("Моя игра & 100% !.uproject");
    for major in [4, 5] {
        let engine = f.install(&format!("UE {major}"), major, 2, None);
        let editor = if major == 4 {
            "UE4Editor.exe"
        } else {
            "UnrealEditor.exe"
        };
        let open = command(&engine, Action::Open, &project).unwrap();
        assert!(Path::new(open.get_program()).ends_with(editor));
        assert_eq!(open.get_args().collect::<Vec<_>>(), [project.as_os_str()]);
        let game = command(&engine, Action::Game, &project).unwrap();
        assert_eq!(
            game.get_args().collect::<Vec<_>>(),
            [project.as_os_str(), OsStr::new("-game")]
        );
        assert!(command(&engine, Action::Generate, &project).is_err());
        let dir = engine.root.join(if major == 4 {
            "Engine/Binaries/DotNET"
        } else {
            "Engine/Binaries/DotNET/UnrealBuildTool"
        });
        fs::create_dir_all(&dir).unwrap();
        let ubt = dir.join("UnrealBuildTool.exe");
        fs::write(&ubt, "fixture").unwrap();
        let generate = command(&engine, Action::Generate, &project).unwrap();
        assert_eq!(Path::new(generate.get_program()), ubt);
        let arg = format!("-project={}", project.display());
        assert_eq!(
            generate.get_args().collect::<Vec<_>>(),
            [
                "-projectfiles",
                arg.as_str(),
                "-game",
                "-rocket",
                "-progress"
            ]
        );
    }
}
