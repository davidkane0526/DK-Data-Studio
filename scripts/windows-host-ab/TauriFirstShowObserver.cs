using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

// Hosted fixture observer only. Never logs process command lines, file names opened or user data.
public sealed class TauriFirstShowObserver : IDisposable {
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct PROC {public uint size,cnt,pid;public UIntPtr heap;public uint module,threads,parent;public int pri;public uint flags;[MarshalAs(UnmanagedType.ByValTStr,SizeConst=260)]public string image;}
    [StructLayout(LayoutKind.Sequential)] struct RECT {public int left,top,right,bottom;}
    [StructLayout(LayoutKind.Sequential)] struct IO {public ulong readOps,writeOps,otherOps,read,write,other;}
    delegate bool EnumProc(IntPtr hwnd,IntPtr arg);
    [DllImport("kernel32.dll",SetLastError=true)]static extern IntPtr CreateToolhelp32Snapshot(uint f,uint p);
    [DllImport("kernel32.dll",EntryPoint="Process32FirstW",CharSet=CharSet.Unicode)]static extern bool First(IntPtr h,ref PROC p);
    [DllImport("kernel32.dll",EntryPoint="Process32NextW",CharSet=CharSet.Unicode)]static extern bool Next(IntPtr h,ref PROC p);
    [DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")]static extern bool GetProcessIoCounters(IntPtr h,out IO io);
    [DllImport("user32.dll")]static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll")]static extern bool EnumWindows(EnumProc f,IntPtr n);
    [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")]static extern IntPtr GetWindow(IntPtr h,uint cmd);
    [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint id);
    [DllImport("user32.dll")]static extern bool GetClientRect(IntPtr h,out RECT r);
    [DllImport("dwmapi.dll")]static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int v,int cb);
    static bool IsMain(IntPtr h,int pid) {uint id;RECT r;int cloak;return GetWindowThreadProcessId(h,out id)!=0&&id==pid&&GetWindow(h,4)==IntPtr.Zero&&IsWindowVisible(h)&&!IsIconic(h)&&GetClientRect(h,out r)&&r.right-r.left>=650&&r.bottom-r.top>=450&&DwmGetWindowAttribute(h,14,out cloak,4)==0&&cloak==0;}
    static List<PROC> Rows() {var list=new List<PROC>();var snap=CreateToolhelp32Snapshot(2,0);if(snap==IntPtr.Zero||snap==new IntPtr(-1))return list;
        try{PROC row=new PROC();row.size=(uint)Marshal.SizeOf(typeof(PROC));if(First(snap,ref row)){do{list.Add(row);}while(Next(snap,ref row));}}finally{CloseHandle(snap);}return list;}
    static string OtherName(string name){switch(name.ToLowerInvariant()){case "msmpeng.exe":return "Defender";case "msiexec.exe":return "WindowsInstaller";case "microsoftedgeupdate.exe":case "microsoftedgeupdatesetup.exe":return "EdgeUpdater";case "tiworker.exe":case "trustedinstaller.exe":return "Servicing";case "setup.exe":return "Setup";default:return null;}}
    readonly string target;
    readonly Stopwatch clock = new Stopwatch();
    readonly Dictionary<string,double> prior=new Dictionary<string,double>(); readonly Dictionary<string,Activity> other=new Dictionary<string,Activity>();
    Thread thread;volatile bool stop,done;readonly ManualResetEvent started=new ManualResetEvent(false);
    public sealed class Activity {public int peakCount{get;set;}public double observedCpuMs{get;set;}public int inaccessibleSamples{get;set;}}
    public long AtMs {get {return clock.ElapsedMilliseconds;}}
    public long StartUnixMs {get;private set;} public long ImageSeenMs {get;private set;}=-1;
    public long ProcessOsStartMs {get;private set;}=-1;public long FirstVisibleMs {get;private set;}=-1;
    public long WebViewFirstMs {get;private set;}=-1;public long WebViewThreeMs {get;private set;}=-1;
    public long WebViewOsFirstMs {get;private set;}=-1;public int FirstVisibleOwner {get;private set;}
    public int WebViewChildrenAtShow {get;private set;}public int Samples {get;private set;}public long MaxPollGapMs {get;private set;}
    public long RootCpuMsAtShow {get;private set;}=-1;public long RootReadBytesAtShow {get;private set;}=-1;public long RootWriteBytesAtShow {get;private set;}=-1;
    public Dictionary<string,Activity> OtherUntilShow {get{return other;}}public string Error {get;private set;}
    public TauriFirstShowObserver(string exe){target=Path.GetFullPath(exe);}
    void Other(List<PROC> rows,bool first){var names=new Dictionary<string,int>();
        foreach(var row in rows){string k=OtherName(row.image);if(k==null)continue;
            if(!other.ContainsKey(k))other[k]=new Activity();if(!names.ContainsKey(k))names[k]=0;names[k]++;
            try{using(var p=Process.GetProcessById((int)row.pid)){string key=k+":"+row.pid+":"+p.StartTime.ToUniversalTime().Ticks;double cur=p.TotalProcessorTime.TotalMilliseconds,old;
                if(prior.TryGetValue(key,out old)){if(cur>=old)other[k].observedCpuMs+=cur-old;}else if(!first&&new DateTimeOffset(p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()>=StartUnixMs){other[k].observedCpuMs+=cur;}prior[key]=cur;}}
            catch{other[k].inaccessibleSamples++;}}
        foreach(var pair in names)other[pair.Key].peakCount=Math.Max(other[pair.Key].peakCount,pair.Value);}
    public void Start(){var before=Rows();Other(before,true);thread=new Thread(Run);thread.IsBackground=true;thread.Start();if(!started.WaitOne(3000))throw new InvalidOperationException("Fixture observer timeout");}
    void Run(){int root=0;long prev=0,ambient=-1000;try{if(SetThreadDpiAwarenessContext(new IntPtr(-4))==IntPtr.Zero)throw new InvalidOperationException("DPI");StartUnixMs=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();clock.Start();started.Set();
        while(!stop&&AtMs<90000){var rows=Rows();long now=AtMs;MaxPollGapMs=Math.Max(MaxPollGapMs,now-prev);prev=now;Samples++;
            if(now-ambient>=250){Other(rows,false);ambient=now;}
            if(root==0){foreach(var row in rows.Where(x=>String.Equals(x.image,Path.GetFileName(target),StringComparison.OrdinalIgnoreCase))){try{using(var p=Process.GetProcessById((int)row.pid)){if(!String.Equals(p.MainModule.FileName,target,StringComparison.OrdinalIgnoreCase))continue;root=(int)row.pid;ImageSeenMs=now;ProcessOsStartMs=new DateTimeOffset(p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()-StartUnixMs;break;}}catch{}}}
            if(root!=0){var owned=new HashSet<uint>();owned.Add((uint)root);int previous;do{previous=owned.Count;foreach(var row in rows){if(owned.Contains(row.parent)&&String.Equals(row.image,"msedgewebview2.exe",StringComparison.OrdinalIgnoreCase))owned.Add(row.pid);}}while(previous!=owned.Count);
                if(owned.Count>=2&&WebViewFirstMs<0){WebViewFirstMs=now;foreach(var id in owned.Where(x=>x!=(uint)root))try{using(var p=Process.GetProcessById((int)id)){long v=new DateTimeOffset(p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()-StartUnixMs;if(WebViewOsFirstMs<0||v<WebViewOsFirstMs)WebViewOsFirstMs=v;}}catch{}}
                if(owned.Count>=4&&WebViewThreeMs<0)WebViewThreeMs=now;
                bool seen=false;EnumWindows((hw,arg)=>{if(IsMain(hw,root)){seen=true;return false;}return true;},IntPtr.Zero);
                if(seen){FirstVisibleMs=AtMs;FirstVisibleOwner=root;WebViewChildrenAtShow=owned.Count-1;try{using(var p=Process.GetProcessById(root)){RootCpuMsAtShow=(long)p.TotalProcessorTime.TotalMilliseconds;IO io;if(GetProcessIoCounters(p.Handle,out io)){RootReadBytesAtShow=(long)io.read;RootWriteBytesAtShow=(long)io.write;}}}catch{}Other(rows,false);break;}}
            Thread.Sleep(30);}}
        catch(Exception e){Error=e.GetType().Name;}finally{started.Set();done=true;}}
    public void Finish(){if(!done){stop=true;}if(thread!=null&&!thread.Join(2500))throw new InvalidOperationException("Fixture observer did not end");}
    public void Dispose(){Finish();started.Dispose();}
}
