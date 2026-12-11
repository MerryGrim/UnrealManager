import {getPreference,setPreference} from './preferences';
import {EpicAuthError, EPIC_THROTTLE_MESSAGE, epicThrottleSeconds} from './EpicAuthError';
import { tr, getLocale } from './i18n';
import { PageActions } from './PageActions';
import { LibraryTile } from './LibraryTile';
import { SearchField } from './SearchField';
import {categoryKey,libraryTopics} from './fabCategories';
import {isLibrarySort, sortLibraryItems, type LibrarySort} from './librarySorting';
import { engineVersion } from './lib/materialVersions';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { LogIn, RefreshCw, PackageOpen, X } from 'lucide-react';
type Account = {
    signedIn: boolean;
    displayName: string | null;
};
export type FabItem = {
    id: string;
    title: string;
    kind: string;
    engineVersions: string[];
    categories: string[];
    source: string;
    legacyVault?: boolean;
    cover?: string | null;
    coverRevision?: number;
    description?: string;
    versions: {
        artifactId: string;
        engines: string[];
        platforms: string[];
    }[];
};
type Item = FabItem;
type Library = {
    items: Item[];
    scope: string;
};
const librarySources = [
    {id: 'fab', label: 'Fab'},
    {id: 'marketplace', label: 'UE Marketplace'},
] as const;
type LibrarySource = typeof librarySources[number]['id'];
type LibraryProgress = {pages: number; items: number; phase?: 'waiting' | 'pages' | 'types' | 'legacy'; done?: number; total?: number; unresolved?: number};
const signedOut: Account = { signedIn: false, displayName: null };
export { RedeemView } from './RedeemView';

