  // Hosted-only exact native popup witness, built by the recording smoke
  // into the already scoped input helper. No arbitrary menu/keyboard route.
  [StructLayout(LayoutKind.Sequential)] private struct CAPTURE_GUI_THREAD {
    public uint Size,Flags; public IntPtr Active,Focus,Capture,MenuOwner,MoveSize,Caret;public RECT CaretRect;
  }
  [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread,ref CAPTURE_GUI_THREAD state);
  [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread,EnumProc cb,IntPtr value);
  private static bool ExactRecordingMenuOwner(IntPtr root,uint pid,out uint thread){
    uint observed;
    thread=GetWindowThreadProcessId(root,out observed);
    var info=new CAPTURE_GUI_THREAD{Size=(uint)Marshal.SizeOf<CAPTURE_GUI_THREAD>()};
    return observed==pid&&thread!=0&&LiveRoot(root,pid)&&GetForegroundWindow()==root&&
      GetGUIThreadInfo(thread,ref info)&&info.MenuOwner==root&&(info.Flags&0x14)!=0;
  }
  public static IntPtr[] RecordingMenus(IntPtr root,uint pid){
    uint thread;
    var found=new List<IntPtr>();
    if(!ExactRecordingMenuOwner(root,pid,out thread))return found.ToArray();
    EnumThreadWindows(thread,(h,_)=>{
      if(Owned(h,pid)&&IsWindowVisible(h)&&Caption(h,true)=="#32768")found.Add(h);
      return true;
    },IntPtr.Zero);
    return found.ToArray();
  }
  public static void SelectRecordingMenuPoint(IntPtr root,IntPtr popup,uint pid,double x,double y){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Recording popup DPI mapping unavailable.");
    try{
      var menus=RecordingMenus(root,pid);
      Require(menus.Length==1&&menus[0]==popup,"Recording popup ownership changed.");
      RECT bounds;
      Require(!Double.IsNaN(x)&&!Double.IsNaN(y)&&!Double.IsInfinity(x)&&!Double.IsInfinity(y)&&GetWindowRect(popup,out bounds)&&
        x>bounds.L&&x<bounds.R&&y>bounds.T&&y<bounds.B,"Recording popup item bounds invalid.");
      var point=new POINT{X=(int)Math.Round(x),Y=(int)Math.Round(y)};
      Require(WindowFromPoint(point)==popup,"Recording popup does not cover witnessed menu item.");
      Require(SetCursorPos(point.X,point.Y),"Recording popup cursor move failed.");
      menus=RecordingMenus(root,pid);
      Require(menus.Length==1&&menus[0]==popup&&WindowFromPoint(point)==popup,"Recording popup changed before input.");
      var inputs=new INPUT[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}};
      Require(SendInput(2,inputs,Marshal.SizeOf<INPUT>())==2,"Recording popup click incomplete.");
    }finally{SetThreadDpiAwarenessContext(old);}
  }
