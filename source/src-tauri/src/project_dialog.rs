//! Synchronous native dialogs for project commands, independent of Tauri and WebView2.
use std::path::Path;

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::HWND,
    UI::{
        Controls::*,
        WindowsAndMessaging::{MessageBoxW, SendMessageW, IDCANCEL, IDOK, MB_ICONERROR, MB_OK},
    },
};

const PAGE_SIZE: usize = 5;
const RADIO_BASE: i32 = 100;
const PREVIOUS: i32 = 20;
const NEXT: i32 = 21;

struct Text {
    title: &'static str,
    once: &'static str,
    change: &'static str,
    empty: &'static str,
    previous: &'static str,
    next: &'static str,
    cancel: &'static str,
}

fn text(language: &str) -> Text {
    match language {
        "ru" => Text {
            title: "Выберите версию Unreal Engine",
            once: "Выбор действует только для этого запуска. Файл .uproject останется без изменений.",
            change: "Изменится привязка к движку в .uproject. Файлы проекта не конвертируются. Перед переходом сделайте копию проекта.",
            empty: "Не найдено установленных версий Unreal Engine.",
            previous: "Назад", next: "Далее", cancel: "Отмена",
        },
        "de" => Text {
            title: "Unreal Engine-Version auswählen",
            once: "Die Auswahl gilt nur für diesen Start. Die .uproject-Datei bleibt unverändert.",
            change: "Die Engine-Zuordnung in der .uproject-Datei wird geändert. Projektdateien werden nicht konvertiert. Erstellen Sie vorher eine Projektkopie.",
            empty: "Keine installierte Unreal Engine-Version gefunden.",
            previous: "Zurück", next: "Weiter", cancel: "Abbrechen",
        },
        "it" => Text {
            title: "Scegli una versione di Unreal Engine",
            once: "La scelta vale solo per questo avvio. Il file .uproject rimarrà invariato.",
            change: "Verrà modificata la versione del motore nel file .uproject. I file di progetto non saranno convertiti. Prima crea una copia del progetto.",
            empty: "Nessuna versione di Unreal Engine installata.",
            previous: "Indietro", next: "Avanti", cancel: "Annulla",
        },
        "es" => Text {
            title: "Elige una versión de Unreal Engine",
            once: "La elección solo se aplica a este inicio. El archivo .uproject no cambiará.",
            change: "Se modificará la versión del motor en el archivo .uproject. Los archivos del proyecto no se convertirán. Haz una copia del proyecto antes de continuar.",
            empty: "No se encontró ninguna versión instalada de Unreal Engine.",
            previous: "Anterior", next: "Siguiente", cancel: "Cancelar",
        },
        "fr" => Text {
            title: "Choisissez une version d’Unreal Engine",
            once: "Ce choix s’applique uniquement à ce lancement. Le fichier .uproject restera inchangé.",
            change: "La version du moteur sera modifiée dans le fichier .uproject. Les fichiers du projet ne seront pas convertis. Faites une copie du projet avant de continuer.",
            empty: "Aucune version installée d’Unreal Engine n’a été trouvée.",
            previous: "Précédent", next: "Suivant", cancel: "Annuler",
        },
        "zh" => Text {
            title: "选择虚幻引擎版本",
            once: "本次选择仅对本次启动有效，不会修改 .uproject 文件。",
            change: "将修改 .uproject 文件关联的引擎版本。项目文件不会被转换。请先备份项目。",
            empty: "未找到已安装的虚幻引擎版本。",
            previous: "上一页", next: "下一页", cancel: "取消",
        },
        "ja" => Text {
            title: "Unreal Engine のバージョンを選択",
            once: "選択は今回の起動にのみ適用されます。.uproject ファイルは変更されません。",
            change: ".uproject ファイルのエンジンの関連付けが変更されます。プロジェクト ファイルは変換されません。事前にプロジェクトのコピーを作成してください。",
            empty: "インストール済みの Unreal Engine が見つかりません。",
            previous: "前へ", next: "次へ", cancel: "キャンセル",
        },
        "ko" => Text {
            title: "언리얼 엔진 버전 선택",
            once: "이번 실행에만 적용되며 .uproject 파일은 변경되지 않습니다.",
            change: ".uproject 파일에 연결된 엔진 버전이 변경됩니다. 프로젝트 파일은 변환되지 않습니다. 진행하기 전에 프로젝트를 복사해 두세요.",
            empty: "설치된 언리얼 엔진 버전을 찾을 수 없습니다.",
            previous: "이전", next: "다음", cancel: "취소",
        },
        _ => Text {
            title: "Choose an Unreal Engine version",
            once: "This choice applies only to this launch. The .uproject file will stay unchanged.",
            change: "This changes the engine association in .uproject. Project files will not be converted. Make a copy of the project before switching.",
            empty: "No installed version of Unreal Engine was found.",
            previous: "Previous", next: "Next", cancel: "Cancel",
        },
    }
}

