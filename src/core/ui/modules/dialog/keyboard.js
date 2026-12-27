'use strict';

// Shared keyboard ownership for Core dialogs, including the pre-rendered
// project save dialog. Do not replace native activation with button.click():
// a keyboard-activated save must retain the browser's trusted click.
const stacks=new WeakMap();
const candidates='button,input:not([type="hidden"]),select,textarea,a[href],summary,[contenteditable="true"],[tabindex]';
function available(el){
  return !!el?.isConnected&&!el.matches(':disabled,[aria-disabled="true"]')&&
    !el.closest('[inert],[hidden]')&&el.getClientRects().length>0&&getComputedStyle(el).visibility==='visible';
}
function focus(el){if(available(el)){el.focus({preventScroll:true});return true;}return false;}
function stops(root){return [...root.querySelectorAll(candidates)].filter(el=>el.tabIndex>=0&&available(el));}

function bindModalKeyboard(root,{opener=root.ownerDocument.activeElement,initial,onCancel,onInputEnter}={}){
  const doc=root.ownerDocument,stack=stacks.get(doc)||[];
  stacks.set(doc,stack);
  const item={root,opener,live:true};stack.push(item);
  const top=()=>stack.at(-1)===item;
  const focusInside=()=>focus(initial)||focus(stops(root)[0])||focus(root);
  root.dataset.dkdsModalKeyboard='';
  if(!root.hasAttribute('tabindex'))root.tabIndex=-1;
  const onFocus=e=>{if(top()&&!root.contains(e.target))focusInside();};
  const onKey=e=>{
    if(!top())return;
    e.stopPropagation(); // No project shortcut (undo/deselect/etc.) behind the modal.
    if(e.isComposing||e.keyCode===229||e.defaultPrevented)return;
    if((e.key==='Enter'||e.key===' ')&&e.target.closest?.('[aria-disabled="true"],:disabled')){e.preventDefault();return;}
    if(e.key==='Escape'){e.preventDefault();onCancel?.();return;}
    if(e.key==='Tab'){
      const items=stops(root),first=items[0],last=items.at(-1);
      if(!first){e.preventDefault();return;}
      if(!items.includes(doc.activeElement)||doc.activeElement===(e.shiftKey?first:last)){
        e.preventDefault();focus(e.shiftKey?last:first);
      }
      return;
    }
    // Enter on buttons, summary, links and selects belongs to the browser.
    // Only an explicitly configured single-line prompt may submit from text.
    if(e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&e.target.matches?.('input')&&
      /^(text|search|email|url|tel|password|number)$/.test(e.target.type)&&onInputEnter?.(e.target))e.preventDefault();
  };
  doc.addEventListener('focusin',onFocus,true);root.addEventListener('keydown',onKey);
  focusInside();
  return ()=>{
    if(!item.live)return;item.live=false;
    const wasTop=top(),i=stack.indexOf(item);
    if(i>=0){
      // closeAll can remove an ancestor before its child: preserve the last
      // valid return path without focusing a background or disconnected node.
      for(const child of stack.slice(i+1))if(root.contains(child.opener))child.opener=item.opener;
      stack.splice(i,1);
    }
    doc.removeEventListener('focusin',onFocus,true);root.removeEventListener('keydown',onKey);
    delete root.dataset.dkdsModalKeyboard;
    if(!stack.length)stacks.delete(doc);
    const active=stack.at(-1);
    if(wasTop&&(!active||active.root.contains(item.opener))){
      if(!focus(item.opener))focus(item.opener?.closest?.('.menu-anchor')?.querySelector('.menu-trigger'));
    }
    if(wasTop&&active&&!active.root.contains(doc.activeElement))focus(stops(active.root)[0])||focus(active.root);
  };
}
module.exports=Object.freeze({bindModalKeyboard});
