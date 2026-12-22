param([Parameter(Mandatory)][string]$ResultPath,[Parameter(Mandatory)][string]$ExpectedSemver,[switch]$DisposableRunner)
$ErrorActionPreference='Stop'
if(-not $DisposableRunner){
    throw 'This probe is for a disposable GitHub-hosted Windows runner only.'
}
$principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
    throw 'Probe must be a standard Windows user, not elevated.'
}
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.IO.Pipes;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;

public static class DkdsTailscaleReadWitness {
    [StructLayout(LayoutKind.Sequential)] struct ServiceStatus {
        public uint type, state, controls, win32, service, checkpoint, hint, pid, flags;
    }
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr OpenSCManager(string machine,string db,uint rights);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr OpenService(IntPtr scm,string name,uint rights);
    [DllImport("advapi32.dll",SetLastError=true)] static extern bool QueryServiceStatusEx(IntPtr svc,int level,out ServiceStatus info,uint len,out uint need);
    [DllImport("advapi32.dll")] static extern bool CloseServiceHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint rights,bool inherit,uint pid);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(IntPtr h,out long create,out long exit,out long kernel,out long user);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetNamedPipeServerProcessId(IntPtr p,out uint pid);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h,uint ms);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    public static uint ServicePid() {
        var scm=OpenSCManager(null,null,1); if(scm==IntPtr.Zero)return 0;
        var svc=OpenService(scm,"Tailscale",4); CloseServiceHandle(scm);
        if(svc==IntPtr.Zero)return 0;
        try {ServiceStatus s;uint n;return QueryServiceStatusEx(svc,0,out s,36,out n)&&s.state==4?s.pid:0;}
        finally{CloseServiceHandle(svc);}
    }
    public sealed class Generation : IDisposable {
        readonly IntPtr handle;
        public readonly uint Pid;
        readonly long created;
        static long Stamp(IntPtr h) {
            long a,b,c,d;
            return GetProcessTimes(h,out a,out b,out c,out d) ? a : 0;
        }
        Generation(IntPtr h,uint pid) { handle=h; Pid=pid; created=Stamp(h); }
        public static Generation Open(uint pid) {
            if(pid==0)return null;
            var h=OpenProcess(0x101000,false,pid);
            if(h==IntPtr.Zero)return null;
            var generation=new Generation(h,pid);
            if(generation.Current())return generation;
            generation.Dispose();return null;
        }
        public bool Current() {
            return created>0 && Stamp(handle)==created &&
                WaitForSingleObject(handle,0)==258 && ServicePid()==Pid;
        }
        public void Dispose() {CloseHandle(handle);}
    }
    public sealed class Result {public int Code;public byte[] Body;public bool AttestedPipe;public bool HasEtag;public string Failure;}
    public static async Task<Result> Get(Generation generation,string path,int cap) {
        bool attested=false;
        var h=new SocketsHttpHandler{UseProxy=false,AllowAutoRedirect=false};
        h.ConnectCallback=async (ctx,cancel)=>{
            var pipe=new NamedPipeClientStream(".",@"ProtectedPrefix\Administrators\Tailscale\tailscaled",
                PipeDirection.InOut,PipeOptions.Asynchronous,TokenImpersonationLevel.Identification);
            try {
                await pipe.ConnectAsync(cancel);
                uint server;
                if(!GetNamedPipeServerProcessId(pipe.SafePipeHandle.DangerousGetHandle(),out server)||
                    server!=generation.Pid||!generation.Current())throw new IOException("pipe-pid");
                attested=true;return pipe;
            } catch {pipe.Dispose();throw;}
        };
        using(var client=new HttpClient(h)) using(var limit=new CancellationTokenSource(4000)) {
            try {
                using(var reply=await client.GetAsync("http://local-tailscaled.sock"+path,HttpCompletionOption.ResponseHeadersRead,limit.Token))
                using(var body=await reply.Content.ReadAsStreamAsync(limit.Token)) using(var w=new MemoryStream()) {
                    var buffer=new byte[8192];int n;
                    while((n=await body.ReadAsync(buffer,0,buffer.Length,limit.Token))>0) {
                        if(w.Length+n>cap)return new Result{Code=(int)reply.StatusCode,AttestedPipe=attested,Failure="response-cap"};
                        w.Write(buffer,0,n);
                    }
                    return new Result{Code=(int)reply.StatusCode,Body=w.ToArray(),
                      HasEtag=reply.Headers.Contains("ETag"),AttestedPipe=attested};
                }
            } catch(Exception e) {
                return new Result{AttestedPipe=attested,Failure=e.GetBaseException().GetType().Name};
            }
        }
    }
}
'@
$daemon=[DkdsTailscaleReadWitness]::ServicePid()
$result=[ordered]@{proof='local-unauthenticated-daemon-only';account='standard';serviceQuery=($daemon -gt 0);processIdentity=$false;
    statusPipe=$false;statusCode=0;servePipe=$false;serveCode=0;serveEtag=$false;backendState='unknown';
    unregistered=$false;exactVersion=$null;serveShape='unknown';outcome='blocked';failure='scm'}
