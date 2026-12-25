param([Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][string]$Hwnd,[Parameter(Mandatory)][int]$X,[Parameter(Mandatory)][int]$Y,[Parameter(Mandatory)][string]$ExpectedExe)
$ErrorActionPreference='Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Hosted Windows only.' }
$root=[IO.Path]::GetFullPath($env:DKDS_HOSTED_PRODUCT_ROOT)
$temp=[IO.Path]::GetFullPath($env:RUNNER_TEMP)
if ([IO.Path]::GetDirectoryName($root) -ine $temp -or [IO.Path]::GetFileName($root) -notmatch '^dkds-native-product-proof-[a-f0-9]{32}$') { throw 'Exact fixture root required.' }
$exe=[IO.Path]::GetFullPath($ExpectedExe)
if ($exe -notin @((Join-Path $root 'server\DK Data Studio.exe'),(Join-Path $root 'client\DK Data Studio.exe'))) { throw 'Only exact fixture parent executable.' }
$process=Get-Process -Id $OwnerPid -ErrorAction Stop
if ([IO.Path]::GetFullPath($process.Path) -ine $exe -or $Hwnd -notmatch '^[0-9a-f]{16}$') { throw 'Exact native owner process mismatch.' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class HostedProductMouse {
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
 [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 public static void Click(long handle,uint owner,int x,int y) {
  SetProcessDPIAware();IntPtr hwnd=new IntPtr(handle);uint pid;RECT r;
  if(hwnd==IntPtr.Zero||GetWindowThreadProcessId(hwnd,out pid)==0||pid!=owner||!IsWindowVisible(hwnd)||!GetWindowRect(hwnd,out r)||x<=r.L||x>=r.R||y<=r.T||y>=r.B)throw new InvalidOperationException("Exact owned visible target required.");
  for(int i=0;i<20&&GetForegroundWindow()!=hwnd;i++){SetForegroundWindow(hwnd);Thread.Sleep(100);}
  if(GetForegroundWindow()!=hwnd||!SetCursorPos(x,y))throw new InvalidOperationException("Exact owned foreground failed.");
  mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);
 }
}
'@
[HostedProductMouse]::Click([Convert]::ToInt64($Hwnd,16),[uint32]$OwnerPid,$X,$Y)
