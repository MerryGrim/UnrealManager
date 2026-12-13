import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {tr} from './i18n';
import {EnginePermissionError} from './EnginePermissionError';
type Status={enabled:boolean;windowsChoiceRequired:boolean};
export function ProjectAssociationSettings(){
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 useEffect(()=>{let active=true;invoke<Status>('project_association_get').then(s=>{if(active)setStatus(s);}).catch(e=>{if(active)setError(String(e));});return()=>{active=false;};},[]);
 async function change(enabled:boolean){setBusy(true);setError('');try{setStatus(await invoke<Status>('project_association_set',{enabled}));}catch(e){setError(String(e));}finally{setBusy(false);}}
 async function repair(){setBusy(true);setError('');setMessage('Проверяем регистрацию движков. При необходимости Windows запросит разрешение администратора.');try{await invoke('engine_register_managed');setMessage('Регистрация движков проверена.');}catch(e){setMessage('');setError(String(e));}finally{setBusy(false);}}
 return <section><span className="eyebrow">{tr('ПРОЕКТЫ')}</span><h3>{tr('Открытие проектов из Проводника')}</h3><label className="filter-check"><input type="checkbox" disabled={busy||!status} checked={status?.enabled||false} onChange={e=>void change(e.target.checked)}/>{tr('Открывать .uproject сразу в Unreal Editor')}</label><p className="muted">{tr('Двойной щелчок запускает редактор версии, указанной в проекте, без окна Unreal Manager. Если подходящей версии нет, можно выбрать другую для одного запуска. Чтобы изменить привязку, нажмите правой кнопкой на проект и выберите «Сменить версию Unreal Engine…».')}</p>{status?.enabled&&status.windowsChoiceRequired&&<p role="status">{tr('Windows уже выбрала другую программу для .uproject. В меню «Открыть с помощью» выберите Unreal Manager и используйте его по умолчанию.')}</p>}<button disabled={busy} onClick={repair}>{tr(busy?'Проверяем регистрацию…':'Проверить регистрацию движков')}</button>{message&&<p role="status">{tr(message)}</p>}{error&&<EnginePermissionError error={error}/>}</section>;
}
