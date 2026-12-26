import { tr, getLocale } from './i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { RefreshCw, Download, CheckCircle2, AlertCircle, PackageOpen, X } from 'lucide-react';
import { PageActions } from './PageActions';
import { FabCover, type FabItem } from './EpicLibrary';
import { queueUpdateTransfer, transferKey, type VaultPackage, type UpdateTransfer } from './Vault';
import type { VaultQueueItem } from './VaultQueue';
import type { EngineInstall } from './lib/backend';
import { getPreference, setPreference } from './preferences';
import { supportsVersion, updateTargets, type UpdateTarget } from './lib/updateChoices';
import { engineVersion } from './lib/materialVersions';

type Check = {
    currentId: string;
    latestId: string;
    changed: number;
    added: number;
    downloadBytes: number;
    status: 'current' | 'available' | 'downloaded';
};
type RowResult = { check?: Check; error?: string; choice: string };
type InstalledPlugin = { engine: string; vaultIds: string[] };
const size = (n: number) => n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} ГБ` : `${(n / 1048576).toFixed(1)} МБ`;
const dismissedKey='unreal-manager.dismissed-updates.v1';
function readDismissed(): Record<string,string> {
    try {
        const value:unknown=JSON.parse(getPreference(dismissedKey)||'{}');
        return value && typeof value==='object' && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).filter(([,id])=>typeof id==='string')) : {};
    } catch { return {}; }
}
function selection({key, options}: UpdateTarget, choices: Record<string,string>) {
    return options.choices.find(v => v.key === choices[key]) || options.choices.find(v => v.key === options.defaultKey);
}

const noEngines: EngineInstall[] = [];
export function UpdatesView({ items, account, busy, onDownload, onCount, onProjectUpdate, onInstall, transfers, queueItems=[], engines=noEngines }: {
    transfers: Record<string, UpdateTransfer>;
    queueItems?: VaultQueueItem[];
    items: VaultPackage[];
    engines?: EngineInstall[];
    account: {signedIn: boolean; displayName: string | null};
    busy: boolean;
    onDownload: (item: FabItem, artifact: string, engine: string, currentId: string) => void;
    onCount: (count: number) => void;
    onProjectUpdate: (item?: VaultPackage, newId?: string) => void;
    onInstall?: (item: VaultPackage, destination: 'engine', branch: string) => void;
}) {
    const [library, setLibrary] = useState<FabItem[]>([]), [results, setResults] = useState<Record<string, RowResult>>({});
    const [choices, setChoices] = useState<Record<string, string>>({}), [running, setRunning] = useState(false), [stopping, setStopping] = useState(false);
    const [branches, setBranches] = useState<Record<string, string>>({});
    const [progress, setProgress] = useState(''), [error, setError] = useState(''), [checkedAt, setCheckedAt] = useState(0);
    const [installed, setInstalled] = useState<InstalledPlugin[]>([]);
    const generation = useRef(0), stop = useRef(false), lock = useRef(false);
    useEffect(() => {
        const current = ++generation.current;
        stop.current = true;
        setLibrary([]);
        setResults({});
        setChoices({});
        setBranches({});
        setCheckedAt(0);
        setError('');
        if (account.signedIn)
            invoke<{items: FabItem[]} | null>('fab_cached_library').then(cache => {
                if (current === generation.current && !lock.current) setLibrary(cache?.items || []);
            }).catch(() => {});
        return () => { generation.current++; stop.current = true; };
    }, [account.signedIn, account.displayName]);

    const [dismissed,setDismissed]=useState(readDismissed);
    function dismiss(key:string,newId:string) {
        const next={...dismissed,[key]:newId};
        setDismissed(next);setPreference(dismissedKey,JSON.stringify(next));
    }
    const versions = useMemo(() => new Set(engines.map(e => e.version)), [engines]);
    const targets = useMemo(() => updateTargets(items, library, versions), [items, library, versions]);
    const hasPlugins = targets.some(t => !!t.engine);
    useEffect(() => {
        if (!checkedAt || !hasPlugins) return;
        let alive = true;
        invoke<InstalledPlugin[]>('plugins_installed').then(list => {
            if (alive) setInstalled(list);
        }).catch(() => { if (alive) setInstalled([]); });
        return () => { alive = false; };
    }, [checkedAt, hasPlugins, items, versions]);

    const packages = new Map(items.map(p => [p.id, p]));
    const rows = targets.map(target => {
        const {key, engine, item} = target;
        const selected = selection(target, choices);
        const result = results[key]?.choice === selected?.key ? results[key] : undefined;
        const check = result?.check;
        const entry = selected && (engine || check?.status === 'available') ? queueItems.find(q => q.assetId === item?.id &&
            q.artifactId === selected.artifactId && q.selectedEngine === selected.engine) : undefined;
        const pending = item && selected ? transfers[transferKey(item.id,selected.artifactId,selected.engine)] : undefined;
        const live = entry ? queueUpdateTransfer(entry) : engine || pending?.currentId === target.local.id ? pending : undefined;
        const transfer = live?.state === 'done' && check && live.newId !== check.latestId ? undefined : live;
        // After vault_list refreshes, the new package can itself be the default
        // source. Keep the source of this comparison until the next check.
        const local = packages.get(transfer?.currentId || check?.currentId || entry?.updateId || '') || target.local;
        const newId = transfer?.newId || check?.latestId;
        const cached = newId ? packages.get(newId) : undefined;
        const fresh = engine && cached && (cached.kind !== 'Plugin' || cached.assetId !== item?.id ||
            !supportsVersion(cached,engine)) ? undefined : cached;
        const alreadyInstalled = engine && fresh && installed.some(p => p.engine === engine && p.vaultIds.includes(fresh.id));
        const cachedUpgrade = check?.status === 'current' && target.installedEngine && target.older;
        const from = engine && !supportsVersion(local, engine) ? target.from || local.selectedEngine ||
            engineVersion(local.engines[0]) : cachedUpgrade || undefined;
        const ready = !!fresh && (check?.status !== 'current' || !!from || (transfer?.state === 'done' && local.id !== fresh.id));
        const active = transfer?.state === 'queued' || transfer?.state === 'preparing' || transfer?.state === 'downloading';
        const available = check?.status === 'available' && !ready;
        const hidden = ready && (dismissed[key] === newId || dismissed[local.id] === newId || (from && alreadyInstalled));
        return {...target, local, selected, result, check, transfer, active, from, available, ready, fresh,
            visible: !hidden && (available || ready || (transfer && transfer.state !== 'done'))};
    });
    const groups = new Map<string, typeof rows>();
    for (const row of rows) {
        if (!row.visible) continue;
        const list = groups.get(row.group) || [];
        list.push(row);
        groups.set(row.group, list);
    }
    // Keep new engine builds above historical downloads, including in large Vaults.
    const rank = (list: typeof rows) => list.some(r => r.from && r.installedEngine) ? 0 :
        list.some(r => r.from) ? 1 : list.some(r => r.available) ? 2 : 3;
    const visible = [...groups.values()].sort((a,b) => rank(a) - rank(b));
    const issues = rows.filter(r => r.result?.error || !r.selected || !r.item);
    const available = visible.filter(list => list.some(r => r.available)).length;
    useEffect(() => onCount(available), [available, onCount]);

    const checkUpdates = async () => {
        if (lock.current || !account.signedIn) return;
        lock.current = true;
        stop.current = false;
        setStopping(false);
        setRunning(true);
        setError('');
        setProgress('Обновляем сведения Fab…');
        const current = generation.current;
        try {
            const onProgress = new Channel<{items: number}>(p => {
                if (current === generation.current) setProgress(`Сведения Fab: ${p.items} материалов`);
            });
            const fresh = await invoke<{items: FabItem[]}>('fab_library', { onProgress });
            if (current !== generation.current) return;
            setLibrary(fresh.items);
            const priority = (t: UpdateTarget) => !t.from ? 2 : t.installedEngine ? 0 : 1;
            const tasks = updateTargets(items, fresh.items, versions).filter(t => selection(t, choices))
                .sort((a,b) => priority(a) - priority(b));
            let checked = 0;
            for (const target of tasks) {
                if (stop.current || current !== generation.current) break;
                const {item, local, key} = target;
                const choice = selection(target, choices);
                if (!choice || !item) continue;
                setProgress(`Проверяем ${++checked} из ${tasks.length}: ${local.title} · UE ${choice.engine}`);
                let result: RowResult;
                try {
                    const check = await invoke<Check>('vault_check_update', { id: local.id, assetId: item.id, artifact: choice.artifactId, engineVersion: choice.engine });
                    result = {check, choice: choice.key};
                } catch (e) {
                    result = {error: String(e), choice: choice.key};
                }
                if (current === generation.current) setResults(old => ({...old, [key]: result}));
            }
            if (current === generation.current) setCheckedAt(Date.now());
        } catch (e) {
            if (current === generation.current) setError(String(e));
        } finally {
            lock.current = false;
            setRunning(false);
            setStopping(false);
            setProgress('');
        }
    };

    return <div className="content updates-content">
        <PageActions>
            <button disabled={running || !account.signedIn || !items.length} onClick={() => void checkUpdates()}>
                <RefreshCw size={17} className={running ? 'spin' : ''}/>{tr(running ? 'Проверяем…' : 'Проверить обновления')}
            </button>
        </PageActions>
        <div className="updates-intro">
            <div><h3>{tr('Доступные обновления')}</h3>
                <p>{tr(hasPlugins ? 'Для плагинов можно выбрать версию UE. Установка в новый движок не затронет старую копию.' :
                    'Обновите материал в Vault одним нажатием. Заменить файлы в проекте можно отдельно, после загрузки.')}</p>
            </div>
            <strong>{available}<small>{tr('доступно')}</small></strong>
        </div>
        {!account.signedIn && <p className="error-text">{tr('Для проверки войдите в Epic через меню аккаунта.')}</p>}
        {error && <p role="alert" className="error-text">{tr(error)}</p>}
        {running && <div className="updates-running" role="status"><RefreshCw size={19} className="spin"/><span>{tr(progress)}</span>
            <button disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }}>
                {tr(stopping ? 'Завершаем текущий запрос…' : 'Остановить проверку')}
            </button>
        </div>}
        <p className="muted">{tr(checkedAt ? `Проверка: ${new Date(checkedAt).toLocaleString(getLocale())}` : 'Нажмите «Проверить обновления», чтобы найти новые версии.')}</p>
        <div className="updates-list">{visible.map(list => {
            const group = list[0].group;
            const row = list.find(r => r.key === branches[group]) || list.find(r => r.active) ||
                list.find(r => r.from) || list.find(r => r.available) || list[0];
            const {local, item, selected, check, ready, transfer, active, fresh, engine, from} = row;
            const hint = from ? !row.installedEngine
                ? ready ? `UE ${engine} не установлен. Плагин сохранён в Vault.` : `UE ${engine} не установлен. Плагин можно скачать в Vault.`
                : 'Сборка для другой версии UE устанавливается отдельно. Старая копия сохранится.'
                : ready ? 'Копия готова. Файлы проектов пока не изменены.' : 'Старая копия сохранится.';
            const label = transfer?.state === 'queued' ? 'В очереди' : active ? 'Обновляется' :
                transfer?.state === 'error' ? 'Не удалось обновить' : ready ? 'Обновлено в Vault' :
                from ? 'Для нового движка' : 'Доступно обновление';
            return <article className="update-card" key={group}>
                <div className="update-card-heading">
                    <div className="transfer-art">{item ? <FabCover item={item}/> : <PackageOpen size={26}/>}</div>
                    <div className="update-title">
                        <h3>{local.title}</h3>
                        <p>{tr({Asset:'Ассет', Project:'Проект', Plugin:'Плагин'}[local.kind] || local.kind)} · {from && <>UE {from} → </>}
                            <b>UE {selected?.engine || local.engines.map(engineVersion).join(', ')}</b>
                        </p>
                    </div>
                    <span className={`update-status${from && !ready ? ' available' : ''}`}>
                        {active && transfer?.state !== 'queued' ? <RefreshCw size={16} className="spin"/> :
                            transfer?.state === 'error' ? <AlertCircle size={16}/> : ready && <CheckCircle2 size={16}/>}
                        {tr(label)}
                    </span>
                </div>
                {list.length > 1 && <div className="update-options"><label>{tr('Версия движка')}
                    <select aria-label={tr(`Версия плагина для ${local.title}`)} value={row.key}
                        onChange={e => setBranches({...branches,[group]:e.target.value})}>
                        {list.map(option => <option key={option.key} value={option.key}>
                            UE {option.engine} · {tr(option.active ? 'В очереди' : option.ready ? 'В Vault' :
                                option.from ? 'Для нового движка' : 'Для текущего движка')}
                        </option>)}
                    </select>
                </label></div>}
                {check && !ready && <div className="update-summary">
                    {!from && <><span>{tr('Изменено: ')}<b>{check.changed}</b></span><span>{tr('Добавлено: ')}<b>{check.added}</b></span></>}
                    <span>{tr('Загрузка: ')}<b>{tr('до ')}{tr(size(check.downloadBytes))}</b></span>
                </div>}
                {active && transfer && transfer.state !== 'queued' && <div className="update-transfer" role="status">
                    <progress max={100} value={transfer.percent ?? undefined}/><span>{tr(transfer.phase)}{transfer.percent !== null ? ` · ${transfer.percent}%` : ''}</span>
                </div>}
                {transfer?.state === 'error' && <p className="error-text" role="alert">{tr(transfer.phase)}</p>}
                {!active && <div className="update-footer">
                    <span className="muted">{tr(hint)}</span>
                    {ready && fresh ? <>
                        {from && engine ? row.installedEngine && onInstall &&
                            <button className="primary" disabled={busy || running} onClick={() => onInstall(fresh,'engine',engine)}>
                                <PackageOpen size={17}/>{tr(`Установить в UE ${engine}`)}
                            </button>
                            : <button disabled={busy || running} onClick={() => onProjectUpdate(local, fresh.id)}>
                                <PackageOpen size={17}/>{tr(local.kind === 'Plugin' ? 'Обновить установленный плагин…' : 'Обновить в проекте…')}
                            </button>}
                        <button className="icon" aria-label={tr(`Убрать из списка: ${local.title}`)} title={tr('Убрать из списка')} onClick={() => dismiss(row.key,fresh.id)}><X size={17}/></button>
                    </> : item && selected &&
                        <button className="primary" onClick={() => {
                            setBranches({...branches,[group]:row.key});
                            onDownload(item, selected.artifactId, selected.engine, local.id);
                        }}>
                            <Download size={17}/>{tr(transfer?.state === 'error' ? 'Повторить' : from ? `Скачать для UE ${engine}` : 'Обновить')}
                        </button>}
                </div>}
            </article>;
        })}</div>
        {!visible.length && !running && <div className="downloads-empty">{tr(!items.length ?
            'Сначала скачайте материалы или подключите Epic Vault в настройках.' : checkedAt ? 'Доступных обновлений не найдено.' :
            'Здесь появятся только материалы, для которых найдено обновление.')}</div>}
        {!!checkedAt && issues.length > 0 && <details className="update-check-issues" open={issues.some(r => !!r.from && !r.selected)}>
            <summary>{tr('Не удалось проверить: ')}{issues.length}</summary>
            {issues.map(({local, item, key, engine, options, selected, result}) => <div key={key}>
                <b>{local.title}{engine && ` · UE ${engine}`}</b>
                <p className="muted">{tr(result?.error || (!item ? 'Нет соответствия в библиотеке Fab.' : !options.choices.length ?
                    local.kind === 'Plugin' ? 'Нет подходящей сборки для Windows.' : 'Нет пакета для исходной версии UE.' :
                    engine ? `Выберите сборку для UE ${engine}` : 'Уточните версию для проверки.'))}</p>
                {item && options.choices.length > 0 && <select aria-label={tr(`Версия UE: ${local.title}`)} disabled={running}
                    value={selected?.key || ''} onChange={e => setChoices({...choices,[key]:e.target.value})}>
                    <option value="">{tr('Выберите версию')}</option>
                    {options.choices.map(v => <option key={v.key} value={v.key}>UE {v.engine} · {v.artifactId}</option>)}
                </select>}
            </div>)}
            <p className="muted">{tr('После выбора версии повторите проверку.')}</p>
        </details>}
    </div>;
}
