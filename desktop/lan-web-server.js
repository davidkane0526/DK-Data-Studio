const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { ScopedProjectFollower } = require('./lan-project-follower');
const { normalizeDeviceId, extractMessageId, buildMetadataResponse } = require('./windows-network-discovery');
const { LanDiscoveryService, BASIC_DEVICE, isPrivateIPv4 } = require('./lan-discovery-service');

function randomPairKey() {
  return String(crypto.randomInt(1000, 10000));
}

function lanIPv4Addresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal && isPrivateIPv4(item.address)) out.push(item.address);
    }
  }
  return [...new Set(out)];
}

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  return {
    '.html':'text/html; charset=utf-8',
    '.js':'application/javascript; charset=utf-8',
    '.css':'text/css; charset=utf-8',
    '.json':'application/json; charset=utf-8',
    '.dkplugin':'application/zip',
    '.svg':'image/svg+xml',
    '.png':'image/png',
    '.jpg':'image/jpeg',
    '.jpeg':'image/jpeg',
    '.webp':'image/webp',
    '.ico':'image/x-icon',
    '.map':'application/json; charset=utf-8'
  }[ext] || 'application/octet-stream';
}

function readBody(req, maxBytes = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('request too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function requestLocalIPv4(req) {
  const raw = String(req?.socket?.localAddress || '').replace(/^::ffff:/, '');
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(raw)) return raw;
  return lanIPv4Addresses()[0] || '127.0.0.1';
}

class LanWebServer extends EventEmitter {
  constructor({ app, BrowserWindow }) {
    super();
    this.app = app;
    this.BrowserWindow = BrowserWindow;
    this.root = app.getAppPath();
    this.settingsPath = path.join(app.getPath('userData'), 'lan-web-settings.json');
    this.settings = this.readSettings();
    this.server = null;
    this.projectFollower = null;
    this.pairKey = randomPairKey();
    this.tokens = new Set();
    this.lastError = '';
    this.discovery = new LanDiscoveryService({
      deviceId: this.settings.deviceId,
      getHttpPort: () => Number(this.settings.port) || 45910,
      deviceName: 'DK Data Studio',
      hostnamePrefix: 'dk-data-studio'
    });
    // deviceId is generated once in readSettings() and persisted. SSDP/UPnP
    // therefore exposes the same UDN after each restart.
    this.persist();
  }

  readSettings() {
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')); } catch {}
    return {
      enabled: !!saved.enabled,
      mode: saved.mode==='project'?'project':'independent',
      noKey: saved.mode==='project'?false:!!saved.noKey,
      port: Math.max(1024, Math.min(65535, Number(saved.port) || 45910)),
      deviceId: normalizeDeviceId(saved.deviceId) || crypto.randomUUID()
    };
  }

  persist() {
    fs.mkdirSync(path.dirname(this.settingsPath), { recursive: true });
    fs.writeFileSync(this.settingsPath, JSON.stringify(this.settings, null, 2) + '\n', 'utf8');
  }

  getStatus() {
    const port = Number(this.settings.port) || 45910;
    const follower=this.projectFollower;
    return {
      running: !!this.server,
      mode:this.settings.mode,
      supportsCurrentProject:true,
      canOpenBrowser:!!follower,
      canSharePublicProjectTables:!!follower?.paired(),
      sharingCurrentProject:!!follower?.active(),
      enabled: !!this.settings.enabled,
      noKey: !!this.settings.noKey,
      key: this.settings.noKey ? '' : (follower?.key||this.pairKey),
      port,
      urls: follower?[follower.origin+'/']:(this.server ? lanIPv4Addresses().map(ip => `http://${ip}:${port}/`) : []),
      localhostUrl: `http://127.0.0.1:${port}/`,
      pairedClients: follower?Number(!!follower.paired()):this.tokens.size,
      networkDiscovery: this.discovery?.getStatus?.() || null,
      error: this.lastError
    };
  }

  getSettings() {
    return {
      enabled: !!this.settings.enabled,
      noKey: !!this.settings.noKey,
      mode:this.settings.mode,supportsCurrentProject:true,
      port: Number(this.settings.port) || 45910
    };
  }

  broadcast() {
    const status = this.getStatus();
    for (const win of this.BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('lanweb:status', status);
    }
    this.emit('status', status);
  }

