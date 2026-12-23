'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const {createBridge}=require('../../desktop/preload-modules/hot-candidate-bridge');
// Synthetic proof only: read a Boolean, never actually write data.
contextBridge.exposeInMainWorld('electronAPI',{...createBridge(ipcRenderer),probeWriteAllowed:()=>ipcRenderer.invoke('proof:candidateWriteAllowed'),probeScopedAction:request=>ipcRenderer.invoke('proof:candidateScopedAction',request)});
