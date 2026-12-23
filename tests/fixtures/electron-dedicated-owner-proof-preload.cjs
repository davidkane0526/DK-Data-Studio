'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const {createBridge}=require('../../desktop/preload-modules/auxiliary-hot-owner-bridge');
contextBridge.exposeInMainWorld('electronAPI',createBridge(ipcRenderer));
