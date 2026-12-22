param([Parameter(Mandatory)][int]$OwnerPid,
 [Parameter(Mandatory)][ValidateSet('SaveChild','ConfirmMain','CloseChild')][string]$Action)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted'){throw 'Hosted Windows only.'}
Add-Type -TypeDefinition @'
using System;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class CheckpointNativeInput {
 [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {public int dx,dy;public uint mouseData,dwFlags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Explicit)] struct INPUTUNION {[FieldOffset(0)] public MOUSEINPUT mouse;[FieldOffset(0)] public KEYBDINPUT key;}
 [StructLayout(LayoutKind.Sequential)] struct INPUT {public uint type;public INPUTUNION u;}
 delegate bool EnumProc(IntPtr hwnd,IntPtr param);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback,IntPtr param);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll")] static extern int GetWindowText(IntPtr hwnd,StringBuilder text,int size);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
 [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint n,INPUT[] input,int size);
 static void Require(bool pass,string message){if(!pass)throw new InvalidOperationException(message);}
 static bool Match(IntPtr hwnd,uint pid,string title){
  uint actual;GetWindowThreadProcessId(hwnd,out actual);
  var text=new StringBuilder(256);GetWindowText(hwnd,text,text.Capacity);
  return actual==pid&&GetAncestor(hwnd,2)==hwnd&&IsWindowVisible(hwnd)&&IsWindowEnabled(hwnd)&&!IsIconic(hwnd)&&text.ToString()==title;
 }
 static IntPtr Root(uint pid,string title){
  var matches=new List<IntPtr>();EnumWindows((h,p)=>{if(Match(h,pid,title))matches.Add(h);return true;},IntPtr.Zero);
  Require(matches.Count==1,"Expected exact disposable root.");
  return matches[0];
 }
 static INPUT Key(ushort key,bool up){return new INPUT{type=1,u=new INPUTUNION{key=new KEYBDINPUT{vk=key,flags=up?2u:0u}}};}
 public static void Send(uint pid,string title,string action){
  var root=Root(pid,title);
  for(var i=0;i<20&&GetForegroundWindow()!=root;i++){
   Require(Match(root,pid,title),"Disposable root changed.");
   if(i%5==0){if(i>0)BringWindowToTop(root);SetForegroundWindow(root);}
   Thread.Sleep(100);
  }
  Require(Root(pid,title)==root&&GetForegroundWindow()==root,"Exact disposable root not foreground.");
  INPUT[] input;
  if(action=="SaveChild")input=new[]{Key(0x11,false),Key(0x53,false),Key(0x53,true),Key(0x11,true)};
  else if(action=="CloseChild")input=new[]{Key(0x12,false),Key(0x73,false),Key(0x73,true),Key(0x12,true)};
  else input=new[]{Key(0x0D,false),Key(0x0D,true)};
  Require(Match(root,pid,title)&&GetForegroundWindow()==root,"Owned focus lost before keyboard.");
  Require(SendInput((uint)input.Length,input,Marshal.SizeOf<INPUT>())==(uint)input.Length,"Native keyboard input failed.");
 }
}
'@
$title=if($Action -ceq 'ConfirmMain'){'DKDS Disposable TOP Checkpoint Main'}else{'DKDS Disposable TOP Checkpoint Child'}
[CheckpointNativeInput]::Send([uint32]$OwnerPid,$title,$Action)
