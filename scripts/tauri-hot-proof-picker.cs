
  // Only the hosted fixture's owned native File Open dialog receives input.
  // Unicode input is sent to the verified focused Edit, not the clipboard.
  [StructLayout(LayoutKind.Sequential)] private struct GUIINFO {
    public uint cbSize,flags;
    public IntPtr active,focus,capture,menu,move,caret;
    public RECT caretRect;
  }
  [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread,ref GUIINFO info);
  [DllImport("user32.dll")] private static extern void keybd_event(byte vk,byte scan,uint flags,UIntPtr extra);
  [StructLayout(LayoutKind.Explicit,Size=40)] private struct KEYINPUT {
    [FieldOffset(0)] public uint type;
    [FieldOffset(8)] public ushort vk;
    [FieldOffset(10)] public ushort scan;
    [FieldOffset(12)] public uint flags;
    [FieldOffset(16)] public uint time;
    [FieldOffset(24)] public UIntPtr extra;
  }
  [DllImport("user32.dll",EntryPoint="SendInput",SetLastError=true)]
  private static extern uint SendKeyInput(uint n,KEYINPUT[] input,int size);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  private static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,UIntPtr wParam,StringBuilder lParam,uint flags,uint timeout,out UIntPtr result);
  private static bool PickerOwned(IntPtr root,IntPtr dialog,uint pid){
    var rows=Roots(pid,"安装本地 DKDS 插件 ZIP",root);
    return rows.Length==1&&rows[0]==dialog&&LiveRoot(dialog,pid);
  }
  private static void Chord(byte mod,byte key){
    keybd_event(mod,0,0,UIntPtr.Zero);keybd_event(key,0,0,UIntPtr.Zero);
    keybd_event(key,0,2,UIntPtr.Zero);keybd_event(mod,0,2,UIntPtr.Zero);
  }
  private static IntPtr PickerEdit(IntPtr dialog,uint pid){
    uint actual;
    var thread=GetWindowThreadProcessId(dialog,out actual);
    var info=new GUIINFO{cbSize=(uint)Marshal.SizeOf<GUIINFO>()};
    if(actual!=pid||!GetGUIThreadInfo(thread,ref info)||!IsLive(info.focus,pid)||
       Caption(info.focus,true)!="Edit"||GetAncestor(info.focus,2)!=dialog)return IntPtr.Zero;
    var parent=GetAncestor(info.focus,1);
    int id=GetDlgCtrlID(info.focus);
    if(id!=1148&&(id!=1001||!Owned(parent,pid)||GetDlgCtrlID(parent)!=1148||Caption(parent,true)!="ComboBox"))return IntPtr.Zero;
    return info.focus;
  }
  private static string ReadControl(IntPtr h){
    var text=new StringBuilder(256);UIntPtr count;
    return SendMessageTimeout(h,0x000D,new UIntPtr((uint)text.Capacity),text,2,500,out count)!=IntPtr.Zero?text.ToString():"";
  }
  public static void PickHotZip(IntPtr root,IntPtr dialog,uint pid,string fixture){
    Require(IntPtr.Size==8&&PickerOwned(root,dialog,pid),"Owned file chooser changed.");
    FocusOwned(dialog,pid);
    Require(PickerOwned(root,dialog,pid)&&GetForegroundWindow()==dialog,"Picker focus changed.");
    Chord(0x12,0x4e); // Alt+N: native English Windows File name focus.
    IntPtr edit=IntPtr.Zero;
    for(int i=0;i<20&&edit==IntPtr.Zero;i++){Thread.Sleep(50);edit=PickerEdit(dialog,pid);}
    Require(edit!=IntPtr.Zero,"No exact owned focused filename Edit.");
    Chord(0x11,0x41);
    Require(PickerOwned(root,dialog,pid)&&GetForegroundWindow()==dialog&&PickerEdit(dialog,pid)==edit,"Filename focus changed.");
    var keys=new List<KEYINPUT>();
    foreach(char c in fixture){
      keys.Add(new KEYINPUT{type=1,scan=c,flags=4});
      keys.Add(new KEYINPUT{type=1,scan=c,flags=6});
    }
    Require(SendKeyInput((uint)keys.Count,keys.ToArray(),Marshal.SizeOf<KEYINPUT>())==keys.Count,"Unicode filename input failed.");
    var value=new StringBuilder(4096);UIntPtr count;
    Require(SendMessageTimeout(edit,0x000D,new UIntPtr((uint)value.Capacity),value,2,1000,out count)!=IntPtr.Zero&&value.ToString()==fixture,
      "Exact native filename could not be read back.");
    IntPtr open=IntPtr.Zero;int seen=0;
    EnumChildWindows(dialog,(child,_)=>{
      if(++seen>256)return false;
      if(IsLive(child,pid)&&Caption(child,true)=="Button"&&GetDlgCtrlID(child)==1&&
         Array.IndexOf(new[]{"Open","Open(O)","打开","打开(O)"},ReadControl(child).Replace("&",""))>=0){
        if(open!=IntPtr.Zero){seen=257;return false;}open=child;
      }
      return true;
    },IntPtr.Zero);
    Require(open!=IntPtr.Zero&&seen<=256&&PickerOwned(root,dialog,pid),"Exact native Open button missing.");
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try{
      RECT r,bounds;Require(GetWindowRect(open,out r)&&GetWindowRect(dialog,out bounds)&&r.R-r.L>=12&&r.B-r.T>=10&&
        r.L>=bounds.L&&r.T>=bounds.T&&r.R<=bounds.R&&r.B<=bounds.B,"Native Open bounds invalid.");
      var pt=new POINT{X=r.L+(r.R-r.L)/2,Y=r.T+(r.B-r.T)/2};
      ClickPoint(dialog,pid,pt,stillMapped:()=>PickerOwned(root,dialog,pid)&&WindowFromPoint(pt)==open);
    }finally{SetThreadDpiAwarenessContext(old);}
  }
