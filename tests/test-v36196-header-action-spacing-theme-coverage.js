'use strict';
const assert=require('assert');
const fs=require('fs');
const path=require('path');
const root=path.resolve(__dirname,'..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
const json=rel=>JSON.parse(read(rel));



const actions=read('src/core/ui/modules/interaction/context-actions.js');
const shell=read('src/styles/structure/analysis-shell.css');
const structure=read('src/styles/structure/super-top-contract.css');
const appearance=read('src/styles/theme/component-appearance.css');
const chrome=read('src/styles/presentation/plugin-chrome.css');
const material=read('src/core/theme/material-renderer.js');
const semanticTheme=read('src/core/theme/semantic-registry.js');
const coverage=read('src/core/theme/coverage-runtime.js');
const pulse=read('src/plugins/pulse-analysis/unit-presentation.js');
const ter=read('src/plugins/ter-analysis/unit-presentation.js');

// Ordinary ActionGroups remain integrated by default, but analysis-page header
// groups are explicitly converted to separated peer controls. This prevents
// adjacent labels/icons from visually merging into one segmented capsule.
assert(actions.includes("classList.add('dkds-action-group','dkds-integrated-action-group','dkds-material-role-control')"),
  'ActionGroup must preserve the integrated default contract.');
assert(actions.replace(/\s/g,'').includes("this.container.classList.contains('dkds-plugin-header-actions')||spec.integrated===false||(spec.integrated===undefined&&singleUnit)"),
  'Plugin header ActionGroups must opt into the separated header contract.');
assert(actions.includes("classList.add('dkds-separated-action-group')")&&actions.includes("classList.remove('dkds-integrated-action-group','dkds-material-role-control')"),
  'Separated header groups must remove nested integrated/material ownership.');

// Geometry: each command remains atomic, the group is nowrap/scroll-safe, and
// close remains a non-shrinking sibling. A gap is required between real buttons.
assert(/\.analysis-page-header>\.dkds-plugin-header-actions\.dkds-action-group\{[^}]*flex-wrap:nowrap;[^}]*gap:8px;/.test(shell),
  'Analysis header action groups must preserve an 8px inter-button gap.');
assert(/\.analysis-page-header>\.dkds-plugin-header-actions :where\(button,\.dkds-action-button\)\{[^}]*flex:0 0 auto;[^}]*min-width:max-content;/.test(shell),
  'Header action labels must not shrink into neighboring controls.');
assert(/\.analysis-page-header>\.dkds-plugin-header-actions\{[\s\S]*?overflow-x:auto;/.test(shell),
  'Oversized header action groups must scroll rather than overlap the close action.');
assert(shell.includes('.analysis-page-header>.analysis-page-close{flex:0 0 auto;}'),
  'Close-window control must remain a fixed sibling.');

// Paint: header actions are individual Core control surfaces, matching Import
// and Close, rather than one shared outer capsule with touching hit regions.
assert(chrome.includes('.analysis-page-header>.dkds-separated-action-group')&&chrome.includes('background:transparent;'),
  'Separated header action group container must be paintless.');
assert(actions.includes("button.dataset.dkdsActionLayout='standalone'")&&shell.includes('--dkds-header-action-height:30px')&&!/\.dkds-action-button\{[^}]*?(?:^|[;{])\s*height\s*:/m.test(structure)&&semanticTheme.includes("const group=closest(target,INTEGRATED_CONTAINER_SELECTOR);return group&&group!==target?'grouped':'standalone'")&&appearance.includes('[data-dkds-component-identity="toolbarAction"]'),
  'Separated header actions must configure the canonical height slot while Theme resolves them as standalone ToolbarAction components.');
assert(!chrome.includes('.dkds-separated-action-group>.dkds-action-button'),
  'Presentation must not restore a page-specific paint path for separated header actions.');

// Both user-reported TOP headers use the same Core host, so the fix must stay
// host-generic rather than special-casing TER or Pulse CSS.
assert(pulse.includes('units.pageHeader.create')&&pulse.includes("label:'分析勾选',className:'primary',variant:'primary'"),
  'Pulse Unit page header must continue to consume the generic Core header/action contract.');
assert(ter.includes('units.pageHeader.create')&&ter.includes("label:'计算 TER',variant:'primary'"),
  'TER Unit page header must continue to consume the generic Core header/action contract.');

// Theme Coverage must not count one surface in two incompatible semantic areas.
assert(semanticTheme.includes('.floating-panel:not(.lan-web-panel):not(.update-panel)')&&/id:'elevated'[^\n]*\.import-workbench/.test(semanticTheme)&&semanticTheme.includes("if(matches(el,'.import-workbench'))return 'workspace-modal'"),
  'Canonical semantic areas must keep floating surfaces separate while the near-fullscreen Import Workbench uses elevated + workspace-modal composition.');
assert(semanticTheme.includes('.dkds-analysis-workbench,.super-workspace-page,.main-workspace,.dkds-analysis-primary-host')&&!semanticTheme.includes('.main-workspace,.dkds-plugin-canvas-center'),
  'SUPER/main semantic surfaces must keep the surface role while PluginCanvas dock geometry remains paintless.');
assert(material.includes('Semantic.materialAreas()')&&coverage.includes('Semantic.materialAreas()'),'Renderer and coverage must share the same semantic area authority.');

console.log('v3.61.96 header action spacing + theme coverage contract PASS: separated peer controls, atomic labels, overflow safety and non-overlapping material areas.');
