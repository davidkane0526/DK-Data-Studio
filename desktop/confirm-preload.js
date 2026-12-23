'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('DKDSConfirmHost',Object.freeze({
  view:()=>ipcRenderer.invoke('confirm:view'),
  ready:height=>ipcRenderer.invoke('confirm:ready',height),
  answer:accepted=>ipcRenderer.invoke('confirm:answer',accepted===true)
}));