export function useEpic() {
    const [account, setAccount] = useState<Account>(signedOut);
    const [loginOpen, setLoginOpen] = useState(false);
    const [accountError, setAccountError] = useState('');
    const [accountBusy, setAccountBusy] = useState(false);
    const [retryAt, setRetryAt] = useState(0);
    const handleThrottle = useCallback((error: unknown) => {
        const seconds = epicThrottleSeconds(error);
        if (!seconds) return false;
        const deadline = performance.now() + seconds * 1000;
        setRetryAt(previous => Math.max(previous, deadline));
        return true;
    }, []);
    useEffect(() => {
        let active = true;
        invoke<Account>('epic_status').then(value => {
            if (active) setAccount(value);
        }).catch(error => {
            if (active) setAccountError(handleThrottle(error) ? EPIC_THROTTLE_MESSAGE : String(error));
        });
        return () => { active = false; };
    }, [handleThrottle]);
    const openLogin = () => { setAccountError(''); setLoginOpen(true); };
    const logout = async () => {
        setAccountBusy(true);
        setAccountError('');
        try {
            await invoke('epic_logout');
            setAccount(signedOut);
        }
        catch (e) {
            setAccountError(String(e));
        }
        finally {
            setAccountBusy(false);
        }
    };
    return { account, accountError, accountBusy, openLogin, logout,
        dialog: loginOpen ? <LoginDialog retryAt={retryAt} handleThrottle={handleThrottle} onClose={() => setLoginOpen(false)} onSuccess={a => { setAccount(a); setLoginOpen(false); }}/> : null };
}
function LoginDialog({ onClose, onSuccess, retryAt, handleThrottle }: {
    onClose: () => void;
    onSuccess: (a: Account) => void;
    retryAt: number;
    handleThrottle: (error: unknown) => boolean;
}) {
    const [remember, setRemember] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const signingIn = useRef(false);
    const reloading = useRef(false);
    const [remaining, setRemaining] = useState(0);
    const coolingDown = retryAt > performance.now();
    useEffect(() => {
        let timer: number | undefined;
        const update = () => {
            const milliseconds = retryAt - performance.now();
            setRemaining(Math.max(0, Math.ceil(milliseconds / 1000)));
            if (milliseconds > 0) timer = window.setTimeout(update, Math.min(1000, milliseconds));
        };
        update();
        return () => window.clearTimeout(timer);
    }, [retryAt]);

    const reportError = (error: unknown) => {
        setError(handleThrottle(error) ? EPIC_THROTTLE_MESSAGE : String(error));
    };
    const begin = async () => {
        if (signingIn.current || retryAt > performance.now()) return;
        signingIn.current = true;
        setError('');
        setBusy(true);
        try {
            onSuccess(await invoke<Account>('epic_begin_login', { remember }));
        }
        catch (e) {
            reportError(e);
        }
        finally {
            signingIn.current = false;
            setBusy(false);
        }
    };

    const cancel = async () => {
        try {
            await invoke('epic_cancel_login');
        }
        catch (e) {
            reportError(e);
        }
    };
    const reload = async () => {
        if (!signingIn.current || reloading.current || retryAt > performance.now()) return;
        reloading.current = true;
        setError('');
        try {
            await invoke('epic_reload_login');
        }
        catch (e) {
            reportError(e);
        }
        finally {
            reloading.current = false;
        }
    };
    return <div className="modal-backdrop"><section className="login-dialog" role="dialog" aria-modal="true" aria-labelledby="login-title">
    <div className="section-head"><h2 id="login-title">{tr("Вход в Epic Games")}</h2><button aria-label={tr("Закрыть вход")} disabled={busy} onClick={onClose}><X size={18}/></button></div>
    <p>{tr("Страница входа Epic Games откроется в окне Unreal Manager. После входа библиотека подключится автоматически.")}</p>
    <label className="remember"><input type="checkbox" checked={remember} disabled={busy} onChange={e => setRemember(e.target.checked)}/>{tr(" Запомнить вход на этом компьютере")}</label>
    <p className="muted">{tr("Пароль и код подтверждения вводятся только на сайте Epic. Сохранённый сеанс защищён Windows.")}</p>
    {busy && <div className="library-loading" role="status"><RefreshCw className="loading-spinner" size={24}/><strong>{tr("Ожидаем вход в Epic Games…")}</strong></div>}
    <EpicAuthError error={coolingDown ? EPIC_THROTTLE_MESSAGE : error}/>
    {coolingDown && remaining > 0 && <p className="muted">{tr(`До следующей попытки в Unreal Manager осталось ${remaining} с.`)}</p>}
    <div className="dialog-actions">
        <button className="primary" onClick={begin} disabled={busy || coolingDown}><LogIn size={17}/>{tr(busy ? 'Выполняется вход…' : 'Войти через Epic Games')}</button>
        {busy && <>
            <button disabled={coolingDown} onClick={reload}>{tr("Перезагрузить окно Epic")}</button>
            <button onClick={cancel}>{tr("Отменить вход")}</button>
        </>}
    </div>
  </section></div>;
}
const coverMemory = new Map<string, string>();
export function FabCover({ item }: {
    item: FabItem;
}) {
    const key = `${item.id}:${item.cover}:${item.coverRevision || 0}`;
    const [src, setSrc] = useState(() => coverMemory.get(key) || '');
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        let active = true;
        setSrc(coverMemory.get(key) || '');
        if (coverMemory.has(key) || !item.cover || !ref.current)
            return;
        const observer = new IntersectionObserver(entries => {
            if (!entries.some(e => e.isIntersecting))
                return;
            observer.disconnect();
            invoke<string>('fab_cover', { id: item.id, revision: item.coverRevision || 0 }).then(value => { coverMemory.set(key, value); if (active)
                setSrc(value); }).catch(() => { });
        }, { rootMargin: '150px' });
        observer.observe(ref.current);
        return () => { active = false; observer.disconnect(); };
    }, [item.id, item.cover, item.coverRevision, key]);
    return <span ref={ref} className="fab-cover">{tr(src ? <img src={src} alt={tr("")} loading="lazy"/> : <PackageOpen size={36} aria-hidden="true"/>)}</span>;
}
export function FabLibrary({ account, onLogin, onDownload, downloadBusy, downloadProgress, refreshSignal, downloaded, onVaultChanged, pluginRequest = 0,pendingProgress={},onResume }: {
    pendingProgress?:Record<string,{id:string;percent:number;phase:string;taskId?:string}>;
    onResume?:(id:string)=>void;
    pluginRequest?: number;
    account: Account;
    onLogin: () => void;
    onDownload: (item: FabItem, install?: boolean, downloadOnly?: boolean) => void;
    downloadBusy: boolean;
    downloadProgress: {
        id: string;
        percent: number;
        phase: string;
    } | null;
    refreshSignal: number;
    onVaultChanged: () => Promise<void>;
    downloaded: {
        id: string;
        assetId?: string;
        title: string;
        kind?: string;
    }[];
}) {
    const [items, setItems] = useState<Item[]>([]);
    const [loading, setLoading] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [error, setError] = useState('');
    const [source, setSource] = useState<LibrarySource>('fab');
    const [query, setQuery] = useState('');
    const [kind, setKind] = useState('All');
    const [topic,setTopic]=useState('');
    useEffect(() => { if (pluginRequest) {
        setKind('Plugin');
        setPage(0);
        setQuery('');
        setVersion('All');
        setCategory('all');
        setTopic('');
    } }, [pluginRequest]);
    const [version, setVersion] = useState('All');
    const [page, setPage] = useState(0);
    const [revision, setRevision] = useState(0);
    const [category, setCategory] = useState<'all' | 'downloaded'>('all');
    const [sort, setSort] = useState<LibrarySort>(() => {
        const value = getPreference('um-library-sort');
        return isLibrarySort(value) ? value : 'title-asc';
    });
    const [pageSize, setPageSize] = useState(() => { try {
        const value = Number(getPreference('um-library-page-size'));
        return [24, 48, 96, 192].includes(value) ? value : 48;
    }
    catch {
        return 48;
    } });
    const [progress, setProgress] = useState<LibraryProgress>({ pages: 0, items: 0 });
    const [cachedAt, setCachedAt] = useState(0);
    const sourceId = useId();
    const sourceButtons = useRef<Partial<Record<LibrarySource, HTMLButtonElement | null>>>({});
    function selectSource(next: LibrarySource) {
        if (next === source) return;
        setSource(next);
        setTopic('');
        setVersion('All');
        setPage(0);
    }
    const lastRequest = useRef<{
        account: string;
        revision: number;
        signal: number;
    } | null>(null);
    useEffect(() => {
        setItems([]);
        setLoaded(false);
        setPage(0);
        setCachedAt(0);
        setTopic('');
    }, [account.signedIn, account.displayName]);
    useEffect(() => {
        let active = true;
        setError('');
        setProgress({ pages: 0, items: 0 });
        if (!account.signedIn) {
            setLoading(false);
            lastRequest.current = null;
            return;
        }
        const previous = lastRequest.current;
        const forced = previous?.account === account.displayName && (previous.revision !== revision || previous.signal !== refreshSignal);
        lastRequest.current = { account: account.displayName || '', revision, signal: refreshSignal };
        setLoading(true);
        (async () => {
            if (!forced) {
                const cache = await invoke<{
                    items: Item[];
                    cachedAt: number;
                    stale: boolean;
                } | null>('fab_cached_library').catch(() => null);
                if (!active)
                    return;
                if (cache) {
                    setItems(cache.items);
                    setLoaded(true);
                    setCachedAt(cache.cachedAt);
                    if (!cache.stale)
                        return;
                }
            }
            const onProgress = new Channel<LibraryProgress>(value => { if (active)
                setProgress(value); });
            const result = await invoke<Library>('fab_library', { onProgress });
            if (active) {
                setItems(result.items.map(item => ({ ...item, coverRevision: Date.now() })));
                setLoaded(true);
                setCachedAt(Math.floor(Date.now() / 1000));
            }
        })().catch(e => { if (active)
            setError(String(e)); }).finally(() => { if (active)
            setLoading(false); });
        return () => { active = false; };
    }, [account.signedIn, account.displayName, revision, refreshSignal]);
    useEffect(() => { setPage(0); }, [query, kind, version, category, topic, pageSize, sort]);
    const packagesByItem = useMemo(() => {
        const titles = new Map<string, number>();
        for (const item of items)
            titles.set(item.title, (titles.get(item.title) || 0) + 1);
        const matches = new Map<string, string[]>();
        for (const item of items) {
            const packageIds = downloaded
                .filter(p => p.assetId === item.id || (!p.assetId && p.title === item.title && titles.get(item.title) === 1))
                .map(p => p.id);
            if (packageIds.length) matches.set(item.id, packageIds);
        }
        return matches;
    }, [items, downloaded]);
    const downloadedIds = useMemo(() => new Set(packagesByItem.keys()), [packagesByItem]);
    const sourceItems = useMemo(() => items.filter(item => !!item.legacyVault === (source === 'marketplace')), [items, source]);
    const downloadedCount = sourceItems.filter(item => downloadedIds.has(item.id)).length;
    const versions = useMemo(() => [...new Set(sourceItems.flatMap(i => i.engineVersions.map(engineVersion)))]
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true })), [sourceItems]);
    const locale = getLocale();
    const topics = useMemo(() => libraryTopics(sourceItems).sort((a, b) =>
        tr(a.label).localeCompare(tr(b.label), locale)), [sourceItems, locale]);
    const effectiveItems = useMemo(() => sourceItems.map(item => {
        // Only exact catalogue identities can supply a positive local correction.
        // Mixed version kinds leave the catalogue unchanged; prepare resolves each version.
        const kinds = new Set(downloaded.filter(pkg => pkg.assetId === item.id && ['Asset', 'Project', 'Plugin'].includes(pkg.kind || '')).map(pkg => pkg.kind));
        const localKind = kinds.size === 1 ? [...kinds][0] : undefined;
        return item.kind === 'Asset' && localKind && localKind !== 'Asset' ? {...item, kind: localKind} : item;
    }), [sourceItems, downloaded]);
    const filtered = useMemo(() => effectiveItems.filter(i =>
        (category === 'all' || downloadedIds.has(i.id))
        && (!topic || i.categories.some(c => categoryKey(c) === topic))
        && (kind === 'All' || i.kind === kind)
        && (version === 'All' || i.engineVersions.some(value => engineVersion(value) === version))
        && `${i.title} ${i.categories.join(' ')}`.toLowerCase().includes(query.toLowerCase())
    ), [effectiveItems, query, kind, version, category, topic, downloadedIds]);
    const sorted = useMemo(() => sortLibraryItems(filtered, sort, locale, downloadedIds,
        kind => tr(kind === 'Asset' ? 'Ассеты' : kind === 'Plugin' ? 'Плагины' : kind === 'Project' ? 'Проекты' : kind)), [filtered, sort, locale, downloadedIds]);
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const currentPage = Math.min(page, pages - 1);
    if (!account.signedIn)
        return <div className="content"><div className="library-empty"><PackageOpen size={44}/><h2>{tr("Ваша библиотека Epic")}</h2><p>{tr("Войдите в Epic Games, чтобы увидеть приобретённые материалы.")}</p><button className="primary" onClick={onLogin}>{tr("Войти в Epic")}</button></div></div>;
    const waiting = progress.phase === 'waiting';
    const checkingTypes = progress.phase === 'types';
    const checkingLegacy = progress.phase === 'legacy';
    const progressTitle = waiting ? 'Ожидаем предыдущую синхронизацию…'
        : checkingTypes ? 'Уточняем типы материалов…'
        : checkingLegacy ? 'Проверяем UE Marketplace…'
        : loaded ? 'Обновляем список в фоне…' : 'Загружаем библиотеку…';
    const done = progress.done ?? 0;
    const total = progress.total ?? 0;
    const progressDetails = waiting ? '\u00a0'
        : checkingTypes ? `Проверено типов: ${done} / ${total}`
        : checkingLegacy ? (total ? `Проверено материалов UE Marketplace: ${done} / ${total}` : '\u00a0')
        : progress.pages ? `Получено материалов: ${progress.items} · Страниц: ${progress.pages}`
        : 'Проверяем локальный список и подключение…';
    return <div className="content library-content">
    <div className="tabs library-source-tabs" role="tablist" aria-label={tr('Источники библиотеки')}>
        {librarySources.map(({id, label}) => <button key={id} type="button" role="tab"
            ref={button => { sourceButtons.current[id] = button; }}
            id={`${sourceId}-${id}`} aria-controls={`${sourceId}-panel`}
            aria-selected={source === id} tabIndex={source === id ? 0 : -1}
            className={source === id ? 'selected' : ''} onClick={() => selectSource(id)}
            onKeyDown={event => {
                let next: LibrarySource;
                switch (event.key) {
                    case 'ArrowRight': case 'ArrowLeft': next = id === 'fab' ? 'marketplace' : 'fab'; break;
                    case 'Home': next = 'fab'; break;
                    case 'End': next = 'marketplace'; break;
                    default: return;
                }
                event.preventDefault();
                selectSource(next);
                sourceButtons.current[next]?.focus();
            }}>{label}</button>)}
    </div>
    <div className="library-source-panel" id={`${sourceId}-panel`} role="tabpanel" aria-labelledby={`${sourceId}-${source}`}>
    <div className="library-summary"><div><span className="muted">{tr(sourceItems.length)}{tr(" материалов")}{tr(cachedAt ? ` · Синхронизация: ${new Date(cachedAt * 1000).toLocaleString(getLocale())}` : '')}</span></div><PageActions><button disabled={loading} onClick={() => setRevision(r => r + 1)}><RefreshCw size={17}/>{tr(loading ? 'Синхронизация…' : 'Обновить библиотеку')}</button></PageActions></div>
    <label className="downloaded-filter"><input type="checkbox" checked={category === 'downloaded'} onChange={e => setCategory(e.target.checked ? 'downloaded' : 'all')}/>{tr("Показать только скачанное ")}<span>{tr("(")}{tr(downloadedCount)}{tr(")")}</span></label>
    {loading && <div className="library-loading" role="status" style={{minHeight: 128}}>
        <RefreshCw className="loading-spinner" size={24}/>
        <div style={{flex: 1, minWidth: 0}}>
            <strong>{tr(progressTitle)}</strong>
            <p>{tr(progressDetails)}</p>
            <progress aria-hidden={waiting} aria-label={tr(progressTitle)} max={Math.max(1, total)}
                value={(checkingTypes || checkingLegacy) && total ? Math.min(done, total) : undefined}
                style={{display: 'block', visibility: waiting ? 'hidden' : undefined, width: '100%', height: 8, marginTop: 8}}/>
            <small style={{minHeight: '1.5em'}} aria-hidden={!checkingTypes || !progress.unresolved}>
                {checkingTypes && !!progress.unresolved ? tr(`Не удалось уточнить: ${progress.unresolved}`) : '\u00a0'}
            </small>
        </div>
    </div>}
    <div className="library-filters"><SearchField label={tr("Поиск в библиотеке")} placeholder={tr("Название или категория")} value={query} onChange={setQuery}/><select aria-label={tr("Тип материала")} value={kind} onChange={e => setKind(e.target.value)}><option value="All">{tr("Все типы")}</option><option value="Asset">{tr("Ассеты")}</option><option value="Plugin">{tr("Плагины")}</option><option value="Project">{tr("Проекты")}</option></select><select aria-label={tr("Тематика")} value={topic} onChange={e=>setTopic(e.target.value)}><option value="">{tr("Все тематики")}</option>{topics.map(t=><option key={t.key} value={t.key}>{tr(t.label)}</option>)}</select><select aria-label={tr("Версия Unreal Engine")} value={version} onChange={e => setVersion(e.target.value)}><option value="All">{tr("Все версии UE")}</option>{tr(versions.map(v => <option key={v}>{tr(v)}</option>))}</select><select aria-label={tr("Сортировка библиотеки")} value={sort} onChange={e => { if (isLibrarySort(e.target.value)) { setSort(e.target.value); setPreference('um-library-sort', e.target.value); } }}>
        <option value="title-asc">{tr("Название: А–Я")}</option><option value="title-desc">{tr("Название: Я–А")}</option><option value="kind">{tr("Тип материала")}</option><option value="engine-desc">{tr("Версия UE: сначала новые")}</option><option value="engine-asc">{tr("Версия UE: сначала старые")}</option><option value="downloaded">{tr("Сначала скачанные")}</option><option value="not-downloaded">{tr("Сначала нескачанные")}</option>
    </select></div>
    <EpicAuthError error={error}/>
    {tr(!loading && loaded && !filtered.length && <div className="empty">{tr(category === 'downloaded' ? 'В Vault пока нет материалов, соответствующих фильтрам.' : 'Материалы не найдены.')}</div>)}
    <div className="library-items"><div className="fab-grid">{sorted.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(item => {
        const packageIds = packagesByItem.get(item.id);
        return <LibraryTile key={item.id} item={item} onOpen={onDownload} busy={downloadBusy}
            progress={downloadProgress?.id === item.id ? downloadProgress : pendingProgress[item.id] || null}
            resumeId={pendingProgress[item.id]?.taskId} onResume={onResume} downloaded={!!packageIds}
            onVaultChanged={onVaultChanged} packageIds={packageIds} packageId={packageIds?.[0]}/>;
    })}</div></div>
    {tr(loaded && <nav className="pagination library-pagination" aria-label={tr("Навигация библиотеки")}><span>{tr("Найдено: ")}{tr(filtered.length)}{tr(" · Страница ")}{tr(currentPage + 1)}{tr(" из ")}{tr(pages)}</span><div className="pagination-controls"><button disabled={!currentPage} onClick={() => setPage(p => Math.max(0, p - 1))}>{tr("Назад")}</button><button disabled={currentPage >= pages - 1} onClick={() => setPage(p => Math.min(pages - 1, p + 1))}>{tr("Далее")}</button></div><label className="page-size">{tr("На странице")}<select aria-label={tr("Материалов на странице")} value={pageSize} onChange={e => { const n = Number(e.target.value); if ([24, 48, 96, 192].includes(n)) { setPageSize(n); setPreference('um-library-page-size', String(n)); } }}>{tr([24, 48, 96, 192].map(n => <option key={n} value={n}>{tr(n)}</option>))}</select></label></nav>)}
    </div>
  </div>;
}
