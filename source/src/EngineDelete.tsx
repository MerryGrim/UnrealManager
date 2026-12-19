import { getLocale, tr } from './i18n';
import {EnginePermissionError} from './EnginePermissionError';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Channel, invoke } from '@tauri-apps/api/core';
import { RefreshCw, FileX2 } from 'lucide-react';
import {type EngineProgress, formatEnginePhase, enginePercentText, engineProgressPercent, engineProgressMetrics, transferSize} from './EngineTransferCard';
type DeleteProgress=EngineProgress & {processedBytes:number;totalBytes:number;filesDone:number;filesTotal:number};
const remainingPrefix = 'UM_DELETE_REMAINING:';
type Remaining = {
    removed: number;
    failed: number;
    problems: {path: string; reason: 'locked' | 'access' | 'other'; detail: string}[];
};
const count = (value: number) => value.toLocaleString(getLocale());

function parseRemaining(error: string): Remaining | null {
    if (!error.startsWith(remainingPrefix) || error.length > 262144) return null;
    try {
        const data: Remaining = JSON.parse(error.slice(remainingPrefix.length));
        if (!data || !Number.isSafeInteger(data.removed) || data.removed < 0 ||
            !Number.isSafeInteger(data.failed) || data.failed < 1 || !Array.isArray(data.problems) ||
            data.problems.length > Math.min(3, data.failed)) return null;
        for (const p of data.problems) {
            if (!p || typeof p.path !== 'string' || !p.path.trim() || p.path.length > 32768 ||
                !['locked', 'access', 'other'].includes(p.reason) ||
                typeof p.detail !== 'string' || p.detail.length > 16384 ||
                p.path.includes(remainingPrefix) || p.detail.includes(remainingPrefix)) return null;
        }
        return data;
    } catch { return null; }
}

function RemainingFiles({remaining}: {remaining: Remaining}) {
    const {removed, failed, problems} = remaining;
    return <div className="error-text engine-permission-error" role="alert">
        <p><strong>{tr('Удаление не завершено.')}</strong></p>
        <p>{tr('Удалено объектов')}: {count(removed)} · {tr('Не удалено')}: {count(failed)}</p>
        {problems.some(p => p.reason === 'locked') && <p>{tr('Закройте программы, которые используют эти файлы.')}</p>}
        {problems.some(p => p.reason === 'access') && <p>{tr('Проверьте права на удаление файлов и папок.')}</p>}
        {problems.map((p, index) => <p key={index} className="engine-permission-path">
            {p.path}{p.detail && <><br/>{p.detail}</>}
        </p>)}
    </div>;
}

function DeleteStatus({progress}: {progress: DeleteProgress}) {
    const percent = engineProgressPercent(progress);
    const percentText = percent === undefined ? undefined : enginePercentText(progress);
    const rows = engineProgressMetrics(progress);
    if (progress.phase === 'Удаляем файлы движка' && !progress.filesTotal) {
        const size = !progress.totalBytes && progress.processedBytes >= 1048576 ? ' · ' + transferSize(progress.processedBytes) : '';
        rows.unshift({label: 'Удалено объектов', value: count(progress.filesDone ?? progress.done) + size});
    }
    return <div className="engine-operation" role="status">
        <span><RefreshCw size={17} className="spin"/>{formatEnginePhase(progress.phase)}{percentText && ' · ' + percentText}</span>
        <progress aria-label={tr("Удаление движка")} aria-valuetext={percentText} max={100} value={percent}/>
        <div className="engine-progress-metrics">{rows.map(row => <span key={row.label}
            className={row.currentFile ? "engine-current-file" : row.fileWork ? "engine-file-work" : undefined}
            title={row.currentFile ? row.value : row.fileWork ? progress.currentFile || undefined : undefined}>
            {tr(row.label)}{row.value && ': ' + row.value}
            {row.fileProgress && <progress className="engine-file-meter" aria-label={tr("Прогресс текущего файла")} aria-valuetext={row.fileProgress.text} max={100} value={row.fileProgress.value}/>}
        </span>)}</div>
    </div>;
}