fn wide(value: &str) -> Vec<u16> {
    value.replace('\0', "�").encode_utf16().chain([0]).collect()
}

pub(crate) fn error(message: &str) {
    #[cfg(windows)]
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide(message).as_ptr(),
            wide("Unreal Manager").as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
    #[cfg(not(windows))]
    eprintln!("{message}");
}

fn selected_id(page: std::ops::Range<usize>, selected: Option<usize>) -> i32 {
    selected
        .filter(|index| page.contains(index))
        .map_or(0, |index| RADIO_BASE + (index - page.start) as i32)
}

fn selected_index(page: std::ops::Range<usize>, radio: i32) -> Option<usize> {
    let offset = usize::try_from(radio.checked_sub(RADIO_BASE)?).ok()?;
    (offset < page.len()).then(|| page.start + offset)
}

#[cfg(windows)]
unsafe extern "system" fn on_notify(hwnd: HWND, event: u32, _: usize, _: isize, initial: isize) -> i32 {
    // No engine is implied by the first position in the list. Disable OK
    // until an explicit selection has been made on an unselected page.
    if event == TDN_CREATED as u32 || event == TDN_RADIO_BUTTON_CLICKED as u32 {
        let enabled = initial != 0 || event == TDN_RADIO_BUTTON_CLICKED as u32;
        unsafe {
            SendMessageW(hwnd, TDM_ENABLE_BUTTON as u32, IDOK as usize, enabled as isize);
        }
    }
    0
}

