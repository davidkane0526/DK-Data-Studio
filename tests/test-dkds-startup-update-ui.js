'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const app=read('mobile/App.tsx');
const header=read('mobile/src/components/NativeHeader.tsx');
const drawer=read('mobile/src/sheets/ShellActionSheet.tsx');
const dialog=read('mobile/src/components/UpdateDialog.tsx');
const floating=read('src/app/modules/floating-docks.js');
const html=read('src/index.html');
assert(app.includes('startupUpdateChecked.current=true'));
// Startup checks in the background and never opens the dialog by itself.
assert(!app.includes('autoPrompt={')&&(app.match(/setUpdateVisible\(true\)/g)||[]).length===1,'only the manual path opens the dialog');
assert(app.includes('setUpdateAvailable(true)')&&app.includes('updateAvailable={updateAvailable}'));
assert(drawer.includes('{updateAvailable ? <View accessibilityLabel="有程序更新"'));
assert(app.includes('nativeHost?.appUpdateCheck?.()'));
assert(app.includes('nativeHost?.uiHotCheck?.()'));
assert(!header.includes('headerVersionButton'));
assert(drawer.includes('onVersionPress?.()'));
assert(drawer.includes('installedAppVersion || shell.appVersion'));
assert(!dialog.includes('本次跳过')&&dialog.includes("button('关闭',onClose)"));
assert(dialog.includes('styles.columns'));
assert(floating.includes('startupUpdateChecked=true'));
const startup=/async function checkUpdatesOnStartup\(\)\{[\s\S]*?\n\}/.exec(floating)?.[0]||'';
assert(startup&&!startup.includes('openUpdatePanel'),'desktop startup never opens the update panel');
assert(floating.includes("version.dataset.dkdsUpdate='available'"));
assert(!html.includes('updateSkipBtn')&&!html.includes('本次跳过'));
const shell=read('src/styles/structure/analysis-shell.css');
assert(/\.update-panel\{[^}]*height:auto[^}]*max-height:/.test(shell)&&!/\.update-panel\{[^}]*height:610px/.test(shell));
assert(html.includes('class="dkds-update-choices"'));
// The released Portable build cannot install LAN updates, so the panel offers none.
assert(!html.includes('dkds-advanced-updates')&&!html.includes('updateCheckNowBtn')&&!html.includes('局域网更新'));
assert(!floating.includes('#updateCheckNowBtn')&&!floating.includes('renderUpdateStatus'));
// No resize grip: the panel is as tall as its cards.
assert(/\.floating-panel\.update-panel:not\(\.dkds-portable-view\)\{resize:none;min-height:0;\}/.test(shell));
// Download progress and verification are shown while the install call runs.
assert(/const poll=setInterval\([\s\S]*?onlineUpdateStatus[\s\S]*?clearInterval\(poll\)/.test(floating));
assert(floating.includes("verifying:'正在校验下载文件'")&&read('desktop/native-update.js').includes("state='verifying';"));
assert(read('src/styles/theme/component-appearance.css').includes('grid-template-columns:repeat(2,minmax(0,1fr))'));
assert(/\.dkds-version-trigger\[data-dkds-update="available"\]::after\{/.test(shell)&&read('src/styles/presentation/shell.css').includes('.dkds-version-trigger[data-dkds-update="available"]::after{border-radius:50%;background:var(--success);}'),'green dot on the version number');
const tip=read('src/core/ui/modules/tooltip/group-plot.js');
assert(tip.includes("matches?.(':focus-visible')")&&tip.includes("addEventListener('pointerdown',this.onPress,true)")&&tip.includes("addEventListener?.('blur',this.onPress)"),'a clicked control does not keep its tooltip');
console.log('DKDS startup update prompt and unique Android version location PASS');
