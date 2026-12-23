'use strict';
// Collect native process metrics and correlate them with owned renderer windows.
function collectRuntimeStatus({app,BrowserWindow,auxiliaryBootstrap,APP_NAME}){
    const metrics = app.getAppMetrics();
    const rendererMeta=new Map();
    for(const win of BrowserWindow.getAllWindows()){
      if(!win||win.isDestroyed())continue;
      const pid=Number(win.webContents?.getOSProcessId?.())||0;
      if(!pid)continue;
      const bootstrap=auxiliaryBootstrap.get(win.webContents.id)||{};
      const pluginWindow=bootstrap.pluginWindow||{};
      const pluginId=String(pluginWindow.pluginId||'');
      const activityId=String(pluginWindow.activity||bootstrap.activityId||'');
      const title=String(pluginWindow.title||bootstrap.title||win.getTitle?.()||'').trim();
      const projectTabId=String(bootstrap.projectTabId||'');
      const projectTitle=String(bootstrap.title||'').trim();
      const lifecycle=pluginId?(bootstrap.prewarm===true?'预热':(win.isVisible()?'已打开':'已隐藏')):'主界面';
      rendererMeta.set(pid,{
        pluginId,activityId,title,projectTabId,projectTitle,lifecycle,visible:win.isVisible(),prewarm:bootstrap.prewarm===true,
        label:pluginId?`插件 · ${title||pluginId}${projectTitle?` · ${projectTitle}`:''} · ${lifecycle}`:`主界面 · ${title||APP_NAME}`
      });
    }
    const components=metrics.map((row,index)=>{
      const m=row?.memory||{};
      const pid=Number(row?.pid)||0;
      const renderer=rendererMeta.get(pid)||null;
      const type=String(row?.type||'process');
      const processName=String(row?.name||row?.serviceName||'').trim();
      let label=renderer?.label||'';
      if(!label){
        if(type==='Browser')label='主进程';
        else if(type==='GPU')label='GPU 进程';
        else if(type==='Utility')label=processName?`服务 · ${processName}`:'Utility 服务';
        else if(type==='Tab')label='渲染进程';
        else label=processName||`${type} 进程`;
      }
      return {
        id:`${type}:${pid||index}`,
        type,pid,label,
        pluginId:renderer?.pluginId||'',
        activityId:renderer?.activityId||'',
        projectTabId:renderer?.projectTabId||'',
        projectTitle:renderer?.projectTitle||'',
        lifecycle:renderer?.lifecycle||'',
        visible:renderer?.visible!==false,
        prewarm:renderer?.prewarm===true,
        workingSetBytes:(Number(m.workingSetSize)||0)*1024,
        peakWorkingSetBytes:(Number(m.peakWorkingSetSize)||0)*1024,
        privateBytes:(Number(m.privateBytes)||0)*1024
      };
    }).sort((a,b)=>(b.privateBytes||b.workingSetBytes)-(a.privateBytes||a.workingSetBytes));
    const memory = components.reduce((sum, row) => {
      sum.workingSetBytes += Number(row.workingSetBytes)||0;
      sum.peakWorkingSetBytes += Number(row.peakWorkingSetBytes)||0;
      sum.privateBytes += Number(row.privateBytes)||0;
      return sum;
    }, { workingSetBytes:0, peakWorkingSetBytes:0, privateBytes:0 });
    return {
      runtime:'desktop',
      platform:process.platform,
      isPackaged:app.isPackaged,
      processCount:metrics.length,
      memory,
      components
    };
}
module.exports=Object.freeze({collectRuntimeStatus});
