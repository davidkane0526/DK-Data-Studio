import React from 'react';
import { AccessibilityInfo, Animated, Easing, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { StatusLayoutChange, StatusLayoutItem } from '../model/shell-types';
import { dropChange, stepChange, type ChipBox } from '../model/status-edit';
import { useScaledStyles } from '../styles/interface-metrics';
import type { Palette } from '../theme/palette';

type Props = {rows: StatusLayoutItem[]; palette: Palette; onChange: (change: StatusLayoutChange) => void; onDone: () => void};
type Drag = {key:string; dx:number; dy:number; target?:string};

function useWiggle() {
  const angle=React.useRef(new Animated.Value(0)).current;
  // Start stationary until the system preference arrives; don't flash motion for reduced motion users.
  const [reduced,setReduced]=React.useState(true);
  React.useEffect(()=>{
    let mounted=true, changed=false;
    const sub=AccessibilityInfo.addEventListener('reduceMotionChanged',v=>{ changed=true; setReduced(v); });
    void AccessibilityInfo.isReduceMotionEnabled().then(v=>{if(mounted&&!changed)setReduced(v);}).catch(()=>{});
    return ()=>{mounted=false; sub.remove();};
  },[]);
  React.useEffect(()=>{
    if(reduced){angle.setValue(0);return;}
    const next=(toValue:number,duration:number)=>Animated.timing(angle,{toValue,duration,easing:Easing.inOut(Easing.sin),useNativeDriver:true,isInteraction:false});
    const loop=Animated.loop(Animated.sequence([next(1,95),next(-1,190),next(0,95)]));
    loop.start(); return ()=>{loop.stop(); angle.setValue(0);};
  },[reduced,angle]);
  return angle;
}

type ChipProps=Props & {row:StatusLayoutItem; angle:Animated.Value; index:number; drag:Drag|null; setDrag:(value:Drag|null)=>void; boxes:Map<string,ChipBox>};
function Chip({row,rows,palette,onChange,angle,index,drag,setDrag,boxes}:ChipProps) {
  const styles=useScaledStyles(base);
  // Keep a responder stable through changing labels, state publications and drag frames.
  const latest=React.useRef({row,rows,onChange,boxes,setDrag});
  latest.current={row,rows,onChange,boxes,setDrag};
  const responder=React.useMemo(()=>PanResponder.create({
    onStartShouldSetPanResponder:()=>latest.current.row.canMove,
    onPanResponderGrant:()=>{setDrag({key:row.key,dx:0,dy:0});},
    onPanResponderMove:(_,g)=>{const c=latest.current, hit=dropChange(c.rows,c.boxes,c.row.key,g.dx,g.dy);
      c.setDrag({key:c.row.key,dx:g.dx,dy:g.dy,target:hit?.target});},
    onPanResponderRelease:(_,g)=>{const c=latest.current, hit=dropChange(c.rows,c.boxes,c.row.key,g.dx,g.dy);
      c.setDrag(null); if(hit)c.onChange(hit);},
    onPanResponderTerminationRequest:()=>false,
    onPanResponderTerminate:()=>latest.current.setDrag(null),
  }),[row.key,setDrag]);
  const mine=drag?.key===row.key;
  const rotation=angle.interpolate({inputRange:[-1,1],outputRange:index%2?['-1.25deg','1.25deg']:['1.25deg','-1.25deg']});
  const step=(direction:-1|1)=>{const change=stepChange(rows,row.key,direction);if(change)onChange(change);};
  const name=row.name || row.label;
  return <View testID={'status-edit-chip:'+row.key} onLayout={e=>boxes.set(row.key,e.nativeEvent.layout)} style={[styles.slot,mine&&styles.raised]}>
    <Animated.View style={[styles.chip,{backgroundColor:row.visible?palette.surfaceSoft:palette.surface,borderColor:drag?.target===row.key?palette.accent:palette.controlBorder,
      transform:[{translateX:mine?drag!.dx:0},{translateY:mine?drag!.dy:0},{rotate:mine?'0deg':rotation}]}]}>
      <View testID={'status-edit-drag:'+row.key} style={styles.grip} {...responder.panHandlers}
        accessible focusable={row.canMove} accessibilityRole={row.canMove?'adjustable':'text'} accessibilityLabel={name}
        accessibilityHint={row.canMove?'拖动以排序，或使用前移和后移操作':undefined}
        accessibilityActions={row.canMove?[{name:'decrement'},{name:'increment'}]:undefined}
        onAccessibilityAction={e=>{if(e.nativeEvent.actionName==='increment')step(1);if(e.nativeEvent.actionName==='decrement')step(-1);}}>
        <Text numberOfLines={1} style={[styles.label,{color:row.visible?palette.text:palette.textSoft}]}>{name}</Text>
      </View>
      {row.canHide && <Pressable testID={'status-edit-toggle:'+row.key} accessibilityRole="button"
        accessibilityLabel={(row.visible?'从底栏隐藏：':'在底栏显示：')+name} onPress={()=>onChange({kind:'visibility',key:row.key,visible:!row.visible})}
        style={styles.badge}><Text style={[styles.badgeText,{color:row.visible?palette.textSoft:palette.accent}]}>{row.visible?'×':'✓'}</Text></Pressable>}
    </Animated.View>
  </View>;
}

/** Inline replacement for the editable part of the native bottom chrome, not a settings route or modal. */
export function StatusBarEditor(props:Props) {
  const {rows,palette,onDone}=props, angle=useWiggle(), styles=useScaledStyles(base), window=useWindowDimensions();
  const [drag,setDrag]=React.useState<Drag|null>(null);
  const boxes=React.useRef(new Map<string,ChipBox>()).current;
  const editable=rows.filter(r=>r.canHide||r.canMove);
  React.useEffect(()=>{
    if (drag && !rows.some(row=>row.key===drag.key && row.canMove)) setDrag(null);
  },[drag,rows]);
  return <View testID="status-edit-inline" onAccessibilityEscape={onDone}
    style={[styles.editor,{backgroundColor:palette.surface,borderColor:palette.divider,maxHeight:window.height*0.43}]}>
    <View style={styles.head}><Text numberOfLines={2} style={[styles.hint,{color:palette.textSoft}]}>拖动排序 · × 隐藏 · ✓ 显示</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="完成编辑" onPress={onDone} style={styles.done}><Text style={[styles.doneText,{color:palette.accent}]}>完成</Text></Pressable></View>
    <ScrollView style={styles.scroll} scrollEnabled={!drag} keyboardShouldPersistTaps="handled">
      <View style={styles.grid}>{editable.map((row,index)=><Chip key={row.key} {...props} rows={editable}
        row={row} index={index} angle={angle} drag={drag} setDrag={setDrag} boxes={boxes}/>)}</View>
    </ScrollView>
  </View>;
}

const base=StyleSheet.create({
  editor:{borderTopWidth:StyleSheet.hairlineWidth,paddingHorizontal:10,paddingBottom:3,flexShrink:1},
  head:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:36,gap:8},
  hint:{flexShrink:1,fontSize:12},done:{alignSelf:'stretch',justifyContent:'center',paddingHorizontal:8},doneText:{fontSize:13,fontWeight:'600'},
  scroll:{flexGrow:0},grid:{flexDirection:'row',flexWrap:'wrap',gap:6,paddingVertical:4,paddingHorizontal:2},
  slot:{position:'relative',maxWidth:'100%'},raised:{zIndex:2},chip:{flexDirection:'row',alignItems:'center',maxWidth:'100%',borderWidth:StyleSheet.hairlineWidth,borderRadius:8},
  grip:{flexShrink:1,minWidth:34,minHeight:40,justifyContent:'center',paddingLeft:8,paddingRight:2},label:{fontSize:12},
  badge:{minWidth:34,minHeight:40,alignItems:'center',justifyContent:'center'},badgeText:{fontSize:18,lineHeight:22},
});
