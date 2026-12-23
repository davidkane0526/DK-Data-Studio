'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('electronAPI',Object.freeze({
 pluginExternalList:()=>ipcRenderer.invoke('proof:list'),
 pluginSelectPackage:()=>ipcRenderer.invoke('proof:select'),
 pluginInstallPackage:token=>ipcRenderer.invoke('proof:install',token),
 pluginHotBegin:args=>ipcRenderer.invoke('proof:begin',args),
 pluginHotFinish:args=>ipcRenderer.invoke('proof:finish',args)
}));
