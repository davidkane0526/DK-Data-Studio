// AI light and touch trail over the whole Android screen.
// The main page reports what the AI does. The top-most stage draws it.
import React from 'react';
import { Linking, PixelRatio, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import type { RendererShellState } from '../model/shell-types';
import { AI_STAGE_HTML } from './aiStageHtml';

type Measurable = { measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) => void };
type Box = { x: number; y: number; width: number; height: number };
type Stage = { view: () => Measurable | null; run: (script: string) => void; light: (on: boolean) => void };
type Move = { n: number; key?: string; x?: number; y?: number; width?: number };

const targets = new Map<string, Measurable>();
const targetRefs = new Map<string, (node: unknown) => void>();
const stages: Stage[] = [];
let workspace: Measurable | null = null;
let shell: RendererShellState | null = null;
let main: React.RefObject<WebView | null> | null = null;
let lit = false;
let pageLit = false;
let last: { x: number; y: number } | null = null;
let chain: Promise<void> = Promise.resolve();

export const AI_NATIVE_FLAG = 'window.DKDSAiNative=true;true;';

// Remembers a native button so the touch point can land on it.
export function aiTarget(key: string | null) {
  if (!key) return undefined;
  let ref = targetRefs.get(key);
  if (!ref) {
    ref = node => { if (node) targets.set(key, node as Measurable); else targets.delete(key); };
    targetRefs.set(key, ref);
  }
  return ref;
}
export const aiWorkspace = (node: unknown) => { workspace = node as Measurable | null; };
export const aiShell = (state: RendererShellState, webRef: React.RefObject<WebView | null>) => { shell = state; main = webRef; };

const top = (): Stage | undefined => stages[stages.length - 1];
const command = (stage: Stage | undefined, name: string, ...args: unknown[]) =>
  stage?.run(`window.DKDSAiStage&&window.DKDSAiStage.${name}(${args.map(value => JSON.stringify(value ?? null)).join(',')});true;`);
const arrived = (n: number) => main?.current?.injectJavaScript(`window.DKDSAiPresence&&window.DKDSAiPresence.arrived&&window.DKDSAiPresence.arrived(${Number(n) || 0});true;`);

// A view that just left the screen may never answer, so do not wait for it.
const measure = (node: Measurable | null | undefined) => new Promise<Box | null>(resolve => {
  if (!node) { resolve(null); return; }
  const limit = setTimeout(() => resolve(null), 120);
  node.measureInWindow((x, y, width, height) => {
    clearTimeout(limit);
    resolve(width > 1 && height > 1 ? { x, y, width, height } : null);
  });
});

const TOOL_BUTTONS: Record<string, string> = {
  'project.new': 'header:new', 'project.switch': 'header:projects', 'project.open': 'header:projects', 'project.save': 'header:projects',
  'history.undo': 'header:undo', 'history.redo': 'header:redo',
};
const TOOL_STATUS: [RegExp, RegExp][] = [
  [/\.(stop|abort)(\.|$)/, /run-status/],
  [/^smb\./, /smb/],
  [/^theme\./, /theme/],
];

function nativeButton(key: string): Measurable | undefined {
  const at = key.indexOf(':'), kind = key.slice(0, at), id = key.slice(at + 1);
  if (kind === 'activity') {
    const row = shell?.activities.find(item => item.id === id);
    if (!row) return undefined;
    return targets.get(row.system ? 'header:data' : row.isSuper ? 'header:home' : 'header:activities');
  }
  if (kind === 'surface' || kind === 'action') {
    const surface = kind === 'surface' ? shell?.surfaces?.find(item => item.id === id || item.surfaceId === id) : undefined;
    const found = targets.get(surface ? `surface:${surface.surfaceId || surface.id}` : `${kind}:${id}`);
    if (found) return found;
    // Not on the bar: a folded button is behind "more".
    const folded = surface
      ? surface.kind !== 'primary' && surface.role !== 'data-control' && surface.presentation?.region !== 'main'
      : shell?.actions?.some(item => item.id === id && item.enabled !== false);
    return folded ? targets.get('header:more') : undefined;
  }
  if (TOOL_BUTTONS[id]) return targets.get(TOOL_BUTTONS[id]);
  const status = TOOL_STATUS.find(([tool]) => tool.test(id))?.[1];
  if (!status) return undefined;
  for (const [name, node] of targets) if (name.startsWith('status:') && status.test(name)) return node;
  return shell?.statusItems?.some(item => status.test(`${item.pluginId}:${item.id}`.toLowerCase())) ? targets.get('header:status-more') : undefined;
}

async function move(request: Move) {
  const stage = top();
  let spot: { x: number; y: number } | null = null;
  if (typeof request.x === 'number' && typeof request.y === 'number') {
    const box = await measure(workspace);
    const scale = box && request.width ? box.width / request.width : 1;
    if (box) spot = { x: box.x + request.x * scale, y: box.y + request.y * scale };
  } else if (request.key) {
    const box = await measure(nativeButton(request.key));
    if (box) spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  const origin = stage && spot ? await measure(stage.view()) : null;
  if (!stage || !spot || !origin || !lit || stage !== top()) { arrived(request.n); return; }
  last = spot;
  command(stage, 'move', { x: spot.x - origin.x, y: spot.y - origin.y }, request.n);
}

async function light(stage: Stage) {
  stage.light(true);
  const origin = last ? await measure(stage.view()) : null;
  if (!lit || stage !== top()) return;
  command(stage, 'on', last && origin ? { x: last.x - origin.x, y: last.y - origin.y } : null);
}
function setLit(on: boolean) {
  lit = on;
  if (on) { const stage = top(); if (stage) void light(stage); return; }
  last = null;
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
    const stage = top(), origin = stage ? await measure(stage.view()) : null;
    if (!stage || !origin || !lit) return;
    last = spot;
    command(stage, 'move', { x: spot.x - origin.x, y: spot.y - origin.y }, 0);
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
  const [version, setVersion] = React.useState(0);

  const leave = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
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
      view: () => view.current,
      run: script => web.current?.injectJavaScript(script),
      light: on => {
        if (timer.current) clearTimeout(timer.current);
        if (on) setShown(true);
        else timer.current = setTimeout(() => setShown(false), 900);
      },
    };
    stage.current = mine;
    stages.push(mine);
    if (!lit) return;
    // An open sheet covers the layer below it. Only the top one draws.
    if (below) { command(below, 'off'); below.light(false); }
    void light(mine);
  };
  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const row = JSON.parse(event.nativeEvent.data);
      if (row.kind === 'stage') join();
      else if (row.kind === 'arrived') arrived(row.n);
    } catch { /* not ours */ }
  };
  return (
    <View ref={view} collapsable={false} pointerEvents="none" importantForAccessibility="no-hide-descendants"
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
