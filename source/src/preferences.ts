import {invoke} from '@tauri-apps/api/core';
const animationKey='unreal-manager.animations.v1';
const keys=['unreal-manager.language.v1','unreal-manager.theme.v1','um-library-page-size','um-plugins-page-size','unreal-manager.download-history.v1','um-library-sort','unreal-manager.dismissed-updates.v1','unreal-manager.dismissed-app-update-notices.v1',animationKey];
const native=()=>typeof window!=='undefined'&&'__TAURI_INTERNALS__' in window;
let queue=Promise.resolve();
export function getPreference(key:string){try{return localStorage.getItem(key);}catch{return null;}}
function report(error:unknown){window.dispatchEvent(new CustomEvent('preferences-error',{detail:String(error)}));}
export function setPreference(key:string,value:string):Promise<boolean>{
 let savedLocally=true;
 try{localStorage.setItem(key,value);}catch(error){savedLocally=false;report(error);}
 if(!native())return Promise.resolve(savedLocally);
 const write=queue.then(()=>invoke<void>('settings_write',{key,value}));
 queue=write.catch(report);
 return write.then(()=>true,()=>false);
}

export function animationsEnabled(){
 return document.documentElement.dataset.animations!=='off';
}

export async function setAnimations(enabled:boolean){
 const root=document.documentElement;
 const previous=animationsEnabled();
 root.dataset.animations=enabled?'on':'off';
 const saved=await setPreference(animationKey,String(enabled));
 if(!saved){
  root.dataset.animations=previous?'on':'off';
  try{localStorage.setItem(animationKey,String(previous));}catch(error){report(error);}
 }
 return saved;
}

export async function initializePreferences(){
 if(native()){
  const values=await invoke<Record<string,string>>('settings_read');
  for(const key of keys){
   if(typeof values[key]==='string')localStorage.setItem(key,values[key]);
   else {const value=getPreference(key);if(value!==null)await invoke('settings_write',{key,value});}
  }
 }
 if(typeof document!=='undefined')document.documentElement.dataset.animations=getPreference(animationKey)==='false'?'off':'on';
}
