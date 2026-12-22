'use strict';

// Preserve Unit ownership of manual execution and automation dispatch. A
// browser-side registration alone grants no native routing authority.
function connectDirectAction(button,id,owner,spec,renderer=window){
  if(typeof spec.onInvoke!=='function')return;
  const dispatch=extra=>spec.onInvoke({action:spec,button,...extra});
  button.addEventListener('click',event=>dispatch({event}));
  const rules=spec.windowAutomation;
  if(rules?.effect!=='presentation'||spec.nativeSave||spec.nativeCopy)return;
  const actions=renderer.DKDSAIWindowActions;
  const route={id,owner,activity:spec.activity,items:rules.items,
    invoke:itemId=>dispatch({itemId,source:'window-semantic-action'})};
  if(rules.nativeTop===true)actions?.bindNativeTop?.(button,route);
  else actions?.bind?.(button,route);
}
module.exports={connectDirectAction};
