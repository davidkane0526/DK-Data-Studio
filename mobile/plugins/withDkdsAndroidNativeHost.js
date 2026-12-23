const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

function findFile(root, name) {
  if (!fs.existsSync(root)) return null;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    } else if (entry.name === name) return full;
  }
  return null;
}

function kotlinSource(packageName) {
  return `package ${packageName}

import android.app.Activity
import android.content.Intent
import android.content.Context
import android.net.Uri\nimport android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Debug
import android.os.Process
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.content.ContentValues
import android.graphics.Bitmap
import android.provider.MediaStore
import android.view.PixelCopy
import java.io.File
import java.io.FileOutputStream
import android.provider.OpenableColumns
import android.provider.DocumentsContract
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.bridge.WritableNativeArray
import com.facebook.react.bridge.WritableNativeMap
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.InputStream
import java.io.ByteArrayOutputStream
import java.net.InetAddress\nimport java.net.InetSocketAddress\nimport java.net.SocketTimeoutException
import java.net.HttpURLConnection
import java.net.URL
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject
import kotlin.concurrent.thread

private object DkdsLocalWebServer {
  private data class Settings(val enabled:Boolean=false,val noKey:Boolean=false,val port:Int=45910)
  @Volatile private var socket: ServerSocket? = null
  @Volatile private var port: Int = 0
  @Volatile private var lastError: String = ""
  @Volatile private var noKey: Boolean = false
  @Volatile private var pairKey: String = randomPairKey()
  private val tokens = ConcurrentHashMap.newKeySet<String>()
  private var badPairAttempts=0
  private var pairLockUntil=0L
  @Synchronized private fun authorizePair(key:String):Boolean {
    val now=System.currentTimeMillis()
    if(now<pairLockUntil)return false
    if(key==pairKey){badPairAttempts=0;return true}
    badPairAttempts+=1
    if(badPairAttempts>=5){badPairAttempts=0;pairLockUntil=now+60000L}
    return false
  }

  private fun randomPairKey(): String = (1000 + java.security.SecureRandom().nextInt(9000)).toString()
  private fun prefs(context: Context)=context.getSharedPreferences("dkds-lan-web-settings",Context.MODE_PRIVATE)
  private fun readSettings(context: Context): Settings {
    val p=prefs(context); return Settings(p.getBoolean("enabled",false),p.getBoolean("noKey",false),p.getInt("port",45910).coerceIn(1024,65535))
  }
  private fun saveSettings(context: Context,settings: Settings){prefs(context).edit().putBoolean("enabled",settings.enabled).putBoolean("noKey",settings.noKey).putInt("port",settings.port).apply()}
  private fun lanAddresses(): List<String> {
    val out=linkedSetOf<String>()
    try {
      val nets=java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())
      for(net in nets) if(net.isUp && !net.isLoopback) for(addr in java.util.Collections.list(net.inetAddresses)) if(addr is java.net.Inet4Address && !addr.isLoopbackAddress && addr.isSiteLocalAddress) out.add(addr.hostAddress ?: continue)
    } catch (_:Throwable) {}
    return out.toList()
  }
  private fun baseUrls(currentPort:Int): List<String> = lanAddresses().map { "http://$it:$currentPort/" }
  private fun authUrl(base:String):String = if(noKey) base else base + "?key=" + pairKey
  private fun browserUrl():String = authUrl(baseUrls(port).firstOrNull() ?: "http://127.0.0.1:$port/")

  private fun verifyLoopback(currentPort:Int) {
    var last:Throwable?=null
    repeat(8){
      try {
        Socket().use { probe ->
          probe.connect(java.net.InetSocketAddress("127.0.0.1",currentPort),900);probe.soTimeout=1200
          val request="GET /__dkds_health HTTP/1.1\\r\\nHost: 127.0.0.1\\r\\nConnection: close\\r\\n\\r\\n"
          probe.getOutputStream().write(request.toByteArray(StandardCharsets.US_ASCII));probe.getOutputStream().flush()
          val first=BufferedReader(InputStreamReader(probe.getInputStream(),StandardCharsets.US_ASCII)).readLine() ?: ""
          if(first.contains(" 200 "))return
          throw IllegalStateException("健康检查返回：$first")
        }
      } catch(error:Throwable){last=error;Thread.sleep(70)}
    }
    throw IllegalStateException("网页服务已监听，但本机健康检查失败：\${last?.message ?: "unknown"}",last)
  }

  @Synchronized fun start(context: ReactApplicationContext, persistEnabled:Boolean=true): WritableMap {
    if (socket?.isClosed == false && port > 0) return status(context)
    lastError = ""
    try { context.assets.open("dkds/index.html").use { if (it.read() < 0) throw IllegalStateException("本机网页版入口文件为空。") } }
    catch (error: Throwable) { lastError = "APK 未包含完整网页版资源：\${error.message ?: error.javaClass.simpleName}"; throw IllegalStateException(lastError,error) }
    var settings=readSettings(context)
    if(persistEnabled&&!settings.enabled){settings=settings.copy(enabled=true);saveSettings(context,settings)}
    noKey=settings.noKey
    pairKey=randomPairKey();tokens.clear();badPairAttempts=0;pairLockUntil=0L;DkdsLanTcp.closeAll()
    val server=ServerSocket().apply { reuseAddress=true; bind(java.net.InetSocketAddress("0.0.0.0",settings.port),24) }
    socket=server;port=server.localPort
    thread(name="dkds-lan-web",isDaemon=true){while(!server.isClosed){try{val client=server.accept();thread(name="dkds-lan-web-client",isDaemon=true){serve(context,client)}}catch(error:Throwable){if(!server.isClosed)lastError="局域网网页服务连接异常：\${error.message ?: error.javaClass.simpleName}"}}}
    try { verifyLoopback(port) } catch(error:Throwable) { try{server.close()}catch(_:Throwable){};socket=null;port=0;lastError=error.message ?: error.javaClass.simpleName;if(persistEnabled)saveSettings(context,settings.copy(enabled=false));throw error }
    return status(context)
  }

  fun startIfEnabled(context: ReactApplicationContext){if(readSettings(context).enabled)thread(name="dkds-lan-web-autostart",isDaemon=true){try{start(context,false)}catch(error:Throwable){markError(error)}}}
  fun markError(error: Throwable) { lastError = error.message ?: error.javaClass.simpleName }
  fun error(): String = lastError

  @Synchronized fun stop(context: Context,persistEnabled:Boolean=true) {
    if(persistEnabled){val s=readSettings(context);saveSettings(context,s.copy(enabled=false))}
    try { socket?.close() } catch (_: Throwable) {}
    socket=null;port=0;tokens.clear();DkdsLanTcp.closeAll();lastError=""
  }

  @Synchronized fun applySettings(context: ReactApplicationContext,enabled:Boolean,nextNoKey:Boolean,nextPort:Int):WritableMap {
    val normalized=nextPort.coerceIn(1024,65535);val before=readSettings(context);val next=Settings(enabled,nextNoKey,normalized);saveSettings(context,next)
    val mustRestart=socket?.isClosed==false && (before.port!=normalized || before.noKey!=nextNoKey)
    if(mustRestart)stop(context,false)
    noKey=nextNoKey
    if(enabled && socket?.isClosed!=false)start(context,false) else if(!enabled && socket?.isClosed==false)stop(context,false)
    return status(context)
  }

  fun regenerateKey(context:ReactApplicationContext):WritableMap {pairKey=randomPairKey();tokens.clear();badPairAttempts=0;pairLockUntil=0L;DkdsLanTcp.closeAll();return status(context)}

  fun status(context: Context): WritableMap {
    val settings=readSettings(context);val running=socket?.isClosed==false&&port>0;val activePort=if(running)port else settings.port;val urls=if(running)baseUrls(activePort) else emptyList();val primary=urls.firstOrNull() ?: ""
    val arr=WritableNativeArray();urls.forEach{arr.pushString(it)}
    return WritableNativeMap().apply {
      putBoolean("running",running);putBoolean("enabled",settings.enabled);putBoolean("noKey",settings.noKey);putInt("port",activePort);putString("key",if(settings.noKey)"" else pairKey);putArray("urls",arr);putString("url",if(running&&primary.isNotBlank())authUrl(primary) else "");putString("localhostUrl",if(running)"http://127.0.0.1:$activePort/" else "");putString("browserUrl",if(running)browserUrl() else "");putInt("pairedClients",tokens.size);putBoolean("tcpGateway",running&&!noKey);putString("error",lastError)
    }
  }

  private fun cookieToken(headers:Map<String,String>):String {val cookie=headers["cookie"] ?: return "";return Regex("(?:^|;\\\\s*)dkds_pair=([A-Za-z0-9_-]+)").find(cookie)?.groupValues?.getOrNull(1) ?: ""}
  private fun queryKey(target:String):String {val q=target.substringAfter('?',"");for(piece in q.split('&')){val parts=piece.split('=',limit=2);if(parts.getOrNull(0)=="key")return try{URLDecoder.decode(parts.getOrNull(1)?:"","UTF-8")}catch(_:Throwable){parts.getOrNull(1)?:""}};return ""}
  private fun pairPage(errorText:String=""):ByteArray {
    val error=if(errorText.isBlank())"" else "<p style='color:#c24b47;font-size:12px'>"+errorText+"</p>"
    val html="<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>DK Data Studio · LAN</title><style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Microsoft YaHei,sans-serif;background:#f3f6fa;color:#1f2937}.wrap{min-height:100vh;display:grid;place-items:center;padding:20px}.card{width:min(390px,90vw);background:#fff;border-radius:16px;box-shadow:0 20px 60px rgba(15,23,42,.14);padding:24px}h1{font-size:19px;margin:0 0 6px}.sub{font-size:12px;color:#667085;line-height:1.6;margin-bottom:16px}input{width:100%;box-sizing:border-box;height:48px;text-align:center;font-size:22px;letter-spacing:7px;border:1px solid #c5cfdd;border-radius:9px}button{margin-top:10px;width:100%;height:42px;border:0;border-radius:9px;background:#096bfa;color:white;font-weight:700}</style></head><body><div class='wrap'><form class='card' method='get' action='/'><h1>DK Data Studio</h1><div class='sub'>输入 Studio 设备上显示的 4 位配对 Key。</div>"+error+"<input name='key' inputmode='numeric' maxlength='4' autocomplete='one-time-code' autofocus><button type='submit'>连接</button></form></div></body></html>"
    return html.toByteArray(StandardCharsets.UTF_8)
  }

  private fun readAsciiLine(input:BufferedInputStream):String? {
    val bytes=ByteArrayOutputStream()
    while(bytes.size()<8192){
      val c=input.read()
      if(c<0)return if(bytes.size()==0)null else throw IllegalArgumentException("Incomplete HTTP header line.")
      if(c==10)return bytes.toString("US-ASCII").trimEnd('\\r')
      bytes.write(c)
    }
    throw IllegalArgumentException("HTTP header line too long.")
  }
  private fun serve(context: ReactApplicationContext, client: Socket) {
    client.use { sock ->
      sock.soTimeout=13000
      val input=BufferedInputStream(sock.getInputStream())
      val first=readAsciiLine(input) ?: return
      val headers=linkedMapOf<String,String>()
      var headerCount=0
      while(true){
        val line=readAsciiLine(input) ?: throw IllegalArgumentException("Incomplete HTTP headers.")
        if(line.isEmpty())break
        if(++headerCount>64)throw IllegalArgumentException("Too many HTTP headers.")
        val at=line.indexOf(':')
        if(at>0)headers[line.substring(0,at).trim().lowercase()]=line.substring(at+1).trim()
      }
      val parts=first.split(" ")
      val method=parts.getOrNull(0) ?: ""
      val target=parts.getOrNull(1) ?: "/"
      val raw=target.substringBefore('?')
      if(raw=="/__dkds_health" && (method=="GET"||method=="HEAD"))
        return response(sock,200,"text/plain; charset=utf-8","ok".toByteArray())
      if(method!="GET"&&method!="HEAD"&&method!="POST")
        return response(sock,405,"text/plain; charset=utf-8","Method Not Allowed".toByteArray())
      val token=cookieToken(headers)
      if(!noKey){
        val key=if(method=="GET")queryKey(target) else ""
        if(key.isNotEmpty()){
          if(!authorizePair(key))return response(sock,200,"text/html; charset=utf-8",pairPage("配对 Key 不正确或正在限速，请稍后重试。"))
          val newToken=UUID.randomUUID().toString().replace("-","")
          tokens.add(newToken)
          return response(sock,302,"text/plain; charset=utf-8",ByteArray(0),
            mapOf("Location" to "/","Set-Cookie" to "dkds_pair=$newToken; Path=/; HttpOnly; SameSite=Strict"))
        }
        if(token.isEmpty()||!tokens.contains(token)){
          if(method=="GET"&&(raw=="/"||raw=="/index.html"))
            return response(sock,200,"text/html; charset=utf-8",pairPage())
          return response(sock,401,"text/plain; charset=utf-8","Pairing required".toByteArray())
        }
      }
      if(raw=="/__dkds_tcp"){
        if(method!="POST")return response(sock,405,"application/json; charset=utf-8",
          JSONObject().put("ok",false).put("error","POST required").toString().toByteArray())
        if(noKey||token.isEmpty()||!tokens.contains(token))
          return rpcError(sock,403,"Remote TCP access requires a paired browser and an enabled pairing Key.")
        val host=headers["host"] ?: return rpcError(sock,403,"Host header required.")
        val origin=headers["origin"] ?: return rpcError(sock,403,"Browser Origin header required.")
        if(origin!="http://"+host || headers["x-dkds-rpc"]!="tcp-v1")
          return rpcError(sock,403,"Invalid request origin or RPC header.")
        if(headers["content-type"]?.substringBefore(';')?.trim()?.lowercase()!="application/json")
          return rpcError(sock,400,"JSON request required.")
        val size=headers["content-length"]?.toIntOrNull() ?: return rpcError(sock,400,"Content-Length required.")
        if(size !in 2..1500000)return rpcError(sock,413,"TCP request exceeds the gateway size limit.")
        sock.soTimeout=130000
        val data=ByteArray(size)
        var off=0
        while(off<size){
          val n=input.read(data,off,size-off)
          if(n<0)return rpcError(sock,400,"Truncated TCP request body.")
          off+=n
        }
        try{
          val request=JSONObject(String(data,StandardCharsets.UTF_8))
          val value=DkdsLanTcp.execute(context,token,request)
          return response(sock,200,"application/json; charset=utf-8",
            JSONObject().put("ok",true).put("value",value).toString().toByteArray(StandardCharsets.UTF_8))
        }catch(error:Throwable){
          return rpcError(sock,if(error is SecurityException)403 else 400,error.message ?: "TCP gateway request failed.")
        }
      }
      if(method!="GET"&&method!="HEAD")
        return response(sock,405,"text/plain; charset=utf-8","Method Not Allowed".toByteArray())
      val decoded=try{URLDecoder.decode(raw,"UTF-8")}catch(_:Throwable){raw}
      val relative=decoded.trimStart('/').ifEmpty{"index.html"}
      if(relative.split('/').any{it==".."})return response(sock,403,"text/plain; charset=utf-8","Forbidden".toByteArray())
      val assetPath="dkds/$relative"
      val bytes=try{context.assets.open(assetPath).use{it.readBytes()}}
        catch(_:Throwable){return response(sock,404,"text/plain; charset=utf-8","Not Found".toByteArray())}
      response(sock,200,mime(relative),if(method=="HEAD")ByteArray(0) else bytes,emptyMap(),bytes.size)
    }
  }
  private fun rpcError(sock:Socket,status:Int,error:String){
    val bytes=JSONObject().put("ok",false).put("error",error).toString().toByteArray(StandardCharsets.UTF_8)
    response(sock,status,"application/json; charset=utf-8",bytes)
  }

  private fun mime(path:String):String=when(path.substringAfterLast('.',"").lowercase()){"html"->"text/html; charset=utf-8";"js"->"application/javascript; charset=utf-8";"css"->"text/css; charset=utf-8";"json"->"application/json; charset=utf-8";"svg"->"image/svg+xml";"png"->"image/png";"jpg","jpeg"->"image/jpeg";"webp"->"image/webp";"ico"->"image/x-icon";"woff2"->"font/woff2";else->"application/octet-stream"}
  private fun response(socket:Socket,status:Int,mime:String,body:ByteArray,headers:Map<String,String> = emptyMap(),contentLength:Int=body.size){val phrase=when(status){200->"OK";302->"Found";401->"Unauthorized";403->"Forbidden";404->"Not Found";405->"Method Not Allowed";else->"Error"};val output=BufferedOutputStream(socket.getOutputStream());val extra=headers.entries.joinToString(""){it.key+": "+it.value+"\\r\\n"};val head="HTTP/1.1 $status $phrase\\r\\nContent-Type: $mime\\r\\nContent-Length: $contentLength\\r\\nCache-Control: no-store\\r\\nConnection: close\\r\\nX-Content-Type-Options: nosniff\\r\\n"+extra+"\\r\\n";output.write(head.toByteArray(StandardCharsets.US_ASCII));output.write(body);output.flush()}
}

private object DkdsMcpServer {
  private data class Pending(val latch: CountDownLatch = CountDownLatch(1), @Volatile var body: String? = null, @Volatile var ok: Boolean = true)
  @Volatile private var socket: ServerSocket? = null
  @Volatile private var token: String = ""
  @Volatile private var port: Int = 0
  @Volatile private var error: String = ""
  private val pending = ConcurrentHashMap<String, Pending>()

  private fun localAddress(): String {
    try {
      val nets = java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())
      for (net in nets) if (net.isUp && !net.isLoopback) {
        for (addr in java.util.Collections.list(net.inetAddresses)) if (addr is java.net.Inet4Address && addr.isSiteLocalAddress && !addr.isLoopbackAddress) return addr.hostAddress ?: "127.0.0.1"
      }
    } catch (_: Throwable) {}
    return "127.0.0.1"
  }

  @Synchronized fun start(context: ReactApplicationContext, requestedToken: String): WritableMap {
    if (socket?.isClosed == false && port > 0) return status()
    val cleanToken = requestedToken.trim()
    if (cleanToken.isEmpty()) throw IllegalArgumentException("MCP Token 不能为空。")
    if (cleanToken.length > 256) throw IllegalArgumentException("MCP Token 不能超过 256 个字符。")
    token = cleanToken; error = ""
    val server = ServerSocket().apply { reuseAddress = true; bind(java.net.InetSocketAddress("0.0.0.0", 8766), 24) }
    socket = server; port = server.localPort
    thread(name = "dkds-mcp-server", isDaemon = true) {
      while (!server.isClosed) {
        try { val client = server.accept(); thread(name = "dkds-mcp-client", isDaemon = true) { serve(context, client) } }
        catch (e: Throwable) { if (!server.isClosed) error = e.message ?: e.javaClass.simpleName }
      }
    }
    return status()
  }

  @Synchronized fun stop() { try { socket?.close() } catch (_: Throwable) {}; socket = null; port = 0; token = ""; pending.values.forEach { it.latch.countDown() }; pending.clear() }
  fun status(): WritableMap {
    val running = socket?.isClosed == false && port > 0
    return WritableNativeMap().apply { putBoolean("running", running); putInt("port", if (running) port else 0); putString("url", if (running) "http://" + localAddress() + ":" + port + "/mcp" else ""); putString("error", error); putString("tokenHeader", "x-dkds-token") }
  }
  fun respond(id: String, ok: Boolean, body: String): Boolean { val row = pending[id] ?: return false; row.ok = ok; row.body = body; row.latch.countDown(); return true }

  private fun serve(context: ReactApplicationContext, client: Socket) {
    client.use { sock ->
      try {
        sock.soTimeout = 20000
        val input = BufferedInputStream(sock.getInputStream())
        val first = readLine(input) ?: return
        val headers = linkedMapOf<String,String>()
        while (true) { val line = readLine(input) ?: break; if (line.isEmpty()) break; val idx=line.indexOf(':'); if(idx>0) headers[line.substring(0,idx).trim().lowercase()] = line.substring(idx+1).trim() }
        val parts=first.split(" "); val method=parts.getOrNull(0) ?: ""; val path=parts.getOrNull(1) ?: ""
        if(method!="POST" || path.substringBefore('?')!="/mcp") return write(sock,404,"{\\\"error\\\":\\\"Not Found\\\"}")
        if(headers["x-dkds-token"] != token) return write(sock,401,"{\\\"error\\\":\\\"Unauthorized\\\"}")
        val length=(headers["content-length"]?.toIntOrNull() ?: 0).coerceAtLeast(0)
        if(length<=0 || length>16*1024*1024) return write(sock,413,"{\\\"error\\\":\\\"Invalid body size\\\"}")
        val bytes=ByteArray(length); var offset=0; while(offset<length){ val n=input.read(bytes,offset,length-offset); if(n<0) break; offset+=n }
        if(offset!=length) return write(sock,400,"{\\\"error\\\":\\\"Incomplete request\\\"}")
        val protocol=headers["mcp-protocol-version"] ?: "2025-06-18"
        if(protocol!="2025-06-18" && protocol!="2025-11-25") return write(sock,400,"{\\\"error\\\":\\\"Unsupported MCP protocol\\\"}")
        val requestId=UUID.randomUUID().toString(); val wait=Pending(); pending[requestId]=wait
        val payload=WritableNativeMap().apply { putString("id",requestId); putString("body",String(bytes,StandardCharsets.UTF_8)); putString("protocolVersion",protocol) }
        val event=WritableNativeMap().apply { putString("event","mcpRequest"); putMap("payload",payload) }
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("DkdsNativeHostEvent",event)
        if(!wait.latch.await(120,TimeUnit.SECONDS)) { pending.remove(requestId); return write(sock,504,"{\\\"error\\\":\\\"Core MCP timeout\\\"}") }
        pending.remove(requestId); val body=wait.body ?: "null"; write(sock, if(wait.ok) 200 else 500, body, protocol)
      } catch (e: Throwable) { error=e.message ?: e.javaClass.simpleName; try { write(sock,500,"{\\\"error\\\":\\\"MCP server error\\\"}") } catch (_: Throwable) {} }
    }
  }
  private fun readLine(input: BufferedInputStream): String? {
    val out=ByteArrayOutputStream(); while(true){ val b=input.read(); if(b<0)return if(out.size()==0)null else String(out.toByteArray(),StandardCharsets.US_ASCII); if(b==10)break; if(b!=13){if(out.size()>8192)throw IllegalArgumentException("HTTP header line too long");out.write(b)} }; return String(out.toByteArray(),StandardCharsets.US_ASCII)
  }
  private fun write(sock: Socket, status: Int, body: String, protocol: String = "2025-06-18") {
    val data=body.toByteArray(StandardCharsets.UTF_8); val phrase=when(status){200->"OK";400->"Bad Request";401->"Unauthorized";404->"Not Found";413->"Payload Too Large";504->"Gateway Timeout";else->"Error"}
    val out=BufferedOutputStream(sock.getOutputStream()); val head="HTTP/1.1 "+status+" "+phrase+"\\r\\nContent-Type: application/json; charset=utf-8\\r\\nContent-Length: "+data.size+"\\r\\nMCP-Protocol-Version: "+protocol+"\\r\\nConnection: close\\r\\n\\r\\n"; out.write(head.toByteArray(StandardCharsets.US_ASCII)); out.write(data); out.flush()
  }
}

class DkdsNativeHostModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context), ActivityEventListener {
  private val openRequest = 7311
  private val saveRequest = 7312
  private val treeRequest = 7313
  private var openPromise: Promise? = null
  private var treePromise: Promise? = null
  private var savePromise: Promise? = null
  private var saveBytes: ByteArray? = null
  private data class DataReadSession(val token:String,val uri:Uri,val size:Long,var stream:InputStream,var offset:Long=0L,@Volatile var touchedAt:Long=System.currentTimeMillis())
  private var appUpdateManager:DkdsAppUpdateManager?=null
  private fun appUpdater():DkdsAppUpdateManager {
    val activity=reactApplicationContext.currentActivity ?: throw IllegalStateException("当前 Android Activity 不可用")
    return appUpdateManager ?: DkdsAppUpdateManager(activity).also{appUpdateManager=it}
  }
  private var uiHotManager:DkdsUiHotUpdateManager?=null
  private fun uiHotUpdater():DkdsUiHotUpdateManager {
    val activity=reactApplicationContext.currentActivity ?: throw IllegalStateException("Android Activity 不可用")
    return uiHotManager ?: DkdsUiHotUpdateManager(activity).also{uiHotManager=it}
  }
  private val dataReadSessions = ConcurrentHashMap<String, DataReadSession>()
  private data class TcpSession(val id:String,val socket:Socket,@Volatile var busy:Boolean=false)
  private val tcpSessions = ConcurrentHashMap<String, TcpSession>()
  private val dataReadTtlMs = 5L * 60L * 1000L

  private fun documentSize(uri:Uri, hint:Long):Long {
    if(hint>0)return hint
    try { context.contentResolver.openAssetFileDescriptor(uri,"r")?.use { afd -> if(afd.length>=0)return afd.length } } catch (_:Throwable) {}
    try { context.contentResolver.query(uri,arrayOf(OpenableColumns.SIZE),null,null,null)?.use { c -> if(c.moveToFirst()){ val i=c.getColumnIndex(OpenableColumns.SIZE); if(i>=0&&!c.isNull(i))return c.getLong(i) } } } catch (_:Throwable) {}
    return 0L
  }
  private fun openReadStream(uri:Uri):InputStream = context.contentResolver.openInputStream(uri) ?: throw IllegalStateException("无法读取所选文档。")
  private fun sweepDataReadSessions(){ val now=System.currentTimeMillis(); for((token,row) in dataReadSessions) if(now-row.touchedAt>dataReadTtlMs){ if(dataReadSessions.remove(token,row))try{row.stream.close()}catch(_:Throwable){} } }

  init { context.addActivityEventListener(this); DkdsLocalWebServer.startIfEnabled(context) }
  override fun getName() = "DkdsNativeHost"

  @ReactMethod fun openDocuments(types: ReadableArray?, multiple: Boolean, promise: Promise) {
    launchDocuments(types, multiple, false, promise)
  }

  @ReactMethod fun openDocumentsExtended(types: ReadableArray?, multiple: Boolean, promise: Promise) {
    launchDocuments(types, multiple, true, promise)
  }

  private fun launchDocuments(types: ReadableArray?, multiple: Boolean, includeThirdParty: Boolean, promise: Promise) {
    val activity = reactApplicationContext.currentActivity ?: return promise.reject("E_NO_ACTIVITY", "Android 文件界面当前不可用。")
    if (openPromise != null) return promise.reject("E_PICKER_BUSY", "已有文件选择操作正在进行。")
    val mimeTypes = mutableListOf<String>()
    if (types != null) for (index in 0 until types.size()) types.getString(index)?.let { if (it.isNotBlank()) mimeTypes.add(it) }
    fun configure(intent: Intent, persistable: Boolean) = intent.apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = if (mimeTypes.size == 1) mimeTypes[0] else "*/*"
      if (mimeTypes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
      putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (persistable) addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
    }
    val saf = configure(Intent(Intent.ACTION_OPEN_DOCUMENT), true)
    val intent = if (includeThirdParty) {
      val content = configure(Intent(Intent.ACTION_GET_CONTENT), false)
      Intent.createChooser(content, "使用系统 / 第三方文件管理器选择文件")
    } else saf
    openPromise = promise
    try { activity.startActivityForResult(intent, openRequest) }
    catch (error: Throwable) { openPromise = null; promise.reject("E_OPEN_DOCUMENT", error) }
  }


  @ReactMethod fun openDocumentTree(promise: Promise) { launchDocumentTree(false,promise) }
  @ReactMethod fun openDocumentTreeExtended(promise: Promise) { launchDocumentTree(true,promise) }
  private fun launchDocumentTree(includeThirdParty:Boolean,promise:Promise) {
    val activity = reactApplicationContext.currentActivity ?: return promise.reject("E_NO_ACTIVITY", "Android 文件界面当前不可用。")
    if (treePromise != null) return promise.reject("E_PICKER_BUSY", "已有文件夹选择操作正在进行。")
    val tree = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply { addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION) }
    val intent=if(includeThirdParty) Intent.createChooser(tree,"选择支持 DocumentsProvider 的文件夹应用") else tree
    treePromise = promise
    try { activity.startActivityForResult(intent, treeRequest) } catch (error: Throwable) { treePromise = null; promise.reject("E_OPEN_TREE", error) }
  }

  @ReactMethod fun listDocumentTree(treeUri: String, relativePath: String, promise: Promise) {
    thread(name="dkds-list-tree",isDaemon=true) {
      try { promise.resolve(listTree(Uri.parse(treeUri), relativePath)) } catch (error: Throwable) { promise.reject("E_LIST_TREE", error) }
    }
  }

  @ReactMethod fun smbDiscover(promise: Promise) { thread(name="dkds-smb-discover",isDaemon=true) { try { promise.resolve(DkdsSmbService.discover()) } catch(e:Throwable){ promise.reject("E_SMB_DISCOVER",DkdsSmbService.message(e),e) } } }
  @ReactMethod fun smbListShares(connection: ReadableMap, promise: Promise) { thread(name="dkds-smb-shares",isDaemon=true) { try { promise.resolve(DkdsSmbService.listShares(connection)) } catch(e:Throwable){ promise.reject("E_SMB_SHARES",DkdsSmbService.message(e),e) } } }
  @ReactMethod fun smbList(connection: ReadableMap, path: String, promise: Promise) { thread(name="dkds-smb-list",isDaemon=true) { try { promise.resolve(DkdsSmbService.list(connection,path)) } catch(e:Throwable){ promise.reject("E_SMB_LIST",DkdsSmbService.message(e),e) } } }
  @ReactMethod fun smbRead(connection: ReadableMap, paths: ReadableArray, promise: Promise) { thread(name="dkds-smb-read",isDaemon=true) { try { promise.resolve(DkdsSmbService.read(connection,paths)) } catch(e:Throwable){ promise.reject("E_SMB_READ",DkdsSmbService.message(e),e) } } }

  private fun boundedTcpInt(value:Double,fallback:Int,min:Int,max:Int):Int {
    val raw=if(value.isFinite())value.toInt() else fallback
    return raw.coerceIn(min,max)
  }
  private fun closeTcpSession(id:String):Boolean {
    val row=tcpSessions.remove(id) ?: return false
    try{row.socket.close()}catch(_:Throwable){}
    return true
  }

  // An ADB/root shell may see eth0 with an IPv4 address even when the
  // ConnectivityManager omits that link-local, DHCP-less USB Ethernet interface.
  // Select a local source address explicitly instead of silently using Wi-Fi.
  private fun tcpLocalSource(wanted:String, linkLocal:Boolean):java.net.Inet4Address? {
    val ni=try { java.net.NetworkInterface.getByName(wanted) }catch(_:Throwable){null} ?: return null
    if(!ni.isUp) return null
    val ipv4=java.util.Collections.list(ni.inetAddresses)
      .filterIsInstance<java.net.Inet4Address>().filter{!it.isLoopbackAddress}
    return if(linkLocal)ipv4.firstOrNull{it.hostAddress.startsWith("169.254.")}
      else ipv4.firstOrNull()
  }
  private fun tcpFallbackSources(mode:String,wanted:String,linkLocal:Boolean):List<Pair<String,java.net.Inet4Address>> {
    val all=try{java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())}
      catch(_:Throwable){emptyList<java.net.NetworkInterface>()}
    val names=when(mode){
      "interface"->listOf(wanted)
      "ethernet"->all.map{it.name}.filter{it.startsWith("eth")||it.startsWith("enx")||it.startsWith("usb")||it.contains("ethernet",true)||it.contains("以太网")}
      "wifi"->all.map{it.name}.filter{it.startsWith("wlan")||it.startsWith("wifi")||it.startsWith("wlp")||it.contains("wireless",true)||it.contains("无线")}
      else->all.map{it.name}
    }.distinct().sortedWith(compareBy<String> {
      when {
        it.startsWith("eth")||it.startsWith("enx")||it.startsWith("usb")||it.contains("ethernet",true)||it.contains("以太网")->0
        it.startsWith("wlan")||it.startsWith("wifi")||it.startsWith("wlp")||it.contains("wireless",true)||it.contains("无线")->1
        else->2
      }
    })
    val rows=mutableListOf<Pair<String,java.net.Inet4Address>>()
    for(name in names){
      val ni=try{java.net.NetworkInterface.getByName(name)}catch(_:Throwable){null} ?: continue
      if(!ni.isUp)continue
      val addresses=java.util.Collections.list(ni.inetAddresses)
        .filterIsInstance<java.net.Inet4Address>().filter{!it.isLoopbackAddress}
        .sortedBy{if(linkLocal&&it.hostAddress.startsWith("169.254."))0 else 1}
      for(address in addresses)rows.add(Pair(name,address))
    }
    return rows.distinctBy{it.first+"|"+it.second.hostAddress}.sortedWith(compareBy<Pair<String,java.net.Inet4Address>> { if(linkLocal&&it.second.hostAddress.startsWith("169.254."))0 else 1 }.thenBy { it.first }).take(16)
  }
  private fun tcpFallbackSource(mode:String,wanted:String,linkLocal:Boolean):Pair<String,java.net.Inet4Address>? =
    tcpFallbackSources(mode,wanted,linkLocal).firstOrNull()

  @ReactMethod fun tcpOpen(host:String,port:Double,connectTimeoutMs:Double,interfaceName:String,networkMode:String,promise:Promise) {
    thread(name="dkds-tcp-open",isDaemon=true) {
      try {
        val target=host.trim()
        val portInt=boundedTcpInt(port,0,1,65535)
        val timeout=boundedTcpInt(connectTimeoutMs,5000,250,120000)
        if(target.isBlank())throw IllegalArgumentException("TCP host is required.")
        val wanted=interfaceName.trim()
        val mode=networkMode.trim().ifBlank { "auto" }
        if(mode !in listOf("auto","wifi","ethernet","interface"))throw IllegalArgumentException("Unsupported TCP network mode: "+mode)
        if(mode=="interface"&&wanted.isBlank())throw IllegalArgumentException("TCP interface name is required.")
        val linkLocal=target.startsWith("169.254.")
        val cm=context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val errors=mutableListOf<String>()
        var networkPreparation="not-required"
        fun orderedNetworks():List<android.net.Network>{
          val all=cm.allNetworks.toList()
          fun iface(n:android.net.Network)=cm.getLinkProperties(n)?.interfaceName.orEmpty()
          fun eth(n:android.net.Network)=cm.getNetworkCapabilities(n)?.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)==true
          fun wifi(n:android.net.Network)=cm.getNetworkCapabilities(n)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)==true
          return when(mode){
            "ethernet"->all.filter{eth(it)}
            "wifi"->all.filter{wifi(it)}
            "interface"->all.filter{iface(it)==wanted}
            else->if(linkLocal)all.filter{eth(it)}+all.filter{wifi(it)}+all.filter{!eth(it)&&!wifi(it)}
              else all.filter{wifi(it)}+all.filter{eth(it)}+all.filter{!eth(it)&&!wifi(it)}
          }.distinct()
        }
        val initialEthernetReady=orderedNetworks().any { network ->
          cm.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)==true &&
          cm.getLinkProperties(network)?.linkAddresses?.any {
            it.address is java.net.Inet4Address && it.address.hostAddress.startsWith("169.254.")
          }==true
        }
        if(linkLocal&&initialEthernetReady)networkPreparation="android-ethernet-no-root"
        var connected=false
        val perAttempt=timeout.coerceAtMost(500)
        fun complete(socket:Socket,iface:String,strategy:String,preparation:String):Boolean{
          try{
            val id=UUID.randomUUID().toString()
            tcpSessions[id]=TcpSession(id,socket)
            promise.resolve(WritableNativeMap().apply{
              putString("sessionId",id)
              putString("localAddress",socket.localAddress?.hostAddress ?: "")
              putInt("localPort",socket.localPort)
              putString("remoteAddress",socket.inetAddress?.hostAddress ?: target)
              putInt("remotePort",socket.port)
              putString("interfaceName",iface)
              putString("routeStrategy",strategy)
              putString("networkPreparation",preparation)
              putString("networkMode",mode)
            })
            return true
          }catch(error:Throwable){
            try{socket.close()}catch(_:Throwable){}
            errors.add("session registration: "+(error.message ?: error.javaClass.simpleName))
            return false
          }
        }
        fun tryNetwork(network:android.net.Network):Boolean{
          val iface=cm.getLinkProperties(network)?.interfaceName.orEmpty()
          val socket=try{network.socketFactory.createSocket()}catch(error:Throwable){
            errors.add((iface.ifBlank{"Android Network"})+": "+(error.message ?: error.javaClass.simpleName));return false
          }
          try{
            socket.tcpNoDelay=true
            socket.connect(InetSocketAddress(target,portInt),perAttempt)
            return complete(socket,iface,"android-network",networkPreparation)
          }catch(error:Throwable){
            try{socket.close()}catch(_:Throwable){}
            errors.add((iface.ifBlank{"Android Network"})+": "+(error.message ?: error.javaClass.simpleName))
            return false
          }
        }
        fun trySource(source:Pair<String,java.net.Inet4Address>):Boolean{
          val socket=Socket()
          try{
            socket.tcpNoDelay=true
            socket.bind(InetSocketAddress(source.second,0))
            socket.connect(InetSocketAddress(target,portInt),perAttempt)
            return complete(socket,source.first,"local-source-bind",networkPreparation)
          }catch(error:Throwable){
            try{socket.close()}catch(_:Throwable){}
            errors.add(source.first+" ["+source.second.hostAddress+"]: "+(error.message ?: error.javaClass.simpleName))
            return false
          }
        }
        // First pass: use every Android-managed network without Root.
        for(network in orderedNetworks()){
          if(tryNetwork(network)){connected=true;break}
        }
        // Second pass: try every kernel-visible local IPv4, Ethernet first,
        // then Wi-Fi/other interfaces where an explicit route may exist.
        if(!connected){
          for(source in tcpFallbackSources(mode,wanted,linkLocal)){
            if(trySource(source)){connected=true;break}
          }
        }
        // Only after all no-Root paths fail, repair a missing USB Ethernet
        // link-local address and retry. This never changes the default route.
        if(!connected&&linkLocal&&mode!="wifi"){
          networkPreparation=try{DkdsLinkLocalTcpRecovery.prepare(target,mode,wanted)}
            catch(error:Throwable){"root-recovery-failed: "+(error.message ?: error.javaClass.simpleName)}
          for(network in orderedNetworks()){
            if(tryNetwork(network)){connected=true;break}
          }
          if(!connected){
            for(source in tcpFallbackSources(mode,wanted,linkLocal)){
              if(trySource(source)){connected=true;break}
            }
          }
        }
        // Last resort for auto mode: let Android's current routing table decide.
        if(!connected&&mode=="auto"){
          val socket=Socket()
          try{
            socket.tcpNoDelay=true
            socket.connect(InetSocketAddress(target,portInt),perAttempt)
            connected=complete(socket,"","system-default",networkPreparation)
          }catch(error:Throwable){
            try{socket.close()}catch(_:Throwable){}
            errors.add("system route: "+(error.message ?: error.javaClass.simpleName))
          }
        }
        if(!connected)throw IllegalStateException(
          "TCP connection failed after trying "+errors.size+" available Android network paths: "+
          (errors.take(8).joinToString(" | ").ifBlank{"no usable network/interface was exposed"})+
          ". Verify the network interface, route, target address and TCP port.")
      } catch(error:Throwable) {
        promise.reject("E_TCP_OPEN",error.message ?: "TCP open failed.",error)
      }
    }
  }

  @ReactMethod fun tcpExchange(sessionId:String,base64:String,readTimeoutMs:Double,idleTimeoutMs:Double,maxBytes:Double,promise:Promise) {
    thread(name="dkds-tcp-exchange",isDaemon=true) {
      val id=sessionId.trim()
      val row=tcpSessions[id]
      if(row==null){promise.reject("E_TCP_SESSION","TCP session is unavailable or closed.");return@thread}
      synchronized(row){
        if(row.busy){promise.reject("E_TCP_BUSY","TCP session already has an active exchange.");return@thread}
        row.busy=true
      }
      try {
        val requestBytes=Base64.decode(base64,Base64.DEFAULT)
        if(requestBytes.size>1024*1024)throw IllegalArgumentException("TCP write exceeds the 1 MiB safety limit.")
        val readTimeout=boundedTcpInt(readTimeoutMs,5000,250,120000)
        val idleTimeout=boundedTcpInt(idleTimeoutMs,120,20,10000)
        val limit=boundedTcpInt(maxBytes,65536,1,8*1024*1024)
        val socket=row.socket
        socket.getOutputStream().apply { write(requestBytes);flush() }
        val input=socket.getInputStream()
        val output=ByteArrayOutputStream()
        val buffer=ByteArray(4096)
        socket.soTimeout=readTimeout
        while(output.size()<limit){
          val remaining=limit-output.size()
          try {
            val count=input.read(buffer,0,minOf(buffer.size,remaining))
            if(count<0)break
            if(count==0)continue
            output.write(buffer,0,count)
            socket.soTimeout=idleTimeout
          } catch(timeout:SocketTimeoutException) {
            if(output.size()>0)break
            closeTcpSession(id)
            throw IllegalStateException("TCP read timeout before any response; session closed to prevent late-response contamination.",timeout)
          }
        }
        if(output.size()>=limit){
          closeTcpSession(id)
          throw IllegalStateException("TCP response reached the configured byte limit; session closed.")
        }
        val bytes=output.toByteArray()
        promise.resolve(WritableNativeMap().apply {
          putString("base64",Base64.encodeToString(bytes,Base64.NO_WRAP))
          putInt("bytesRead",bytes.size)
        })
      } catch(error:Throwable) {
        closeTcpSession(id)
        promise.reject("E_TCP_EXCHANGE",error.message ?: "TCP exchange failed.",error)
      } finally {
        row.busy=false
      }
    }
  }

  @ReactMethod fun tcpClose(sessionId:String,promise:Promise) {
    try { promise.resolve(closeTcpSession(sessionId.trim())) }
    catch(error:Throwable){ promise.reject("E_TCP_CLOSE",error.message ?: "TCP close failed.",error) }
  }

  @ReactMethod fun agentSetSecret(key: String, value: String, promise: Promise) {
    try { setSecret(key,value); promise.resolve(true) } catch(e:Throwable){ promise.reject("E_AGENT_SECRET",e) }
  }
  @ReactMethod fun agentGetSecret(key: String, promise: Promise) {
    try { promise.resolve(getSecret(key)) } catch(e:Throwable){ promise.reject("E_AGENT_SECRET",e) }
  }
  private class PdfRequest {
    @Volatile var cancelled=false
    @Volatile var connection: HttpURLConnection?=null
  }
  private val pdfRequests=ConcurrentHashMap<String,PdfRequest>()
  // At most one bounded, ephemeral binary buffer per active upload. No file
  // path, giant Base64 JSON document, or automatic cross-origin redirect.
  private class ProviderUpload(size:Int) {
    val bytes=ByteArray(size)
    var offset=0
    var expiry:Runnable?=null
  }
  private val providerStages=ConcurrentHashMap<String,ProviderUpload>()
  private val providerHandler=Handler(Looper.getMainLooper())
  private fun releaseStage(id:String):ProviderUpload? {
    val row=providerStages.remove(id)
    row?.expiry?.let { providerHandler.removeCallbacks(it) }
    return row
  }
  private fun providerChunk(id:String, data:JSONObject):String {
    val size=data.getInt("size")
    val offset=data.getInt("offset")
    val encoded=data.getString("base64")
    require(size in 1..49999999 && encoded.length in 1..524288)
    if(offset==0) require(providerStages.putIfAbsent(id,ProviderUpload(size))==null)
    val row=providerStages[id] ?: throw IllegalStateException("Upload expired")
    synchronized(row) {
      val part=Base64.decode(encoded,Base64.NO_WRAP)
      require(row.bytes.size==size && offset==row.offset && part.isNotEmpty() && offset+part.size<=size)
      part.copyInto(row.bytes,offset)
      row.offset+=part.size
      row.expiry?.let { providerHandler.removeCallbacks(it) }
      val timer=Runnable { providerStages.remove(id,row) }
      row.expiry=timer
      providerHandler.postDelayed(timer,120000)
      return JSONObject().put("offset",row.offset).toString()
    }
  }
  private fun writeProviderUpload(c:HttpURLConnection,id:String,data:JSONObject){
    val row=releaseStage(id) ?: throw IllegalStateException("Missing upload")
    require(row.offset==row.bytes.size)
    val ext=data.getString("extension")
    val mime=mapOf("pdf" to "application/pdf","png" to "image/png","jpg" to "image/jpeg","webp" to "image/webp","csv" to "text/csv","txt" to "text/plain")[ext] ?: throw IllegalArgumentException("Unsupported file")
    val boundary="DKDS"+UUID.randomUUID().toString()
    fun field(key:String,value:String)="--"+boundary+"\\r\\nContent-Disposition: form-data; name=\\""+key+"\\"\\r\\n\\r\\n"+value+"\\r\\n"
    val head=(field("purpose","user_data")+field("expires_after[anchor]","created_at")+field("expires_after[seconds]","3600")+
      "--"+boundary+"\\r\\nContent-Disposition: form-data; name=\\"file\\"; filename=\\"document."+ext+"\\"\\r\\nContent-Type: "+mime+"\\r\\n\\r\\n").toByteArray(StandardCharsets.UTF_8)
    val end=("\\r\\n--"+boundary+"--\\r\\n").toByteArray(StandardCharsets.UTF_8)
    c.setRequestProperty("Content-Type","multipart/form-data; boundary="+boundary)
    c.setFixedLengthStreamingMode(head.size+row.bytes.size+end.size)
    c.outputStream.use{ it.write(head);it.write(row.bytes);it.write(end) }
  }
  private fun readProviderEvents(input:InputStream,id:String):String {
    var result:String?=null
    var count=0
    val data=StringBuilder()
    fun dispatch(){
      val json=data.toString().trim();data.setLength(0)
      if(json.isEmpty()||json=="[DONE]")return
      val event=JSONObject(json)
      val type=event.getString("type")
      when(type) {
        "response.failed","response.incomplete","response.completed","response.cancelled" -> result=event.getJSONObject("response").toString()
        "error" -> throw IllegalStateException("Provider stream failed")
        "response.created","response.in_progress","response.output_text.delta" -> {
          val payload=WritableNativeMap().apply {
            putString("requestId",id);putString("type",type);putString("delta",event.optString("delta",""))
            putString("responseId",event.optJSONObject("response")?.optString("id","") ?: "")
          }
          val envelope=WritableNativeMap().apply { putString("event","agentEvent");putMap("payload",payload) }
          context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("DkdsNativeHostEvent",envelope)
        }
      }
    }
    input.bufferedReader(StandardCharsets.UTF_8).useLines { lines ->
      lines.forEach { line ->
        count+=line.length
        require(count<=32*1024*1024)
        if(line.isEmpty()) dispatch()
        else if(line.startsWith("data:")) data.append(line.substring(5).trimStart()).append('\\n')
      }
    }
    dispatch()
    return result ?: throw IllegalStateException("Provider stream did not finish")
  }
  private fun providerBody(connection:HttpURLConnection,operation:String,stream:Boolean,id:String):String {
    if(stream)return readProviderEvents(connection.inputStream,id)
    val binary=operation=="download"
    val limit=if(binary)16*1024*1024 else 8*1024*1024
    val body=ByteArrayOutputStream()
    val bytes=ByteArray(32768)
    connection.inputStream.use { input ->
      while(true){
        val n=input.read(bytes)
        if(n<0)break
        require(body.size()+n<=limit)
        body.write(bytes,0,n)
      }
    }
    if(!binary)return body.toString("UTF-8")
    return JSONObject().put("size",body.size()).put("base64",Base64.encodeToString(body.toByteArray(),Base64.NO_WRAP)).toString()
  }
  @ReactMethod fun agentProviderRequest(payload:String,promise:Promise){
    thread(name="dkds-agent-provider",isDaemon=true) {
      var active:HttpURLConnection?=null
      var registered:String?=null
      try{
        val data=JSONObject(payload)
        val id=data.getString("requestId")
        require(Regex("pdf-[a-fA-F0-9-]{36}").matches(id))
        val operation=data.getString("operation")
        fun reference(field:String):String {
          val value=data.getString(field)
          require(Regex("[a-zA-Z0-9_-]{1,180}").matches(value))
          return value
        }
        fun resolve(status:Int,body:String){
          promise.resolve(WritableNativeMap().apply { putBoolean("ok",status in 200..299);putInt("status",status);putString("bodyJson",body) })
        }
        if(operation=="stage"){
          resolve(200,providerChunk(id,data))
          return@thread
        }
        val pending=PdfRequest()
        require(pdfRequests.putIfAbsent(id,pending)==null)
        registered=id
        val path=when(operation){
          "respond" -> "/responses"
          "upload" -> "/files"
          "retrieve" -> "/responses/"+reference("responseId")+"?include%5B%5D=code_interpreter_call.outputs"
          "cancel" -> "/responses/"+reference("responseId")+"/cancel"
          "download" -> "/containers/"+reference("containerId")+"/files/"+reference("fileId")+"/content"
          else -> throw IllegalArgumentException("Unknown operation")
        }
        val key=getSecret("openai")
        require(key.isNotBlank())
        val connection=(URL("https://api.openai.com/v1"+path).openConnection() as HttpURLConnection).apply{
          instanceFollowRedirects=false
          requestMethod=if(operation=="retrieve"||operation=="download")"GET" else "POST"
          doOutput=requestMethod=="POST"
          connectTimeout=120000; readTimeout=120000
          setRequestProperty("Authorization","Bearer "+key)
        }
        active=connection;pending.connection=connection
        if(pending.cancelled)throw IllegalStateException("Cancelled")
        if(operation=="upload")writeProviderUpload(connection,id,data)
        else if(connection.doOutput){
          val bytes=if(operation=="cancel")ByteArray(0) else data.getJSONObject("body").toString().toByteArray(StandardCharsets.UTF_8)
          connection.setRequestProperty("Content-Type","application/json")
          connection.setFixedLengthStreamingMode(bytes.size)
          connection.outputStream.use { it.write(bytes) }
        }
        val status=connection.responseCode
        val stream=operation=="respond" && data.optJSONObject("body")?.optBoolean("stream",false)==true
        val body=if(status in 200..299) providerBody(connection,operation,stream,id) else "null"
        pdfRequests.remove(id);registered=null
        resolve(status,body)
      } catch(e:Throwable){ promise.reject("E_AGENT_PROVIDER",e) }
      finally{registered?.let{ pdfRequests.remove(it);releaseStage(it) }; active?.disconnect()}
    }
  }
  @ReactMethod fun agentCancelPdf(requestId: String, promise: Promise) {
    val pending=pdfRequests[requestId]
    if(pending!=null) {
      pending.cancelled=true
      pending.connection?.disconnect()
    }
    val staged=releaseStage(requestId)
    promise.resolve(pending!=null||staged!=null)
  }
  @ReactMethod fun agentPdfHttpJson(requestId: String, endpoint: String, headersJson: String, bodyJson: String, timeoutMs: Double, promise: Promise) {
    val pending=PdfRequest()
    if(requestId.isBlank() || pdfRequests.putIfAbsent(requestId,pending)!=null){ promise.reject("E_AGENT_PDF","Invalid PDF request"); return }
    postAgentJson(endpoint,headersJson,bodyJson,timeoutMs,promise,requestId,pending)
  }
  @ReactMethod fun agentHttpJson(endpoint: String, headersJson: String, bodyJson: String, timeoutMs: Double, promise: Promise) {
    postAgentJson(endpoint,headersJson,bodyJson,timeoutMs,promise,null,null)
  }
  private fun postAgentJson(endpoint: String, headersJson: String, bodyJson: String, timeoutMs: Double, promise: Promise, requestId: String?, pending: PdfRequest?) {
    thread(name="dkds-agent-http",isDaemon=true) {
      var active: HttpURLConnection?=null
      try {
        val url=URL(endpoint); if(url.protocol!="https" && url.protocol!="http") throw IllegalArgumentException("AI Endpoint 必须使用 http/https。")
        val connection=(url.openConnection() as HttpURLConnection).apply { requestMethod="POST"; connectTimeout=timeoutMs.toInt().coerceIn(3000,120000); readTimeout=timeoutMs.toInt().coerceIn(3000,120000); doOutput=true; setRequestProperty("Content-Type","application/json; charset=utf-8"); setRequestProperty("Accept","application/json") }
        active=connection
        if(pending!=null){ connection.instanceFollowRedirects=false; pending.connection=connection }
        val headers=JSONObject(headersJson.ifBlank{"{}"}); val keys=headers.keys(); while(keys.hasNext()){ val key=keys.next(); connection.setRequestProperty(key,headers.optString(key,"")) }
        val bytes=bodyJson.toByteArray(StandardCharsets.UTF_8)
        if(pending!=null){ if(pending.cancelled) throw IllegalStateException("Cancelled"); connection.setFixedLengthStreamingMode(bytes.size) }
        connection.outputStream.use{it.write(bytes)}
        val status=connection.responseCode; val stream=if(status in 200..399) connection.inputStream else connection.errorStream; val response=stream?.bufferedReader(StandardCharsets.UTF_8)?.use{it.readText()} ?: ""
        promise.resolve(WritableNativeMap().apply { putBoolean("ok",status in 200..299); putInt("status",status); putString("statusText",connection.responseMessage ?: ""); putString("bodyJson",response.ifBlank{"null"}) })
      } catch(e:Throwable){ promise.reject("E_AGENT_HTTP",e) }
      finally{ if(requestId!=null)pdfRequests.remove(requestId); active?.disconnect() }
    }
  }

  @ReactMethod fun mcpStatus(promise: Promise) { promise.resolve(DkdsMcpServer.status()) }
  @ReactMethod fun mcpStart(token: String, promise: Promise) { thread(name="dkds-mcp-start",isDaemon=true){ try{promise.resolve(DkdsMcpServer.start(context,token))}catch(e:Throwable){promise.reject("E_MCP_START",e)} } }
  @ReactMethod fun mcpStop(promise: Promise) { DkdsMcpServer.stop(); promise.resolve(true) }
  @ReactMethod fun mcpRespond(id: String, ok: Boolean, body: String, promise: Promise) { promise.resolve(DkdsMcpServer.respond(id,ok,body)) }

  @ReactMethod fun openDocumentRead(uriValue: String, sizeHintValue: Double, promise: Promise) {
    thread(name="dkds-open-document-read",isDaemon=true) {
      try {
        sweepDataReadSessions(); val uri=Uri.parse(uriValue); val token=UUID.randomUUID().toString(); val size=documentSize(uri,sizeHintValue.toLong().coerceAtLeast(0L)); val row=DataReadSession(token,uri,size,openReadStream(uri)); dataReadSessions[token]=row
        promise.resolve(WritableNativeMap().apply { putString("token",token); putDouble("size",size.toDouble()); putInt("maxChunkBytes",512*1024) })
      } catch(error:Throwable){ promise.reject("E_OPEN_DOCUMENT_READ",error) }
    }
  }

  @ReactMethod fun readDocumentReadChunk(tokenValue: String, offsetValue: Double, lengthValue: Double, promise: Promise) {
    thread(name="dkds-read-document-session",isDaemon=true) {
      try {
        val token=tokenValue.trim(); val row=dataReadSessions[token] ?: throw IllegalStateException("Data read token is invalid or expired."); val offset=offsetValue.toLong().coerceAtLeast(0L); val length=lengthValue.toInt().coerceIn(1,512*1024)
        val bytes=synchronized(row){
          row.touchedAt=System.currentTimeMillis()
          if(offset<row.offset){ try{row.stream.close()}catch(_:Throwable){}; row.stream=openReadStream(row.uri); row.offset=0L }
          var remaining=offset-row.offset
          while(remaining>0){ val skipped=row.stream.skip(remaining); if(skipped>0){row.offset+=skipped;remaining-=skipped}else{val one=row.stream.read();if(one<0){remaining=0;break};row.offset+=1;remaining-=1} }
          if(row.offset<offset)ByteArray(0) else { val buffer=ByteArray(length);var total=0;while(total<length){val count=row.stream.read(buffer,total,length-total);if(count<0)break;total+=count};row.offset+=total;buffer.copyOf(total) }
        }
        val nextOffset=offset+bytes.size; val eof=(row.size>0&&nextOffset>=row.size)||bytes.size<length
        promise.resolve(WritableNativeMap().apply { putString("base64",Base64.encodeToString(bytes,Base64.NO_WRAP));putInt("bytesRead",bytes.size);putDouble("nextOffset",nextOffset.toDouble());putDouble("size",row.size.toDouble());putBoolean("eof",eof) })
      } catch(error:Throwable){ promise.reject("E_READ_DOCUMENT_SESSION",error) }
    }
  }

  @ReactMethod fun closeDocumentRead(tokenValue: String, promise: Promise) {
    val row=dataReadSessions.remove(tokenValue.trim()); try{row?.stream?.close()}catch(_:Throwable){}; promise.resolve(row!=null)
  }

  @ReactMethod fun readDocument(uri: String, promise: Promise) {
    thread(name = "dkds-read-document", isDaemon = true) {
      try {
        val bytes = context.contentResolver.openInputStream(Uri.parse(uri))?.use { it.readBytes() }
          ?: throw IllegalStateException("无法读取所选文档。")
        promise.resolve(Base64.encodeToString(bytes, Base64.NO_WRAP))
      } catch (error: Throwable) { promise.reject("E_READ_DOCUMENT", error) }
    }
  }

  @ReactMethod fun createDocument(name: String, mimeType: String, content: String, encoding: String, promise: Promise) {
    val activity = reactApplicationContext.currentActivity ?: return promise.reject("E_NO_ACTIVITY", "Android 文件界面当前不可用。")
    if (savePromise != null) return promise.reject("E_PICKER_BUSY", "已有保存操作正在进行。")
    val bytes = try { decodeContent(content, encoding) } catch (error: Throwable) { return promise.reject("E_ENCODE_DOCUMENT", error) }
    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = mimeType.ifBlank { "application/octet-stream" }
      putExtra(Intent.EXTRA_TITLE, name)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
    }
    savePromise = promise
    saveBytes = bytes
    try { activity.startActivityForResult(intent, saveRequest) }
    catch (error: Throwable) { savePromise = null; saveBytes = null; promise.reject("E_CREATE_DOCUMENT", error) }
  }

  @ReactMethod fun writeDocument(uri: String, content: String, encoding: String, promise: Promise) {
    try {
      writeBytes(Uri.parse(uri), decodeContent(content, encoding))
      promise.resolve(uri)
    } catch (error: Throwable) { promise.reject("E_WRITE_DOCUMENT", error) }
  }

  // R-20261208-007: built-in screenshot. PixelCopy includes the WebView surface; the file goes to the gallery.
  @ReactMethod fun captureScreen(name: String, directoryUri: String, promise: Promise) {
    val activity = reactApplicationContext.currentActivity ?: return promise.reject("E_CAPTURE", "当前没有可截取的窗口。")
    activity.runOnUiThread {
      try {
        val window = activity.window
        val view = window.decorView
        if (view.width <= 0 || view.height <= 0) { promise.reject("E_CAPTURE", "窗口尚未显示。"); return@runOnUiThread }
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        PixelCopy.request(window, bitmap, { result ->
          if (result != PixelCopy.SUCCESS) { bitmap.recycle(); promise.reject("E_CAPTURE", "截屏失败（代码 " + result + "）。"); return@request }
          thread(name = "dkds-capture-save", isDaemon = true) {
            try { promise.resolve(saveScreenshot(bitmap, name, directoryUri)) } catch (e: Throwable) { promise.reject("E_CAPTURE", e.message ?: "截屏保存失败。", e) } finally { bitmap.recycle() }
          }
        }, Handler(Looper.getMainLooper()))
      } catch (e: Throwable) { promise.reject("E_CAPTURE", e.message ?: "截屏失败。", e) }
    }
  }
  private fun saveScreenshot(bitmap: Bitmap, rawName: String, directoryUri: String): WritableMap {
    val clean = rawName.filter { it.isLetterOrDigit() || it == '-' || it == '_' || it == '.' || it == ' ' }.take(80)
    val name = if (clean.endsWith(".png") && clean.length > 4 && clean.first().isLetterOrDigit()) clean else "capture-" + System.currentTimeMillis() + ".png"
    val label = context.applicationInfo.loadLabel(context.packageManager).toString().filter { it.isLetterOrDigit() || it == ' ' || it == '-' }.trim().ifEmpty { "DK Studio" }
    val out = WritableNativeMap()
    if (directoryUri.isNotBlank()) {
      val resolver = context.contentResolver
      val tree = Uri.parse(directoryUri)
      if (!DocumentsContract.isTreeUri(tree) || resolver.persistedUriPermissions.none { it.uri == tree && it.isWritePermission }) {
        throw IllegalStateException("请重新选择可写的截屏文件夹。")
      }
      val directory = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
      val uri = DocumentsContract.createDocument(resolver, directory, "image/png", name)
        ?: throw IllegalStateException("无法在所选文件夹创建截屏。")
      try {
        val stream = resolver.openOutputStream(uri) ?: throw IllegalStateException("无法写入截屏。")
        stream.use { if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) throw IllegalStateException("无法编码截屏。") }
      } catch (e: Throwable) {
        runCatching { DocumentsContract.deleteDocument(resolver, uri) }
        throw e
      }
      out.putString("path", treeName(tree) + "/" + (documentInfo(uri, false).getString("name") ?: name))
      return out
    }
    if (Build.VERSION.SDK_INT >= 29) {
      val folder = Environment.DIRECTORY_PICTURES + "/" + label
      val values = ContentValues()
      values.put(MediaStore.Images.Media.DISPLAY_NAME, name)
      values.put(MediaStore.Images.Media.MIME_TYPE, "image/png")
      values.put(MediaStore.Images.Media.RELATIVE_PATH, folder)
      values.put(MediaStore.Images.Media.IS_PENDING, 1)
      val resolver = context.contentResolver
      val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("无法写入相册。")
      try {
        val stream = resolver.openOutputStream(uri) ?: throw IllegalStateException("无法写入相册。")
        stream.use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        val done = ContentValues(); done.put(MediaStore.Images.Media.IS_PENDING, 0); resolver.update(uri, done, null, null)
      } catch (e: Throwable) { resolver.delete(uri, null, null); throw e }
      out.putString("path", "相册 " + folder + "/" + name)
    } else {
      val dir = File(context.getExternalFilesDir(Environment.DIRECTORY_PICTURES), label)
      dir.mkdirs()
      val file = File(dir, name)
      FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
      out.putString("path", file.absolutePath)
    }
    return out
  }
  @ReactMethod fun runtimeStatus(promise: Promise) {
    thread(name = "dkds-runtime-status", isDaemon = true) {
      try {
        val info = Debug.MemoryInfo()
        Debug.getMemoryInfo(info)
        val pssBytes = info.totalPss.toDouble() * 1024.0
        val javaRuntime = Runtime.getRuntime()
        val javaUsed = (javaRuntime.totalMemory() - javaRuntime.freeMemory()).toDouble()
        val nativeHeap = Debug.getNativeHeapAllocatedSize().toDouble()
        val component = WritableNativeMap().apply {
          putString("id", "android:process")
          putString("type", "process")
          putInt("pid", Process.myPid())
          putString("label", "Android 应用进程")
          putString("pluginId", "")
          putString("activityId", "")
          putDouble("workingSetBytes", pssBytes)
          putDouble("privateBytes", pssBytes)
          putDouble("peakWorkingSetBytes", pssBytes)
        }
        val components = WritableNativeArray().apply { pushMap(component) }
        val memory = WritableNativeMap().apply {
          putDouble("workingSetBytes", pssBytes)
          putDouble("privateBytes", pssBytes)
          putDouble("javaHeapUsedBytes", javaUsed)
          putDouble("nativeHeapUsedBytes", nativeHeap)
          putDouble("jsHeapUsedBytes", 0.0)
          putDouble("jsHeapLimitBytes", 0.0)
        }
        promise.resolve(WritableNativeMap().apply {
          putString("runtime", "android")
          putString("platform", "Android")
          putBoolean("isPackaged", true)
          putInt("processCount", 1)
          putMap("memory", memory)
          putArray("components", components)
        })
      } catch (error: Throwable) { promise.reject("E_RUNTIME_STATUS", error) }
    }
  }

  @ReactMethod fun uiHotStatus(promise:Promise) {
    try{promise.resolve(uiHotUpdater().state().toString())}
    catch(error:Throwable){promise.reject("E_UI_HOT_STATUS",error)}
  }
  @ReactMethod fun uiHotCheck(promise:Promise) {
    try{uiHotUpdater().checkNow();promise.resolve(true)}
    catch(error:Throwable){promise.reject("E_UI_HOT_CHECK",error)}
  }
  @ReactMethod fun uiHotCss(promise:Promise) {
    try{promise.resolve(uiHotUpdater().css())}
    catch(error:Throwable){promise.reject("E_UI_HOT_CSS",error)}
  }
  @ReactMethod fun appUpdateStatus(promise:Promise) {
    try{val updater=appUpdater();updater.onResume();promise.resolve(updater.status().toString())}
    catch(error:Throwable){promise.reject("E_APP_UPDATE_STATUS",error)}
  }
  @ReactMethod fun appUpdateCheck(promise:Promise) {
    try{appUpdater().checkNow();promise.resolve(true)}
    catch(error:Throwable){promise.reject("E_APP_UPDATE_CHECK",error)}
  }
  @ReactMethod fun appUpdateInstall(promise:Promise) {
    try{appUpdater().downloadAndInstall();promise.resolve(true)}
    catch(error:Throwable){promise.reject("E_APP_UPDATE_INSTALL",error)}
  }
  @ReactMethod fun webStatus(promise: Promise) { promise.resolve(DkdsLocalWebServer.status(context)) }
  @ReactMethod fun webApplySettings(enabled:Boolean,noKey:Boolean,port:Double,promise:Promise){thread(name="dkds-web-settings",isDaemon=true){try{promise.resolve(DkdsLocalWebServer.applySettings(context,enabled,noKey,port.toInt()))}catch(error:Throwable){DkdsLocalWebServer.markError(error);promise.reject("E_WEB_SETTINGS",error)}}}
  @ReactMethod fun webRegenerateKey(promise:Promise){promise.resolve(DkdsLocalWebServer.regenerateKey(context))}

  @ReactMethod fun startWebVersion(openBrowser: Boolean, promise: Promise) {
    thread(name = "dkds-web-start", isDaemon = true) {
      try {
        val state = DkdsLocalWebServer.start(context)
        val shareUrl=state.getString("url") ?: ""; val browserUrl=state.getString("browserUrl") ?: shareUrl
        if (openBrowser && browserUrl.isNotBlank()) context.runOnUiQueueThread {
          try {
            val view = Intent(Intent.ACTION_VIEW, Uri.parse(browserUrl))
            val activity = reactApplicationContext.currentActivity
            if (activity != null) activity.startActivity(Intent.createChooser(view, "打开 DK Data Studio 网页版"))
            else context.startActivity(view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
          } catch (_: Throwable) {}
        }
        promise.resolve(shareUrl)
      } catch (error: Throwable) { DkdsLocalWebServer.markError(error); promise.reject("E_WEB_VERSION", error) }
    }
  }

  @ReactMethod fun stopWebVersion(promise: Promise) { DkdsLocalWebServer.stop(context,true); promise.resolve(true) }

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode == openRequest) {
      val promise = openPromise ?: return
      openPromise = null
      if (resultCode != Activity.RESULT_OK || data == null) return promise.resolve(WritableNativeArray())
      val uris = mutableListOf<Uri>()
      data.data?.let { uris.add(it) }
      data.clipData?.let { clip -> for (index in 0 until clip.itemCount) uris.add(clip.getItemAt(index).uri) }
      val rows: WritableArray = WritableNativeArray()
      uris.distinct().forEach { uri ->
        var persistable = false
        try { context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION); persistable = true } catch (_: Throwable) {}
        rows.pushMap(documentInfo(uri, persistable))
      }
      promise.resolve(rows)
      return
    }

    if (requestCode == treeRequest) {
      val promise = treePromise ?: return
      treePromise = null
      val uri = if (resultCode == Activity.RESULT_OK) data?.data else null
      if (uri == null) return promise.resolve(null)
      var persistable=false
      try { context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION); persistable=true } catch (_:Throwable) {}
      promise.resolve(WritableNativeMap().apply { putString("uri",uri.toString()); putString("name",treeName(uri)); putBoolean("persistable",persistable) })
      return
    }
    if (requestCode == saveRequest) {
      val promise = savePromise ?: return
      val bytes = saveBytes ?: ByteArray(0)
      savePromise = null
      saveBytes = null
      val uri = if (resultCode == Activity.RESULT_OK) data?.data else null
      if (uri == null) return promise.resolve(null)
      try {
        try { context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION) } catch (_: Throwable) {}
        writeBytes(uri, bytes)
        promise.resolve(uri.toString())
      } catch (error: Throwable) { promise.reject("E_WRITE_DOCUMENT", error) }
    }
  }

  override fun onNewIntent(intent: Intent) {}


  private fun treeName(tree: Uri): String = try {
    val doc=DocumentsContract.buildDocumentUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree)); var name="文件夹"
    context.contentResolver.query(doc,arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),null,null,null)?.use{c->if(c.moveToFirst()) name=c.getString(0) ?: name}; name
  } catch (_:Throwable) { "文件夹" }

  private fun resolveTreeDirectory(tree: Uri, relativePath: String): Uri {
    var documentId=DocumentsContract.getTreeDocumentId(tree)
    for(part in relativePath.replace('\\\\','/').split('/').filter{it.isNotBlank()}) {
      if(part=="..") throw IllegalArgumentException("文件夹路径无效。")
      val children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,documentId); var next:String?=null
      context.contentResolver.query(children,arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID,DocumentsContract.Document.COLUMN_DISPLAY_NAME,DocumentsContract.Document.COLUMN_MIME_TYPE),null,null,null)?.use{c->while(c.moveToNext()){if(c.getString(1)==part && c.getString(2)==DocumentsContract.Document.MIME_TYPE_DIR){next=c.getString(0);break}}}
      documentId=next ?: throw IllegalArgumentException("找不到文件夹："+part)
    }
    return DocumentsContract.buildDocumentUriUsingTree(tree,documentId)
  }
  private fun listTree(tree: Uri, relativePath: String): WritableArray {
    val dir=resolveTreeDirectory(tree,relativePath); val documentId=DocumentsContract.getDocumentId(dir); val children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,documentId); val rows=WritableNativeArray()
    val projection=arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID,DocumentsContract.Document.COLUMN_DISPLAY_NAME,DocumentsContract.Document.COLUMN_MIME_TYPE,DocumentsContract.Document.COLUMN_SIZE,DocumentsContract.Document.COLUMN_LAST_MODIFIED)
    context.contentResolver.query(children,projection,null,null,null)?.use{c->while(c.moveToNext()){
      val childId=c.getString(0); val name=c.getString(1) ?: childId; val mime=c.getString(2) ?: ""; val directory=mime==DocumentsContract.Document.MIME_TYPE_DIR; val childUri=DocumentsContract.buildDocumentUriUsingTree(tree,childId); val nextPath=(relativePath.trim('/').let{if(it.isEmpty()) name else it+"/"+name})
      rows.pushMap(WritableNativeMap().apply{putString("uri",childUri.toString());putString("name",name);putString("path",nextPath);putBoolean("directory",directory);putString("mimeType",mime);putDouble("size",if(c.isNull(3))0.0 else c.getLong(3).toDouble());putDouble("modifiedAt",if(c.isNull(4))0.0 else c.getLong(4).toDouble());putBoolean("persistable",true)})
    }}
    return rows
  }

  private val secretAlias="DKDSAgentSecretKey"
  private fun secretKey(): SecretKey {
    val store=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}; val existing=store.getKey(secretAlias,null) as? SecretKey; if(existing!=null)return existing
    val generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore"); generator.init(KeyGenParameterSpec.Builder(secretAlias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build()); return generator.generateKey()
  }
  private fun setSecret(key:String,value:String){
    val prefs=context.getSharedPreferences("dkds-agent-secrets",Context.MODE_PRIVATE); if(value.isEmpty()){prefs.edit().remove(key).apply();return}; val cipher=Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE,secretKey()); val payload=cipher.iv+cipher.doFinal(value.toByteArray(StandardCharsets.UTF_8)); prefs.edit().putString(key,Base64.encodeToString(payload,Base64.NO_WRAP)).apply()
  }
  private fun getSecret(key:String):String{
    val raw=context.getSharedPreferences("dkds-agent-secrets",Context.MODE_PRIVATE).getString(key,"") ?: ""; if(raw.isEmpty())return ""; val payload=Base64.decode(raw,Base64.DEFAULT); if(payload.size<13)return ""; val iv=payload.copyOfRange(0,12); val data=payload.copyOfRange(12,payload.size); val cipher=Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.DECRYPT_MODE,secretKey(),GCMParameterSpec(128,iv)); return String(cipher.doFinal(data),StandardCharsets.UTF_8)
  }

  private fun documentInfo(uri: Uri, persistable: Boolean): WritableMap {
    var name = uri.lastPathSegment ?: "document"
    var size = 0.0
    var mime = context.contentResolver.getType(uri) ?: ""
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) {
        val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
        if (nameIndex >= 0) name = cursor.getString(nameIndex) ?: name
        if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex).toDouble()
      }
    }
    return WritableNativeMap().apply {
      putString("uri", uri.toString()); putString("name", name); putDouble("size", size); putString("mimeType", mime); putBoolean("persistable", persistable)
    }
  }

  private fun decodeContent(content: String, encoding: String): ByteArray =
    if (encoding == "base64") Base64.decode(content, Base64.DEFAULT) else content.toByteArray(StandardCharsets.UTF_8)

  private fun writeBytes(uri: Uri, bytes: ByteArray) {
    context.contentResolver.openOutputStream(uri, "wt")?.use { it.write(bytes); it.flush() }
      ?: throw IllegalStateException("无法写入所选文档。")
  }
}

class DkdsNativeHostPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> = listOf(DkdsNativeHostModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
`;
}


