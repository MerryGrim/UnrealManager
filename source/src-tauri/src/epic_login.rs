use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri::webview::PageLoadEvent;
use tokio::sync::watch;

const LOGIN_URL: &str = "https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fwww.epicgames.com%2Fid%2Fapi%2Fredirect%3FclientId%3D34a02cf8f4414e29b15921876da36f9a%26responseType%3Dcode";
const LABEL: &str = "epic-login";
const CANCELLED: &str = "Вход отменён";
const OPEN_FAILED: &str = "Не удалось открыть окно Epic Games";
const RESULT_SCRIPT: &str = include_str!("epic_login_result.js");
const RETRY_DELAY: Duration = Duration::from_secs(120);
const RELOAD_INTERVAL: Duration = Duration::from_secs(3);
pub(super) const EPIC_THROTTLED: &str = "errors.com.epicgames.common.throttled";
static COOLDOWN: Mutex<Option<Instant>> = Mutex::new(None);
static ACTIVE: Mutex<Option<Attempt>> = Mutex::new(None);

struct Attempt {
    cancel: watch::Sender<bool>,
    last_navigation: Instant,
}

fn cooldown_error(until: Instant, now: Instant) -> Option<String> {
    let remaining = until.saturating_duration_since(now);
    if remaining.is_zero() { return None; }
    let seconds = remaining.as_secs() + u64::from(remaining.subsec_nanos() > 0);
    Some(format!("UM_EPIC_THROTTLED:{seconds}"))
}

pub(super) fn check_cooldown() -> Result<(), String> {
    let until = *COOLDOWN.lock().map_err(|_| "Ошибка состояния")?;
    match until.and_then(|deadline| cooldown_error(deadline, Instant::now())) {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

pub(super) fn mark_throttled() -> String {
    // Epic's login response may omit a retry interval. Apply a local pause.
    if let Ok(mut until) = COOLDOWN.lock() { *until = Some(Instant::now() + RETRY_DELAY); }
    format!("UM_EPIC_THROTTLED:{}", RETRY_DELAY.as_secs())
}

struct ActiveGuard;
impl ActiveGuard {
    fn begin() -> Result<(Self, watch::Receiver<bool>), String> {
        let mut active = ACTIVE.lock().map_err(|_| "Ошибка состояния")?;
        if active.is_some() { return Err("Окно входа уже открыто".into()); }
        let (sender, receiver) = watch::channel(false);
        *active = Some(Attempt { cancel: sender, last_navigation: Instant::now() });
        Ok((Self, receiver))
    }
}
impl Drop for ActiveGuard {
    fn drop(&mut self) {
        if let Ok(mut active) = ACTIVE.lock() { *active = None; }
    }
}

fn is_epic_identity_page(url: &tauri::Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some("www.epicgames.com")
        && url.username().is_empty() && url.password().is_none()
        && url.port_or_known_default() == Some(443) && url.path().starts_with("/id/")
}

fn is_result_page(url: &tauri::Url) -> bool {
    is_epic_identity_page(url) && url.path() == "/id/api/redirect"
        && url.query_pairs().any(|(k,v)| k == "clientId" && v == "34a02cf8f4414e29b15921876da36f9a")
}

fn is_callback(url: &tauri::Url, nonce: &str) -> bool {
    url.scheme() == "https" && url.host_str() == Some("localhost")
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty() && url.password().is_none()
        && url.path() == format!("/um-login/{nonce}")
}

fn callback_code(url: &tauri::Url) -> Option<String> {
    let mut params = url.query_pairs();
    let (name, code) = params.next()?;
    if name != "code" || params.next().is_some() || url.fragment().is_some() { return None; }
    if !(16..=512).contains(&code.len()) || !code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return None;
    }
    Some(code.into_owned())
}

fn callback_throttled(url: &tauri::Url) -> bool {
    url.query() == Some("error=throttled") && url.fragment().is_none()
}

pub async fn authorize(app: &tauri::AppHandle) -> Result<String, String> {
    let _update_operation=crate::app_updates::operation()?;
    check_cooldown()?;
    let (_guard, mut cancelled) = ActiveGuard::begin()?;
    let main = app.get_webview_window("main").ok_or(OPEN_FAILED)?;
    let nonce = uuid::Uuid::new_v4().simple().to_string();
    let callback = format!("https://localhost/um-login/{nonce}");
    let (sender, receiver) = tokio::sync::oneshot::channel::<Result<String, String>>();
    let sender = Arc::new(Mutex::new(Some(sender)));
    let navigation_sender = sender.clone();
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(LOGIN_URL.parse().unwrap()))
        .additional_browser_args(crate::webview_policy::browser_arguments())
        .title(crate::ui_locale::caption("login"))
        .inner_size(560.0, 760.0).min_inner_size(480.0, 600.0).center()
        // Remembering the account is handled by the encrypted native session.
        // InPrivate replaces the hidden cookie-reset window and avoids sharing
        // the redemption WebView's persistent profile.
        .data_directory(crate::storage::root().join("Account/epic-login-web"))
        .incognito(true)
        .owner(&main).map_err(|_| OPEN_FAILED)?
        .on_navigation(move |url| {
            // Intercept the one-time local callback before any network request.
            if is_callback(url, &nonce) {
                let throttled = callback_throttled(url);
                let code = callback_code(url);
                if throttled || code.is_some() {
                    if let Ok(mut pending) = navigation_sender.lock() {
                        if let Some(tx) = pending.take() {
                            let result = if throttled { Err(mark_throttled()) }
                                else { code.ok_or_else(|| OPEN_FAILED.into()) };
                            let _ = tx.send(result);
                        }
                    }
                }
                return false;
            }
            url.scheme() == "https" && url.host_str() != Some("localhost")
                && url.host_str() != Some("tauri.localhost")
                && !url.host_str().is_some_and(|h| h.parse::<std::net::IpAddr>().is_ok())
        })
        .on_page_load(move |window, payload| {
            if payload.event() != PageLoadEvent::Finished || !is_epic_identity_page(payload.url()) { return; }
            // Inspect JSON responses only. Native approval to read a login code
            // is limited to the existing client-specific final page.
            // No native IPC is enabled for this remote window.
            let target = serde_json::to_string(&callback).unwrap();
            let allow_code = if is_result_page(payload.url()) { "true" } else { "false" };
            let script = RESULT_SCRIPT.replace("__CALLBACK__", &target).replace("__ALLOW_CODE__", allow_code);
            let _ = window.eval(&script);
        })
        .build().map_err(|_| OPEN_FAILED)?;
    if crate::app_updates::applying() {
        let _=window.destroy();
        return Err("Вход отменён перед обновлением программы.".into());
    }
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            if let Ok(mut pending) = sender.lock() { if let Some(tx) = pending.take() { let _ = tx.send(Err(CANCELLED.into())); } }
        }
    });
    let result = tokio::select! {
        biased;
        _ = cancelled.changed() => Err(CANCELLED.into()),
        result = tokio::time::timeout(Duration::from_secs(600), receiver) => match result {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(CANCELLED.into()),
            Err(_) => Err("Время ожидания входа истекло. Попробуйте снова".into()),
        },
    };
    let _ = window.destroy();
    super::epic_browser::restore_main(app);
    result
}

