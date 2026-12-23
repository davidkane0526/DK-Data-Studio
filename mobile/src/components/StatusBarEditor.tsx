import React from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { StatusLayoutChange, StatusLayoutItem } from '../model/shell-types';
import { dropChange, stepChange, type ChipBox } from '../model/status-edit';
import { useScaledStyles } from '../styles/interface-metrics';
import type { Palette } from '../theme/palette';

type Props = {rows: StatusLayoutItem[]; palette: Palette; onChange: (change: StatusLayoutChange) => void; onDone: () => void};
type Drag = {key:string; dx:number; dy:number; target?:string; after?:boolean};

type ChipProps=Props & {row:StatusLayoutItem; drag:Drag|null; setDrag:(value:Drag|null)=>void; boxes:Map<string,ChipBox>};
function Chip({row,rows,palette,onChange,drag,setDrag,boxes}:ChipProps) {
  const styles=useScaledStyles(base);
  // Keep a responder stable through changing labels, state publications and drag frames.
  const latest=React.useRef({row,rows,onChange,boxes,setDrag});
  latest.current={row,rows,onChange,boxes,setDrag};
  const responder=React.useMemo(()=>PanResponder.create({
    onStartShouldSetPanResponder:()=>latest.current.row.canMove,
    onPanResponderGrant:()=>{setDrag({key:row.key,dx:0,dy:0});},
    onPanResponderMove:(_,g)=>{const c=latest.current, hit=dropChange(c.rows,c.boxes,c.row.key,g.dx,g.dy);
      c.setDrag({key:c.row.key,dx:g.dx,dy:g.dy,target:hit?.target,after:hit?.after});},
    onPanResponderRelease:(_,g)=>{const c=latest.current, hit=dropChange(c.rows,c.boxes,c.row.key,g.dx,g.dy);
      c.setDrag(null); if(hit)c.onChange(hit);},
    onPanResponderTerminationRequest:()=>false,
    onPanResponderTerminate:()=>latest.current.setDrag(null),
  }),[row.key,setDrag]);
  const mine=drag?.key===row.key;
  const step=(direction:-1|1)=>{const change=stepChange(rows,row.key,direction);if(change)onChange(change);};
  const name=row.name || row.label;
  return <View testID={'status-edit-chip:'+row.key} onLayout={e=>boxes.set(row.key,e.nativeEvent.layout)} style={[styles.slot,mine&&styles.raised]}>
    <View testID={'status-edit-face:'+row.key} style={[styles.chip,
      mine&&{transform:[{translateX:drag!.dx},{translateY:drag!.dy}]}]}>
      <View testID={'status-edit-drag:'+row.key} style={styles.grip} {...responder.panHandlers}
        accessible focusable={row.canMove} accessibilityRole={row.canMove?'adjustable':'text'} accessibilityLabel={name}
        accessibilityHint={row.canMove?'拖动以排序，或使用前移和后移操作':undefined}
        accessibilityActions={row.canMove?[{name:'decrement'},{name:'increment'}]:undefined}
        onAccessibilityAction={e=>{if(e.nativeEvent.actionName==='increment')step(1);if(e.nativeEvent.actionName==='decrement')step(-1);}}>
        <Text numberOfLines={1} style={[styles.label,{color:row.visible?palette.text:palette.textSoft}]}>{name}</Text>
      </View>
      {row.canHide && <Pressable testID={'status-edit-toggle:'+row.key} accessibilityRole="button"
        accessibilityLabel={(row.visible?'从底栏隐藏：':'在底栏显示：')+name} onPress={()=>onChange({kind:'visibility',key:row.key,visible:!row.visible})}
        style={styles.badge}><Text style={[styles.badgeText,{color:row.visible?palette.textSoft:palette.text}]}>{row.visible?'×':'✓'}</Text></Pressable>}
    </View>
    {drag?.target===row.key&&<View testID={'status-edit-drop:'+row.key} pointerEvents="none" accessible={false} style={[styles.dropLine,drag.after?styles.trailing:styles.leading,{backgroundColor:palette.accent}]}/>}
  </View>;
}

/** Inline replacement for the editable part of the native bottom chrome, not a settings route or modal. */
export function StatusBarEditor(props:Props) {
  const {rows,palette,onDone}=props, styles=useScaledStyles(base), window=useWindowDimensions();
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
      <View style={styles.grid}>{editable.map(row=><Chip key={row.key} {...props} rows={editable}
        row={row} drag={drag} setDrag={setDrag} boxes={boxes}/>)}</View>
    </ScrollView>
  </View>;
}

const base=StyleSheet.create({
  editor:{borderTopWidth:StyleSheet.hairlineWidth,paddingHorizontal:10,paddingBottom:3,flexShrink:1},
  head:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:44,gap:8},
  hint:{flexShrink:1,fontSize:12},done:{alignSelf:'stretch',justifyContent:'center',paddingHorizontal:8},doneText:{fontSize:13,fontWeight:'600'},
  scroll:{flexGrow:0},grid:{flexDirection:'row',flexWrap:'wrap',columnGap:4,rowGap:0,paddingVertical:1,paddingHorizontal:2},
  slot:{position:'relative',maxWidth:'100%'},raised:{zIndex:2},chip:{flexDirection:'row',alignItems:'center',maxWidth:'100%'},
  dropLine:{position:'absolute',top:7,bottom:7,width:2,borderRadius:1},leading:{left:0},trailing:{right:0},
  grip:{flexShrink:1,minWidth:44,minHeight:44,justifyContent:'center',paddingLeft:8,paddingRight:2},label:{fontSize:12},
  badge:{minWidth:44,minHeight:44,alignItems:'center',justifyContent:'center'},badgeText:{fontSize:14,lineHeight:18},
});