#[cfg(windows)]
pub(crate) fn choose(
    owner: isize,
    project: &Path,
    current: &str,
    switching: bool,
    labels: &[String],
    selected: Option<usize>,
    language: &str,
) -> Result<Option<usize>, String> {
    let copy = text(language);
    if labels.is_empty() {
        return Err(copy.empty.into());
    }
    let title = wide("Unreal Manager");
    let file = project
        .file_name()
        .unwrap_or(project.as_os_str())
        .to_string_lossy();
    let current = current
        .trim()
        .chars()
        .take(100)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>();
    let context = if current.is_empty() {
        file.into_owned()
    } else {
        format!("{file}   ·   {current}")
    };
    let notice = if switching { copy.change } else { copy.once };
    let body = wide(&format!("{context}\n\n{notice}"));
    let mut selection = selected.filter(|index| *index < labels.len());
    let mut start = selection.unwrap_or(0) / PAGE_SIZE * PAGE_SIZE;
    let pages = labels.len().div_ceil(PAGE_SIZE);

    loop {
        let page = start..(start + PAGE_SIZE).min(labels.len());
        let initial = selected_id(page.clone(), selection);
        let heading = if pages > 1 {
            wide(&format!("{}  ({}/{pages})", copy.title, start / PAGE_SIZE + 1))
        } else {
            wide(copy.title)
        };
        let texts: Vec<_> = labels[page.clone()]
            .iter()
            .map(|s| wide(&s.replace('&', "&&")))
            .collect();
        let radios: Vec<_> = texts
            .iter()
            .enumerate()
            .map(|(i, text)| TASKDIALOG_BUTTON {
                nButtonID: RADIO_BASE + i as i32,
                pszButtonText: text.as_ptr(),
            })
            .collect();
        let mut actions = Vec::new();
        if start > 0 {
            actions.push((PREVIOUS, wide(copy.previous)));
        }
        if page.end < labels.len() {
            actions.push((NEXT, wide(copy.next)));
        }
        actions.push((IDOK, wide("OK")));
        actions.push((IDCANCEL, wide(copy.cancel)));
        let buttons: Vec<_> = actions
            .iter()
            .map(|(id, text)| TASKDIALOG_BUTTON {
                nButtonID: *id,
                pszButtonText: text.as_ptr(),
            })
            .collect();

        let mut flags = TDF_ALLOW_DIALOG_CANCELLATION;
        if initial == 0 {
            flags |= TDF_NO_DEFAULT_RADIO_BUTTON;
        }
        if owner != 0 {
            flags |= TDF_POSITION_RELATIVE_TO_WINDOW;
        }
        let config = TASKDIALOGCONFIG {
            cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
            hwndParent: owner as HWND,
            dwFlags: flags,
            pszWindowTitle: title.as_ptr(),
            pszMainInstruction: heading.as_ptr(),
            pszContent: body.as_ptr(),
            cButtons: buttons.len() as u32,
            pButtons: buttons.as_ptr(),
            nDefaultButton: IDOK,
            cRadioButtons: radios.len() as u32,
            pRadioButtons: radios.as_ptr(),
            nDefaultRadioButton: initial,
            pfCallback: Some(on_notify),
            lpCallbackData: initial as isize,
            cxWidth: 320,
            ..Default::default()
        };
        let (mut button, mut radio) = (0, 0);
        // All UTF-16 strings and button arrays stay alive for the duration
        // of this synchronous call. No pointer is retained by our callback.
        let result = unsafe { TaskDialogIndirect(&config, &mut button, &mut radio, std::ptr::null_mut()) };
        if result < 0 {
            return Err(format!("{} (TaskDialogIndirect 0x{result:08X})", copy.title));
        }
        let choice = selected_index(page.clone(), radio);
        match button {
            IDOK => return Ok(choice),
            PREVIOUS if start > 0 => start -= PAGE_SIZE,
            NEXT if page.end < labels.len() => start = page.end,
            _ => return Ok(None),
        }
        selection = choice.or(selection);
    }
}

#[cfg(not(windows))]
pub(crate) fn choose(
    _: isize,
    _: &Path,
    _: &str,
    _: bool,
    _: &[String],
    _: Option<usize>,
    _: &str,
) -> Result<Option<usize>, String> {
    Err("Project dialogs require Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unassigned_or_off_page_never_selects_a_default_engine() {
        assert_eq!(selected_id(0..5, None), 0);
        assert_eq!(selected_id(5..10, Some(1)), 0);
        assert_eq!(selected_id(5..10, Some(10)), 0);
        assert_eq!(selected_index(5..10, 0), None);
        assert_eq!(selected_index(5..10, RADIO_BASE - 1), None);
        assert_eq!(selected_index(10..12, RADIO_BASE + 2), None);
    }

    #[test]
    fn radio_ids_map_back_to_absolute_engine_indices_on_each_page() {
        for page in [0..5, 5..10, 10..12] {
            for index in page.clone() {
                let id = selected_id(page.clone(), Some(index));
                assert_eq!(selected_index(page.clone(), id), Some(index));
            }
        }
    }

    #[test]
    fn every_locale_explicitly_identifies_the_file_affected_by_switching() {
        for locale in ["ru", "en", "de", "it", "es", "fr", "zh", "ja", "ko"] {
            let copy = text(locale);
            assert!(copy.once.contains(".uproject"));
            assert!(copy.change.contains(".uproject"));
            assert_ne!(copy.once, copy.change);
        }
    }
}
