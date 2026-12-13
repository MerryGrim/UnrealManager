import { Channel, invoke } from '@tauri-apps/api/core';
import { Download, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getLocale, tr } from './i18n';
import { ModalFocusScope } from './ModalFocusScope';

type UpdateSettings = {
  enabled: boolean;
  channel: 'stable' | 'beta';
  configured: boolean;
  currentVersion: string;
  mode: 'installed' | 'portable';
  supported: boolean;
  lastApplyError?: string | null;
};

type Release = { version: string; notes: string; url: string; size: number; staged: boolean };
type CheckResult = {
  status: 'available' | 'current' | 'disabled' | 'deferred';
  release: Release | null;
  checkedAt: number;
  cached: boolean;
  nextCheckAt?: number;
};
type Progress = { phase: string; received: number; total: number; percent: number };
type UpdateError = { title: string; detail: string };
type Phase = 'loading' | 'idle' | 'checking' | 'saving' | 'downloading' | 'applying' | 'cleaning';
type Startup = { settings: UpdateSettings; result: CheckResult | null; error: UpdateError | null };

const checkInterval = 24 * 60 * 60 * 1000;

function nextCheck(result?: CheckResult | null) {
  const now = Date.now();
  return result?.nextCheckAt
    ? Math.min(now + checkInterval, Math.max(now + 1_000, result.nextCheckAt * 1000))
    : now + checkInterval;
}

// Share the startup request across React StrictMode's development remount.
let startup: Promise<Startup> | null = null;
function startUpdates() {
  if (!startup) startup = (async () => {
    const settings = await invoke<UpdateSettings>('app_update_settings_get');
    if (!settings || typeof settings.enabled !== 'boolean') throw new Error('Invalid update settings');
    const previousError = settings.lastApplyError?.trim() ? { title: 'Предыдущее обновление не завершилось.', detail: settings.lastApplyError } : null;
    if (!settings.enabled || !settings.configured || !settings.supported) return { settings, result: null, error: previousError };
    try {
      return { settings, result: await invoke<CheckResult>('app_update_check', { manual: false, startup: true }), error: previousError };
    } catch (error) {
      return { settings, result: null, error: previousError ?? { title: 'Не удалось проверить обновления.', detail: String(error) } };
    }
  })();
  return startup;
}

