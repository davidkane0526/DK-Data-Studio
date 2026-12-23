(() => {
  const listeners = new Set();
  const StyleGate=globalThis.DKDSStyleGate;
  if(!StyleGate)throw new Error('DKDSStyleGate is required before platform runtime.');
  const STYLE_SOURCE='src/core/host/platform.js';
  const platformToken=(el,token,value)=>StyleGate.setToken(el,token,value,{owner:'core.platform-profile',scope:'runtime-platform-token',source:STYLE_SOURCE});

  // One breakpoint owner for live layout and read-only viewport estimates.
  function classifyViewport(width,height) {
    const size=width<720?'compact':width<1180?'medium':'large';
    return {size,orientation:height>width?'portrait':'landscape'};
  }

  function computeProfile() {
    const w = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    const h = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    const coarse = !!window.matchMedia?.('(pointer: coarse)').matches;
    const hover = !!window.matchMedia?.('(hover: hover)').matches;
    const standalone = !!window.matchMedia?.('(display-mode: standalone)').matches;
    const webClient = !!window.__DKDS_WEB_CLIENT__;
    const android = /\bAndroid\b/i.test(navigator.userAgent || '');

    const {size,orientation}=classifyViewport(w,h);

    return {
      runtime: window.DKDSTauriProjectHost || window.DKDSTauriActivityHost?.child ? 'tauri' : webClient ? 'web' : 'electron',
      android,
      standalone,
      width: w,
      height: h,
      size,
      orientation,
      pointer: coarse ? 'coarse' : 'fine',
      hover,
      touch: coarse || (navigator.maxTouchPoints || 0) > 0,
      interaction: {
        targetMinPx: coarse ? 44 : 30,
        curveHitPx: coarse ? 24 : 14,
        nearestCurvePx: coarse ? 28 : 18,
        peakHitRadiusPx: coarse ? 16 : 10,
        dragThresholdPx: coarse ? 10 : 7,
        longPressMs: 520
      }
    };
  }

  let profile = computeProfile();

  function applyClasses(next) {
    const root = document.documentElement;
    for (const c of [
      'dkds-size-compact','dkds-size-medium','dkds-size-large',
      'dkds-pointer-coarse','dkds-pointer-fine',
      'dkds-orientation-portrait','dkds-orientation-landscape',
      'dkds-runtime-web','dkds-runtime-electron','dkds-runtime-tauri',
      'dkds-platform-android'
    ]) root.classList.remove(c);

    root.classList.add(`dkds-size-${next.size}`);
    root.classList.add(`dkds-pointer-${next.pointer}`);
    root.classList.add(`dkds-orientation-${next.orientation}`);
    root.classList.add(`dkds-runtime-${next.runtime}`);
    if (next.android) root.classList.add('dkds-platform-android');

    platformToken(root,'--dkds-touch-target',`${next.interaction.targetMinPx}px`);
    platformToken(root,'--dkds-curve-hit',`${next.interaction.curveHitPx}px`);
    platformToken(root,'--dkds-peak-hit-radius',`${next.interaction.peakHitRadiusPx}px`);
  }

  function refresh() {
    const next = computeProfile();
    const changed = JSON.stringify(next) !== JSON.stringify(profile);
    profile = next;
    applyClasses(profile);
    if (changed) {
      for (const fn of listeners) {
        try { fn(profile); } catch (err) { console.error('[DKDS platform listener]', err); }
      }
      window.dispatchEvent(new CustomEvent('dkds:platform-change', { detail: profile }));
    }
    return profile;
  }

  window.DKDSPlatform = {
    get profile() { return profile; },
    classifyViewport,
    refresh,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    isTauriPreview: () => profile.runtime === 'tauri',
    isCompact: () => profile.size === 'compact',
    isTouch: () => profile.touch
  };

  applyClasses(profile);
  window.addEventListener('resize', refresh, { passive: true });
  window.addEventListener('orientationchange', () => setTimeout(refresh, 80), { passive: true });
})();
