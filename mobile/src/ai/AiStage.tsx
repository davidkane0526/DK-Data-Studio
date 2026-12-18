// AI light and touch trail over the whole Android screen.
// The main page reports what the AI does. The top-most stage draws it.
import React from 'react';
import { Linking, PixelRatio, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import type { RendererShellState } from '../model/shell-types';
import { AI_STAGE_HTML } from './aiStageHtml';
import { cssToWindow, measureNative, validViewport, windowToCss, type CssViewport, type NativeMeasurable, type Point } from '../host/interface-coordinates';

type Measurable = NativeMeasurable;
type Stage = { view: () => Measurable | null; run: (script: string) => void; light: (on: boolean) => void;
  project: (scale: number, recheck?: boolean) => Promise<void>; viewport: () => CssViewport | null; root: boolean };
type Move = { n: number; press?: boolean; key?: string; x?: number; y?: number; width?: number; viewport?: CssViewport };

const targets = new Map<string, Measurable>();
const targetRefs = new Map<string, (node: unknown) => void>();
let sheetViewport: Measurable | null = null;
export const aiSheetViewport = (node: unknown) => { sheetViewport = node as Measurable | null; };
export const aiMenuItem = (action: string, item: string) => 'item:' + encodeURIComponent(action) + '/' + encodeURIComponent(item);
const stages: Stage[] = [];
let workspace: Measurable | null = null;
let shell: RendererShellState | null = null;
let main: React.RefObject<WebView | null> | null = null;
let lit = false;
let pageLit = false;
let latestStatus: { text: string; phase: string } | null = null;
const painted = new Map<number, unknown>();
let last: { x: number; y: number } | null = null;
let chain: Promise<void> = Promise.resolve();

export const AI_NATIVE_FLAG = 'window.DKDSAiNative=true;true;';

// Remembers a native button so the touch point can land on it.
export function aiTarget(key: string | null) {
  if (!key) return undefined;
  let ref = targetRefs.get(key);
  if (!ref) {
    ref = node => { if (node) targets.set(key, node as Measurable); else { targets.delete(key); targetRefs.delete(key); } };
    targetRefs.set(key, ref);
  }
  return ref;
}
export const aiWorkspace = (node: unknown) => { workspace = node as Measurable | null; };
export const aiShell = (state: RendererShellState, webRef: React.RefObject<WebView | null>) => { shell = state; main = webRef; };

const top = (): Stage | undefined => stages[stages.length - 1];
const command = (stage: Stage | undefined, name: string, ...args: unknown[]) =>
  stage?.run(`window.DKDSAiStage&&window.DKDSAiStage.${name}(${args.map(value => JSON.stringify(value ?? null)).join(',')});true;`);
export const aiWorkspaceBox = () => measureNative(workspace);
const arrived = (n: number, value: unknown = null) => {
  if (!Number.isInteger(n) || n < 1) return;
  main?.current?.injectJavaScript(`window.DKDSAiPresence&&window.DKDSAiPresence.arrived&&window.DKDSAiPresence.arrived(${n},${JSON.stringify(value)});true;`);
};

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
let interfaceScale = 1, projectRevision = 0;
// Modal WebViews can appear or leave while a common profile is being applied.
export async function aiProjectInterface(scale: number) {
  interfaceScale = scale;
  const revision = ++projectRevision, end = Date.now() + 2450;
  do {
    if (revision !== projectRevision) throw new Error('INTERFACE_REQUEST_REPLACED');
    const active = [...stages];
    if (active.some(item => item.root)) {
      const outcomes = await Promise.allSettled(active.map(item => item.project(scale, true)));
      if (outcomes.some((item, index) => item.status === 'rejected' && stages.includes(active[index]))) {
        throw new Error('INTERFACE_ZOOM_NOT_APPLIED');
      }
      if (stages.every(item => active.includes(item)) && stages.some(item => item.root)) {
        if (revision !== projectRevision) throw new Error('INTERFACE_REQUEST_REPLACED');
        return stages.length;
      }
    }
    await pause(24);
  } while (Date.now() < end);
  throw new Error('INTERFACE_WINDOW_NOT_READY');
}

async function stagePoint(stage: Stage, spot: Point): Promise<Point | null> {
  // A new modal can already be visible but still waiting for its viewport
  // acknowledgment. Never draw a native DP point as if it were a CSS point.
  try { await stage.project(interfaceScale); } catch { return null; }
  const box = await measureNative(stage.view()), view = stage.viewport();
  return stage === top() && box && validViewport(view) ? windowToCss(spot, view, box) : null;
}

// Only measured, mounted native controls have geometry. A folded action is
// not the More button. Never substitute another control or a status indicator.
function exactKey(key: string) {
  if (key.startsWith('surface:')) {
    const id = key.slice(8), row = shell?.surfaces?.find(r => r.id === id || r.surfaceId === id);
    if (row) return 'surface:' + (row.surfaceId || row.id);
  }
  return key;
}
async function nativeTree(filter: string, limit: number) {
  const stage = top(), space = 'android-window-dp' as const;
  if (!stage) return { space, foreground:'unknown', status: 'unmounted', nodes: [] };
  const bounds = await measureNative(stage.view());
  if (!bounds) return { space, foreground:stage.root?'workspace':'native-sheet', status: 'unmeasured', nodes: [] };
  const clip = stage.root ? bounds : await measureNative(sheetViewport);
  if (!clip) return { space, foreground:'native-sheet', status: 'unmeasured-sheet', nodes: [] };
  const keys = [...targets.keys()].filter(k => k.startsWith('sheet:') === !stage.root).filter(k => {
    const id = k.replace(/^sheet:/, ''); return !filter || id === filter || id.slice(id.indexOf(':') + 1) === filter;
  });
  const found = await Promise.all(keys.slice(0, limit).map(async key => {
    const node = targets.get(key), box = await measureNative(node);
    if (!box || targets.get(key) !== node) return null;
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if ([bounds, clip].some(b => point.x < b.x || point.y < b.y || point.x >= b.x + b.width || point.y >= b.y + b.height)) return null;
    const semantic = key.replace(/^sheet:/, ''), id = semantic.slice(semantic.indexOf(':') + 1);
    const menu = semantic.startsWith('item:') ? id.split('/').map(decodeURIComponent) : null;
    const item = menu ? shell?.actions?.find(r=>r.id===menu[0])?.items?.find(i=>i.id===menu[1]) :
      semantic.startsWith('activity:') ? shell?.activities?.find(r=>r.id===id) :
      semantic.startsWith('action:') ? shell?.actions?.find(r => r.id === id) :
      semantic.startsWith('surface:') ? shell?.surfaces?.find(r => (r.surfaceId || r.id) === id) : undefined;
    return { ref: key, semantic, parentRef: !stage.root ? 'native:sheet' : key.startsWith('status:') ? 'native:status' : 'native:header',
      role: 'button', name: item?.label || key, state: { disabled: !!(item && 'enabled' in item && item.enabled === false) },
      bounds: box, point, visibility: 'measured' };
  }));
  if (stage !== top()) return { space, foreground:'unknown', status: 'surface-changed', nodes: [] };
  return { space, foreground:stage.root?'workspace':'native-sheet', status: stage.root ? 'mounted-shell-controls' : 'mounted-sheet-controls', scope: 'current-android-window', capturedAt: new Date().toISOString(), bounds,
    nodes: found.filter((v): v is NonNullable<typeof v> => v !== null), parents: stage.root ? ['native:header', 'native:status'] : ['native:sheet'], truncated: keys.length > limit };
}

async function move(request: Move) {
  const stage = top();
  if (!stage || (!stage.root && typeof request.x === 'number')) { arrived(request.n); return; } // a native sheet obscures WebView controls
  let marker: unknown = true;
  let spot: { x: number; y: number } | null = null;
  if (typeof request.x === 'number' && typeof request.y === 'number') {
    const box = await aiWorkspaceBox();
    if (box) {
      const view = request.viewport;
      if (validViewport(view)) spot = cssToWindow({ x: request.x, y: request.y }, view, box);
    }
  } else if (request.key) {
    const row = (await nativeTree(exactKey(request.key), 1)).nodes[0];
    if (row && !row.state.disabled) { spot = row.point; marker = { ...row, space: 'android-window-dp' }; }
  }
  const point = stage && spot ? await stagePoint(stage, spot) : null;
  if (!stage || !spot || !point || !lit || stage !== top()) { arrived(request.n); return; }
  last = spot;
  if (request.n) { painted.set(request.n, marker); setTimeout(() => painted.delete(request.n), 1200); }
  command(stage, 'move', point, request.n, request.press !== false);
}

async function light(stage: Stage) {
  const point = last ? await stagePoint(stage, last) : null;
  if (!lit || stage !== top()) return;
  stage.light(true);
  command(stage, 'on', point);
  if (latestStatus) command(stage, 'status', latestStatus.text, latestStatus.phase);
}
function setLit(on: boolean) {
  lit = on;
  if (on) { const stage = top(); if (stage) void light(stage); return; }
  last = null; latestStatus = null; painted.clear();
  for (const stage of stages) { command(stage, 'off'); stage.light(false); }
}
export const aiReset = () => { pageLit = false; if (lit) setLit(false); };

// adb: am start -n <app>/.MainActivity -a android.intent.action.VIEW -d 'ai-light://tap?x=<px>&y=<px>'
// The light stays for a minute after each tap, so it does not go out between two steps.
// 'ai-light://end' puts it out when the work is over.
// Draws where the next adb tap lands. Screen pixels in, nothing else comes out of this.
let toolTimer: ReturnType<typeof setTimeout> | null = null;
function toolEnd() {
  if (toolTimer) clearTimeout(toolTimer);
  toolTimer = null;
  if (lit && !pageLit) setLit(false);
}
export function aiToolUrl(url: string) {
  if (url === 'ai-light://end') { toolEnd(); return; }
  const found = /^ai-light:\/\/tap\?x=(\d{1,5})&y=(\d{1,5})$/.exec(url);
  if (!found) return;
  const ratio = PixelRatio.get(), spot = { x: Number(found[1]) / ratio, y: Number(found[2]) / ratio };
  if (!lit) setLit(true);
  if (toolTimer) clearTimeout(toolTimer);
  toolTimer = setTimeout(toolEnd, 60000);
  chain = chain.then(async () => {
    const stage = top(), point = stage ? await stagePoint(stage, spot) : null;
    if (!stage || !point || !lit) return;
    last = spot;
    command(stage, 'move', point, 0);
  }).catch(() => undefined);
}

// Returns true when the message was about the AI light, so the host router skips it.
export function aiMessage(event: WebViewMessageEvent) {
  const text = event.nativeEvent.data;
  if (!text.startsWith('{"type":"dkdsAi"')) return false;
  try {
    const row = JSON.parse(text);
    if (row.kind === 'on') { pageLit = true; setLit(true); }
    else if (row.kind === 'off') { pageLit = false; if (!toolTimer) setLit(false); }
    else if (row.kind === 'tree') void nativeTree(String(row.semantic || ''), Math.min(300, Math.max(1, Number(row.limit) || 100))).then(tree => arrived(row.n, tree), () => arrived(row.n));
    else if (row.kind === 'status') {
      latestStatus = { text: String(row.text || '').slice(0,160), phase: String(row.phase || '').slice(0,16) };
      command(top(), 'status', latestStatus.text, latestStatus.phase);
    }
    else if (row.kind === 'clear-point') { last = null; command(top(), 'clearPoint'); }
    else if (row.kind === 'move') chain = chain.then(() => move(row)).catch(() => arrived(row.n));
  } catch (error) { console.warn('AI light:', error); }
  return true;
}

export function AiStage({ root = false }: { root?: boolean }) {
  const web = React.useRef<WebView>(null);
  const view = React.useRef<View>(null);
  const stage = React.useRef<Stage | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [shown, setShown] = React.useState(false);
  const viewport = React.useRef<CssViewport | null>(null);
  const revision = React.useRef(0);
  const pending = React.useRef<{ id: number; key: string; promise: Promise<void>; finish: (next: CssViewport | null) => void } | null>(null);
  const settled = React.useRef('');
  const project = React.useCallback(async (scale: number, recheck = false) => {
    const box = await measureNative(view.current);
    if (!box || !web.current) throw new Error('INTERFACE_WINDOW_NOT_READY');
    const key = [scale, box.width, box.height].join('/');
    if (pending.current?.key === key) return pending.current.promise;
    if (pending.current) pending.current.finish(null);
    else if (!recheck && settled.current === key) return;
    const id = ++revision.current;
    let finish!: (next: CssViewport | null) => void;
    const promise = new Promise<void>((resolve, reject) => {
      const limit = setTimeout(() => finish(null), 1850);
      finish = next => {
        clearTimeout(limit);
        if (pending.current?.id === id) pending.current = null;
        if (!validViewport(next)) { reject(new Error('INTERFACE_ZOOM_NOT_APPLIED')); return; }
        viewport.current = next;
        settled.current = key;
        resolve();
      };
    });
    pending.current = { id, key, promise, finish };
    web.current.injectJavaScript(`(async()=>{let view=null;try{view=(await window.DKDSMobileInterfaceViewport.settle(${scale},${JSON.stringify(box)})).view}catch{}window.ReactNativeWebView.postMessage(JSON.stringify({kind:'layout',id:${id},view}));})();true;`);
    return promise;
  }, []);
  const [version, setVersion] = React.useState(0);

  const leave = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    pending.current?.finish(null);
    settled.current = '';
    viewport.current = null;
    const at = stage.current ? stages.indexOf(stage.current) : -1;
    if (at < 0) return;
    stages.splice(at, 1);
    stage.current = null;
    const next = top();
    if (lit && next) void light(next);
  }, []);
  React.useEffect(() => leave, [leave]);
  React.useEffect(() => {
    if (!root) return undefined;
    const listener = Linking.addEventListener('url', event => aiToolUrl(event.url));
    return () => listener.remove();
  }, [root]);

  const join = () => {
    if (stage.current) return;
    const below = top();
    const mine: Stage = {
      root, project, viewport: () => viewport.current, view: () => view.current,
      run: script => web.current?.injectJavaScript(script),
      light: on => {
        if (timer.current) clearTimeout(timer.current);
        if (on) setShown(true);
        else timer.current = setTimeout(() => setShown(false), 900);
      },
    };
    stage.current = mine;
    stages.push(mine);
    const ready = project(interfaceScale).catch(() => undefined);
    if (!lit) return;
    // An open sheet covers the layer below it. Only the top one draws.
    if (below) { command(below, 'off'); below.light(false); }
    void ready.then(() => { if (stages.includes(mine) && lit) return light(mine); });
  };
  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const row = JSON.parse(event.nativeEvent.data);
      if (row.kind === 'stage') join();
      else if (row.kind === 'arrived') { arrived(row.n, row.ok !== false && painted.get(row.n) || null); painted.delete(row.n); }
      else if (row.kind === 'layout' && pending.current?.id === row.id) pending.current?.finish(row.view);
    } catch { /* not ours */ }
  };
  return (
    <View ref={view} collapsable={false} pointerEvents="none" importantForAccessibility="no-hide-descendants"
      onLayout={() => { void stage.current?.project(interfaceScale).catch(() => undefined); }}
      style={[styles.stage, { opacity: shown ? 1 : 0 }]}>
      <WebView
        key={version}
        ref={web}
        source={{ html: AI_STAGE_HTML }}
        style={styles.web}
        containerStyle={styles.web}
        originWhitelist={['about:blank']}
        javaScriptEnabled
        domStorageEnabled={false}
        scrollEnabled={false}
        focusable={false}
        overScrollMode="never"
        textZoom={100}
        scalesPageToFit
        setBuiltInZoomControls={false}
        onMessage={onMessage}
        onRenderProcessGone={() => { leave(); setVersion(value => value + 1); }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { ...StyleSheet.absoluteFill, zIndex: 1000 },
  web: { flex: 1, backgroundColor: 'transparent' },
});
