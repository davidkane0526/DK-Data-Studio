param([Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][int]$PhysicalWidth,[Parameter(Mandatory)][int]$PhysicalHeight,[switch]$Main,[long]$MainHwnd=0,[switch]$AttestedFocusedMain)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$env:RUNNER_TEMP){throw 'Disposable hosted Windows only.'}
if($PhysicalWidth -lt 900 -or $PhysicalWidth -gt 2400 -or $PhysicalHeight -lt 600 -or $PhysicalHeight -gt 1800){throw 'Unexpected parity viewport.'}
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class SignedVisualSize {
 [StructLayout(LayoutKind.Sequential)] public struct RECT {public int L,T,R,B;}
 private delegate bool EnumProc(IntPtr h,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback,IntPtr x);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint command);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int command);
 [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out RECT rect);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT rect);
 [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int cx,int cy,uint flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder title,int length);
 private static bool Owned(IntPtr h,uint pid) {uint actual; return h!=IntPtr.Zero&&IsWindowVisible(h)&&GetWindowThreadProcessId(h,out actual)!=0&&actual==pid&&GetAncestor(h,2)==h;}
 public static long[] Resize(uint pid,int width,int height,bool main,long pinnedMain,bool attestedFocusedMain){
   var dpiContext=SetThreadDpiAwarenessContext(new IntPtr(-4));
   try{
    IntPtr h=GetForegroundWindow();
    if(main&&pinnedMain!=0){
      h=new IntPtr(pinnedMain);
      if(!Owned(h,pid)||(!attestedFocusedMain&&GetWindow(h,4)!=IntPtr.Zero))throw new InvalidOperationException("Previously attested exact main HWND no longer owned");
    }else if(main&&attestedFocusedMain&&Owned(h,pid)){
      // The caller has already attested focus on the unique main CDP target
      // of this exact disposable process. Use only that process foreground.
      RECT r;
      if(!GetClientRect(h,out r)||(r.R-r.L)<800||(r.B-r.T)<500)throw new InvalidOperationException("Attested exact foreground window is too small");
    }else if(main||!Owned(h,pid)){
      var rows=new List<IntPtr>();
      EnumWindows((x,_)=>{
       if(!Owned(x,pid)||GetWindow(x,4)!=IntPtr.Zero)return true;
       var title=new StringBuilder(256);GetWindowText(x,title,title.Capacity);
       RECT r; if(title.ToString().IndexOf("DK Data Studio",StringComparison.OrdinalIgnoreCase)>=0&&GetClientRect(x,out r)&&(r.R-r.L)>=800&&(r.B-r.T)>=500)rows.Add(x);
       return true;
      },IntPtr.Zero);
      if(rows.Count!=1){
       var diagnostics=new List<string>();
       EnumWindows((x,_)=>{
        uint actual;
        if(GetWindowThreadProcessId(x,out actual)!=0&&actual==pid){
         var title=new StringBuilder(256);GetWindowText(x,title,title.Capacity);
         RECT r; if(GetClientRect(x,out r))diagnostics.Add(x+" owner="+GetWindow(x,4)+" visible="+IsWindowVisible(x)+" client="+(r.R-r.L)+"x"+(r.B-r.T)+" title="+title);
        }
        return true;
       },IntPtr.Zero);
       throw new InvalidOperationException("Exact main native window missing or ambiguous: "+String.Join("; ",diagnostics));
      }
      h=rows[0];
    }
    if(!Owned(h,pid))throw new InvalidOperationException("Resize target is not exact hosted owner");
    ShowWindow(h,9);SetForegroundWindow(h);
    RECT c,o;
    if(!GetClientRect(h,out c)||!GetWindowRect(h,out o))throw new InvalidOperationException("No native geometry");
    int nw=(o.R-o.L)+(width-(c.R-c.L)),nh=(o.B-o.T)+(height-(c.B-c.T));
    if(!SetWindowPos(h,IntPtr.Zero,0,0,nw,nh,0x0002|0x0004))throw new InvalidOperationException("Native resize denied");
    System.Threading.Thread.Sleep(200);
    if(!GetClientRect(h,out c)||!GetWindowRect(h,out o))throw new InvalidOperationException("No final native geometry");
    return new long[]{c.R-c.L,c.B-c.T,o.R-o.L,o.B-o.T,(long)GetDpiForWindow(h),h.ToInt64()};
   }finally{if(dpiContext!=IntPtr.Zero)SetThreadDpiAwarenessContext(dpiContext);}
 }
}
'@
$p=Get-Process -Id $OwnerPid -ErrorAction Stop
$expected=[IO.Path]::GetFullPath($env:RUNNER_TEMP)+[IO.Path]::DirectorySeparatorChar
if(!$p.Path -or !([IO.Path]::GetFullPath($p.Path)).StartsWith($expected,[StringComparison]::OrdinalIgnoreCase)){throw 'Owner executable not disposable'}
$r=[SignedVisualSize]::Resize([uint32]$OwnerPid,$PhysicalWidth,$PhysicalHeight,[bool]$Main,$MainHwnd,[bool]$AttestedFocusedMain)
[ordered]@{client=@($r[0],$r[1]);outer=@($r[2],$r[3]);dpi=$r[4];owner=[string]$r[5]} | ConvertTo-Json -Compress
