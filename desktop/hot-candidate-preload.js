'use strict';
// Isolated trial renderer: no native TCP, file writes, project/artifact
// publication, capability invocation, shell access, or general IPC bridge.
// Ordinary product capability transfer is deliberately not enabled.
const {contextBridge,ipcRenderer}=require('electron');
const {createBridge}=require('./preload-modules/hot-candidate-bridge');
contextBridge.exposeInMainWorld('electronAPI',createBridge(ipcRenderer));