$generation=$null
try {
 $generation=[DkdsTailscaleReadWitness+Generation]::Open($daemon)
 if($null -ne $generation){
    $result.failure='status-http'
    $status=[DkdsTailscaleReadWitness]::Get($generation,'/localapi/v0/status?peers=false',1048576).GetAwaiter().GetResult()
    $result.statusPipe=$status.AttestedPipe; $result.statusCode=$status.Code
    if($status.Failure){$result.failure='status-transport'}
    if($status.AttestedPipe -and $status.Code -eq 200 -and $status.Body -and -not $status.Failure){
      $result.failure='status-shape'
      $s=[Text.Encoding]::UTF8.GetString($status.Body)|ConvertFrom-Json -AsHashtable
      if($s.Version -is [string] -and $s.Version -cmatch ('^'+[regex]::Escape($ExpectedSemver)+'(?:-[A-Za-z0-9.\-]{1,80})?$')){
          $result.exactVersion=$s.Version
      }
      if(@('NeedsLogin','NoState','Stopped','Starting','Running','InUseOtherUser') -ccontains $s.BackendState){$result.backendState=$s.BackendState}
      $ipFieldEmpty=$s.Contains('TailscaleIPs') -and ($null -eq $s.TailscaleIPs -or ($s.TailscaleIPs -is [array] -and $s.TailscaleIPs.Count -eq 0))
      $hasNoNodeKey=(-not $s.Contains('HaveNodeKey')) -or ($s.HaveNodeKey -is [bool] -and -not $s.HaveNodeKey)
      $result.unregistered=(@('NeedsLogin','NoState') -ccontains $result.backendState) -and $ipFieldEmpty -and
        $s.Contains('CurrentTailnet') -and $null -eq $s.CurrentTailnet -and $hasNoNodeKey
      if($result.unregistered -and $result.exactVersion -and $generation.Current()){
        $result.failure='serve-http'
        $serve=[DkdsTailscaleReadWitness]::Get($generation,'/localapi/v0/serve-config',262144).GetAwaiter().GetResult()
        $result.servePipe=$serve.AttestedPipe; $result.serveCode=$serve.Code; $result.serveEtag=$serve.HasEtag
        if($serve.Failure){$result.failure='serve-transport'}
        if($serve.AttestedPipe -and $serve.Code -eq 200 -and $serve.Body -and -not $serve.Failure){
          $result.failure='serve-shape'
          $text=[Text.Encoding]::UTF8.GetString($serve.Body)
          if($text.Trim() -ceq 'null'){$result.serveShape='null'}
          elseif($text -cmatch '^\s*\{\s*\}\s*$'){$result.serveShape='empty-object'}
          else{$result.serveShape='nonempty'}
          $result.processIdentity=$generation.Current()
          if(-not $result.processIdentity){$result.failure='generation'}
          elseif(@('null','empty-object') -ccontains $result.serveShape){$result.outcome='local-read-pass';$result.failure=''}
        }
      }else{$result.failure='not-clearly-disconnected'}
    }
 }elseif($daemon -gt 0){$result.failure='process'}
} catch {$result.failure='probe-exception'}
finally {if($generation){$generation.Dispose()}}
$result|ConvertTo-Json -Compress|Set-Content -LiteralPath $ResultPath -Encoding utf8
