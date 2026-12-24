  // The framework confirmation is a parented native WebView2, not #32770.
  public static IntPtr[] OwnedConfirmRoots(uint pid,string title,IntPtr owner){
    var found=new List<IntPtr>();
    if(!Owned(owner,pid)||!IsWindowVisible(owner))return found.ToArray();
    EnumWindows((h,_)=>{
      if(Owned(h,pid)&&IsWindowVisible(h)&&GetWindow(h,4)==owner&&
         Caption(h,false)==title&&Caption(h,true)!="#32770")found.Add(h);
      return true;
    },IntPtr.Zero);
    return found.ToArray();
  }
  public static void ClickOwnedConfirm(IntPtr owner,IntPtr dialog,uint pid,string title,double l,double t,double w,double h){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try{
      Func<bool> verified=()=>{
        var roots=OwnedConfirmRoots(pid,title,owner);
        return roots.Length==1&&roots[0]==dialog&&!IsWindowEnabled(owner)&&LiveRoot(dialog,pid);
      };
      RECT bounds=new RECT();
      Require(verified()&&GetForegroundWindow()==dialog&&GetWindowRect(dialog,out bounds),"Owned framework confirmation changed.");
      Require(w>=12&&h>=10&&l>=bounds.L&&t>=bounds.T&&l+w<=bounds.R&&t+h<=bounds.B,
        "Unsafe framework confirmation button bounds.");
      var pt=new POINT{X=(int)Math.Round(l+w/2),Y=(int)Math.Round(t+h/2)};
      ClickPoint(dialog,pid,pt,stillMapped:verified);
    }finally{SetThreadDpiAwarenessContext(old);}
  }
