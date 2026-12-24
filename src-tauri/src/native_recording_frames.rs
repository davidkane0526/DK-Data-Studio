//! Bounded native recording frame/timestamp model. No capture or I/O here.
pub(super) const MAX_PIXELS: usize = 1920 * 1080;
pub(super) const TICKS_PER_SECOND: i64 = 10_000_000;
pub(super) fn frame_bytes(width: usize, height: usize) -> Result<usize, String> {
    if width.max(height)>1920 || width.min(height)>1080{return Err("recording dimensions exceed the prototype bound".into());}
    let pixels=width.checked_mul(height).filter(|n| *n>0 && *n<=MAX_PIXELS)
        .ok_or("recording dimensions exceed the prototype bound")?;
    if width%2!=0 || height%2!=0 {return Err("NV12 requires even dimensions".into());}
    Ok(pixels+pixels/2)
}
// BGRA staging rows may include D3D pitch padding. Copy only their visible
// pixels into a single, bounded NV12 image. BT.601 limited-range SDR.
pub(super) fn bgra_to_nv12(source:&[u8], pitch:usize, width:usize, height:usize,
                          target:&mut [u8])->Result<(),String> {
    let length=frame_bytes(width,height)?;
    let row=width.checked_mul(4).ok_or("invalid width")?;
    let required=pitch.checked_mul(height-1).and_then(|n|n.checked_add(row))
        .ok_or("invalid source stride")?;
    if pitch<row || source.len()<required || target.len()!=length {
        return Err("invalid recording surface layout".into());
    }
    let clamp=|value:i32|value.clamp(0,255) as u8;
    let yuv=|r:i32,g:i32,b:i32|(
        clamp(((66*r+129*g+25*b+128)>>8)+16),
        clamp(((-38*r-74*g+112*b+128)>>8)+128),
        clamp(((112*r-94*g-18*b+128)>>8)+128));
    for y in (0..height).step_by(2) {
        for x in (0..width).step_by(2) {
            let (mut r,mut g,mut b)=(0,0,0);
            for dy in 0..2 {for dx in 0..2 {
                let offset=(y+dy)*pitch+(x+dx)*4;
                let (rr,gg,bb)=(source[offset+2] as i32,source[offset+1] as i32,source[offset] as i32);
                target[(y+dy)*width+x+dx]=yuv(rr,gg,bb).0;
                r+=rr;g+=gg;b+=bb;
            }}
            let (_,u,v)=yuv((r+2)/4,(g+2)/4,(b+2)/4);
            let uv=width*height+(y/2)*width+x;
            target[uv]=u;target[uv+1]=v;
        }
    }
    Ok(())
}
#[derive(Debug)]
pub(super) struct FrameClock {period:i64, first:Option<i64>, last:Option<i64>, seen:Option<i64>, pub(super) dropped:u64}
impl FrameClock {
    pub(super) fn new(fps:u32)->Result<Self,String>{
        if ![15,30,60].contains(&fps) {return Err("invalid requested recording fps".into());}
        Ok(Self{period:TICKS_PER_SECOND/i64::from(fps),first:None,last:None,seen:None,dropped:0})
    }
    pub(super) fn period(&self)->i64{self.period}
    // Preserve actual source times, never fabricate frames or rewrite timing.
    pub(super) fn offer(&mut self,qpc:i64)->Result<Option<i64>,String>{
        if qpc<0{return Err("invalid capture timestamp".into());}
        if self.seen.is_some_and(|seen|qpc<seen){return Err("capture time reversed".into());}
        self.seen=Some(qpc);
        let first=*self.first.get_or_insert(qpc);
        let elapsed=qpc.checked_sub(first).ok_or("capture time overflow")?;
        // At most one authentic source frame per nominal time slot. The
        // deadline is anchored to first capture, not the last accepted frame:
        // near-boundary source jitter must not accumulate long-term drift.
        if let Some(last)=self.last {
            let previous=last.checked_sub(first).ok_or("capture time overflow")?;
            if elapsed/self.period<=previous/self.period {
                self.dropped=self.dropped.checked_add(1).ok_or("drop count overflow")?;
                return Ok(None);
            }
        }
        self.last=Some(qpc);
        Ok(Some(elapsed))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]fn nv12_pitch_and_limits(){
        let pixels=[0,0,0,255,255,255,255,255,77,77,77,77,
                    0,0,0,255,255,255,255,255,88,88,88,88];
        let mut out=[0u8;6];bgra_to_nv12(&pixels,12,2,2,&mut out).unwrap();
        assert_eq!(out,[16,235,16,235,128,128]);
        assert!(bgra_to_nv12(&pixels[..19],12,2,2,&mut out).is_err());
        assert!(bgra_to_nv12(&pixels,7,2,2,&mut out).is_err());
        assert!(frame_bytes(1281,720).is_err());assert!(frame_bytes(3,2).is_err());
        assert_eq!(frame_bytes(1920,1080).unwrap(),3_110_400);
        assert!(frame_bytes(1922,1080).is_err());assert!(frame_bytes(1920,1082).is_err());
        assert!(frame_bytes(2048,480).is_err());
    }
    #[test]fn qpc_throttle_without_fake_fps(){
        let mut c=FrameClock::new(15).unwrap();let t=90000000;let p=c.period();
        assert_eq!(c.offer(t).unwrap(),Some(0));
        assert_eq!(c.offer(t+1).unwrap(),None);
        assert_eq!(c.offer(t+p+99).unwrap(),Some(p+99));
        assert_eq!(c.offer(t+3*p+42).unwrap(),Some(3*p+42));
        assert!(c.offer(t).is_err());assert_eq!(c.dropped,1);
        assert!(FrameClock::new(0).is_err());
    }
    #[test]fn jittered_source_retains_anchored_deadlines(){
        let mut c=FrameClock::new(15).unwrap();let t=90_000_000;let p=c.period();
        let mut accepted=Vec::new();
        // 30 Hz source with one frame just before and one just after the
        // original time boundaries. The real timestamp is never rewritten.
        for elapsed in [0,p/2,p-1,p+100,p+p/2,2*p+1,2*p+p/2,3*p-10,3*p+10] {
            if let Some(stamp)=c.offer(t+elapsed).unwrap(){accepted.push(stamp);}
        }
        assert_eq!(accepted,[0,p+100,2*p+1,3*p+10]);
        assert_eq!(c.dropped,5);
        assert_eq!(c.offer(t+10*p+25).unwrap(),Some(10*p+25));
    }
}