export function useAppUpdates() {
  const [settings, setSettings] = useState<UpdateSettings | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState<UpdateError | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [cleanedBytes, setCleanedBytes] = useState<number | null>(null);
  // "Later" lasts until the next launch. A newer release can still be announced.
  const [seenVersion, setSeenVersion] = useState<string | null>(null);
  const [confirmVersion, setConfirmVersion] = useState<string | null>(null);
  const lock = useRef(false);
  const dueAt = useRef(0);

  useEffect(() => {
    let active = true;
    void startUpdates().then(value => {
      if (!active) return;
      dueAt.current = nextCheck(value.result);
      setSettings(value.settings);
      setResult(value.result);
      setError(value.error);
    }).catch(reason => {
      if (active) setError({ title: 'Не удалось загрузить настройки обновлений.', detail: String(reason) });
    }).finally(() => { if (active) setPhase('idle'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!settings?.enabled || !settings.configured || !settings.supported) return;
    let active = true;
    if (!dueAt.current) dueAt.current = nextCheck();
    let timer: number;
    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(checkWhenDue, delay);
    };

    async function checkWhenDue() {
      const remaining = dueAt.current - Date.now();
      if (remaining > 0) {
        schedule(remaining);
        return;
      }
      if (lock.current) {
        schedule(30_000);
        return;
      }
      lock.current = true;
      setPhase('checking');
      let next: CheckResult | null = null;
      try {
        next = await invoke<CheckResult>('app_update_check', { manual: false });
        if (active && (next.status === 'available' || next.status === 'current')) {
          setResult(next);
          setError(previous => previous?.title === 'Не удалось проверить обновления.' ? null : previous);
        }
      } catch (reason) {
        if (active) setError(previous => previous ?? { title: 'Не удалось проверить обновления.', detail: String(reason) });
      } finally {
        lock.current = false;
        if (active) {
          setPhase('idle');
          dueAt.current = nextCheck(next);
          schedule(dueAt.current - Date.now());
        }
      }
    }

    schedule(Math.max(0, dueAt.current - Date.now()));
    window.addEventListener('focus', checkWhenDue);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener('focus', checkWhenDue);
    };
  }, [settings?.enabled, settings?.configured, settings?.supported, settings?.channel]);

  async function check() {
    if (lock.current || phase === 'loading') return;
    lock.current = true;
    setPhase('checking');
    setError(null);
    try {
      // A failed initial settings read can be retried with the manual action.
      const current = settings ?? await invoke<UpdateSettings>('app_update_settings_get');
      if (!current || typeof current.enabled !== 'boolean') throw new Error('Invalid update settings');
      setSettings(current);
      if (!current.configured || !current.supported) return;
      const next = await invoke<CheckResult>('app_update_check', { manual: true });
      setResult(next);
      dueAt.current = nextCheck(next);
      setSeenVersion(next.release?.version ?? null);
      setProgress(null);
    } catch (reason) {
      setError({ title: 'Не удалось проверить обновления.', detail: String(reason) });
    } finally {
      lock.current = false;
      setPhase('idle');
    }
  }

  async function save(enabled: boolean, channel: UpdateSettings['channel']) {
    if (!settings || lock.current) return;
    lock.current = true;
    setPhase('saving');
    setError(null);
    try {
      await invoke('app_update_settings_set', { enabled, channel });
      if (channel !== settings.channel) {
        dueAt.current = nextCheck();
        setResult(null);
        setProgress(null);
      }
      setSettings({ ...settings, enabled, channel });
    } catch (reason) {
      setError({ title: 'Не удалось сохранить настройки обновлений.', detail: String(reason) });
    } finally {
      lock.current = false;
      setPhase('idle');
    }
  }

  async function download() {
    const release = result?.release;
    if (!release || release.staged || !settings?.configured || !settings.supported || lock.current) return;
    setSeenVersion(release.version);
    lock.current = true;
    setPhase('downloading');
    setError(null);
    setCleanedBytes(null);
    setProgress(null);
    const onProgress = new Channel<Progress>();
    onProgress.onmessage = value => {
      const percent = Math.max(0, Math.min(100, Math.floor(value.percent || 0)));
      setProgress(previous => previous?.phase === value.phase && previous.percent === percent ? previous : { ...value, percent });
    };
    try {
      const verified = await invoke<Release>('app_update_download', { version: release.version, onProgress });
      if (verified.version !== release.version || !verified.staged) throw new Error('Update package was not staged');
      setResult(previous => previous ? { ...previous, release: verified } : previous);
    } catch (reason) {
      setError({ title: 'Не удалось скачать обновление.', detail: String(reason) });
    } finally {
      lock.current = false;
      setPhase('idle');
    }
  }

  async function cleanDownloads() {
    if (!settings?.configured || !settings.supported || lock.current) return;
    setSeenVersion(result?.release?.version ?? null);
    lock.current = true;
    setPhase('cleaning');
    setError(null);
    setCleanedBytes(null);
    try {
      const version = result?.release?.version;
      const cleanup = await invoke<{ removedBytes: number; staged: boolean; error: string | null }>('app_update_clean_downloads', { version: version ?? null });
      setResult(previous => previous?.release && previous.release.version === version
        ? { ...previous, release: { ...previous.release, staged: cleanup.staged } } : previous);
      setProgress(null);
      setCleanedBytes(cleanup.removedBytes);
      if (cleanup.error) setError({ title: 'Не удалось очистить все пакеты обновлений.', detail: cleanup.error });
    } catch (reason) {
      setError({ title: 'Не удалось очистить все пакеты обновлений.', detail: String(reason) });
    } finally {
      lock.current = false;
      setPhase('idle');
    }
  }

  async function apply() {
    const release = result?.release;
    if (!release?.staged || !settings?.configured || !settings.supported || lock.current) return;
    lock.current = true;
    setPhase('applying');
    setError(null);
    try {
      await invoke('app_update_apply', { version: release.version });
      // The native helper owns closing, replacement and restart. Keep the UI
      // locked after hand-off, instead of allowing a second apply request.
    } catch (reason) {
      lock.current = false;
      setPhase('idle');
      setError({ title: 'Не удалось применить обновление.', detail: String(reason) });
    }
  }

  const release = result?.release ?? null;
  function requestInstall() {
    if (!release?.staged || lock.current) return;
    setSeenVersion(release.version);
    setConfirmVersion(release.version);
  }

  return {
    settings, result, phase, error, progress, release, cleanedBytes,
    busy: phase !== 'idle',
    showNotice: !!(phase === 'idle' && settings?.enabled && settings.configured && settings.supported
      && result?.status === 'available' && release && release.version !== seenVersion),
    confirm: !!release?.staged && release.version === confirmVersion,
    cancelInstall: () => setConfirmVersion(null),
    check, save, download, requestInstall, apply, cleanDownloads,
    dismiss: () => setSeenVersion(release?.version ?? null),
  };
}

type Controller = ReturnType<typeof useAppUpdates>;