export function EngineDelete({ path, onClose, onDeleted }: {
    path: string;
    onClose: () => void;
    onDeleted: () => Promise<void>;
}) {
    const [preview, setPreview] = useState<{path: string; version: string} | null>(null);
    const [error, setError] = useState(''), [busy, setBusy] = useState(false), [result, setResult] = useState('');
    const [progress, setProgress] = useState<DeleteProgress | null>(null);
    const lock = useRef(false), cancel = useRef<HTMLButtonElement>(null);
    const remaining = parseRemaining(error);
    useEffect(() => { if (error && !busy) cancel.current?.focus(); }, [error, busy]);
    useEffect(() => {
        let gone = false;
        cancel.current?.focus();
        void invoke<{path: string; version: string}>('engine_delete_preview', {path})
            .then(value => { if (!gone) setPreview(value); })
            .catch(e => { if (!gone) setError(String(e)); });
        return () => { gone = true; };
    }, [path]);
    const remove = async () => {
        if (!preview || lock.current || result) return;
        lock.current = true;
        setBusy(true);
        setError('');
        setProgress(null);
        let sampleTime=performance.now(),sampleBytes=0,samplePhase='',speed=0;
        const onProgress=new Channel<DeleteProgress>();
        onProgress.onmessage=p=>{
            const now=performance.now();
            if(p.phase!==samplePhase){sampleTime=now;sampleBytes=p.processedBytes;samplePhase=p.phase;speed=0;}
            if(now-sampleTime>=500){speed=Math.max(0,p.processedBytes-sampleBytes)*1000/(now-sampleTime);sampleTime=now;sampleBytes=p.processedBytes;}
            setProgress({...p,processingBytesPerSecond:speed});
        };
        try {
            const message = await invoke<string>('engine_delete', {path: preview.path, expectedVersion: preview.version,onProgress});
            setResult(message);
            await onDeleted();
        } catch (e) { setError(String(e)); }
        finally { setBusy(false); lock.current = false; }
    };
    return createPortal(<div className="modal-backdrop" onKeyDown={e => {
        if (e.key === 'Escape' && !busy) { e.preventDefault(); onClose(); }
        if (e.key === 'Tab') {
            const controls = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            const index = controls.indexOf(document.activeElement as HTMLButtonElement);
            e.preventDefault();
            controls[(index + (e.shiftKey ? controls.length - 1 : 1)) % controls.length]?.focus();
        }
    }}><section className="engine-wizard engine-delete-dialog" role="alertdialog" aria-modal="true" aria-label={tr("Удаление движка")}>
        <h2>{tr("Удаление Unreal Engine ")}{preview?.version}</h2><p className="project-delete-path">{path}</p>
        {!result && !remaining && <p>{tr("Будет удалена вся папка движка, включая установленные в неё плагины. Проекты вне этой папки и Vault сохранятся.")}</p>}
        {!result && <p className="error-text">{tr("Все файлы, включая доступные только для чтения, будут удалены навсегда без корзины.")}</p>}
        {!preview && !error && <p role="status">{tr("Проверяем установку…")}</p>}
        {busy && !result && (progress ? <DeleteStatus progress={progress}/> : <p role="status"><RefreshCw size={17} className="spin"/> {tr("Удаляем…")}</p>)}
        {remaining ? <RemainingFiles remaining={remaining}/> : error && <EnginePermissionError
            error={error.includes(remainingPrefix) ? 'Не удалось прочитать сведения об удалении. Проверьте папку движка.' : error}/>}
        {result && <p role="status">{tr(result)}</p>}
        <div className="wizard-footer">
            <button ref={cancel} disabled={busy} onClick={onClose}>{tr(result ? 'Закрыть' : 'Отмена')}</button>
            {!result && <button className="danger-button" disabled={!preview || busy} onClick={() => void remove()}><FileX2 size={17}/>{tr(busy ? 'Удаляем…' : remaining ? 'Удалить оставшееся' : 'Удалить навсегда')}</button>}
        </div>
    </section></div>, document.body);
}
