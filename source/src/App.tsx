import {ClosePrompt} from './WindowSettings';
import {EpicAuthError,isEpicAuthRequired,useEpicAuthLogin} from './EpicAuthError';
import {acknowledgeMountedApplication} from './appStartupReady';
import {AppUpdateNotice,useAppUpdates} from './AppUpdateSettings';
import {SettingsView,type SettingsCategory} from './SettingsView';
import {formatEnginePhase,enginePercentText,engineProgressPercent,type EngineTransfer} from './EngineTransferCard';
import { tr, getLocale } from './i18n';
import { AboutDialog } from './AboutDialog';
import { useLanguage } from './i18n';
import { EnginesView } from './EnginesView';
import { UpdatesView } from './UpdatesView';
import { PageActionsTarget } from './PageActions';
import { WorkspaceHeader } from './WorkspaceHeader';
import logo from './assets/um-logo.svg';
import { AccountMenu } from './AccountMenu';
import { PluginsView } from './PluginsView';
import { ProjectTile } from './ProjectTile';
import { ProjectsView } from './ProjectsView';
import { useVault } from './Vault';
import { useCallback, useEffect, useState } from 'react';
import { useEpic, FabLibrary, RedeemView } from './EpicLibrary';
import { Boxes, Download, FolderKanban, HardDrive, Home, Library, PlugZap, RefreshCw, Rocket, Settings, Wrench } from 'lucide-react';
import { scanEngines, scanProjects, type EngineInstall, type UnrealProject } from './lib/backend';
type Section = 'home' | 'engines' | 'projects' | 'library' | 'plugins' | 'updates' | 'downloads' | 'settings';
const nav: {
    id: Section;
    label: string;
    icon: any;
    badge?: number;
}[] = [
    { id: 'home', label: 'Главная', icon: Home },
    { id: 'engines', label: 'Unreal Engine', icon: Boxes },
    { id: 'projects', label: 'Проекты', icon: FolderKanban },
    { id: 'library', label: 'Библиотека', icon: Library },
    { id: 'plugins', label: 'Плагины', icon: PlugZap },
    { id: 'updates', label: 'Обновления', icon: RefreshCw, badge: 0 },
    { id: 'downloads', label: 'Загрузки', icon: Download },
    { id: 'settings', label: 'Настройки', icon: Settings },
];
export default function App() {
    useLanguage();
    useEffect(() => { void acknowledgeMountedApplication().catch(() => { /* helper timeout restores the previous app */ }); }, []);
    const appUpdates = useAppUpdates();
    const [about, setAbout] = useState(false);
    const epic = useEpic();
    const [redeemOpen, setRedeemOpen] = useState(false);
    const openLogin = () => { setRedeemOpen(false); epic.openLogin(); };
    useEpicAuthLogin(openLogin);
    const [actionsTarget, setActionsTarget] = useState<HTMLDivElement | null>(null);
    const [section, setSection] = useState<Section>('home');
    const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>('interface');
    useEffect(()=>{const vaultResume=()=>setSection('downloads');window.addEventListener('um-resume-vault',vaultResume);const resume=()=>setSection('engines');window.addEventListener('um-resume-engine',resume);return()=>{window.removeEventListener('um-resume-engine',resume);window.removeEventListener('um-resume-vault',vaultResume);};},[]);
    const [libraryRefresh, setLibraryRefresh] = useState(0);
    const [pluginLibraryRequest, setPluginLibraryRequest] = useState(0);
    const [updateCount, setUpdateCount] = useState(0);
    const [waitingEngines, setWaitingEngines] = useState<EngineTransfer[]>([]);
    const [engineProgress, setEngineProgress] = useState<EngineTransfer | null>(null);
    const [engines, setEngines] = useState<EngineInstall[]>([]);
    const [projects, setProjects] = useState<UnrealProject[]>([]);
    const updateProjectEngine = useCallback((path: string, engineAssociation: string) => {
        setProjects(current => current.map(project => project.path === path ? { ...project, engineAssociation } : project));
    }, []);
    const removeProject = useCallback((path: string) => setProjects(current => current.filter(project => project.path !== path)), []);
    const vault = useVault(projects, async () => { try {
        setProjects(await scanProjects());
    }
    catch (e) {
        setError(`Проект установлен, но список не удалось обновить: ${String(e)}`);
    } }, engines, () => setSection('plugins'), engineProgress ? {progress:engineProgress,waiting:waitingEngines,onOpen:(id=engineProgress.taskId)=>{setSection('engines');if(id)window.dispatchEvent(new CustomEvent('um-resume-engine',{detail:id}));}} : null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const refresh = async () => {
        setLoading(true);
        setError('');
        try {
            const [e, p] = await Promise.all([scanEngines(), scanProjects()]);
            setEngines(e);
            setProjects(p);
        }
        catch (e) {
            setError(`Не удалось выполнить поиск: ${String(e)}`);
        }
        finally {
            setLoading(false);
        }
    };
    useEffect(() => { refresh(); }, []);
    const queueProgress = vault.queueActive?.progress;
    const downloadPhase = engineProgress && engineProgress.phase !== 'В очереди' ? `${engineProgress.paused ? tr('На паузе') : formatEnginePhase(engineProgress.phase)}${engineProgressPercent(engineProgress)!==undefined ? ` · ${enginePercentText(engineProgress)}` : ''}`
        : vault.queueActive ? `${queueProgress?.paused ? tr('На паузе') : queueProgress?.phase || tr('Подготовка загрузки')}${queueProgress?.total ? ` · ${Math.min(100,Math.floor(queueProgress.done/queueProgress.total*100))}%` : ''}`
        : vault.tileProgress ? `${vault.tileProgress.phase} · ${vault.tileProgress.percent}%`
        : engineProgress ? engineProgress.phase : vault.busy ? 'Операция с хранилищем…' : vault.queuedCount ? vault.queue.paused ? 'Очередь приостановлена' : 'Ожидает завершения текущей операции' : 'Нет активных загрузок';
    const waitingCount = vault.queuedCount + waitingEngines.length + (engineProgress?.phase === 'В очереди' ? 1 : 0);
    return <div className="app-shell">
    <WorkspaceHeader section={section} items={nav.filter(item => ['engines', 'projects', 'library', 'plugins', 'updates'].includes(item.id)).map(item => ({...item,label:item.id === 'engines' ? 'Движки' : item.label,badge:item.id === 'updates' ? updateCount : undefined}))} onNavigate={value => setSection(value as Section)} accountMenu={<AccountMenu account={epic.account} busy={epic.accountBusy} onLogin={openLogin} onLogout={epic.logout} onRedeem={() => setRedeemOpen(true)} onAbout={() => setAbout(true)}/>}/>
    <PageActionsTarget.Provider value={actionsTarget}><main className={`main workspace-main ${section === 'home' ? 'home-main' : ''}`}>
      {tr(section !== 'home' && <header className="workspace-heading"><h1>{tr(title(section))}</h1><div className="page-actions" ref={setActionsTarget}></div></header>)}
      <div className="workspace-page">      {tr(error ? <div role="alert" className="empty">{tr(error)}<button onClick={refresh}>{tr("Повторить")}</button></div> : section === 'home' && <HomeView downloaded={vault.items.length} engines={engines} projects={projects} onGo={setSection} onRemoved={removeProject} onEngineChanged={updateProjectEngine}/>)}
      <PageActionsTarget.Provider value={section === 'engines' ? actionsTarget : null}><div className="library-view" hidden={section !== 'engines'}><EnginesView active={section === 'engines'} engines={engines} onRefresh={refresh} onProgress={setEngineProgress} onQueueChange={setWaitingEngines}/></div></PageActionsTarget.Provider>
      <PageActionsTarget.Provider value={section === 'projects' ? actionsTarget : null}><div className="library-view" hidden={section !== 'projects'}><ProjectsView active={section === 'projects'} projects={projects} onProjects={setProjects} initialLoading={loading} onRemoved={removeProject} onEngineChanged={updateProjectEngine}/></div></PageActionsTarget.Provider>
      <PageActionsTarget.Provider value={section === 'library' ? actionsTarget : null}><div className="library-view" hidden={section !== 'library'}><FabLibrary pluginRequest={pluginLibraryRequest} account={epic.account} onLogin={epic.openLogin} onDownload={vault.select} downloadBusy={vault.busy} downloadProgress={vault.tileProgress} pendingProgress={vault.pendingProgress} onResume={id=>window.dispatchEvent(new CustomEvent('um-resume-vault',{detail:id}))} refreshSignal={libraryRefresh} downloaded={vault.items} onVaultChanged={vault.refresh}/></div></PageActionsTarget.Provider>
      {tr(section === 'plugins' && <PluginsView engines={engines} onDownload={(item, key) => vault.select(item, false, true, key)} transfers={vault.updateTransfers} downloadProgress={vault.tileProgress} pendingProgress={vault.pendingProgress} onResume={id=>window.dispatchEvent(new CustomEvent('um-resume-vault',{detail:id}))} items={vault.items} busy={vault.busy} onInstall={vault.openInstall} onUpdate={vault.openProjectUpdate} onLibrary={() => { setPluginLibraryRequest(n => n + 1); setSection('library'); }} onRefresh={vault.refresh}/>)}
      <PageActionsTarget.Provider value={section === 'updates' ? actionsTarget : null}><div className="library-view" hidden={section !== 'updates'}><UpdatesView engines={engines} onInstall={vault.openInstall} queueItems={vault.queue.items} transfers={vault.updateTransfers} items={vault.items} account={epic.account} busy={vault.busy} onDownload={vault.openUpdate} onProjectUpdate={vault.openProjectUpdate} onCount={setUpdateCount}/></div></PageActionsTarget.Provider>
      {section === 'downloads' && vault.view}
      {section === 'settings' && <SettingsView category={settingsCategory} onCategoryChange={setSettingsCategory} appUpdates={appUpdates} vaultBusy={vault.busy||!!engineProgress} onVaultChanged={vault.refresh} epicVaultSettings={vault.epicSettings}/>}
      </div>
    </main></PageActionsTarget.Provider>
    <footer className="workspace-footer"><button className={section === 'downloads' ? 'active' : ''} aria-current={section === 'downloads' ? 'page' : undefined} onClick={() => setSection('downloads')}><Download size={16}/>{tr(downloadPhase)}{waitingCount>0&&<> · {tr('В очереди')}: {waitingCount}</>}</button><button className={section === 'settings' ? 'active' : ''} aria-current={section === 'settings' ? 'page' : undefined} onClick={() => setSection('settings')}><Settings size={16}/>{tr("Настройки")}</button></footer>
    {tr(epic.accountError && <div className="account-notice" role="alert">{isEpicAuthRequired(epic.accountError) ? <EpicAuthError error={epic.accountError}/> : tr(epic.accountError)}<span>{tr("Вход доступен в меню аккаунта справа сверху.")}</span></div>)}
    {(section !== 'settings' || settingsCategory !== 'appupdates') && <AppUpdateNotice updates={appUpdates} onOpen={() => {
      setSettingsCategory('appupdates'); setSection('settings');
      if (!appUpdates.release?.staged) {
        requestAnimationFrame(() => document.getElementById('settings-panel-appupdates')?.focus({preventScroll:true}));
      }
    }}/>}
    <ClosePrompt/>{tr(epic.dialog)}{tr(vault.dialog)}{tr(about && <AboutDialog onClose={() => setAbout(false)}/>)}
    <RedeemView active={redeemOpen} onClose={() => setRedeemOpen(false)} account={epic.account} onActivated={() => setLibraryRefresh(n => n + 1)} onLibrary={() => { setRedeemOpen(false); setSection('library'); setLibraryRefresh(n => n + 1); }}/>
  </div>;
}
function title(s: Section) { return ({ home: 'Главная', engines: 'Unreal Engine', projects: 'Проекты', library: 'Библиотека', plugins: 'Плагины', updates: 'Обновления', downloads: 'Загрузки', settings: 'Настройки' } as const)[s]; }
function HomeView({ engines, projects, downloaded, onGo, onRemoved, onEngineChanged }: {
    downloaded: number;
    engines: EngineInstall[];
    projects: UnrealProject[];
    onGo: (s: Section) => void;
    onRemoved: (path: string) => void;
    onEngineChanged: (path: string, association: string) => void;
}) {
    const [launchError, setLaunchError] = useState('');
    return <div className="content home-content"><div className="hero home-hero"><div><span className="eyebrow">{tr("РАБОЧАЯ СРЕДА")}</span><h2>{tr("Всё для Unreal Engine.")}<br />{tr("В одном месте.")}</h2><p>{tr("Ваши движки, проекты, материалы и плагины — под рукой.")}</p><div className="row"><button className="primary" onClick={() => onGo('projects')}><FolderKanban size={17}/>{tr("Мои проекты")}</button><button onClick={() => onGo('library')}><Library size={17}/>{tr("Библиотека Fab")}</button></div></div><img src={logo} alt={tr("")} className="home-hero-logo"/></div><div className="stats home-stats"><Stat n={engines.length} t="Установлено движков"/><Stat n={projects.length} t="Найдено проектов"/><Stat n={downloaded} t="Скачано в хранилище"/></div> <section><div className="section-head"><div><h3>{tr("Последние проекты")}</h3></div><button onClick={() => onGo('projects')}>{tr("Все проекты")}</button></div>{tr(launchError && <p className="error-text" role="alert">{tr(launchError)}</p>)}{tr(projects.length > 0 ? <div className="fab-grid recent-projects">{tr(projects.slice(0, 5).map(p => <ProjectTile key={p.path} project={p} onError={setLaunchError} onRemoved={onRemoved} onEngineChanged={onEngineChanged}/>))}</div> : <Empty text="Проекты пока не найдены"/>)}</section>
 </div>;
}
function Placeholder({ icon, title, text }: {
    icon: any;
    title: string;
    text: string;
}) { return <div className="content"><div className="placeholder">{tr(icon)}<h2>{tr(title)}</h2><p>{tr(text)}</p><span>{tr("Каркас раздела готов для подключения Epic Provider.")}</span></div></div>; }
function Stat({ n, t }: {
    n: number;
    t: string;
}) { return <div className="stat"><strong>{tr(n)}</strong><span>{tr(t)}</span></div>; }
function Empty({ text }: {
    text: string;
}) { return <div className="empty">{tr(text)}</div>; }
