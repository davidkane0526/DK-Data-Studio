  // Hosted stock proof only: same exact common-dialog Save As native
  // filename layout used by the existing actual TOP IO proof.
  [StructLayout(LayoutKind.Sequential)] private struct STOCK_SAVE_COMBOBOXINFO {
    public uint Size;public RECT Item,Button;public uint StateButton;
    public IntPtr Combo,Edit,List;
  }
  [DllImport("user32.dll",EntryPoint="GetComboBoxInfo")] private static extern bool StockSaveComboInfo(IntPtr combo,ref STOCK_SAVE_COMBOBOXINFO info);
  [DllImport("user32.dll",EntryPoint="GetAsyncKeyState")] private static extern short StockSaveKeyState(int key);
  private static bool ExactStockSavePicker(IntPtr root,IntPtr dialog,uint pid){
    string title=Caption(dialog,false);
    return Owned(root,pid)&&IsWindowVisible(root)&&!IsWindowEnabled(root)&&IsLive(dialog,pid)&&GetWindow(dialog,4)==root&&
      Caption(dialog,true)=="#32770"&&(title=="Save As"||title=="另存为");
  }
  public static string StockSaveShape(IntPtr root,uint pid){
    int parented=0,modal=0,saveTitle=0,expected=0,edit=0,button=0;
    EnumWindows((h,_)=>{
      if(!Owned(h,pid)||!IsWindowVisible(h)||GetWindow(h,4)!=root)return true;
      parented++;if(Caption(h,true)=="#32770")modal++;
      string t=Caption(h,false);if(t=="Save As"||t=="另存为")saveTitle++;
      if(ExactStockSavePicker(root,h,pid)){expected++;if(StockSaveFilenameEdit(root,h,pid)!=IntPtr.Zero)edit++;if(StockSaveButton(root,h,pid)!=IntPtr.Zero)button++;}
      return true;
    },IntPtr.Zero);
    return "parented="+Math.Min(parented,2)+",modal="+Math.Min(modal,2)+",saveTitle="+Math.Min(saveTitle,2)+",expected="+Math.Min(expected,2)+",edit="+Math.Min(edit,2)+",button="+Math.Min(button,2);
  }
  public static IntPtr StockSaveFilenameEdit(IntPtr root,IntPtr dialog,uint pid){
    if(!ExactStockSavePicker(root,dialog,pid))return IntPtr.Zero;
    var answers=new List<IntPtr>();int total=0;bool limited=false;
    EnumChildWindows(dialog,(h,_)=>{
      if(++total>512){limited=true;return false;}
      if(!IsLive(h,pid)||Caption(h,true)!="Edit"||GetDlgCtrlID(h)!=1001||GetAncestor(h,2)!=dialog)return true;
      var combo=GetAncestor(h,1);
      if(!IsLive(combo,pid)||GetAncestor(combo,2)!=dialog||Caption(combo,true)!="ComboBox"||GetDlgCtrlID(combo)!=0)return true;
      var info=new STOCK_SAVE_COMBOBOXINFO{Size=(uint)Marshal.SizeOf<STOCK_SAVE_COMBOBOXINFO>()};
      if(StockSaveComboInfo(combo,ref info)&&info.Combo==combo&&info.Edit==h)answers.Add(h);
      return true;
    },IntPtr.Zero);
    return !limited&&answers.Count==1?answers[0]:IntPtr.Zero;
  }
  private static IntPtr StockSaveButton(IntPtr root,IntPtr dialog,uint pid){
    if(!ExactStockSavePicker(root,dialog,pid))return IntPtr.Zero;
    var answers=new List<IntPtr>();int total=0;bool limited=false;
    EnumChildWindows(dialog,(h,_)=>{
      if(++total>512){limited=true;return false;}
      if(!IsLive(h,pid)||GetAncestor(h,2)!=dialog||Caption(h,true)!="Button"||GetDlgCtrlID(h)!=1)return true;
      var text=Caption(h,false).Replace("&","");
      if(text=="Save"||text=="保存"||text=="Save(S)"||text=="保存(S)")answers.Add(h);
      return true;
    },IntPtr.Zero);
    return !limited&&answers.Count==1?answers[0]:IntPtr.Zero;
  }
  private static bool StockSaveFocus(IntPtr root,IntPtr dialog,IntPtr edit,uint pid){
    uint actual;var thread=GetWindowThreadProcessId(edit,out actual);
    var info=new LOCAL_GUI_THREAD{Size=(uint)Marshal.SizeOf<LOCAL_GUI_THREAD>()};
    return actual==pid&&thread!=0&&GetForegroundWindow()==dialog&&StockSaveFilenameEdit(root,dialog,pid)==edit&&
      GetGUIThreadInfo(thread,ref info)&&info.Focus==edit;
  }
  private static bool StockSaveTextMatches(IntPtr edit,string fixture){
    var observed=new StringBuilder(1025);UIntPtr result;
    return SendMessageTimeout(edit,0x000D,(UIntPtr)1025,observed,2,250,out result)!=IntPtr.Zero&&observed.ToString()==fixture;
  }
  public static void StockSaveExactNewProject(IntPtr root,IntPtr dialog,IntPtr edit,uint pid,string fixture){
    string name=System.IO.Path.GetFileName(fixture);
    Require(IntPtr.Size==8&&fixture.Length>=1&&fixture.Length<=1024&&!fixture.Contains("\r")&&!fixture.Contains("\n")&&
      (name=="stock-before-restart.dkds.json"||name=="stock-after-restart.dkds.json")&&!System.IO.File.Exists(fixture)&&
      StockSaveFilenameEdit(root,dialog,pid)==edit&&edit!=IntPtr.Zero,"Unexpected disposable Save As path or control.");
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Save As DPI unavailable.");
    try{
      FocusOwned(dialog,pid);
      var button=StockSaveButton(root,dialog,pid);
      Require(button!=IntPtr.Zero,"Exact Save As action absent.");
      RECT area=new RECT();Require(GetWindowRect(edit,out area)&&area.R-area.L>=4&&area.B-area.T>=4,"Save As filename geometry unavailable.");
      var point=new POINT{X=area.L+(area.R-area.L)/2,Y=area.T+(area.B-area.T)/2};
      Require(WindowFromPoint(point)==edit&&StockSaveFilenameEdit(root,dialog,pid)==edit,"Exact Save As filename not at input point.");
      ClickPoint(dialog,pid,point,stillMapped:()=>WindowFromPoint(point)==edit&&StockSaveFilenameEdit(root,dialog,pid)==edit);
      for(int i=0;i<8&&!StockSaveFocus(root,dialog,edit,pid);i++)Thread.Sleep(35);
      Require(StockSaveFocus(root,dialog,edit,pid),"Exact Save As filename focus unavailable.");
      foreach(int key in new[]{0x10,0x11,0x12,0x5B,0x5C})Require((StockSaveKeyState(key)&0x8000)==0,"Unexpected keyboard modifier.");
      var keys=new List<LOCAL_KEY_INPUT>{LocalKey(0x11,0,0),LocalKey(0x41,0,0),LocalKey(0x41,0,2),LocalKey(0x11,0,2)};
      foreach(char c in fixture){keys.Add(LocalKey(0,c,4));keys.Add(LocalKey(0,c,6));}
      Require(StockSaveFocus(root,dialog,edit,pid),"Save As filename focus changed.");
      Require(SendLocalKeys((uint)keys.Count,keys.ToArray(),Marshal.SizeOf<LOCAL_KEY_INPUT>())==(uint)keys.Count,"Save As filename input incomplete.");
      bool exact=false;
      for(int i=0;i<100;i++){
        Require(StockSaveFocus(root,dialog,edit,pid),"Save As filename focus changed before readback.");
        if(StockSaveTextMatches(edit,fixture)){exact=true;break;}
        Thread.Sleep(20);
      }
      Require(exact&&!System.IO.File.Exists(fixture)&&StockSaveButton(root,dialog,pid)==button,"Disposable Save As readback or action changed.");
      RECT r=new RECT();Require(GetWindowRect(button,out r)&&r.R-r.L>=4&&r.B-r.T>=4,"Save As button geometry unavailable.");
      var p=new POINT{X=r.L+(r.R-r.L)/2,Y=r.T+(r.B-r.T)/2};
      Require(WindowFromPoint(p)==button,"Exact Save As button not at input point.");
      ClickPoint(dialog,pid,p,stillMapped:()=>WindowFromPoint(p)==button&&StockSaveButton(root,dialog,pid)==button&&
        StockSaveFilenameEdit(root,dialog,pid)==edit&&StockSaveTextMatches(edit,fixture)&&!System.IO.File.Exists(fixture));
    }finally{SetThreadDpiAwarenessContext(old);}
  }

  // Test-only closed state of the exact previously discovered stock root.
  public static string StockFocusState(IntPtr root,uint pid){
    var roots=Roots(pid,"DK Data Studio (Tauri preview)",IntPtr.Zero);
    if(roots.Length!=1||roots[0]!=root)return "changed";
    if(!IsWindowEnabled(root))return "disabled";
    return GetForegroundWindow()==root?"foreground":"inactive";
  }
