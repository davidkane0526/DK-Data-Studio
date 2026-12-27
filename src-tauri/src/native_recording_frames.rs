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
// Physical WGC item geometry can be odd. NV12 and MP4 must be even.
// Pad only the final row/column, never resize or crop the sampled window.
// Validate the encoded size (including padding) against the same bound.
pub(super) fn encoded_dimensions(width:usize,height:usize)->Result<(usize,usize),String>{
    if width==0||height==0{return Err("invalid recording source size".into());}
    let w=width.checked_add(width%2).ok_or("invalid width")?;
    let h=height.checked_add(height%2).ok_or("invalid height")?;
    frame_bytes(w,h)?;
    Ok((w,h))
}
// BGRA staging rows may include D3D pitch padding. Copy only their visible
// physical pixels to one bounded NV12 image, replicating the final edge
// when the source is odd. BT.601 limited-range SDR.
pub(super) fn bgra_to_nv12(source:&[u8],pitch:usize,width:usize,height:usize,
                          target:&mut [u8])->Result<(),String>{
    let (out_w,out_h)=encoded_dimensions(width,height)?;
    let length=frame_bytes(out_w,out_h)?;
    let row=width.checked_mul(4).ok_or("invalid width")?;
    let required=pitch.checked_mul(height-1).and_then(|n|n.checked_add(row))
        .ok_or("invalid source stride")?;
    if pitch<row || source.len()<required || target.len()!=length {
        return Err("invalid recording surface layout".into());
    }
    // Keep the fast even-size conversion path free of per-pixel clamps.
    if width==out_w&&height==out_h{
        convert::<false>(source,pitch,width,height,out_w,out_h,target);
    }else{
        convert::<true>(source,pitch,width,height,out_w,out_h,target);
    }
    Ok(())
}
fn convert<const PAD:bool>(source:&[u8],pitch:usize,width:usize,height:usize,
    out_w:usize,out_h:usize,target:&mut [u8]){
    let clamp=|value:i32|value.clamp(0,255) as u8;
    let yuv=|r:i32,g:i32,b:i32|(
        clamp(((66*r+129*g+25*b+128)>>8)+16),
        clamp(((-38*r-74*g+112*b+128)>>8)+128),
        clamp(((112*r-94*g-18*b+128)>>8)+128));
    for y in (0..out_h).step_by(2) {
        for x in (0..out_w).step_by(2) {
            let (mut r,mut g,mut b)=(0,0,0);
            for dy in 0..2 {for dx in 0..2 {
                let sy=if PAD{(y+dy).min(height-1)}else{y+dy};
                let sx=if PAD{(x+dx).min(width-1)}else{x+dx};
                let offset=sy*pitch+sx*4;
                let (rr,gg,bb)=(source[offset+2] as i32,source[offset+1] as i32,source[offset] as i32);
                target[(y+dy)*out_w+x+dx]=yuv(rr,gg,bb).0;
                r+=rr;g+=gg;b+=bb;
            }}
            let (_,u,v)=yuv((r+2)/4,(g+2)/4,(b+2)/4);
            let uv=out_w*out_h+(y/2)*out_w+x;
            target[uv]=u;target[uv+1]=v;
        }
    }
}
#[derive(Debug)]
pub(super) struct FrameClock {period:i64, first:Option<i64>, last_media:Option<i64>, seen:Option<i64>, excluded:i64, pub(super) dropped:u64}
impl FrameClock {
    pub(super) fn new(fps:u32)->Result<Self,String>{
        if ![15,30,60].contains(&fps) {return Err("invalid requested recording fps".into());}
        Ok(Self{period:TICKS_PER_SECOND/i64::from(fps),first:None,last_media:None,seen:None,excluded:0,dropped:0})
    }
    pub(super) fn period(&self)->i64{self.period}
    // QPC frame times use 100 ns units. A pause before the first accepted
    // frame cannot be charged against a timeline that has not started.
    pub(super) fn exclude_pause(&mut self,duration:std::time::Duration)->Result<(),String>{
        if self.first.is_some(){
            let ticks=i64::try_from(duration.as_nanos()/100).map_err(|_|"pause duration overflow")?;
            self.excluded=self.excluded.checked_add(ticks).ok_or("pause duration overflow")?;
        }
        Ok(())
    }
    // Preserve real source intervals outside an explicit user pause.
    pub(super) fn offer(&mut self,qpc:i64)->Result<Option<i64>,String>{
        if qpc<0{return Err("invalid capture timestamp".into());}
        if self.seen.is_some_and(|seen|qpc<seen){return Err("capture time reversed".into());}
        self.seen=Some(qpc);
        let first=*self.first.get_or_insert(qpc);
        let elapsed=qpc.checked_sub(first).and_then(|v|v.checked_sub(self.excluded)).ok_or("capture time overflow")?;
        // At most one authentic source frame per nominal time slot. The
        // deadline is anchored to first capture, not the last accepted frame:
        // near-boundary source jitter must not accumulate long-term drift.
        if let Some(previous)=self.last_media {
            if elapsed<0 || elapsed/self.period<=previous/self.period {
                self.dropped=self.dropped.checked_add(1).ok_or("drop count overflow")?;
                return Ok(None);
            }
        }
        self.last_media=Some(elapsed);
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
    #[test]fn odd_source_geometry_and_edge_padding(){
        assert_eq!(encoded_dimensions(994,697).unwrap(),(994,698));
        assert_eq!(encoded_dimensions(1919,1079).unwrap(),(1920,1080));
        assert_eq!(encoded_dimensions(1920,1080).unwrap(),(1920,1080));
        assert_eq!(encoded_dimensions(1,1).unwrap(),(2,2));
        for (w,h) in [(0,1),(1,0),(1921,1080),(1920,1081),(usize::MAX,1),(1,usize::MAX)]{
            assert!(encoded_dimensions(w,h).is_err());
        }
        // Both odd axes: use known grayscale source and poison byte padding
        // to prove no right/bottom crop or read from row padding.
        let black=[0,0,0,255];let white=[255,255,255,255];
        let mut source=Vec::new();
        for row in [[black,white,white],[white,black,black],[black,white,black]]{
            for pixel in row {source.extend(pixel);}
            source.extend([222,1,91,255]);
        }
        let mut out=[0u8;24];bgra_to_nv12(&source,16,3,3,&mut out).unwrap();
        assert_eq!(&out[..16],&[16,235,235,235,235,16,16,16,16,235,16,16,16,235,16,16]);
        assert_eq!(&out[16..],&[128;8]);
        assert!(bgra_to_nv12(&source[..43],16,3,3,&mut out).is_err());
        assert!(bgra_to_nv12(&source,16,3,3,&mut out[..23]).is_err());
        assert!(bgra_to_nv12(&source,11,3,3,&mut out).is_err());

        // Right edge red: chroma comes from the repeated physical red
        // pixel, not a synthesized black/transparent region.
        let red=[0,0,255,255];let blue=[255,0,0,255];
        let mut right=Vec::new();
        for _ in 0..2{right.extend(black);right.extend(white);right.extend(red);}
        let mut right_out=[0u8;12];bgra_to_nv12(&right,12,3,2,&mut right_out).unwrap();
        assert_eq!(right_out,[16,235,82,82,16,235,82,82,128,128,90,240]);
        let mut bottom=Vec::new();
        for pixel in [black,white,white,black,blue,blue]{bottom.extend(pixel);}
        let mut bottom_out=[0u8;12];bgra_to_nv12(&bottom,8,2,3,&mut bottom_out).unwrap();
        assert_eq!(bottom_out,[16,235,235,16,41,41,41,41,128,128,240,110]);
        let mut single=[0u8;6];bgra_to_nv12(&red,4,1,1,&mut single).unwrap();
        assert_eq!(single,[82,82,82,82,90,240]);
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
    #[test]fn deliberate_pauses_only_are_removed_from_media_time(){
        use std::time::Duration;
        let mut c=FrameClock::new(30).unwrap();let t=70_000_000;let p=c.period();
        c.exclude_pause(Duration::from_secs(1)).unwrap(); // before the first frame
        assert_eq!(c.offer(t).unwrap(),Some(0));
        assert_eq!(c.offer(t+p).unwrap(),Some(p));
        c.exclude_pause(Duration::from_secs(2)).unwrap();
        assert_eq!(c.offer(t+2*p).unwrap(),None); // stale early frame
        assert_eq!(c.offer(t+20_000_000+2*p+92).unwrap(),Some(2*p+92));
        c.exclude_pause(Duration::from_millis(500)).unwrap();
        assert_eq!(c.offer(t+25_000_000+2*p+93).unwrap(),None); // same slot
        assert_eq!(c.offer(t+25_000_000+7*p+57).unwrap(),Some(7*p+57)); // real source gap
        assert_eq!(c.dropped,2);
        assert!(c.offer(t+25_000_000+5*p).is_err()); // raw QPC still monotonic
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