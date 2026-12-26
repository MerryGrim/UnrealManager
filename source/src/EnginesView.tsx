import {type EngineTransfer, type EngineProgress, EngineStopButton, transferSize, formatEnginePhase, enginePercentText, engineProgressPercent, engineProgressMetrics} from './EngineTransferCard';
import {EngineResumeTasks} from './EngineResumeTasks';
import {EnginePauseButton} from './EnginePauseButton';
import {EnginePermissionError,parseEnginePermissionError} from './EnginePermissionError';
import {EngineRecoveryProgress} from './EngineRecoveryProgress';
import { tr, getLocale } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Download, FolderOpen, RefreshCw, Rocket, X, Trash2, SlidersHorizontal, ArrowLeft } from 'lucide-react';
import { EngineDelete } from './EngineDelete';
import { EngineTile } from './EngineTile';
import { PageActions } from './PageActions';
import type { EngineInstall } from './lib/backend';
type Installed = {
    path: string;
    build: string;
    version: string;
    updateAvailable: boolean;
};
type Release = {
    channel?: 'stable' | 'preview' | 'unknown';
    appName: string;
    version: string;
    build: string;
    installed: Installed[];
};
type Component = {
    tag: string;
    label: string;
    bytes: number;
    selected: boolean;
};
type Preview = {
    id: string;
    appName: string;
    build: string;
    path: string;
    update: boolean;
    verify?: boolean;
    components: Component[];
    bytes: number;
    downloadBytes: number;
    changed: number;
    added: number;
    removed: number;
    requiredBytes: number;
    freeBytes: number;
    conflicts: string[];
};
type Progress = EngineProgress & {networkBytes:number;bytesPerSecond?:number};
type EngineJob = { preview: Preview; choice: Release; isUpdate: boolean; isModify: boolean; resuming: boolean; progress: Progress };
type HiddenPlan = Pick<EngineJob, 'preview' | 'choice' | 'isUpdate' | 'isModify'>;
const samePath = (a:string,b:string) => {
    const normalize = (s:string) => s.replaceAll('\\','/').replace(/\/+$/, '').toLowerCase();
    return normalize(a) === normalize(b);
};
const preparePhase = 'Определяем размер загрузки';
function EngineActivity({progress, action, onOpen, disabled}:{
    progress?:EngineProgress; action:string; onOpen:()=>void; disabled?:boolean;
}) {
    const percent = progress && engineProgressPercent(progress);
    const phase = !progress ? tr('Требуется подтверждение') : progress.paused ? tr('На паузе') :
        progress.phase === preparePhase && action === 'Показать ход проверки' ? tr('Подготовка проверки') : formatEnginePhase(progress.phase);
    return <button type="button" className="engine-tile-progress" disabled={disabled} aria-label={tr(action)} onClick={onOpen}>
        <span className="engine-activity-heading">
            <span>{phase}{progress && percent !== undefined && ` · ${enginePercentText(progress)}`}</span>
            <strong>{tr(action)} ›</strong>
        </span>
        {progress && <progress aria-label={phase} aria-valuetext={enginePercentText(progress)} max={100} value={percent}/>}
        {!!progress?.filesTotal && <span className="engine-activity-file">
            <span>{(progress.filesDone||0).toLocaleString(getLocale())} / {progress.filesTotal.toLocaleString(getLocale())}</span>
            {progress.currentFile && <span title={progress.currentFile}>{progress.currentFile}</span>}
        </span>}
    </button>;
}
const size = (n: number) => `${(n / 1073741824).toLocaleString(getLocale(), { maximumFractionDigits: 1 })} ГБ`;
export function engineReleaseChannel(release: { appName: string; build: string; channel?: 'stable' | 'preview' | 'unknown' }): 'stable' | 'preview' | 'unknown' {
    // Older catalogues can omit channel evidence. Keep their explicit build
    // markers consistent with the native classifier; a numeric version alone
    // does not establish either a preview or a production release.
    const words = (release.appName + ' ' + release.build).toLowerCase().split(/[^a-z]+/);
    const markers = ['preview', 'prerelease', 'alpha', 'beta', 'rc', 'earlyaccess', 'ea', 'nightly', 'experimental'];
    const preview = words.some(word => markers.includes(word)) || words.some((word, index) =>
        word === 'early' && words[index + 1] === 'access' || word === 'pre' && words[index + 1] === 'release' || word === 'release' && words[index + 1] === 'candidate');
    if (release.channel === 'preview' || preview) return 'preview';
    return release.channel === 'stable' ? 'stable' : 'unknown';
}
export function isPreviewRelease(release: { appName: string; build: string; channel?: 'stable' | 'preview' | 'unknown' }): boolean {
    return engineReleaseChannel(release) === 'preview';
}
const compareVersions = (a: string, b: string) => b.localeCompare(a, 'en', { numeric: true });
export function EnginesView({ engines, onRefresh, onProgress, onQueueChange, active = true }: {
    active?: boolean;
    onQueueChange?: (waiting: EngineTransfer[]) => void;
    engines: EngineInstall[];
    onRefresh: () => Promise<void>;
    onProgress: (progress: EngineTransfer | null) => void;
}) {
    const [selectedChannel, setChannel] = useState<'stable' | 'preview' | 'unknown' | null>(null);
    const [deletion, setDeletion] = useState<string | null>(null);
    const [pending, setPending] = useState<{
        path: string;
        build: string;
    }[]>([]);
    const [releases, setReleases] = useState<Release[]>([]), [checking, setChecking] = useState(false), [error, setError] = useState(''), [tab, setTab] = useState<'installed' | 'available'>('installed');
    const [choice, setChoice] = useState<Release | null>(null), [path, setPath] = useState(''), [preview, setPreview] = useState<Preview | null>(null), [preparing, setBusy] = useState(false), [progress, setProgress] = useState<Progress | null>(null), [result, setResult] = useState(''), [open, setOpen] = useState(false);
    const lock = useRef(false), visible = useRef(false);
    const selectedComponents = useRef<string[] | undefined>(undefined);
    const [isUpdate, setIsUpdate] = useState(false);
    const [isModify, setIsModify] = useState(false);
    const [verifying, setVerifying] = useState(false);
    const [hiddenPlan, setHiddenPlan] = useState<HiddenPlan | null>(null);
    const [resuming,setResuming]=useState(false);
    const [recovering,setRecovering]=useState<string|null>(null);
    const jobs = useRef(new Map<string, EngineJob>());
    const focused = useRef<string | null>(null);
    const [, setJobsRevision] = useState(0);
    const [taskRevision, setTaskRevision] = useState(0);
    const [backgroundNotices, setBackgroundNotices] = useState<Record<string, string>>({});
    const busy = preparing || (focused.current !== null && jobs.current.has(focused.current));
    const transfer = (job: EngineJob): EngineTransfer => ({
        ...job.progress, bytesPerSecond:job.progress.bytesPerSecond || 0, path:job.preview.path, taskId: job.preview.id, title: `Unreal Engine ${job.preview.build.split('-')[0]}`
    });
    const publishJobs = () => {
        setJobsRevision(n => n + 1);
        const ordered = [...jobs.current.values()];
        const current = ordered.find(j => !['В очереди', 'Сохраняем задачу установки'].includes(j.progress.phase)) || ordered[0];
        onProgress(current ? transfer(current) : null);
        onQueueChange?.(ordered.filter(j => j !== current).map(transfer));
    };
    const openJob = (job: EngineJob) => {
        if (lock.current) return;
        if (visible.current && !focused.current && preview) void invoke('engine_discard', {id:preview.id});
        focused.current = job.preview.id;
        setChoice(job.choice); setPath(job.preview.path); setPreview(job.preview);
        setIsUpdate(job.isUpdate); setIsModify(job.isModify); setResuming(job.resuming);
        setVerifying(!!job.preview.verify && !job.isUpdate);
        setProgress(job.progress); setResult(''); setError(''); setRecovering(null);
        visible.current = true; setOpen(true);
    };
    const check = async (refreshLocal = true, background = false) => { setChecking(true); if (!background) setError(''); try {
        if (refreshLocal) await onRefresh();
        setPending(await invoke<{
            path: string;
            build: string;
        }[]>('engine_pending'));
        setReleases(await invoke<Release[]>('engine_catalog', { cachedOnly: false }));
    }
    catch (e) {
        if (!background) setError(String(e));
    }
    finally {
        setChecking(false);
    } };
    useEffect(() => { let cancelled = false; void (async () => { try {
        const cached = await invoke<Release[]>('engine_catalog', { cachedOnly: true });
        if (!cancelled && cached.length)
            setReleases(cached);
    }
    catch { } if (!cancelled)
        await check(false); })(); return () => { cancelled = true; }; }, []);
    const close = () => {
        visible.current = false;
        setOpen(false);
        if (focused.current) {
            // Detach just the dialog. The job keeps its IPC channel, progress
            // and completion notice, even if another engine is opened.
            focused.current = null;
        } else if (!lock.current && preview) {
            if (verifying && choice && !resuming && !result && !error)
                setHiddenPlan({preview, choice, isUpdate, isModify});
            else void invoke('engine_discard', {id:preview.id});
        }
    };
    const restorePlan = () => {
        if (hiddenPlan) {
            focused.current = null;
            setChoice(hiddenPlan.choice); setPreview(hiddenPlan.preview); setPath(hiddenPlan.preview.path);
            setIsUpdate(hiddenPlan.isUpdate); setIsModify(hiddenPlan.isModify);
            setVerifying(!!hiddenPlan.preview.verify && !hiddenPlan.isUpdate);
            selectedComponents.current = hiddenPlan.preview.components.filter(c => c.selected).map(c => c.tag);
            setResuming(false); setProgress(null); setError(''); setResult(''); setRecovering(null);
            setHiddenPlan(null);
        }
        visible.current = true;
        setOpen(true);
    };
    const discardHidden = () => {
        if (hiddenPlan) {
            void invoke('engine_discard', {id:hiddenPlan.preview.id});
            setHiddenPlan(null);
        }
    };
    const select = (release: Release, destination?: string, modify = false, verify = false) => {
        if (lock.current)
            return;
        focused.current = null;
        setResuming(false);
        setRecovering(null);
        selectedComponents.current = undefined;
        setChoice(release);
        setPath(destination || '');
        setIsUpdate(!!destination && !verify);
        setVerifying(verify);
        setIsModify(modify);
        setPreview(null);
        setProgress(null);
        setResult('');
        setError('');
        visible.current = true;
        setOpen(true);
        if (destination)
            void prepare(undefined, release, destination, true, modify, verify);
    };
    const prepare = async (selected?: string[], release = choice, destination = path, update = isUpdate, modify = isModify, verify = verifying) => {
        if (!release || lock.current || !destination.trim())
            return;
        lock.current = true;
        setBusy(true);
        setError('');
        // The native engine has one unconfirmed plan. A newly requested
        // preparation takes that slot, independently of confirmed queue jobs.
        discardHidden();
        setProgress({ phase: preparePhase, done: 0, total: 0, percent: 0, networkBytes: 0 });
        try {
            const prepared = await invoke<Preview>('engine_prepare', { appName: release.appName, path: destination, selected: selected ?? selectedComponents.current ?? null, update, modify });
            selectedComponents.current = prepared.components.filter(c => c.selected).map(c => c.tag);
            setPreview(prepared);
            setPath(prepared.path);
            if (!visible.current) setHiddenPlan({preview:prepared, choice:release, isUpdate:update && !verify, isModify:modify});
            setProgress(null);
        }
        catch (e) {
            setPreview(null);
            setError(String(e));
            setProgress(null);
        }
        finally {
            setBusy(false);
            lock.current = false;
        }
    };
    const install = async () => {
        if (!preview || !choice || lock.current || jobs.current.has(preview.id)) return;
        const job: EngineJob = {preview, choice, isUpdate, isModify, resuming, progress:{
            phase:'Сохраняем задачу установки', done:0, total:0, percent:0, networkBytes:0
        }};
        focused.current = preview.id;
        jobs.current.set(preview.id, job);
        setError(''); setProgress(job.progress); publishJobs();
        let sampleTime=performance.now(), sampleBytes=0, sampleProcessed=0, samplePhase='', processingSpeed=0, speed=0; const channel = new Channel<Progress>(); channel.onmessage = p => {
        const now=performance.now();
        if(p.phase!==samplePhase){sampleTime=now;sampleBytes=p.networkBytes;sampleProcessed=p.processedBytes||0;samplePhase=p.phase;speed=0;processingSpeed=0;}
        if(now-sampleTime>=500){speed=Math.max(0,p.networkBytes-sampleBytes)*1000/(now-sampleTime);processingSpeed=Math.max(0,(p.processedBytes||0)-sampleProcessed)*1000/(now-sampleTime);sampleTime=now;sampleBytes=p.networkBytes;sampleProcessed=p.processedBytes||0;}
        if(p.phase!=='Скачиваем движок'||p.paused)speed=0;if(p.paused)processingSpeed=0;
        const current={...p,bytesPerSecond:speed,processingBytesPerSecond:processingSpeed};job.progress = current;
        if (focused.current === preview.id) setProgress(current);
        publishJobs();
    }; try {
        const message = await invoke<string>('engine_install', { id: preview.id, onProgress: channel });
        if (focused.current === preview.id && visible.current) setResult(message);
        else setBackgroundNotices(old => ({ ...old, [preview.path]: message }));
        await onRefresh();
        await check(false, true);
    }
    catch (e) {
        if (focused.current !== preview.id) {
            setBackgroundNotices(old => ({...old, [preview.path]: String(e)}));
            return;
        }
        setError(String(e));
        // Permission failures occur before heavy work. Clear a finished wait,
        // without canceling or discarding the native saved task.
        setProgress(current=>{
            const waiting=current&&['Проверяем права доступа','Ожидаем разрешения Windows'].includes(current.phase);
            const freshPermissionFailure=!isUpdate&&!resuming&&parseEnginePermissionError(String(e));
            return waiting||freshPermissionFailure?null:current;
        });
    }
    finally {
        jobs.current.delete(preview.id);
        setTaskRevision(n => n + 1);
        publishJobs();
    } };
    const resume=async(id:string,legacyPath?:string)=>{if(lock.current || jobs.current.has(id))return;focused.current=null;lock.current=true;setBusy(true);setError('');setRecovering(null);setProgress(null);try{
        discardHidden(); setVerifying(false);
        const info=await invoke<Preview>(legacyPath?'engine_resume_legacy_prepare':'engine_resume_prepare',legacyPath?{path:legacyPath}:{id});
        selectedComponents.current=undefined;setChoice({appName:info.appName,build:info.build,version:info.appName.replace('UE_',''),installed:[]});setPath(info.path);setIsUpdate(info.update);setIsModify(false);setResuming(true);setPreview(info);setProgress(null);setResult('');visible.current=true;setOpen(true);
    }catch(e){setError(String(e));}finally{setBusy(false);lock.current=false;}};
    const recover=async(destination:string)=>{
        if(lock.current || jobs.current.size)return;
        focused.current=null;lock.current=true;setBusy(true);setError('');setResult('');setRecovering(destination);
        setChoice(null);setOpen(false);visible.current=false;
        const initial:Progress={phase:'Восстанавливаем исходные файлы',done:0,total:0,percent:0,networkBytes:0,canPause:false};
        setProgress(initial);onProgress({...initial,title:tr('Восстанавливаем исходные файлы'),bytesPerSecond:0});
        const channel=new Channel<Progress>();
        channel.onmessage=value=>{const current={...value,networkBytes:0,bytesPerSecond:0,canPause:false};setProgress(current);onProgress({...current,title:tr('Восстанавливаем исходные файлы')});};
        try{await invoke('engine_recover',{path:destination,onProgress:channel});setResult('Изменения отменены');await onRefresh();await check(false);}
        catch(error){setError(String(error));}
        finally{setBusy(false);lock.current=false;onProgress(null);}
    };
    const showTask = useRef((id: string) => {});
    showTask.current = id => {
        const job = jobs.current.get(id);
        if (job) openJob(job); else void resume(id);
    };
    useEffect(()=>{const handler=(event:Event)=>showTask.current((event as CustomEvent<string>).detail);window.addEventListener('um-resume-engine',handler);return()=>window.removeEventListener('um-resume-engine',handler);},[]);
    const browse = async () => { try {
        const folder = await invoke<string | null>('choose_project_location', { folder: true });
        if (folder && choice) {
            setPath(await invoke<string>('engine_resolve_location', { path: folder, appName: choice.appName }));
            setPreview(null);
        }
    }
    catch (e) {
        setError(String(e));
    } };
    const addExisting = async () => {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setError('');
        try {
            const folder = await invoke<string | null>('choose_project_location', { folder: true });
            if (!folder) return;
            await invoke('engine_adopt_location', { path: folder });
            await onRefresh();
            setTab('installed');
            setReleases(await invoke<Release[]>('engine_catalog', { cachedOnly: true }));
        } catch (e) { setError(String(e)); }
        finally { lock.current = false; setBusy(false); }
    };
    const launch = async (p: string) => { try {
        await invoke('engine_launch', { path: p });
    }
    catch (e) {
        setError(String(e));
    } };
    const available = [...releases].sort((a, b) => compareVersions(a.build, b.build)).filter((r, i, all) => all.findIndex(x => x.appName === r.appName) === i);
    const channel = selectedChannel ?? (available.some(r => engineReleaseChannel(r) === 'stable') ? 'stable' : available.some(r => engineReleaseChannel(r) === 'preview') ? 'preview' : available.length ? 'unknown' : 'stable');
    const visibleReleases = available.filter(r => engineReleaseChannel(r) === channel);
    const installationStep = !!progress && progress.phase !== preparePhase;
    const preparingPlan = !open && preparing && progress?.phase === preparePhase;
    const planPath = preparingPlan ? path : hiddenPlan?.preview.path;
    const isVerification = verifying || (!!preview?.verify && !isUpdate);
    const planControl = planPath && <div className="engine-pending-plan">
        <EngineActivity progress={preparingPlan && progress ? progress : undefined}
            action={preparingPlan ? verifying ? 'Показать ход проверки' : 'Показать ход операции' : 'Продолжить настройку'}
            disabled={!preparingPlan && preparing} onOpen={restorePlan}/>
        {hiddenPlan && <button className="icon" aria-label={tr('Отмена')} title={tr('Отмена')} onClick={discardHidden}><X size={16}/></button>}
    </div>;
    const componentStep = !!preview && !result && !installationStep && (!isUpdate || isModify);
    const canReturnToLocation = !!preview && !busy && !resuming && !isUpdate && !installationStep && !result;
    const backToLocation = () => {
        if (!canReturnToLocation || lock.current || !preview) return;
        selectedComponents.current = preview.components.filter(c => c.selected).map(c => c.tag);
        setPreview(null);
        setProgress(null);
        setError('');
    };
    const local = engines.map(e => ({ e, release: releases.find(r => r.installed.some(i => i.path.toLowerCase() === e.path.toLowerCase())) }));
    return <div className="content engine-content"><div className="toolbar"><div className="tabs"><button className={tab === 'installed' ? 'selected' : ''} onClick={() => setTab('installed')}>{tr("Установленные")}</button><button className={tab === 'available' ? 'selected' : ''} onClick={() => setTab('available')}>{tr("Доступные")}</button></div><PageActions><button disabled={checking || preparing} onClick={() => void addExisting()}><FolderOpen size={17}/>{tr("Добавить установленный")}</button><button disabled={checking || preparing} onClick={() => void check()}><RefreshCw size={17} className={checking ? 'spin' : ''}/>{tr(checking ? 'Проверяем…' : 'Проверить обновления')}</button><button className="primary" onClick={() => setTab('available')}><Download size={17}/>{tr("Установить движок")}</button></PageActions></div>
 {!preparing&&<EngineResumeTasks busy={preparing} blockedPaths={[...jobs.current.values()].map(j=>j.preview.path)} destructiveBusy={jobs.current.size>0} legacy={pending} onResume={(id,path)=>void resume(id,path)} refreshKey={taskRevision + result} onRecover={destination=>void recover(destination)}/>}
 {recovering&&<EngineRecoveryProgress path={recovering} progress={progress} busy={busy} result={result} error={error} onClose={()=>{setRecovering(null);setProgress(null);setResult('');setError('');}}/>}
 {planPath && (tab !== 'installed' || !local.some(({e}) => samePath(e.path,planPath))) &&
    <div className="engine-plan-banner"><b>{planPath}</b>{planControl}</div>}
 {tr(error && !open && !recovering && <EnginePermissionError error={error}/>)} {[...jobs.current.values()].filter(job => tab !== 'installed' || !job.preview.verify || job.isUpdate ||
      !local.some(({e}) => samePath(e.path,job.preview.path))).map(job => <button key={job.preview.id} className="engine-operation" disabled={preparing} onClick={() => openJob(job)}><RefreshCw size={17}/>{`Unreal Engine ${job.preview.build.split('-')[0]}`} · {tr(job.progress.paused ? 'На паузе' : formatEnginePhase(job.progress.phase))}</button>)}
 {Object.entries(backgroundNotices).map(([destination, message]) => <div className="engine-result-notice" role="status" key={destination}><b>{destination}</b> · {tr(message)} <button className="icon" aria-label={tr("Закрыть")} onClick={() => setBackgroundNotices(old => {const next = {...old}; delete next[destination]; return next;})}><X size={16}/></button></div>)}
 {tr(tab === 'installed' ? <div className="grid" onContextMenu={event => event.preventDefault()}>{tr(local.map(({ e, release }) => { const installed = release?.installed.find(i => i.path.toLowerCase() === e.path.toLowerCase()); const job = [...jobs.current.values()].find(j => samePath(j.preview.path,e.path));
    const draft = !!planPath && samePath(planPath,e.path);
    const rowBusy = preparing || !!job || draft; return <div className="card engine" key={e.path} tabIndex={0} aria-label={tr(`Unreal Engine ${installed?.version || e.version}`)}><div className="ue-logo">{tr("UE")}</div><div><span className="eyebrow">{tr("UNREAL ENGINE")}</span><div className="engine-version-heading"><h3>{tr(installed?.version || e.version)}</h3>{tr(installed?.updateAvailable && <span className="engine-update-badge">{tr("Доступна ")}{tr(release?.build.split('-')[0])}</span>)}</div><p>{e.path}</p><small>{tr("Установлена")}</small></div><div className="card-actions"><button disabled={rowBusy} className="primary" onClick={() => void launch(e.path)}><Rocket size={16}/>{tr("Запустить")}</button><button className="engine-icon-action" title={tr("Проверить файлы")} aria-label={tr("Проверить файлы")} disabled={rowBusy} onClick={() => { if (release) select(release, e.path, false, true); else setError(tr("Войдите в Epic и проверьте список доступных движков.")); }}><RefreshCw size={19}/></button><button className="engine-icon-action" title={tr("Изменить")} aria-label={tr("Изменить")} disabled={rowBusy} onClick={() => { if (release) select(release, e.path, true); else setError(tr("Войдите в Epic и проверьте список доступных движков.")); }}><SlidersHorizontal size={19}/></button><button disabled={preparing || jobs.current.size > 0} className="danger-text engine-icon-action" title={tr("Удалить навсегда")} aria-label={tr("Удалить навсегда")} onClick={() => setDeletion(e.path)}><Trash2 size={19}/></button>{tr(release && installed?.updateAvailable && <button disabled={rowBusy} onClick={() => select(release, e.path)}><Download size={17}/>{tr("Обновить")}</button>)}</div>
    {draft && planControl}
    {job && <EngineActivity progress={job.progress} onOpen={() => openJob(job)} disabled={preparing}
        action={job.preview.verify && !job.isUpdate || job.progress.phase === 'Проверяем установленные файлы' ? 'Показать ход проверки' : 'Показать ход операции'}/>}
    </div>; }))}</div> : <div className="engine-catalogue"><div className="tabs engine-channel-tabs" role="group" aria-label={tr("Канал выпусков движка")}><button className={channel === 'stable' ? 'selected' : ''} aria-pressed={channel === 'stable'} onClick={() => setChannel('stable')}>{tr("Основные релизы")}</button><button className={channel === 'preview' ? 'selected' : ''} aria-pressed={channel === 'preview'} onClick={() => setChannel('preview')}>{tr("Превью-версии")}</button><button className={channel === 'unknown' ? 'selected' : ''} aria-pressed={channel === 'unknown'} onClick={() => setChannel('unknown')}>{tr("Канал не подтверждён")}</button></div><div className="fab-grid engine-available-grid">{tr(visibleReleases.map(r => <EngineTile key={r.appName} version={r.build.split('-')[0]} unverified={engineReleaseChannel(r) === 'unknown'} installed={r.installed.length > 0} busy={preparing || [...jobs.current.values()].some(j=>j.choice.appName === r.appName)} active={active && tab === 'available'} onInstall={() => select(r)}/>))}</div>{!visibleReleases.length && !!releases.length && <p className="empty">{tr(channel === 'preview' ? 'Превью-версии сейчас недоступны.' : channel === 'stable' ? 'Основные релизы сейчас недоступны.' : 'Выпусков с неподтверждённым каналом сейчас нет.')}</p>}</div>)}
 {tr(deletion && <EngineDelete path={deletion} onClose={() => setDeletion(null)} onDeleted={async () => { await onRefresh(); setPending(await invoke<{
        path: string;
        build: string;
    }[]>('engine_pending')); setReleases(await invoke<Release[]>('engine_catalog', { cachedOnly: true })); }}/>)}
 {tr(tab === 'available' && !releases.length && !checking && <p className="empty">{tr("Войдите в Epic и проверьте список доступных движков.")}</p>)}
 {tr(open && choice && active && createPortal(<div className="modal-backdrop engine-modal-backdrop"><section className={`modal engine-wizard${componentStep ? ' engine-component-step'+(parseEnginePermissionError(error)?' engine-permission-step':'') : installationStep && !result ? ' engine-progress-step' : ''}`} role="dialog" aria-modal="false" aria-label={tr(isModify ? 'Компоненты Unreal Engine' : isVerification ? 'Проверка Unreal Engine' : isUpdate ? 'Обновление Unreal Engine' : 'Установка Unreal Engine')}>
  <div className="modal-head"><div><span className="eyebrow">{tr("UNREAL ENGINE")}</span><h2>{tr(isModify ? 'Изменить компоненты' : isVerification ? 'Проверка и доустановка' : isUpdate ? 'Обновление' : 'Установка')} {tr(isModify ? (choice.installed.find(i => i.path.toLowerCase() === path.toLowerCase())?.version || choice.version) : choice.build.split('-')[0])}</h2></div><button className="icon" title={tr(busy ? 'Скрыть окно' : 'Закрыть')} onClick={close} aria-label={tr("Закрыть")}><X size={20}/></button></div>
  {tr(!isUpdate && <div className="wizard-steps">{preview && !resuming && !installationStep && !result ? <button type="button" className="wizard-step-back" disabled={!canReturnToLocation} onClick={backToLocation}>{tr("1. Расположение")}</button> : <span className={!preview ? 'active' : ''}>{tr("1. Расположение")}</span>}<span className={preview && !installationStep ? 'active' : ''}>{tr("2. Компоненты")}</span><span className={installationStep ? 'active' : ''}>{isVerification ? <>3. {tr('Проверка файлов')}</> : tr('3. Установка')}</span></div>)}
  {tr(!isUpdate && !preview && !result && <><label>{tr("Папка движка")}</label><div className="engine-path"><input value={path} placeholder={tr("Папка движка")} disabled={busy} onChange={e => setPath(e.target.value)}/><button disabled={busy} onClick={() => void browse()}><FolderOpen size={17}/>{tr("Выбрать")}</button></div><p className="muted">{tr("Выберите папку для новой установки или папку уже установленного движка той же ветки.")}</p><div className="wizard-footer"><button disabled={busy || !path.trim()} className="primary" onClick={() => void prepare()}>{tr("Далее")}</button></div></>)}
  {tr(isUpdate && !preview && !busy && !result && error && <button onClick={() => void prepare()}>{tr("Повторить проверку")}</button>)}
  {tr(preview && (!isUpdate || isModify) && <p className="project-delete-path">{preview.path}</p>)}
  {tr(preview && !result && <>
   {preview.verify && !installationStep && <p className="muted" role="status">{tr("Найдена установленная версия. Проверим файлы и доустановим недостающие компоненты. Локальные изменения будут показаны отдельно.")}</p>}
   {tr(!installationStep && (isUpdate && !isModify ? <div className="engine-update-size"><span>{tr("Размер загрузки")}</span><strong>{tr(size(preview.downloadBytes))}</strong><small>{tr("Установка обновится автоматически в своей папке.")}</small></div> : <><div className="engine-components"><label className="downloaded-filter"><input type="checkbox" checked disabled/>{tr("Основные файлы движка")}</label>{tr(preview.components.map(c => <label className="downloaded-filter" key={c.tag}><input type="checkbox" checked={c.selected} disabled={busy||resuming} onChange={e => void prepare(preview.components.filter(x => x.tag === c.tag ? e.target.checked : x.selected).map(x => x.tag))}/>{tr(c.label)}<small>{tr(size(c.bytes))}</small></label>))}</div><div className="update-summary">{isModify && <span>{tr(`Файлов к удалению: ${preview.removed}`)}</span>}<span>{tr("Скачать: до ")}{tr(size(preview.downloadBytes))}</span><span>{tr("Свободно: ")}{tr(size(preview.freeBytes))}</span></div></>))}
   {tr(preview.conflicts.length > 0 && <p className="error-text" role="alert">{tr("Обнаружены локальные изменения. Обновление остановлено.")}</p>)}
   {tr(!resuming && preview.requiredBytes > preview.freeBytes && <p role="alert" className="error-text">{tr("Недостаточно места. Требуется до ")}{tr(size(preview.requiredBytes))}{tr(".")}</p>)}
   {tr(!busy && <div className="wizard-footer">{tr(canReturnToLocation && <button onClick={backToLocation}><ArrowLeft size={17}/>{tr("Назад")}</button>)}<button className="primary" disabled={!!preview.conflicts.length || !resuming && preview.requiredBytes > preview.freeBytes} onClick={() => void install()}><Download size={17}/>{tr(resuming?'Продолжить установку':isModify ? 'Применить' : isVerification ? 'Проверить и доустановить' : isUpdate ? 'Обновить' : 'Скачать и установить')}</button></div>)}
  </>)}
  {busy && progress && <small className="muted engine-hide-hint">{tr('Окно можно закрыть. Ход операции останется на вкладке «Движки».')}</small>}
  {tr(progress && <div className="engine-operation" role="status"><span><RefreshCw className={busy && !progress.paused ? 'spin' : ''} size={17}/>{tr(progress.paused?'На паузе':verifying && progress.phase === preparePhase ? 'Подготовка проверки' : formatEnginePhase(progress.phase))}{engineProgressPercent(progress)!==undefined ? ` · ${enginePercentText(progress)}` : ''}</span><progress aria-label={tr("Прогресс загрузки")} aria-valuetext={enginePercentText(progress)} max={100} value={engineProgressPercent(progress)}/><div className="engine-progress-metrics">{progress.phase === 'Скачиваем движок' && <span>{tr("Скорость сети")}: {transferSize(progress.bytesPerSecond || 0)}{tr("/с")} · {tr("Получено по сети")}: {transferSize(progress.networkBytes)}</span>}{engineProgressMetrics(progress).map(row=><span key={row.label} className={row.currentFile?"engine-current-file":row.fileWork?"engine-file-work":undefined} title={row.currentFile?row.value:row.fileWork?progress.currentFile||undefined:undefined}>{tr(row.label)}{row.value?`: ${row.value}`:""}{row.fileProgress&&<progress className="engine-file-meter" aria-label={tr("Прогресс текущего файла")} aria-valuetext={row.fileProgress.text} max={100} value={row.fileProgress.value}/>}</span>)}</div><div className="engine-operation-actions"><EnginePauseButton key={preview?.id} id={preview?.id} paused={progress.paused} canPause={busy&&progress.canPause}/>{busy && preview && progress.canStop && <EngineStopButton key={preview.id} id={preview.id} checking={progress.phase === 'Проверяем установленные файлы'}/>}</div></div>)}
  {tr(result && <><p role="status" style={{whiteSpace:'pre-line'}}>{result.split('\n').map(line=>tr(line)).join('\n')}</p><button className="primary" onClick={close}>{tr("Готово")}</button></>)}{tr(error && <EnginePermissionError error={error}/>)}
 </section></div>, document.querySelector('.workspace-main') || document.body))}

 </div>;
}