function ReleaseNotes({ notes }: { notes: string }) {
  // GitHub releases have Russian and English sections. Keep single-language
  // releases readable and render all external text through React's escaping.
  const sections = notes.split(/^##[ \t]+(Русский|English)[ \t]*\r?$/m);
  const language = getLocale() === 'ru' ? 'Русский' : 'English';
  const index = sections.indexOf(language);
  const body = ((index > 0 && sections[index + 1]?.trim()) || sections[2]?.trim() || notes.trim());
  return <div className="app-update-notes" tabIndex={0} role="region" aria-label={tr('Изменения выпуска')}>
    {body.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
      const bullet = /^[-*] +/.test(line);
      const content = line.replace(/^[-*] +/, '').split(/(\*\*[^*]+\*\*)/g);
      return <p key={index} className={bullet ? 'release-bullet' : undefined}>
        {content.map((part, i) => i % 2 ? <strong key={i}>{part.slice(2, -2)}</strong> : part)}
      </p>;
    })}
  </div>;
}

export function AppUpdateNotice({ updates, onOpen }: { updates: Controller; onOpen: () => void }) {
  const version = updates.showNotice ? updates.release?.version : undefined;
  const [visibleVersion, setVisibleVersion] = useState<string>();
  useEffect(() => {
    if (!version || version === visibleVersion) return;
    const observer = new MutationObserver(openWhenAvailable);
    function openWhenAvailable() {
      if (document.hidden || !document.hasFocus()) return;
      const dialogOpen = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')]
        .some(dialog => !dialog.closest('[hidden], [inert]') && dialog.getClientRects().length > 0);
      if (dialogOpen) return;
      observer.disconnect();
      setVisibleVersion(version);
    }
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'inert'] });
    window.addEventListener('focus', openWhenAvailable);
    document.addEventListener('visibilitychange', openWhenAvailable);
    openWhenAvailable();
    return () => {
      observer.disconnect();
      window.removeEventListener('focus', openWhenAvailable);
      document.removeEventListener('visibilitychange', openWhenAvailable);
    };
  }, [version, visibleVersion]);

  const release = updates.release;
  if (!release || !version || version !== visibleVersion) return null;
  function startUpdate() {
    if (release?.staged) updates.requestInstall();
    else void updates.download();
    onOpen();
  }

  return createPortal(<ModalFocusScope className="modal-backdrop app-update-notice-backdrop" onClose={updates.dismiss}>
    <section className="app-update-confirm app-update-notice" role="dialog" aria-modal="true" aria-labelledby="app-update-notice-title" aria-describedby="app-update-notice-version">
      <h2 id="app-update-notice-title">{tr('Доступно обновление Unreal Manager')}</h2>
      <p id="app-update-notice-version">{tr('Доступна версия')} <strong>{version}</strong></p>
      {release.notes.trim() && <>
        <h3>{tr('Изменения выпуска')}</h3>
        <ReleaseNotes notes={release.notes}/>
      </>}
      <div className="app-update-actions">
        <button type="button" data-modal-initial-focus onClick={updates.dismiss}>{tr('Позже')}</button>
        <button type="button" className="primary" onClick={startUpdate}>
          {tr(release.staged ? 'Установить и перезапустить' : 'Обновить')}
        </button>
      </div>
    </section>
  </ModalFocusScope>, document.body);
}