function smbJavaSource(packageName) {
  return fs.readFileSync(path.join(__dirname, 'DkdsSmbService.template'), 'utf8').replace(/__PACKAGE__/g, packageName);
}

module.exports = function withDkdsAndroidNativeHost(config) {
  config = withAndroidManifest(config, mod => {
    const manifest = mod.modResults.manifest;
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    manifest.application = manifest.application || [{ $: {} }];
    manifest.application[0].$ = manifest.application[0].$ || {};
    manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
    if (!manifest['uses-permission'].some(row => row?.$?.['android:name'] === 'android.permission.INTERNET')) {
      manifest['uses-permission'].push({ $: { 'android:name': 'android.permission.INTERNET' } });
    }
    if (!manifest['uses-permission'].some(row => row?.$?.['android:name'] === 'android.permission.ACCESS_NETWORK_STATE')) {
      manifest['uses-permission'].push({ $: { 'android:name': 'android.permission.ACCESS_NETWORK_STATE' } });
    }
    if(!manifest['uses-permission'].some(row=>row?.$?.['android:name']==='android.permission.REQUEST_INSTALL_PACKAGES')){
      manifest['uses-permission'].push({$:{'android:name':'android.permission.REQUEST_INSTALL_PACKAGES'}});
    }
    const appSection=manifest.application[0];
    appSection.provider=appSection.provider||[];
    const updateAuthority=(config.android?.package||'com.dk.datastudio')+'.updates';
    if(!appSection.provider.some(row=>row?.$?.['android:authorities']===updateAuthority)){
      appSection.provider.push({
        $:{'android:name':'androidx.core.content.FileProvider','android:authorities':updateAuthority,
          'android:exported':'false','android:grantUriPermissions':'true'},
        'meta-data':[{$:{'android:name':'android.support.FILE_PROVIDER_PATHS','android:resource':'@xml/dkds_update_paths'}}]
      });
    }
    const intents = [
      { action: [{ $: { 'android:name': 'android.intent.action.OPEN_DOCUMENT' } }], category: [{ $: { 'android:name': 'android.intent.category.OPENABLE' } }], data: [{ $: { 'android:mimeType': '*/*' } }] },
      { action: [{ $: { 'android:name': 'android.intent.action.GET_CONTENT' } }], category: [{ $: { 'android:name': 'android.intent.category.OPENABLE' } }], data: [{ $: { 'android:mimeType': '*/*' } }] },
      { action: [{ $: { 'android:name': 'android.intent.action.OPEN_DOCUMENT_TREE' } }] },
      { action: [{ $: { 'android:name': 'android.intent.action.CREATE_DOCUMENT' } }], category: [{ $: { 'android:name': 'android.intent.category.OPENABLE' } }], data: [{ $: { 'android:mimeType': '*/*' } }] },
    ];
    manifest.queries = manifest.queries || [{ intent: [] }];
    manifest.queries[0].intent = manifest.queries[0].intent || [];
    const queryActions = new Set(manifest.queries[0].intent.map(row => row?.action?.[0]?.$?.['android:name']).filter(Boolean));
    for (const intent of intents) if (!queryActions.has(intent.action[0].$['android:name'])) manifest.queries[0].intent.push(intent);
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const packageName = mod.modRequest.projectName && config.android?.package
      ? config.android.package
      : (config.android?.package || 'com.dk.datastudio');
    const javaRoot = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'java');
    const packageDir = path.join(javaRoot, ...packageName.split('.'));
    fs.mkdirSync(packageDir, { recursive: true });
    const lanTcp = fs.readFileSync(path.join(__dirname, 'DkdsLanTcp.template'), 'utf8');
    const linkLocalTcpRecovery = fs.readFileSync(path.join(__dirname, 'DkdsLinkLocalTcpRecovery.template'), 'utf8');
    const nativeSource = kotlinSource(packageName).replace('private object DkdsLocalWebServer {', lanTcp + '\n' + linkLocalTcpRecovery + '\nprivate object DkdsLocalWebServer {');
    fs.writeFileSync(path.join(packageDir, 'DkdsNativeHostModule.kt'), nativeSource, 'utf8');
    fs.writeFileSync(path.join(packageDir, 'DkdsSmbService.java'), smbJavaSource(packageName), 'utf8');
    const appUpdateSource=fs.readFileSync(path.join(__dirname,'DkdsAppUpdate.template'),'utf8').replace(/__PACKAGE__/g,packageName);
    fs.writeFileSync(path.join(packageDir,'DkdsAppUpdateManager.java'),appUpdateSource,'utf8');
    const uiHotSource=fs.readFileSync(path.join(__dirname,'DkdsUiHotUpdate.template'),'utf8').replace(/__PACKAGE__/g,packageName);
    fs.writeFileSync(path.join(packageDir,'DkdsUiHotUpdateManager.java'),uiHotSource,'utf8');
    const xmlDir=path.join(mod.modRequest.platformProjectRoot,'app','src','main','res','xml');
    fs.mkdirSync(xmlDir,{recursive:true});
    fs.writeFileSync(path.join(xmlDir,'dkds_update_paths.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n<paths xmlns:android="http://schemas.android.com/apk/res/android"><cache-path name="native_updates" path="native-updates/"/></paths>\n','utf8');


    const appGradle = path.join(mod.modRequest.platformProjectRoot, 'app', 'build.gradle');
    if (fs.existsSync(appGradle)) {
      let gradle = fs.readFileSync(appGradle, 'utf8');
      const dependency = 'implementation \"eu.agno3.jcifs:jcifs-ng:2.1.10\"';
      if (!gradle.includes('eu.agno3.jcifs:jcifs-ng:2.1.10')) {
        const marker = 'dependencies {';
        if (!gradle.includes(marker)) throw new Error('Cannot add jcifs-ng dependency to Android app/build.gradle.');
        gradle = gradle.replace(marker, `${marker}\n    ${dependency}`);
        fs.writeFileSync(appGradle, gradle, 'utf8');
      }
    }

    const mainApplication = findFile(javaRoot, 'MainApplication.kt');
    if (!mainApplication) throw new Error('MainApplication.kt was not generated by Expo prebuild.');
    let source = fs.readFileSync(mainApplication, 'utf8');
    if (!source.includes('DkdsNativeHostPackage()')) {
      const marker = 'PackageList(this).packages.apply {';
      if (!source.includes(marker)) throw new Error('Cannot register DkdsNativeHostPackage in MainApplication.kt.');
      source = source.replace(marker, `${marker}\n              add(DkdsNativeHostPackage())`);
      fs.writeFileSync(mainApplication, source, 'utf8');
    }
    return mod;
  }]);
};

module.exports.__test = { kotlinSource, smbJavaSource };