  async setSettings(next = {}) {
    const wasRunning = !!this.server;
    const oldPort = this.settings.port,oldMode=this.settings.mode;
    if(next.mode!==undefined){if(!['project','independent'].includes(next.mode))throw Error('不支持的网页版模式。');this.settings.mode=next.mode;}
    if (next.enabled !== undefined) this.settings.enabled = !!next.enabled;
    if (next.noKey !== undefined) this.settings.noKey = !!next.noKey;
    if(this.settings.mode==='project')this.settings.noKey=false;
    const port = Number(next.port);
    if (Number.isFinite(port)) this.settings.port = Math.max(1024, Math.min(65535, Math.round(port)));
    this.persist();

    if (next.noKey !== undefined) this.tokens.clear();

    if (this.settings.enabled) {
      if (wasRunning && (oldPort !== this.settings.port||oldMode!==this.settings.mode)) {
        await this.stop(false);
        await this.start(false);
      } else if (!wasRunning) {
        await this.start(false);
      }
    } else if (wasRunning) {
      await this.stop(false);
    }
    this.broadcast();
    return this.getStatus();
  }

  regenerateKey() {
    if(this.projectFollower){this.projectFollower.rotate();return this.getStatus();}
    this.pairKey = randomPairKey();
    this.tokens.clear();
    this.broadcast();
    return this.getStatus();
  }

