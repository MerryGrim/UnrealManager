import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {tr} from './i18n';
import {EnginePermissionError} from './EnginePermissionError';
type Status={enabled:boolean;windowsChoiceRequired:boolean};
type MenuStatus={supported:boolean;enabled:boolean;installed:boolean;requiresAdmin:boolean};

const menuErrors = {
 MENU_CANCELLED: 'Установка отменена.',
 MENU_UNSUPPORTED: 'Эта версия Windows не поддерживает команды в основном меню.',
 MENU_INSTALL_FAILED: 'Не удалось установить компонент меню Проводника.',
 MENU_REGISTRY_ERROR: 'Не удалось сохранить настройки меню в реестре Windows.',
 MENU_STATUS_ERROR: 'Не удалось проверить состояние меню Проводника.',
 MENU_BUSY: 'Меню Проводника уже настраивается. Повторите попытку позже.',
 MENU_CONFLICT: 'Уже установлена другая версия компонента меню Проводника. Удалите её перед включением.',
};

function menuErrorCode(error:unknown) {
 const code=error instanceof Error ? error.message : String(error);
 return Object.hasOwn(menuErrors,code) ? code as keyof typeof menuErrors : null;
}

function ExplorerMenuSettings() {
 const [status,setStatus]=useState<MenuStatus|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState<keyof typeof menuErrors|null>(null);
 const [retry,setRetry]=useState(0);

 useEffect(()=>{
  let active=true;
  invoke<MenuStatus>('explorer_menu_get').then(result=>{
   if(active && result?.supported) setStatus(result);
  }).catch(reason=>{
   const code=menuErrorCode(reason);
   if(active && code!=='MENU_UNSUPPORTED') setError(code);
  });
  return ()=>{active=false;};
 },[retry]);

 async function change(enabled:boolean) {
  if(busy) return;
  setBusy(true);
  setError(null);
  try {
   const result=await invoke<MenuStatus>('explorer_menu_set',{enabled});
   if(result?.supported) setStatus(result);
   else setError(result ? 'MENU_UNSUPPORTED' : 'MENU_STATUS_ERROR');
  } catch(reason) {
   setError(menuErrorCode(reason) ?? 'MENU_STATUS_ERROR');
   // Installation may have succeeded before the per-user setting failed.
   try {
    const current=await invoke<MenuStatus>('explorer_menu_get');
    if(current?.supported) setStatus(current);
   } catch { /* Keep the last confirmed state and the original error. */ }
  } finally {
   setBusy(false);
  }
 }

 if(!status && !error) return null;
 return <>
  {status && <>
   <label className="filter-check">
    <input type="checkbox" aria-describedby="explorer-menu-details" checked={status.enabled} disabled={busy} onChange={e=>void change(e.target.checked)}/>
    {tr('Команды в основном меню Windows 11')}
   </label>
   <div id="explorer-menu-details">
    <p className="muted">{tr('Щёлкните правой кнопкой по файлу .uproject, чтобы сменить версию движка, запустить игру или создать файлы проекта Visual Studio.')}</p>
    <p className="muted">{tr('Настройка действует только для вашей учётной записи Windows и не меняет действие двойного щелчка. При отключении команды скрываются, а общий компонент остаётся установленным.')}</p>
    {!status.installed && status.requiresAdmin && <p>
     <strong>{tr('При первом включении встроенный неподписанный тестовый компонент установится для всех пользователей.')}</strong>{' '}
     {tr('Windows запросит разрешение администратора.')}
    </p>}
    {!status.installed && <p className="muted">{tr('Скачивать компонент отдельно не нужно.')}</p>}
   </div>
  </>}
  {busy && <p role="status">{tr('Сохраняем…')}</p>}
  {error && (error==='MENU_CANCELLED'
   ? <p role="status">{tr(menuErrors[error])}</p>
   : <p className="error-text" role="alert">{tr(menuErrors[error])}</p>)}
  {!status && <button type="button" onClick={()=>{setError(null);setRetry(value=>value+1);}}>{tr('Повторить проверку')}</button>}
 </>;
}

export function ProjectAssociationSettings(){
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 useEffect(()=>{let active=true;invoke<Status>('project_association_get').then(s=>{if(active)setStatus(s);}).catch(e=>{if(active)setError(String(e));});return()=>{active=false;};},[]);
 async function change(enabled:boolean){setBusy(true);setError('');try{setStatus(await invoke<Status>('project_association_set',{enabled}));}catch(e){setError(String(e));}finally{setBusy(false);}}
 async function repair(){setBusy(true);setError('');setMessage('Проверяем регистрацию движков. При необходимости Windows запросит разрешение администратора.');try{await invoke('engine_register_managed');setMessage('Регистрация движков проверена.');}catch(e){setMessage('');setError(String(e));}finally{setBusy(false);}}
 return <section>
  <span className="eyebrow">{tr('Проекты').toUpperCase()}</span>
  <h3>{tr('Открытие проектов из Проводника')}</h3>
  <label className="filter-check">
   <input type="checkbox" disabled={busy||!status} checked={status?.enabled||false} onChange={e=>void change(e.target.checked)}/>
   {tr('Открывать .uproject сразу в Unreal Editor')}
  </label>
  <p className="muted">{tr('Двойной щелчок запускает редактор версии, указанной в проекте, без окна Unreal Manager. Если подходящей версии нет, можно выбрать другую для одного запуска. Чтобы изменить привязку, нажмите правой кнопкой на проект и выберите «Сменить версию Unreal Engine…».')}</p>
  {status?.enabled&&status.windowsChoiceRequired&&<p role="status">{tr('Windows уже выбрала другую программу для .uproject. В меню «Открыть с помощью» выберите Unreal Manager и используйте его по умолчанию.')}</p>}
  <button disabled={busy} onClick={repair}>{tr(busy?'Проверяем регистрацию…':'Проверить регистрацию движков')}</button>
  {message&&<p role="status">{tr(message)}</p>}
  {error&&<EnginePermissionError error={error}/>}
  <ExplorerMenuSettings/>
 </section>;
}