#[tauri::command]
pub fn epic_cancel_login() -> Result<(), String> {
    let active = ACTIVE.lock().map_err(|_| "Ошибка состояния")?;
    if let Some(attempt) = active.as_ref() { attempt.cancel.send_replace(true); }
    Ok(())
}

#[tauri::command]
pub fn epic_reload_login(app: tauri::AppHandle) -> Result<(), String> {
    let _operation = crate::app_updates::operation()?;
    check_cooldown()?;
    let window = app.get_webview_window(LABEL).ok_or(OPEN_FAILED)?;
    let navigate = {
        let mut active = ACTIVE.lock().map_err(|_| "Ошибка состояния")?;
        let attempt = active.as_mut().ok_or(OPEN_FAILED)?;
        let now = Instant::now();
        let ready = now.duration_since(attempt.last_navigation) >= RELOAD_INTERVAL && !*attempt.cancel.borrow();
        if ready { attempt.last_navigation = now; }
        ready
    };
    if navigate { window.navigate(LOGIN_URL.parse().unwrap()).map_err(|_| OPEN_FAILED)?; }
    window.show().map_err(|_| OPEN_FAILED)?;
    window.set_focus().map_err(|_| OPEN_FAILED.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn result_origin_is_exact() {
        let base = "https://www.epicgames.com/id/api/redirect?clientId=34a02cf8f4414e29b15921876da36f9a";
        assert!(is_result_page(&base.parse().unwrap()));
        for bad in [base.replace("https:", "http:"), base.replace(".com/", ".com.evil/"), base.replace("/redirect?", "/other?"), base.replace("clientId=34", "clientId=99")] {
            assert!(!is_result_page(&bad.parse().unwrap()));
        }
    }
    #[test]
    fn incomplete_callbacks_cannot_finish_an_attempt() {
        let good = "https://localhost/um-login/current?code=syntheticCode12345".parse().unwrap();
        assert!(is_callback(&good, "current"));
        assert_eq!(callback_code(&good).as_deref(), Some("syntheticCode12345"));
        assert!(!is_callback(&good, "old"));
        assert!(!is_callback(&"https://localhost.evil/um-login/current".parse().unwrap(), "current"));
        for query in ["", "?error=missing-code", "?code=bad", "?code=null", "?code=syntheticCode12345&code=second", "?code=syntheticCode12345#fragment"] {
            let incomplete = format!("https://localhost/um-login/current{query}").parse().unwrap();
            assert!(is_callback(&incomplete, "current"));
            assert!(callback_code(&incomplete).is_none());
        }
    }

    #[test]
    fn only_the_fixed_throttle_signal_can_start_a_cooldown() {
        let refusal = "https://localhost/um-login/current?error=throttled".parse().unwrap();
        assert!(is_callback(&refusal, "current"));
        assert!(!is_callback(&refusal, "previous"));
        assert!(callback_throttled(&refusal));
        assert!(!callback_throttled(&"https://localhost/um-login/current?error=throttled&code=syntheticCode12345".parse().unwrap()));
        let now = Instant::now();
        let until = now + RETRY_DELAY;
        assert_eq!(cooldown_error(until, now).as_deref(), Some("UM_EPIC_THROTTLED:120"));
        assert_eq!(cooldown_error(until, until - Duration::from_millis(200)).as_deref(), Some("UM_EPIC_THROTTLED:1"));
        assert!(cooldown_error(until, until).is_none());
    }

    #[tokio::test]
    async fn cancellation_survives_window_start_and_is_scoped_to_one_attempt() {
        let (first, mut cancelled) = ActiveGuard::begin().unwrap();
        assert!(ActiveGuard::begin().is_err());
        epic_cancel_login().unwrap();
        assert!(*cancelled.borrow());
        cancelled.changed().await.unwrap();
        drop(first);
        let (_second, fresh) = ActiveGuard::begin().unwrap();
        assert!(!*fresh.borrow());
    }
}