  async start(persistEnabled = true) {
    if (this.server) return this.getStatus();
    if (!this.settings.noKey) {
      this.pairKey = randomPairKey();
      this.tokens.clear();
    }
    if (persistEnabled) {
      this.settings.enabled = true;
      this.persist();
    }
    this.lastError = '';

    const project=this.settings.mode==='project'?new ScopedProjectFollower({port:Number(this.settings.port),notify:()=>this.broadcast()}):null;
    const server = http.createServer(project?{maxHeaderSize:16*1024,headersTimeout:4000,requestTimeout:12000,keepAliveTimeout:1000}:{},(req, res) => {
      const handled=project?project.handle(req,res):this.handleRequest(req,res);
      handled.catch(err => {
        try {
          res.writeHead(500, { 'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'no-store' });
          res.end(project?'当前工程请求失败。':`LAN web server error: ${err.message}`);
        } catch {}
      });
    });

    if(project){server.maxConnections=24;server.maxHeadersCount=24;server.maxRequestsPerSocket=32;}
    await new Promise((resolve, reject) => {
      const onError = err => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(this.settings.port, project?'127.0.0.1':'0.0.0.0');
    }).catch(err => {
      project?.retire();
      this.lastError = err.message;
      this.settings.enabled = false;
      this.persist();
      throw err;
    });

    this.server = server;this.projectFollower=project;
    if(project){this.broadcast();return this.getStatus();}

    // Discovery is automatic whenever LAN web access starts. SSDP/UPnP is
    // used for Windows Network discovery and mDNS/DNS-SD publishes the .local
    // endpoint. Discovery failures are isolated from the HTTP service.
    try {
      await this.discovery.start();
    } catch (err) {
      console.warn('LAN web discovery:', err.message);
    }

    this.broadcast();
    return this.getStatus();
  }

  async stop(persistEnabled = true) {
    if (persistEnabled) {
      this.settings.enabled = false;
      this.persist();
    }
    const server = this.server;
    this.server = null;
    this.projectFollower?.retire();this.projectFollower=null;
    this.tokens.clear();

    try { await this.discovery.stop(); } catch (err) { console.warn('LAN web discovery stop:', err.message); }

    if (server) {
      await new Promise(resolve => {
        let settled=false;
        const done=()=>{if(settled)return;settled=true;resolve();};
        try{
          server.close(done);
          // Shutdown owns the complete HTTP lifetime. Do not leave keep-alive
          // or active LAN clients holding the Electron main process open.
          server.closeIdleConnections?.();
          server.closeAllConnections?.();
        }catch{done();}
      });
    }
    this.broadcast();
    return this.getStatus();
  }

  isAuthorized(req) {
    if (this.settings.noKey) return true;
    const cookie = String(req.headers.cookie || '');
    const m = cookie.match(/(?:^|;\s*)dkds_pair=([a-f0-9]+)/i);
    return !!(m && this.tokens.has(m[1]));
  }

  pairPage(errorText = '') {
    const noKey = this.settings.noKey;
    return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DK Data Studio · LAN</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:#f4f7fb;color:#1f2937}
.wrap{min-height:100vh;display:grid;place-items:center;padding:24px}
.card{width:min(420px,92vw);background:#fff;border:1px solid #dbe3ef;border-radius:16px;box-shadow:0 20px 60px rgba(15,23,42,.12);padding:26px}
h1{font-size:20px;margin:0 0 7px}.sub{font-size:12px;color:#667085;line-height:1.6;margin-bottom:18px}
.key{width:100%;box-sizing:border-box;height:52px;text-align:center;font-size:24px;letter-spacing:8px;border:1px solid #bfcbe0;border-radius:9px;outline:none}
.key:focus{border-color:#4772e6;box-shadow:0 0 0 3px rgba(71,114,230,.13)}
button{margin-top:10px;width:100%;height:42px;border:0;border-radius:8px;background:#315efb;color:white;font-weight:700;cursor:pointer}
.err{min-height:20px;margin-top:8px;color:#b42318;font-size:11px}.foot{font-size:10px;color:#98a2b3;margin-top:16px;line-height:1.5}
</style></head>
<body><div class="wrap"><div class="card">
<h1>DK Data Studio</h1>
<div class="sub">${noKey ? '桌面端已关闭配对 Key，点击进入网页版。' : '请输入桌面端“局域网网页版”面板显示的 4 位配对 Key。'}</div>
${noKey ? '<button id="enter">进入网页版</button>' : '<input id="key" class="key" inputmode="numeric" maxlength="4" autocomplete="one-time-code" autofocus><button id="enter">配对并进入</button>'}
<div id="err" class="err">${errorText}</div>
<div class="foot">该页面只在当前局域网中提供。分析、寻峰、TER、导入和导出均在浏览器本地运行。</div>
</div></div>
<script>
async function go(){
  ${noKey ? "location.href='/app/';return;" : `
  const key=document.getElementById('key').value.trim();
  const r=await fetch('/api/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key})});
  if(r.ok){location.href='/app/';return;}
  const j=await r.json().catch(()=>({error:'配对失败'}));document.getElementById('err').textContent=j.error||'配对失败';`}
}
document.getElementById('enter').onclick=go;
document.getElementById('key')?.addEventListener('keydown',e=>{if(e.key==='Enter')go();});
</script></body></html>`;
  }

  safeStaticPath(urlPath) {
    const clean = decodeURIComponent(urlPath.split('?')[0]);
    if (clean === '/app/') return path.join(this.root, 'src', 'index.html');
    if (['/assets/dkds-icon.png', '/sdk/platform-presentation-contract.js',
      '/sdk/theme-contract.js', '/sdk/theme-coverage-contract.js'].includes(clean))
      return path.join(this.root, clean.slice(1));
    if (clean.startsWith('/app/')) {
      const rel = clean.slice('/app/'.length);
      const normalized = path.normalize(rel).replace(/^([.][.][/\\])+/, '');
      const base = path.join(this.root, 'src');
      const target = path.join(base, normalized);
      if (!target.startsWith(base)) return null;
      return target;
    }
    if (clean.startsWith('/node_modules/')) {
      const rel = clean.slice('/node_modules/'.length);
      const normalized = path.normalize(rel).replace(/^([.][.][/\\])+/, '');
      const base = path.join(this.root, 'node_modules');
      const target = path.join(base, normalized);
      if (!target.startsWith(base)) return null;
      return target;
    }
    return null;
  }

  upnpDeviceXml(ip) {
    const esc=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
    const port=Number(this.settings.port)||45910;
    const baseUrl=`http://${ip}:${port}/`;
    const friendlyName=`DK Data Studio - ${os.hostname()}`;
    return `<?xml version="1.0" encoding="utf-8"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <specVersion><major>1</major><minor>0</minor></specVersion>
  <URLBase>${esc(baseUrl)}</URLBase>
  <device>
    <deviceType>${BASIC_DEVICE}</deviceType>
    <friendlyName>${esc(friendlyName)}</friendlyName>
    <manufacturer>DK</manufacturer>
    <modelDescription>DK Data Studio LAN Web Interface</modelDescription>
    <modelName>DK Data Studio</modelName>
    <modelNumber>${esc(this.app.getVersion())}</modelNumber>
    <UDN>uuid:${esc(this.settings.deviceId)}</UDN>
    <presentationURL>${esc(baseUrl)}</presentationURL>
  </device>
</root>`;
  }

  async handleRequest(req, res) {
    const u = new URL(req.url, 'http://localhost');

    // UPnP device description is public discovery metadata, not application
    // data, so it intentionally stays outside the pairing gate.
    if (req.method === 'GET' && u.pathname === '/upnp/device.xml') {
      const ip=requestLocalIPv4(req);
      const xml=this.upnpDeviceXml(ip);
      res.writeHead(200,{
        'Content-Type':'application/xml; charset=utf-8',
        'Content-Length':Buffer.byteLength(xml),
        'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff'
      });
      res.end(xml);
      return;
    }

    // WSD metadata exchange is intentionally outside the pairing gate. It only
    // describes the device and provides the same presentation URL users could
    // already see in the LAN web panel; app data remains protected by pairing.
    if (u.pathname === '/wsd') {
      if (req.method === 'GET') {
        res.writeHead(302, { Location:'/', 'Cache-Control':'no-store' });
        res.end();
        return;
      }
      if (req.method === 'POST') {
        const body = (await readBody(req, 64 * 1024)).toString('utf8');
        const ip = requestLocalIPv4(req);
        const presentationUrl = `http://${ip}:${Number(this.settings.port) || 45910}/`;
        const xml = buildMetadataResponse({
          deviceId: this.settings.deviceId,
          version: this.app.getVersion(),
          presentationUrl,
          requestMessageId: extractMessageId(body),
          friendlyName: `DK Data Studio · ${os.hostname()}`
        });
        res.writeHead(200, {
          'Content-Type':'application/soap+xml; charset=utf-8',
          'Content-Length':Buffer.byteLength(xml),
          'Cache-Control':'no-store',
          'X-Content-Type-Options':'nosniff'
        });
        res.end(xml);
        return;
      }
    }

    if (req.method === 'GET' && u.pathname === '/health') {
      res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
      res.end(JSON.stringify({ ok:true, app:'DK Data Studio', version:this.app.getVersion(), noKey:this.settings.noKey }));
      return;
    }

    if (req.method === 'POST' && u.pathname === '/api/pair') {
      if (this.settings.noKey) {
        res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok:true }));
        return;
      }
      let payload = {};
      try { payload = JSON.parse((await readBody(req)).toString('utf8')); } catch {}
      if (String(payload.key || '') !== this.pairKey) {
        res.writeHead(403, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
        res.end(JSON.stringify({ ok:false, error:'配对 Key 不正确' }));
        return;
      }
      const token = crypto.randomBytes(24).toString('hex');
      this.tokens.add(token);
      res.writeHead(200, {
        'Content-Type':'application/json; charset=utf-8',
        'Cache-Control':'no-store',
        'Set-Cookie':`dkds_pair=${token}; HttpOnly; SameSite=Lax; Path=/`
      });
      res.end(JSON.stringify({ ok:true }));
      this.broadcast();
      return;
    }

    if (req.method === 'POST' && u.pathname === '/api/logout') {
      const cookie = String(req.headers.cookie || '');
      const m = cookie.match(/(?:^|;\s*)dkds_pair=([a-f0-9]+)/i);
      if (m) this.tokens.delete(m[1]);
      res.writeHead(200, {
        'Content-Type':'application/json; charset=utf-8',
        'Set-Cookie':'dkds_pair=; Max-Age=0; Path=/'
      });
      res.end(JSON.stringify({ ok:true }));
      this.broadcast();
      return;
    }

    if (u.pathname === '/' || u.pathname === '/pair') {
      if (this.isAuthorized(req)) {
        res.writeHead(302, { Location:'/app/' });
        res.end();
        return;
      }

      // QR share links may contain the current four-digit key. A matching
      // key establishes the same HttpOnly pairing cookie as the manual form,
      // so scanning the QR can enter the web app directly.
      const qrKey=String(u.searchParams.get('key')||'');
      if (!this.settings.noKey && qrKey && qrKey === this.pairKey) {
        const token = crypto.randomBytes(24).toString('hex');
        this.tokens.add(token);
        res.writeHead(302, {
          Location:'/app/',
          'Cache-Control':'no-store',
          'Set-Cookie':`dkds_pair=${token}; HttpOnly; SameSite=Lax; Path=/`
        });
        res.end();
        this.broadcast();
        return;
      }

      if (this.settings.noKey) {
        res.writeHead(302, { Location:'/app/' });
        res.end();
        return;
      }

      res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store' });
      res.end(this.pairPage());
      return;
    }

    if (!this.isAuthorized(req)) {
      res.writeHead(302, { Location:'/' });
      res.end();
      return;
    }

    if (u.pathname === '/app') {
      res.writeHead(302, { Location:'/app/' + u.search, 'Cache-Control':'no-store' });
      res.end();
      return;
    }
    const filePath = this.safeStaticPath(u.pathname);
    if (!filePath) {
      res.writeHead(404, { 'Content-Type':'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    let stat;
    try { stat = fs.statSync(filePath); } catch {
      res.writeHead(404, { 'Content-Type':'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Type':'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    res.writeHead(200, {
      'Content-Type': mimeFor(filePath),
      'Content-Length': stat.size,
      'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff'
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

module.exports = { LanWebServer, randomPairKey, lanIPv4Addresses };
