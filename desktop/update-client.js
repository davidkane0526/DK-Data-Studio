const fs = require('fs');
const path = require('path');
const dgram = require('dgram');
const { EventEmitter } = require('events');
const WebSocket = require('ws');
const { NsisUpdater } = require('electron-updater');

function normalizeBaseUrl(value) {
  if (!value) return '';
  try {
    const u = new URL(String(value).trim());
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    u.hash = '';
    u.search = '';
    u.pathname = u.pathname.replace(/\/+$/, '');
    return u.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function semverParts(value) {
  const main = String(value || '0.0.0').split('-')[0];
  return main.split('.').map(v => Number.parseInt(v, 10) || 0);
}

function compareVersions(a, b) {
  const aa = semverParts(a), bb = semverParts(b);
  const n = Math.max(aa.length, bb.length, 3);
  for (let i = 0; i < n; i++) {
    const d = (aa[i] || 0) - (bb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}


async function fetchBuffer(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'User-Agent': 'DK-Data-Studio-LAN-Updater/1' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, timeoutMs = 8000) {
  const buf = await fetchBuffer(url, timeoutMs);
  return JSON.parse(buf.toString('utf8'));
}

function wsUrlFor(baseUrl, wsPath = '/push') {
  const u = new URL(baseUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = wsPath;
  u.search = '';
  u.hash = '';
  return u.toString();
}

class LanUpdateClient extends EventEmitter {
  constructor({ app, BrowserWindow, installPluginPackage = null,prepareNativeReplacement=null,nativeReplacementFailed=()=>{} }) {
    super();
    this.app = app;
    this.BrowserWindow = BrowserWindow;
    this.installPluginPackage = typeof installPluginPackage === 'function' ? installPluginPackage : null;
    this.pluginDownloads = new Map();
    this.prepareNativeReplacement=prepareNativeReplacement;
    this.nativeReplacementFailed=nativeReplacementFailed;
    this.installingNative=false;
    this.root = path.resolve(__dirname, '..');
    this.defaultConfigPath = path.join(this.root, 'config', 'update-config.default.json');
    this.userSettingsPath = path.join(app.getPath('userData'), 'update-settings.json');

    this.defaults = this.readDefaults();
    this.settings = this.readSettings();

    this.discoverySocket = null;
    this.networkActive = false;
    this.shuttingDown = false;
    this.ws = null;
    this.wsReconnectTimer = null;
    this.wsReconnectMs = 1500;
    this.periodicTimer = null;
    this.checkInFlight = null;
    this.lastProbeByUrl = new Map();
    this.updater = null;
    this.updaterFeedUrl = null;

    this.isPortable = !!process.env.PORTABLE_EXECUTABLE_FILE;
    this.canApply = !!app.isPackaged && !this.isPortable;

    this.status = {
      schema: 1,
      phase: 'idle',
      message: app.isPackaged
        ? (this.isPortable ? 'Portable 版本可发现更新，但自动安装请使用 Setup 安装版。' : '等待局域网更新服务器…')
        : '开发模式：可测试局域网发现与推送，但不会安装更新。',
      currentVersion: app.getVersion(),
      availableVersion: null,
      downloadedVersion: null,
      serverUrl: normalizeBaseUrl(this.settings.serverUrl),
      serverName: null,
      progress: 0,
      bytesPerSecond: 0,
      transferred: 0,
      total: 0,
      lastCheckAt: null,
      discoveredAt: null,
      canApply: this.canApply,
      isPackaged: app.isPackaged,
      isPortable: this.isPortable,
      autoDiscover: !!this.settings.autoDiscover,
      autoDownload: !!this.settings.autoDownload,
      networkConsent: !!this.settings.networkConsent,
      networkActive: false
    };

    // Trusted-LAN mode: no application signing key is required.
    // The version-specific feed is still handled by electron-updater, which
    // validates the downloaded installer against latest.yml SHA512 metadata.

  }

  readDefaults() {
    try {
      return JSON.parse(fs.readFileSync(this.defaultConfigPath, 'utf8'));
    } catch {
      return {
        enabled: true,
        autoDiscover: true,
        autoDownload: true,
        checkIntervalMinutes: 30,
        serverUrl: '',
        multicastGroup: '239.255.42.99',
        multicastPort: 45881,
        wsPath: '/push',
        releaseBasePath: '/releases'
      };
    }
  }

  readSettings() {
    let user = {};
    try { user = JSON.parse(fs.readFileSync(this.userSettingsPath, 'utf8')); } catch {}
    return {
      ...this.defaults,
      ...user,
      serverUrl: normalizeBaseUrl(user.serverUrl ?? this.defaults.serverUrl ?? ''),
      networkConsent: user.networkConsent === true
    };
  }


  persistSettings() {
    fs.mkdirSync(path.dirname(this.userSettingsPath), { recursive: true });
    fs.writeFileSync(this.userSettingsPath, JSON.stringify({
      schema: 1,
      serverUrl: normalizeBaseUrl(this.settings.serverUrl),
      autoDiscover: !!this.settings.autoDiscover,
      autoDownload: !!this.settings.autoDownload,
      checkIntervalMinutes: Number(this.settings.checkIntervalMinutes) || 30,
      networkConsent: !!this.settings.networkConsent
    }, null, 2) + '\n', 'utf8');
  }

  broadcast() {
    const payload = this.getStatus();
    for (const win of this.BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('update:status', payload);
    }
    this.emit('status', payload);
  }

  setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.broadcast();
  }

  getStatus() {
    return { ...this.status };
  }

  getSettings() {
    return {
      serverUrl: normalizeBaseUrl(this.settings.serverUrl),
      autoDiscover: !!this.settings.autoDiscover,
      autoDownload: !!this.settings.autoDownload,
      checkIntervalMinutes: Number(this.settings.checkIntervalMinutes) || 30
    };
  }

  async setSettings(next) {
    const manual = normalizeBaseUrl(next?.serverUrl ?? this.settings.serverUrl);
    this.settings.serverUrl = manual;
    this.settings.autoDiscover = next?.autoDiscover !== undefined
      ? !!next.autoDiscover
      : !!this.settings.autoDiscover;
    this.settings.autoDownload = next?.autoDownload !== undefined
      ? !!next.autoDownload
      : !!this.settings.autoDownload;

    const interval = Number(next?.checkIntervalMinutes);
    if (Number.isFinite(interval) && interval >= 5 && interval <= 1440) {
      this.settings.checkIntervalMinutes = interval;
    }

    if (this.updater) this.updater.autoDownload = !!this.settings.autoDownload && this.canApply;
    this.persistSettings();

    this.setStatus({
      serverUrl: manual,
      autoDiscover: !!this.settings.autoDiscover,
      autoDownload: !!this.settings.autoDownload,
      networkConsent: !!this.settings.networkConsent,
      networkActive: !!this.networkActive,
      message: manual ? `已设置更新服务器：${manual}` : '更新设置已保存；网络会在首次检查更新时按需启动。'
    });

    if (this.networkActive) this.restartNetwork();
    if (manual) { this.ensureNetworkActive('settings-manual'); await this.probeAndConnect(manual, { force: true, reason: 'settings' }); }
    return this.getSettings();
  }

  ensureNetworkActive(reason='user-network') {
    if (this.shuttingDown) return false;
    if (this.networkActive) return false;
    this.networkActive = true;
    if (!this.settings.networkConsent) {
      this.settings.networkConsent = true;
      this.persistSettings();
    }
    this.restartNetwork();
    this.restartPeriodicCheck();
    this.setStatus({ networkConsent:true, networkActive:true, message: reason==='manual-check' ? '正在启动局域网更新发现…' : this.status.message });
    return true;
  }

  start() {
    this.shuttingDown = false;
    if (!this.settings.enabled) {
      this.setStatus({ phase: 'disabled', message: '局域网更新已禁用。', networkActive:false });
      return;
    }
    if (!this.settings.networkConsent) {
      this.setStatus({ phase:'idle', networkConsent:false, networkActive:false, message:'更新网络按需启动；首次“检查更新”时才访问局域网。' });
      return;
    }
    this.networkActive = true;
    this.restartNetwork();
    this.restartPeriodicCheck();
    const manual = normalizeBaseUrl(this.settings.serverUrl);
    if (manual) this.probeAndConnect(manual, { force: true, reason: 'startup-manual' }).catch(() => {});
    else this.setStatus({ phase: 'discovering', networkConsent:true, networkActive:true, message: '正在自动发现局域网更新服务器…' });
  }

  async stop() {
    this.shuttingDown = true;
    this.networkActive = false;
    const socket=this.discoverySocket;
    this.discoverySocket = null;
    this.closeWebSocket(true);
    if (this.periodicTimer) clearInterval(this.periodicTimer);
    this.periodicTimer = null;
    if(socket){
      await new Promise(resolve=>{
        let settled=false;
        const done=()=>{if(settled)return;settled=true;resolve();};
        socket.once('close',done);
        try{socket.close();}catch{done();}
      });
    }
  }

  restartNetwork() {
    if(this.shuttingDown)return;
    try { this.discoverySocket?.close(); } catch {}
    this.discoverySocket = null;
    this.closeWebSocket();

    if (this.settings.autoDiscover) this.startDiscovery();
  }

  restartPeriodicCheck() {
    if (this.periodicTimer) clearInterval(this.periodicTimer);
    if(this.shuttingDown||!this.networkActive){this.periodicTimer=null;return;}
    const minutes = Math.max(5, Number(this.settings.checkIntervalMinutes) || 30);
    this.periodicTimer = setInterval(() => {
      this.checkNow({ silent: true }).catch(() => {});
    }, minutes * 60 * 1000);
    this.periodicTimer.unref?.();
  }

  startDiscovery() {
    if(this.shuttingDown||!this.networkActive)return;
    const group = this.settings.multicastGroup || this.defaults.multicastGroup;
    const port = Number(this.settings.multicastPort || this.defaults.multicastPort || 45881);

    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.discoverySocket = socket;

    socket.on('error', err => {
      this.setStatus({ message: `局域网自动发现异常：${err.message}。可手动填写服务器地址。` });
    });

    socket.on('message', msg => {
      let payload;
      try { payload = JSON.parse(msg.toString('utf8')); } catch { return; }
      if (payload?.type !== 'dkds-update-server' || payload?.schema !== 1) return;

      // Manual URL has priority over multicast discovery.
      if (normalizeBaseUrl(this.settings.serverUrl)) return;

      const base = normalizeBaseUrl(payload.baseUrl);
      if (!base) return;
      this.probeAndConnect(base, {
        reason: 'multicast',
        serverName: payload.serverName || null,
        hintedVersion: payload.currentVersion || null
      }).catch(() => {});
    });

    socket.bind(port, '0.0.0.0', () => {
      if(this.shuttingDown||!this.networkActive||this.discoverySocket!==socket){
        try{socket.close();}catch{}
        return;
      }
      try {
        socket.addMembership(group);
        socket.setMulticastLoopback(true);
      } catch (err) {
        this.setStatus({ message: `无法加入 multicast ${group}:${port}：${err.message}。可手动填写服务器地址。` });
      }
    });
  }

  closeWebSocket(force=false) {
    if (this.wsReconnectTimer) clearTimeout(this.wsReconnectTimer);
    this.wsReconnectTimer = null;
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        if(force&&typeof this.ws.terminate==='function')this.ws.terminate();
        else this.ws.close();
      } catch {}
    }
    this.ws = null;
  }

  connectWebSocket(baseUrl) {
    if(this.shuttingDown||!this.networkActive)return;
    const normalized = normalizeBaseUrl(baseUrl);
    if (!normalized) return;
    if (this.ws && this.status.serverUrl === normalized &&
        (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;

    this.closeWebSocket();

    const url = wsUrlFor(normalized, this.settings.wsPath || '/push');
    const ws = new WebSocket(url, { handshakeTimeout: 6000 });
    this.ws = ws;

    ws.on('open', () => {
      this.wsReconnectMs = 1500;
      try {
        ws.send(JSON.stringify({
          type: 'client-hello',
          schema: 1,
          appVersion: this.app.getVersion(),
          packaged: this.app.isPackaged,
          portable: this.isPortable
        }));
      } catch {}
      this.setStatus({
        phase: this.status.availableVersion ? this.status.phase : 'connected',
        serverUrl: normalized,
        message: this.status.availableVersion
          ? this.status.message
          : `已连接局域网更新推送：${normalized}`
      });
    });

    ws.on('message', raw => {
      let payload;
      try { payload = JSON.parse(String(raw)); } catch { return; }
      if (payload?.type === 'hello') {
        this.setStatus({ serverName: payload.serverName || this.status.serverName });
        if (payload.currentVersion) {
          this.handleReleasePush(normalized, payload.currentVersion, 'ws-hello').catch(() => {});
        }
        for(const plugin of (Array.isArray(payload.plugins)?payload.plugins:[])){
          this.handlePluginRelease(normalized,plugin,'ws-hello').catch(err=>console.warn('[DKDS plugin update]',err.message));
        }
      } else if (payload?.type === 'release' && payload.version) {
        this.handleReleasePush(normalized, payload.version, 'ws-push').catch(() => {});
      } else if (payload?.type === 'plugin-release' && payload.plugin) {
        this.handlePluginRelease(normalized,payload.plugin,'ws-push').catch(err=>console.warn('[DKDS plugin update]',err.message));
      }
    });

    const reconnect = () => {
      if (this.ws !== ws || this.shuttingDown || !this.networkActive) return;
      this.ws = null;
      const activeBase = normalizeBaseUrl(this.status.serverUrl || this.settings.serverUrl);
      if (!activeBase) return;
      const delay = this.wsReconnectMs;
      this.wsReconnectMs = Math.min(30000, Math.round(this.wsReconnectMs * 1.7));
      this.wsReconnectTimer = setTimeout(() => this.connectWebSocket(activeBase), delay);
      this.wsReconnectTimer.unref?.();
    };
    ws.on('close', reconnect);
    ws.on('error', reconnect);
  }

  async probeAndConnect(baseUrl, opts = {}) {
    if(this.shuttingDown||!this.networkActive)return false;
    const base = normalizeBaseUrl(baseUrl);
    if (!base) return false;

    const now = Date.now();
    const last = this.lastProbeByUrl.get(base) || 0;
    if (!opts.force && now - last < 5000) return false;
    this.lastProbeByUrl.set(base, now);

    try {
      const health = await fetchJson(`${base}/health`, 3500);
      if(this.shuttingDown||!this.networkActive)return false;
      if (!health?.ok) throw new Error('invalid health response');

      this.setStatus({
        serverUrl: base,
        serverName: health.serverName || opts.serverName || null,
        discoveredAt: new Date().toISOString(),
        phase: 'connected',
        message: `已发现局域网更新服务器：${base}`
      });
      this.connectWebSocket(base);

      const version = opts.hintedVersion || health.currentVersion;
      if (version) await this.handleReleasePush(base, version, opts.reason || 'probe');
      await this.syncPluginReleases(base,opts.reason||'probe');
      return true;
    } catch {
      return false;
    }
  }

  async syncPluginReleases(baseUrl,reason='probe') {
    if(!this.installPluginPackage)return [];
    try{
      const index=await fetchJson(`${baseUrl}/api/plugins`,5000);
      const results=[];
      for(const plugin of (Array.isArray(index?.plugins)?index.plugins:[])){
        results.push(await this.handlePluginRelease(baseUrl,plugin,reason));
      }
      return results;
    }catch{return [];}
  }

  async handlePluginRelease(baseUrl,plugin,reason='push') {
    if(!this.installPluginPackage||!plugin)return null;
    const base=normalizeBaseUrl(baseUrl);
    const id=String(plugin.id||'').trim();
    const relative=String(plugin.url||'').trim();
    const sha256=String(plugin.sha256||'').trim().toLowerCase();
    if(!base||!id||!relative||!/^[a-f0-9]{64}$/.test(sha256))return null;
    const target=new URL(relative,`${base}/`);
    const origin=new URL(base).origin;
    if(target.origin!==origin||!target.pathname.startsWith('/plugins/'))throw new Error(`Unsafe plugin update URL for ${id}`);
    const key=`${id}|${sha256}`;
    if(this.pluginDownloads.has(key))return this.pluginDownloads.get(key);
    const task=(async()=>{
      const buffer=await fetchBuffer(target.toString(),10000);
      if(buffer.length>12*1024*1024)throw new Error(`Plugin update is too large: ${id}`);
      const result=await this.installPluginPackage(buffer,{...plugin,reason,serverUrl:base});
      if(result?.installed){
        this.setStatus({message:`已接收插件更新 ${result.name||id} v${result.version||plugin.version||'?'}；重启软件后生效。`});
        this.emit('plugin-update',result);
      }
      return result;
    })().finally(()=>this.pluginDownloads.delete(key));
    this.pluginDownloads.set(key,task);
    return task;
  }

  async resolveLatestVersion(baseUrl) {
    const latest = await fetchJson(`${baseUrl}/api/latest`, 5000);
    return latest?.version || null;
  }

  releaseFeedUrl(baseUrl, version) {
    if (!version) throw new Error('release version missing');
    return `${baseUrl}${this.settings.releaseBasePath || '/releases'}/${encodeURIComponent(version)}/`;
  }


  async handleReleasePush(baseUrl, version, reason = 'push') {
    const base = normalizeBaseUrl(baseUrl);
    if (!base || !version) return;

    const cmp = compareVersions(version, this.app.getVersion());
    if (cmp <= 0) {
      this.setStatus({
        serverUrl: base,
          lastCheckAt: new Date().toISOString(),
        phase: 'up-to-date',
        availableVersion: null,
        message: `当前版本 ${this.app.getVersion()} 已是最新版本。`
      });
      return;
    }

    await this.checkSpecificRelease(base, version, reason);
  }

  async checkSpecificRelease(baseUrl, version, reason = 'manual') {
    if (this.checkInFlight) return this.checkInFlight;

    this.checkInFlight = (async () => {
      try {
        this.setStatus({
          phase: 'checking',
          availableVersion: version,
          progress: 0,
          lastCheckAt: new Date().toISOString(),
          message: `发现 ${version}，正在读取局域网更新信息…`
        });

        const feedUrl = this.releaseFeedUrl(baseUrl, version);

        if (!this.canApply) {
          this.setStatus({
            availableVersion: version,
            phase: 'available-dev',
            message: `发现版本 ${version}；当前为开发版或 Portable，仅显示更新，不执行自动安装。`
          });
          return { feedUrl, version };
        }

        const updater = this.configureUpdater(feedUrl);
        const result = await updater.checkForUpdates();

        if (result?.updateInfo?.version && compareVersions(result.updateInfo.version, version) !== 0) {
          throw new Error(`update metadata version mismatch: ${result.updateInfo.version} != ${version}`);
        }

        if (!this.settings.autoDownload) {
          this.setStatus({
            phase: 'available',
            availableVersion: version,
            message: `更新 ${version} 可用，可手动开始下载。`
          });
        }
        return result;
      } catch (err) {
        this.setStatus({
          phase: 'error',
          message: `更新检查失败：${err.message}`
        });
        throw err;
      } finally {
        this.checkInFlight = null;
      }
    })();

    return this.checkInFlight;
  }

  async checkNow({ silent = false } = {}) {
    this.ensureNetworkActive('manual-check');
    const manual = normalizeBaseUrl(this.settings.serverUrl);
    const base = manual || normalizeBaseUrl(this.status.serverUrl);

    if (!base) {
      if (!silent) this.setStatus({ phase: 'discovering', message: '尚未发现更新服务器，正在等待 multicast；也可以手动填写服务器地址。' });
      return null;
    }

    try {
      const version = await this.resolveLatestVersion(base);
      if (!version) {
        if (!silent) this.setStatus({ phase: 'up-to-date', message: '服务器尚未发布任何版本。' });
        return null;
      }
      return await this.handleReleasePush(base, version, 'manual');
    } catch (err) {
      if (!silent) this.setStatus({ phase: 'error', message: `无法检查服务器：${err.message}` });
      return null;
    }
  }

  async downloadNow() {
    if (!this.canApply) return false;
    if (!this.status.availableVersion) await this.checkNow();
    if (!this.status.availableVersion) return false;
    if (!this.updater) return false;
    await this.updater.downloadUpdate();
    return true;
  }

  async installNow() {
    if (!this.canApply || this.status.phase !== 'downloaded' || this.installingNative) return false;
    if (!this.updater) return false;
    const updater=this.updater,version=this.status.downloadedVersion,feed=this.updaterFeedUrl;
    const current=()=>this.canApply&&this.status.phase==='downloaded'&&this.updater===updater&&this.status.downloadedVersion===version&&this.updaterFeedUrl===feed;
    this.installingNative=true;
    let drain=null;
    const failed=async(message)=>{
      if(drain?.drained){try{await this.nativeReplacementFailed(drain.token);}catch{}}
      this.installingNative=false;this.setStatus({message});return false;
    };
    try{
      if(typeof this.prepareNativeReplacement==='function'){
        drain=await this.prepareNativeReplacement();
        if(!drain?.drained)return failed('配对工程助手尚未退出，请稍后重试更新。');
      }
      if(!current())return failed('下载版本已变更，请重新确认当前更新。');
      setImmediate(()=>{
        if(!current()){void failed('下载版本已变更，请重新确认当前更新。');return;}
        try{updater.quitAndInstall(false,true);}
        catch{void failed('安装程序未能启动，请重试更新。');}
      });
      return true;
    }catch{return failed('安装前未能关闭配对工程助手，请稍后重试。');}
  }

  configureUpdater(feedUrl) {
    if (this.updater && this.updaterFeedUrl === feedUrl) {
      this.updater.autoDownload = !!this.settings.autoDownload && this.canApply;
      this.updater.autoInstallOnAppQuit = false;
      return this.updater;
    }

    if (this.updater) {
      try { this.updater.removeAllListeners(); } catch {}
    }

    const updater = new NsisUpdater({
      provider: 'generic',
      url: feedUrl
    });

    updater.autoDownload = !!this.settings.autoDownload && this.canApply;
    // Project/data safety: downloading may be automatic, installing never is.
    // A normal application quit must not launch an NSIS replacement/uninstall
    // transaction. Installation only happens through the explicit Install action.
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    updater.allowPrerelease = false;
    updater.disableWebInstaller = true;

    this.updater = updater;
    this.updaterFeedUrl = feedUrl;
    this.bindUpdaterEvents(updater);
    return updater;
  }

  bindUpdaterEvents(updater) {
    updater.on('checking-for-update', () => {
      this.setStatus({ phase: 'checking', message: '正在检查已验证版本…' });
    });

    updater.on('update-available', info => {
      this.setStatus({
        phase: this.settings.autoDownload ? 'downloading' : 'available',
        availableVersion: info.version,
        message: this.settings.autoDownload
          ? `正在下载 ${info.version}…`
          : `更新 ${info.version} 已验证，等待下载。`
      });
    });

    updater.on('update-not-available', () => {
      this.setStatus({
        phase: 'up-to-date',
        availableVersion: null,
        message: `当前版本 ${this.app.getVersion()} 已是最新版本。`
      });
    });

    updater.on('download-progress', p => {
      this.setStatus({
        phase: 'downloading',
        progress: Number(p.percent) || 0,
        bytesPerSecond: Number(p.bytesPerSecond) || 0,
        transferred: Number(p.transferred) || 0,
        total: Number(p.total) || 0,
        message: `正在下载 ${this.status.availableVersion || '更新'}：${(Number(p.percent) || 0).toFixed(1)}%`
      });
    });

    updater.on('update-downloaded', info => {
      this.setStatus({
        phase: 'downloaded',
        downloadedVersion: info.version,
        availableVersion: info.version,
        progress: 100,
        message: `版本 ${info.version} 已下载并校验完成。保存工程后可重启安装。`
      });
    });

    updater.on('error', err => {
      this.setStatus({
        phase: 'error',
        message: `electron-updater：${err.message}`
      });
    });
  }

}

module.exports = { LanUpdateClient, normalizeBaseUrl, compareVersions };
