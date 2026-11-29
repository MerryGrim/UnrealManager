use super::{install::Busy, EngineState};
use crate::vault::VaultState;
use std::sync::{atomic::Ordering, LazyLock, Mutex};
use tokio::sync::watch;

// Each waiter subscribes before testing the two transfer leases. Vault jobs use
// their own dispatcher, so a release must wake both kinds of waiter.
static CHANGES: LazyLock<watch::Sender<()>> = LazyLock::new(|| watch::channel(()).0);
pub(crate) fn wake() {
    CHANGES.send_replace(());
}

#[derive(Default)]
pub(super) struct Queue(Mutex<Vec<Entry>>);
struct Entry {
    id: String,
    path: String,
    running: bool,
    stopped: bool,
}
pub(super) struct Ticket<'a> {
    queue: &'a Queue,
    id: String,
}
impl Queue {
    pub(super) fn check_path(&self, path: &str) -> Result<(), String> {
        let key = path_key(path);
        let entries = self.0.lock().map_err(|_| "Ошибка состояния")?;
        if entries.iter().any(|e| overlaps(&e.path, &key)) {
            return Err("Для этой папки уже запланирована установка движка.".into());
        }
        Ok(())
    }
    pub(super) fn running(&self, id: Option<&str>) -> bool {
        self.0.lock().is_ok_and(|entries| {
            entries
                .iter()
                .any(|e| e.running && id.is_none_or(|id| id == e.id))
        })
    }
    pub(super) fn reserve(&self, id: &str, path: &str) -> Result<Ticket<'_>, String> {
        let key = path_key(path);
        let mut entries = self.0.lock().map_err(|_| "Ошибка состояния")?;
        if entries
            .iter()
            .any(|e| e.id == id || overlaps(&e.path, &key))
        {
            return Err("Для этой папки уже запланирована установка движка.".into());
        }
        entries.push(Entry {
            id: id.into(),
            path: key,
            running: false,
            stopped: false,
        });
        Ok(Ticket {
            queue: self,
            id: id.into(),
        })
    }
    pub(super) fn stop_waiting(&self, id: &str) -> Result<bool, String> {
        let mut entries = self.0.lock().map_err(|_| "Ошибка состояния")?;
        if let Some(entry) = entries.iter_mut().find(|e| e.id == id && !e.running) {
            entry.stopped = true;
            wake();
            return Ok(true);
        }
        Ok(false)
    }
}
fn path_key(path: &str) -> String {
    // The destination need not exist. Resolve the longest existing ancestor
    // so short Windows names and normal names compare as the same folder.
    let mut existing = std::path::Path::new(path);
    let mut missing = Vec::new();
    let resolved = loop {
        if let Ok(mut full) = existing.canonicalize() {
            for part in missing.iter().rev() {
                full.push(part);
            }
            break full;
        }
        let (Some(parent), Some(part)) = (existing.parent(), existing.file_name()) else {
            break std::path::PathBuf::from(path);
        };
        missing.push(part);
        existing = parent;
    };
    let raw = resolved.to_string_lossy().replace('/', "\\").to_lowercase();
    let raw = if let Some(unc) = raw.strip_prefix(r"\\?\unc\") {
        format!(r"\\{unc}")
    } else {
        raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_owned()
    };
    let parts = raw
        .split('\\')
        .filter(|s| !s.is_empty() && *s != ".")
        .collect::<Vec<_>>()
        .join("\\");
    if raw.starts_with(r"\\") {
        format!(r"\\{parts}")
    } else {
        parts
    }
}
fn overlaps(a: &str, b: &str) -> bool {
    a == b
        || a.strip_prefix(b).is_some_and(|rest| rest.starts_with('\\'))
        || b.strip_prefix(a).is_some_and(|rest| rest.starts_with('\\'))
}
impl Ticket<'_> {
    pub(super) fn claim<'a>(
        &self,
        engine: &'a EngineState,
        vault: &'a VaultState,
    ) -> Result<Option<(Busy<'a>, Busy<'a>)>, String> {
        let mut entries = self.queue.0.lock().map_err(|_| "Ошибка состояния")?;
        let index = entries
            .iter()
            .position(|e| e.id == self.id)
            .ok_or("Задача не найдена")?;
        if entries[index].stopped || crate::window_behavior::exiting() {
            return Err("Загрузка остановлена".into());
        }
        if index != 0
            || engine.active.load(Ordering::SeqCst)
            || vault.active.load(Ordering::SeqCst)
            || crate::vault::queue_plan_reserved(vault)
        {
            return Ok(None);
        }
        if engine.active.swap(true, Ordering::SeqCst) {
            return Ok(None);
        }
        let engine_lease = Busy(&engine.active);
        if vault.active.swap(true, Ordering::SeqCst) {
            return Ok(None);
        }
        let vault_lease = Busy(&vault.active);
        if crate::vault::queue_plan_reserved(vault) {
            return Ok(None);
        }
        entries[index].running = true;
        Ok(Some((engine_lease, vault_lease)))
    }
    pub(super) async fn wait<'a>(
        &self,
        engine: &'a EngineState,
        vault: &'a VaultState,
    ) -> Result<(Busy<'a>, Busy<'a>), String> {
        let mut changed = CHANGES.subscribe();
        loop {
            if let Some(leases) = self.claim(engine, vault)? {
                return Ok(leases);
            }
            changed.changed().await.map_err(|_| "Очередь недоступна")?;
        }
    }
}
impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        if let Ok(mut entries) = self.queue.0.lock() {
            entries.retain(|e| e.id != self.id);
        }
        wake();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn waits_for_vault_and_runs_engines_in_confirmation_order() {
        let engine = EngineState::default();
        let vault = VaultState::default();
        let first = engine.queue.reserve("first", "D:/UE/5.7").unwrap();
        let second = engine.queue.reserve("second", "D:/UE/5.8").unwrap();
        assert!(engine.queue.reserve("dup", "d:\\ue\\5.7\\").is_err());
        assert!(engine.queue.check_path("D:/UE/5.7/subdir").is_err());
        assert!(engine.queue.check_path("D:/UE/./5.7").is_err());
        assert!(engine.queue.check_path(r"\\?\D:\UE\5.7").is_err());
        vault.active.store(true, Ordering::SeqCst);
        assert!(first.claim(&engine, &vault).unwrap().is_none());
        vault.active.store(false, Ordering::SeqCst);
        assert!(second.claim(&engine, &vault).unwrap().is_none());
        let leases = first.claim(&engine, &vault).unwrap().unwrap();
        assert!(second.claim(&engine, &vault).unwrap().is_none());
        assert!(!engine.queue.stop_waiting("first").unwrap());
        drop(leases);
        drop(first);
        assert!(second.claim(&engine, &vault).unwrap().is_some());
    }
    #[tokio::test]
    async fn a_waiter_starts_after_an_existing_vault_transfer_releases_its_lease() {
        let engine = EngineState::default();
        let vault = VaultState::default();
        vault.active.store(true, Ordering::SeqCst);
        let vault_lease = Busy(&vault.active);
        let ticket = engine.queue.reserve("engine", "D:/UE/5.7").unwrap();
        let pending = ticket.wait(&engine, &vault);
        tokio::pin!(pending);
        tokio::select! {
            biased;
            _ = &mut pending => panic!("Engine started before the Vault released its lease"),
            _ = tokio::task::yield_now() => {}
        }
        drop(vault_lease);
        let leases = tokio::time::timeout(std::time::Duration::from_secs(2), &mut pending)
            .await
            .unwrap()
            .unwrap();
        assert!(engine.queue.running(Some("engine")));
        drop(leases);
    }
    #[test]
    fn stopping_a_waiter_leaves_other_jobs_eligible() {
        let engine = EngineState::default();
        let vault = VaultState::default();
        let first = engine.queue.reserve("one", "D:/UE/5.4").unwrap();
        let second = engine.queue.reserve("two", "D:/UE/5.5").unwrap();
        assert!(engine.queue.stop_waiting("one").unwrap());
        assert!(first.claim(&engine, &vault).is_err());
        drop(first);
        assert!(second.claim(&engine, &vault).unwrap().is_some());
    }
}
