  public static IntPtr OwnedFileNameEdit(IntPtr root,IntPtr dialog,uint pid){
    if(!Owned(root,pid)||!Owned(dialog,pid)||!IsWindowVisible(dialog)||
       GetWindow(dialog,4)!=root||Caption(dialog,true)!="#32770")return IntPtr.Zero;
    var answers=new List<IntPtr>();int total=0;bool limited=false;
    EnumChildWindows(dialog,(h,_)=>{
      if(++total>512){limited=true;return false;}
      if(!IsLive(h,pid)||Caption(h,true)!="Edit")return true;
      var id=GetDlgCtrlID(h);bool matched=id==1148;var ancestor=GetAncestor(h,1);
      for(int i=0;i<6&&!matched&&ancestor!=IntPtr.Zero&&ancestor!=dialog&&Owned(ancestor,pid);i++){
        var cls=Caption(ancestor,true);
        if(GetDlgCtrlID(ancestor)==1148&&(cls=="ComboBox"||cls=="ComboBoxEx32"))matched=true;
        ancestor=GetAncestor(ancestor,1);
      }
      if(matched)answers.Add(h);
      return true;
    },IntPtr.Zero);
    return !limited&&answers.Count==1?answers[0]:IntPtr.Zero;
  }
  [StructLayout(LayoutKind.Sequential)] private struct LOCAL_GUI_THREAD {
    public uint Size,Flags;public IntPtr Active,Focus,Capture,MenuOwner,MoveSize,Caret;public RECT CaretRect;
  }
  [StructLayout(LayoutKind.Sequential)] private struct LOCAL_KEY_DATA {
    public ushort Virtual,Scan;public uint Flags,Time;public UIntPtr Extra;
  }
  // Only x64 hosted Windows runs this witness; native INPUT union size is 40.
  [StructLayout(LayoutKind.Explicit,Size=40)] private struct LOCAL_KEY_INPUT {
    [FieldOffset(0)] public uint Type;
    [FieldOffset(8)] public LOCAL_KEY_DATA Key;
  }
  [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread,ref LOCAL_GUI_THREAD info);
  [DllImport("user32.dll",EntryPoint="SendInput",SetLastError=true)] private static extern uint SendLocalKeys(uint n,LOCAL_KEY_INPUT[] input,int size);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] private static extern IntPtr SendMessageTimeout(IntPtr handle,uint message,UIntPtr wParam,StringBuilder buffer,uint flags,uint timeout,out UIntPtr result);
  private static LOCAL_KEY_INPUT LocalKey(ushort v,ushort scan,uint flags){
    return new LOCAL_KEY_INPUT{Type=1,Key=new LOCAL_KEY_DATA{Virtual=v,Scan=scan,Flags=flags}};
  }
  private static bool LocalFocus(IntPtr root,IntPtr dialog,IntPtr edit,uint pid){
    uint actual;var thread=GetWindowThreadProcessId(edit,out actual);
    var info=new LOCAL_GUI_THREAD{Size=(uint)Marshal.SizeOf<LOCAL_GUI_THREAD>()};
    return actual==pid&&thread!=0&&GetForegroundWindow()==dialog&&OwnedFileNameEdit(root,dialog,pid)==edit&&
      GetGUIThreadInfo(thread,ref info)&&info.Focus==edit;
  }
  private static void LocalKeys(IntPtr root,IntPtr dialog,IntPtr edit,uint pid,LOCAL_KEY_INPUT[] keys){
    Require(LocalFocus(root,dialog,edit,pid),"Native filename focus changed.");
    Require(SendLocalKeys((uint)keys.Length,keys,Marshal.SizeOf<LOCAL_KEY_INPUT>())==(uint)keys.Length,"Native key input incomplete.");
  }
  public static void TypeOwnedFileAndOpen(IntPtr root,IntPtr dialog,IntPtr edit,uint pid,string fixture){
    Require(IntPtr.Size==8&&fixture.Length>=1&&fixture.Length<=1024&&fixture.EndsWith(".dkplugin",StringComparison.OrdinalIgnoreCase)&&
      !fixture.Contains("\r")&&!fixture.Contains("\n")&&OwnedFileNameEdit(root,dialog,pid)==edit,
      "Unexpected native local filename scope.");
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Native filename DPI unavailable.");
    try{
      FocusOwned(dialog,pid);
      RECT area;Require(GetWindowRect(edit,out area)&&area.R-area.L>=4&&area.B-area.T>=4,"Native filename edit unavailable.");
      var point=new POINT{X=area.L+(area.R-area.L)/2,Y=area.T+(area.B-area.T)/2};
      Require(WindowFromPoint(point)==edit&&OwnedFileNameEdit(root,dialog,pid)==edit,"Native filename edit not at input point.");
      ClickPoint(dialog,pid,point,stillMapped:()=>WindowFromPoint(point)==edit&&OwnedFileNameEdit(root,dialog,pid)==edit);
      for(int i=0;i<8&&!LocalFocus(root,dialog,edit,pid);i++)Thread.Sleep(35);
      LocalKeys(root,dialog,edit,pid,new[]{LocalKey(0x11,0,0),LocalKey(0x41,0,0),LocalKey(0x41,0,2),LocalKey(0x11,0,2)});
      var keys=new List<LOCAL_KEY_INPUT>();
      foreach(char c in fixture){keys.Add(LocalKey(0,c,4));keys.Add(LocalKey(0,c,6));}
      LocalKeys(root,dialog,edit,pid,keys.ToArray());
      bool exact=false;
      for(int attempt=0;attempt<20;attempt++){
        Require(LocalFocus(root,dialog,edit,pid),"Native filename focus changed during text verification.");
        var observed=new StringBuilder(1025);UIntPtr result;
        if(SendMessageTimeout(edit,0x000D,(UIntPtr)1025,observed,2,250,out result)!=IntPtr.Zero&&observed.ToString()==fixture){exact=true;break;}
        Thread.Sleep(50);
      }
      Require(exact,"Native filename does not match selected fixture.");
      // Standard common-dialog Enter submits exactly the confirmed filename.
      LocalKeys(root,dialog,edit,pid,new[]{LocalKey(0x0D,0,0),LocalKey(0x0D,0,2)});
    }finally{SetThreadDpiAwarenessContext(old);}
  }