export function AppUpdateSettings({ updates }: { updates: Controller }) {
  const { settings, result, release, phase, busy, progress, error, cleanedBytes } = updates;
  const { confirm, cancelInstall } = updates;
  const applyButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const supported = !!(settings?.configured && settings.supported);
  const percent = progress?.percent ?? 0;
  const verifying = !!progress && /verif|check|провер/i.test(progress.phase);

  useEffect(() => { if (confirm) cancelButton.current?.focus(); }, [confirm]);
  function closeConfirmation() {
    if (phase === 'applying') return;
    cancelInstall();
    applyButton.current?.focus();
  }

  let status = 'Проверка ещё не выполнялась.';
  if (phase === 'loading') status = 'Настройки обновлений загружаются…';
  else if (phase === 'checking') status = 'Проверяем обновления…';
  else if (phase === 'cleaning') status = 'Очищаем скачанные пакеты…';
  else if (phase === 'downloading') status = verifying ? 'Проверяем пакет обновления…' : 'Загрузка обновления…';
  else if (phase === 'applying') status = 'Подготавливаем перезапуск…';
  else if (settings && !supported) status = 'Обновления недоступны для этой сборки.';
  else if (release?.staged) status = 'Пакет проверен и готов к установке.';
  else if (release) status = 'Доступна версия';
  else if (result?.status === 'current') status = 'Установлена последняя доступная версия.';
  else if (result?.status === 'disabled' || settings?.enabled === false) status = 'Автоматическая проверка отключена.';
  else if (result?.status === 'deferred') status = 'Автоматическая проверка отложена. Можно проверить вручную.';

  return <section className="app-update-settings" id="app-update-settings" aria-labelledby="app-update-heading">
    <h3 id="app-update-heading">{tr('Обновления Unreal Manager')}</h3>
    <p>{tr('Обновление самого приложения. Движки и материалы обновляются отдельно.')}</p>
    {settings && <p className="app-update-current">{tr('Текущая версия')}: <strong>{settings.currentVersion}</strong></p>}
    <div className="setting-row"><div><label htmlFor="app-updates-enabled"><b>{tr('Автоматически проверять обновления')}</b></label><span id="app-updates-frequency">{tr('В фоне при запуске и затем раз в сутки, пока приложение открыто.')}</span></div><input id="app-updates-enabled" type="checkbox" aria-describedby="app-updates-frequency" disabled={busy || !settings || !supported} checked={settings?.enabled ?? false} onChange={event => { if (settings) void updates.save(event.target.checked, settings.channel); }}/></div>
    <div className="setting-row"><label htmlFor="app-update-channel"><b>{tr('Канал обновлений')}</b></label><select id="app-update-channel" disabled={busy || !settings || !supported} value={settings?.channel ?? 'stable'} onChange={event => { if (settings) void updates.save(settings.enabled, event.target.value as UpdateSettings['channel']); }}><option value="stable">{tr('Стабильные версии')}</option><option value="beta">{tr('Стабильные и бета-версии')}</option></select></div>
    <div className="app-update-state" role="status" aria-live="polite"><p>{tr(status)}{status === 'Доступна версия' && release && <> <strong>{release.version}</strong></>}</p>{phase === 'downloading' && <div className="app-update-progress"><progress aria-label={tr(verifying ? 'Проверяем пакет обновления…' : 'Загрузка обновления…')} max={100} value={percent}/><span>{percent}%</span></div>}{result?.checkedAt ? <small>{tr('Последняя проверка')}: {new Date(result.checkedAt * 1000).toLocaleString(getLocale())}</small> : null}</div>
    {release && <div className="app-update-release"><p><strong>{release.version}</strong>{release.staged && <span className="status-ok">{tr('Проверенный пакет')}</span>}</p>{release.notes.trim() && <details><summary>{tr('Изменения выпуска')}</summary><ReleaseNotes notes={release.notes}/></details>}</div>}
    {error && <div className="error-text" role="alert"><p>{tr(error.title)}</p><details><summary>{tr('Подробности ошибки')}</summary><pre>{tr(error.detail)}</pre></details></div>}
    <div className="app-update-actions"><button disabled={busy || (!!settings && !supported)} onClick={() => void updates.check()}><RefreshCw size={16}/>{tr('Проверить обновления')}</button>{release && supported && (release.staged ? <button ref={applyButton} className="primary" disabled={busy} onClick={updates.requestInstall}>{tr('Установить и перезапустить')}</button> : <button className="primary" disabled={busy} onClick={() => void updates.download()}><Download size={16}/>{tr('Скачать обновление')}</button>)}</div>
    {supported && <div className="setting-row"><div><b>{tr('Скачанные пакеты обновлений')}</b><span>{tr('После очистки ожидающее установки обновление можно скачать снова.')}</span>
      {cleanedBytes !== null && (cleanedBytes > 0 || !error) && <span role="status">{cleanedBytes > 0
        ? <>{tr('Освобождено места')} {new Intl.NumberFormat(getLocale(), { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(cleanedBytes / 1_000_000)}</>
        : tr('Пакетов для очистки нет.')}</span>}</div>
      <button disabled={busy} onClick={() => void updates.cleanDownloads()}>{tr('Очистить скачанные пакеты')}</button></div>}
    {confirm && createPortal(<div className="modal-backdrop app-update-backdrop" onKeyDown={event => {
      if (event.key === 'Escape') closeConfirmation();
      if (event.key === 'Tab') {
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        event.preventDefault();
        buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus();
      }
    }}><section className="app-update-confirm" role="dialog" aria-modal="true" aria-labelledby="app-update-confirm-title" aria-describedby="app-update-confirm-description"><h2 id="app-update-confirm-title">{tr('Обновить Unreal Manager?')}</h2><p id="app-update-confirm-description">{tr('Перед обновлением активные операции будут безопасно остановлены и сохранены. Приложение закроется, обновится и запустится снова. Настройки, сеанс Epic, Vault и проекты сохранятся. Продолжение задач запускается вручную.')}</p>{phase === 'applying' && <p role="status">{tr('Подготавливаем перезапуск…')}</p>}{error && <p className="error-text" role="alert">{tr(error.title)}</p>}<div className="app-update-actions"><button ref={cancelButton} disabled={phase === 'applying'} onClick={closeConfirmation}>{tr('Отмена')}</button><button className="primary" disabled={phase === 'applying'} onClick={() => void updates.apply()}>{tr('Установить и перезапустить')}</button></div></section></div>, document.body)}
  </section>;
}
