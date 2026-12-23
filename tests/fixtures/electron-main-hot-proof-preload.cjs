'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const {createMainBridge}=require('../../desktop/preload-modules/main-hot-update-bridge');
contextBridge.exposeInMainWorld('electronAPI',{...createMainBridge(ipcRenderer),probeMainWriteAllowed:()=>ipcRenderer.invoke('proof:mainWriteAllowed')});
