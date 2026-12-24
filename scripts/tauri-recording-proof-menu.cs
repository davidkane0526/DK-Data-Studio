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
  // GetMenuBarInfo with OBJID_CLIENT is documented for an active popup:
  // https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-getmenubarinfo
  // Item bounds are the actual displayed screen rects, not estimated rows.
  [StructLayout(LayoutKind.Sequential)] private struct CAPTURE_MENU_BAR_INFO {
    public uint Size; public RECT Bounds; public IntPtr Menu,SubmenuWindow; public uint Flags;
  }
  [DllImport("user32.dll",SetLastError=true)] private static extern bool GetMenuBarInfo(IntPtr window,int objectId,int item,ref CAPTURE_MENU_BAR_INFO info);
  [DllImport("user32.dll",SetLastError=true)] private static extern int GetMenuItemCount(IntPtr menu);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,SetLastError=true)] private static extern int GetMenuStringW(IntPtr menu,uint item,StringBuilder label,int capacity,uint flags);
  [DllImport("user32.dll",SetLastError=true)] private static extern uint GetMenuItemID(IntPtr menu,int item);
  [DllImport("user32.dll",SetLastError=true)] private static extern uint GetMenuState(IntPtr menu,uint item,uint flags);
  [DllImport("user32.dll",SetLastError=true)] private static extern bool GetMenuItemRect(IntPtr window,IntPtr menu,uint item,out RECT bounds);
  [DllImport("user32.dll")] private static extern int MenuItemFromPoint(IntPtr window,IntPtr menu,POINT point);
  private const uint RecordingByPosition=0x400;
  private static readonly string[] RecordingLabels={"MP4 · 15 FPS","MP4 · 30 FPS","WebM · 兼容模式"};
  private static readonly uint[] RecordingIds={15,30,1};
  private static string SafeRecordingLabel(string label){
    for(int i=0;i<RecordingLabels.Length;i++)if(label==RecordingLabels[i])return RecordingLabels[i];
    // The only other known synthetic label is the product's dimension
    // preflight rejection; report it precisely, never dump unknown UI text.
    if(label=="MP4 · 当前不可用")return label;
    if(System.Text.RegularExpressions.Regex.IsMatch(label,@"^MP4 · 暂不支持 [0-9]{1,6}×[0-9]{1,6}$"))return label;
    return String.IsNullOrEmpty(label)?"<empty>":"<other>";
  }
  private static IntPtr ActualRecordingMenu(IntPtr window,out int error){
    var info=new CAPTURE_MENU_BAR_INFO{Size=(uint)Marshal.SizeOf<CAPTURE_MENU_BAR_INFO>()};
    if(GetMenuBarInfo(window,-4,0,ref info)&&info.Menu!=IntPtr.Zero){error=0;return info.Menu;}
    error=Marshal.GetLastWin32Error();return IntPtr.Zero;
  }
  private static bool ActualRecordingItemRect(IntPtr root,IntPtr popup,IntPtr menu,uint item,out RECT rect){
    if(GetMenuItemRect(popup,menu,item,out rect)||GetMenuItemRect(IntPtr.Zero,menu,item,out rect))return true;
    // GetMenuBarInfo also documents one-based item information with the
    // actual RECT. Accept only the same HMENU already witnessed above.
    foreach(var window in new[]{popup,root}){
      var info=new CAPTURE_MENU_BAR_INFO{Size=(uint)Marshal.SizeOf<CAPTURE_MENU_BAR_INFO>()};
      if(GetMenuBarInfo(window,-4,(int)item+1,ref info)&&info.Menu==menu){rect=info.Bounds;return true;}
    }
    rect=default(RECT);return false;
  }
  private sealed class CaptureMenuSnapshot {
    public IntPtr Menu; public int Index; public RECT Bounds;
  }
  private static bool SameRect(RECT a,RECT b){return a.L==b.L&&a.T==b.T&&a.R==b.R&&a.B==b.B;}
  private static bool RectInside(RECT child,RECT parent){
    return child.R-child.L>=20&&child.B-child.T>=12&&child.L>=parent.L&&child.T>=parent.T&&child.R<=parent.R&&child.B<=parent.B;
  }
  // Queries only the uniquely witnessed, live popup; no menu handles come
  // from renderer/CLI. A different shape is a test failure, not a fallback.
  private static CaptureMenuSnapshot ReadRecordingMenu(IntPtr root,IntPtr popup,uint pid,uint requested,out string diagnostic){
    var owners=RecordingMenus(root,pid);
    if(owners.Length!=1||owners[0]!=popup){diagnostic="mismatch:owner";return null;}
    int popupError,rootError=0;
    var menu=ActualRecordingMenu(popup,out popupError);
    if(menu==IntPtr.Zero)menu=ActualRecordingMenu(root,out rootError);
    if(menu==IntPtr.Zero){diagnostic="unavailable:GetMenuBarInfo="+popupError+"/"+rootError;return null;}
    int count=GetMenuItemCount(menu);
    if(count<0){diagnostic="unavailable:GetMenuItemCount="+Marshal.GetLastWin32Error();return null;}
    if(count>8){diagnostic="mismatch:count="+count;return null;}
    RECT parent;
    if(!GetWindowRect(popup,out parent)){diagnostic="unavailable:popup-bounds";return null;}
    var labels=new List<string>();
    var seen=new HashSet<uint>();
    var boxes=new List<RECT>();
    CaptureMenuSnapshot result=null;
    bool correct=count==3;
    for(int i=0;i<count;i++){
      var label=new StringBuilder(128);
      int n=GetMenuStringW(menu,(uint)i,label,label.Capacity,RecordingByPosition);
      if(n==0){diagnostic="unavailable:GetMenuStringW,index="+i;return null;}
      uint id=GetMenuItemID(menu,i),state=GetMenuState(menu,(uint)i,RecordingByPosition);
      labels.Add(SafeRecordingLabel(label.ToString())+"#"+id+(state==uint.MaxValue?"?":(state&3)!=0?"(disabled)":""));
      int expected=Array.IndexOf(RecordingIds,id);
      if(expected<0||label.ToString()!=RecordingLabels[expected]||!seen.Add(id)||state==uint.MaxValue||(state&0x813)!=0)correct=false;
      RECT rect;
      if(!ActualRecordingItemRect(root,popup,menu,(uint)i,out rect)){
        diagnostic="unavailable:GetMenuItemRect,index="+i+";labels="+String.Join("|",labels);return null;
      }
      if(!RectInside(rect,parent))correct=false;
      foreach(var prior in boxes)if(Math.Max(rect.L,prior.L)<Math.Min(rect.R,prior.R)&&Math.Max(rect.T,prior.T)<Math.Min(rect.B,prior.B))correct=false;
      boxes.Add(rect);
      if(id==requested)result=new CaptureMenuSnapshot{Menu=menu,Index=i,Bounds=rect};
    }
    diagnostic=(correct&&seen.Count==3&&result!=null?"verified:":"mismatch:")+"count="+count+";labels="+String.Join("|",labels);
    return correct&&seen.Count==3?result:null;
  }
  public static string SelectRecordingMenuNative(IntPtr root,IntPtr popup,uint pid,uint requested){
    Require(requested==30||requested==1,"Only fixed recording proof menu choices allowed.");
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Recording popup DPI mapping unavailable.");
    try{
      string diagnostic;
      var found=ReadRecordingMenu(root,popup,pid,requested,out diagnostic);
      if(found==null)return diagnostic;
      var point=new POINT{X=found.Bounds.L+(found.Bounds.R-found.Bounds.L)/2,Y=found.Bounds.T+(found.Bounds.B-found.Bounds.T)/2};
      // WindowFromPoint and exact displayed item bounds are independent of
      // UIA. If MenuItemFromPoint supplies a positive hit, it must agree.
      int hit=MenuItemFromPoint(IntPtr.Zero,found.Menu,point);
      Require(WindowFromPoint(point)==popup&&(hit<0||hit==found.Index),"Recording menu point not the witnessed item.");
      Require(SetCursorPos(point.X,point.Y),"Recording menu cursor move failed.");
      string secondDiagnostic;
      var second=ReadRecordingMenu(root,popup,pid,requested,out secondDiagnostic);
      Require(second!=null&&second.Menu==found.Menu&&second.Index==found.Index&&SameRect(second.Bounds,found.Bounds)&&
        WindowFromPoint(point)==popup,"Recording menu or exact item changed before input.");
      hit=MenuItemFromPoint(IntPtr.Zero,second.Menu,point);
      Require(hit<0||hit==second.Index,"Recording menu hit changed before input.");
      var inputs=new INPUT[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}};
      Require(SendInput(2,inputs,Marshal.SizeOf<INPUT>())==2,"Recording popup click incomplete.");
      return "selected:"+diagnostic;
    }finally{SetThreadDpiAwarenessContext(old);}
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
