  // Only an exact owned, foreground native root and its physical client
  // may host the UIA-identified Pulse manager button.
  private static POINT PulseManagerPoint(IntPtr root,uint pid,double l,double t,double w,double h){
    Require(LiveRoot(root,pid)&&GetForegroundWindow()==root,"Pulse manager root changed.");
    RECT area;Require(GetClientRect(root,out area),"Missing Pulse manager client.");
    var origin=new POINT{X=area.L,Y=area.T};
    var end=new POINT{X=area.R,Y=area.B};
    Require(ClientToScreen(root,ref origin)&&ClientToScreen(root,ref end),"Pulse manager client screen mapping unavailable.");
    Require(w>=12&&h>=10&&l>=origin.X&&t>=origin.Y&&l+w<=end.X&&t+h<=end.Y,
      "Pulse manager action outside the live client.");
    var point=new POINT{X=(int)Math.Round(l+w/2),Y=(int)Math.Round(t+h/2)};
    Require(OwnedHit(root,pid,point),"Pulse manager action is covered or outside the owned root.");
    return point;
  }
  public static POINT HoverPulseManager(IntPtr root,uint pid,double l,double t,double w,double h){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try{
      var point=PulseManagerPoint(root,pid,l,t,w,h);
      Require(SetCursorPos(point.X,point.Y),"Pulse manager cursor move failed.");
      return point;
    }finally{SetThreadDpiAwarenessContext(old);}
  }
  public static void ClickPulseManager(IntPtr root,uint pid,double l,double t,double w,double h,int x,int y){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try{
      var point=PulseManagerPoint(root,pid,l,t,w,h);
      Require(point.X==x&&point.Y==y,"Pulse manager button moved after hover attestation.");
      ClickPoint(root,pid,point,stillMapped:()=>{
        var fresh=PulseManagerPoint(root,pid,l,t,w,h);
        return fresh.X==x&&fresh.Y==y;
      });
    }finally{SetThreadDpiAwarenessContext(old);}
  }
