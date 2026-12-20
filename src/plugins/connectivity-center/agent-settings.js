(() => {
  'use strict';
  function mount({$,dom,setText,setBusy,connectivity,presetById,fillPreset,targetChanged,refreshMcp,refreshAiStatus,resetHealth}){
    const nativeCredentials=!!connectivity.agent.nativeCredentials;
    async function refreshNativeCredential(){
      if(!nativeCredentials)return;
      const field=$('#dkaiKey'),preset=$('#dkaiPreset').value,endpoint=$('#dkaiEndpoint').value;
      const saved=await connectivity.agent.hasSecret(preset,endpoint);
      if(preset!==$('#dkaiPreset').value||endpoint!==$('#dkaiEndpoint').value)return;
      field.placeholder=saved?'已保存，留空不改':'保存在系统安全存储';
      $('#dkaiClearKey').classList.toggle('hidden',!saved);
    }
    async function loadAiSettings(){
      const settings=connectivity.agent.loadSettings(),mcpSettings=connectivity.mcp.loadSettings?.()||{};$('#dkaiPreset').value=settings.presetId||'openai';$('#dkaiEndpoint').value=settings.endpoint||'';$('#dkaiModel').value=settings.model||'';$('#dkaiAccess').value=settings.accessMode||'full';$('#dkaiKey').value=nativeCredentials?'':await connectivity.agent.getSecret(settings.presetId||'default')||'';$('#dkaiMcpToken').value=connectivity.mcp.nativeCredentials?'':mcpSettings.token||'';setText('#dkaiChatModel',settings.model||settings.presetId||'');await refreshNativeCredential();await refreshMcp();
    }
    async function saveAiSettings(){
      const previous=connectivity.agent.loadSettings(),preset=presetById($('#dkaiPreset').value),field=$('#dkaiKey'),endpoint=$('#dkaiEndpoint').value.trim();
      if(nativeCredentials&&field.value.trim()){
        await connectivity.agent.setSecret(preset.id,field.value,endpoint);
        field.value='';
      }
      const settings=connectivity.agent.saveSettings({presetId:preset.id,provider:preset.provider,endpoint,model:$('#dkaiModel').value.trim(),accessMode:$('#dkaiAccess').value});
      if(['presetId','model','endpoint','provider'].some(key=>previous[key]!==settings[key]))targetChanged();
      if(!nativeCredentials)await connectivity.agent.setSecret(settings.presetId,field.value);
      await refreshNativeCredential();
      setText('#dkaiChatModel',settings.model);resetHealth();await refreshAiStatus();return settings;
    }
    dom.on($('#dkaiPreset'),'change',()=>{
      fillPreset($('#dkaiPreset').value);
      if(nativeCredentials){$('#dkaiKey').value='';void refreshNativeCredential().catch(()=>{});}
    });
    if(nativeCredentials){
      dom.on($('#dkaiEndpoint'),'change',()=>{void refreshNativeCredential().catch(()=>{});});
      dom.on($('#dkaiClearKey'),'click',()=>setBusy('#dkaiClearKey',async()=>{
        await connectivity.agent.setSecret($('#dkaiPreset').value,'',$('#dkaiEndpoint').value);
        $('#dkaiKey').value='';targetChanged();
        await refreshNativeCredential();await refreshAiStatus();setText('#dkaiAgentState','已清除 API Key');
      }).catch(err=>setText('#dkaiAgentState',err.message)));
    }
    return Object.freeze({load:loadAiSettings,save:saveAiSettings});
  }
  window.DKDSPluginModules.define('builtin.connectivity-center','agentSettings',Object.freeze({mount}),{replace:true});
})();
