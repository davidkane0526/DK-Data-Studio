/* Optional renderer-level acceptance. Uses the actual Android RN Pressability, PanResponder
   and hooks; native view mounting is emulated by the official RN Jest preset. */
const React=require('react'), {act,create}=require('react-test-renderer');
const {StyleSheet}=require('react-native');
const {NativeStatusBar}=require('../../mobile/src/components/NativeStatusBar');
const {useShellActions}=require('../../mobile/src/host/useShellActions');
const {paletteFor}=require('../../mobile/src/theme/palette');
const {shellState}=require('../../mobile/src/host/protocol');
jest.mock('../../mobile/src/ai/AiStage',()=>({aiTarget:()=>undefined}));
global.IS_REACT_ACT_ENVIRONMENT=true;
const keys=['p/a','p/b','p/c','core.mobile/history','builtin.status-monitor/lan-web'];
const mk=(k,i)=>({key:k,label:k,name:k,visible:i!==2,side:'right',order:i+1,canHide:true,canMove:true});
function build(protectedAction=false){
  const calls=[], sheets=[], state={rows:keys.map(mk)};
  let tree;
  const copy=o=>JSON.parse(JSON.stringify(o));
  function App(){
    const [edit,setEdit]=React.useState(false), [layout,setLayout]=React.useState(()=>copy(state.rows));
    const rows=layout.filter(x=>x.visible&&x.key.startsWith('p/')).map(row=>({pluginId:'p',id:row.key.slice(2),label:row.label,order:row.order}));
    if(protectedAction)rows.push({pluginId:'p',id:'run-status',label:'正在采集',order:0,state:'running'});
    const shell=shellState({ready:true,activityId:'active',statusLayout:layout,statusItems:rows,activities:[],theme:'light'});
    const host=React.useCallback(async(method,data)=>{
      calls.push({method,data});
      if(method==='command'&&data.id==='system.statusDirectEdit'){
        const next=copy(state.rows),change=data.change,idx=next.findIndex(r=>r.key===change.key);
        if(change.kind==='visibility')next[idx].visible=change.visible;
        if(change.kind==='move'){const row=next.splice(idx,1)[0];next.splice(next.findIndex(r=>r.key===change.target)+(change.after?1:0),0,row);}
        next.forEach((r,i)=>r.order=i+1);state.rows=next;setLayout(copy(next));
      }
    },[]);
    const action=useShellActions(shell,host,async()=>{calls.push({method:'native:web'});});
    return React.createElement(NativeStatusBar,{shell,editing:edit,setEditing:setEdit,palette:paletteFor('light'),
      webService:{running:false,url:''},onSheet:s=>sheets.push(s),onAction:action});
  }
  act(()=>{tree=create(React.createElement(App));});
  const tuple=()=>({all:tree.root.findAll(n=>typeof n.type==='string'), root:tree.root});
  const id=tid=>tuple().all.find(n=>n.props.testID===tid);
  const bar=()=>tuple().all.find(n=>!!n.props.onLayout&&n.props.accessible===false&&n.props.onResponderGrant!==undefined);
  const layoutBar=width=>act(()=>bar().props.onLayout({nativeEvent:{layout:{width,height:23,x:0,y:0}}}));
  const click=(n,delay)=>{
    const props=n.props;
    const touch={pageX:4,pageY:8,locationX:4,locationY:8,timestamp:0};
    const e={currentTarget:7,nativeEvent:{...touch,touches:[touch],changedTouches:[touch]},persist(){}};
    act(()=>{props.onResponderGrant(e);});
    act(()=>jest.advanceTimersByTime(delay));
    act(()=>{props.onResponderRelease(e);});
    act(()=>jest.advanceTimersByTime(200));
  };
  return{tree,id,layoutBar,click,calls,sheets,state,tuple};
}
beforeEach(()=>{jest.useFakeTimers();});
afterEach(()=>{jest.restoreAllMocks();jest.useRealTimers();});
test('short tap, hold suppression, ×/✓, dragging real responder, published order and all-hidden recovery',async()=>{
  const c=build();c.layoutBar(900);
  expect(c.id('status-item:p/a')).toBeTruthy();
  // Use the actual Pressability timing, not direct invocation of onLongPress.
  c.click(c.id('status-item:p/a'),90);await act(async()=>{});
  expect(c.calls).toEqual([{method:'status',data:expect.objectContaining({pluginId:'p',id:'a'})}]);c.calls.length=0;
  c.click(c.id('status-item:p/a'),550); await act(async()=>{});
  expect(c.id('status-edit-inline')).toBeTruthy();expect(c.calls).toHaveLength(0);
  const chipTransform=key=>{
    const face=c.id('status-edit-face:'+key);
    expect(face).toBeDefined();
    const style=StyleSheet.flatten(face.props.style);
    expect(style.backgroundColor).toBeUndefined();expect(style.borderWidth||0).toBe(0);
    return style.transform;
  };
  for(const delay of [0,200,650]){
    act(()=>jest.advanceTimersByTime(delay));
    for(const k of keys)expect(chipTransform(k)).toBeUndefined();
  }
  expect(c.id('status-edit-toggle:p/c').props.accessibilityLabel).toBe('在底栏显示：p/c');
  c.click(c.id('status-edit-toggle:p/a'),50);await act(async()=>{});
  expect(c.calls.at(-1)).toEqual({method:'command',data:{id:'system.statusDirectEdit',change:{kind:'visibility',key:'p/a',visible:false}}});
  c.click(c.id('status-edit-toggle:p/c'),50); await act(async()=>{});
  for(const [i,k]of keys.entries())act(()=>c.id('status-edit-chip:'+k).props.onLayout({nativeEvent:{layout:{x:(i%3)*80,y:Math.floor(i/3)*46,width:75,height:40}}}));
  const d=c.id('status-edit-drag:p/c').props;
  const touch=(px,prevX,time)=>({touchHistory:{numberActiveTouches:1,indexOfSingleActiveTouch:0,mostRecentTimeStamp:time,touchBank:[{touchActive:true,startPageX:200,startPageY:20,startTimeStamp:1,previousPageX:prevX,previousPageY:20,previousTimeStamp:time-1,currentPageX:px,currentPageY:20,currentTimeStamp:time}]},nativeEvent:{}});
  expect(d.onStartShouldSetResponder(touch(200,200,1))).toBe(true);
  act(()=>d.onResponderGrant(touch(200,200,1)));
  act(()=>d.onResponderMove(touch(40,200,2)));
  expect(chipTransform('p/c')).toEqual([{translateX:-160},{translateY:0}]);
  expect(chipTransform('p/a')).toBeUndefined();
  expect(StyleSheet.flatten(c.id('status-edit-drop:p/a').props.style).left).toBe(0);
  act(()=>d.onResponderRelease(touch(40,40,3)));await act(async()=>{});
  expect(chipTransform('p/c')).toBeUndefined();expect(c.id('status-edit-drop:p/a')).toBeUndefined();
  expect(c.calls.at(-1)).toEqual({method:'command',data:{id:'system.statusDirectEdit',change:{kind:'move',key:'p/c',target:'p/a',after:false}}});
  const done=()=>c.tuple().all.find(n=>n.props.accessibilityLabel==='完成编辑'&&n.props.onResponderGrant);
  c.click(done(),50);await act(async()=>{});
  expect(c.id('status-item:p/a')).toBeFalsy();expect(c.id('status-item:p/c')).toBeTruthy();
  const visible=c.tuple().all.map(n=>n.props.testID).filter(n=>n?.startsWith('status-item:'));
  expect(visible.indexOf('status-item:p/c')).toBeLessThan(visible.indexOf('status-item:p/b'));
  c.click(c.id('status-edit-entry'),550);await act(async()=>{});
  for(const r of c.state.rows.filter(r=>r.visible)){c.click(c.id('status-edit-toggle:'+r.key),50);await act(async()=>{});}
  c.click(done(),50);await act(async()=>{});
  expect(c.tuple().all.some(n=>n.props.testID?.startsWith('status-item:'))).toBe(false);
  c.click(c.id('status-edit-entry'),550);await act(async()=>{});
  expect(c.id('status-edit-inline')).toBeTruthy();
  c.click(c.id('status-edit-toggle:core.mobile/history'),50);await act(async()=>{});
  c.click(done(),50);await act(async()=>{});
  c.click(c.id('status-item:core.mobile/history'),50);expect(c.sheets).toEqual(['history']);
  act(()=>c.tree.unmount());
});

test('protected native status cannot be displaced by a hold or editor',async()=>{
  const c=build(true);c.layoutBar(900);
  c.click(c.id('status-item:p/run-status'),550);await act(async()=>{});
  expect(c.id('status-edit-inline')).toBeFalsy();
  expect(c.calls.at(-1)).toMatchObject({method:'status',data:{pluginId:'p',id:'run-status'}});
  c.click(c.id('status-edit-entry'),550);await act(async()=>{});
  expect(c.id('status-item:p/run-status')).toBeTruthy();
  expect(c.id('status-edit-chip:p/run-status')).toBeFalsy();
  // Cancellation of the real gesture must not emit a mutation.
  const count=c.calls.length, grip=c.id('status-edit-drag:p/a').props;
  const ev={touchHistory:{numberActiveTouches:0,indexOfSingleActiveTouch:-1,touchBank:[],mostRecentTimeStamp:1},nativeEvent:{}};
  act(()=>grip.onResponderGrant(ev));act(()=>grip.onResponderTerminate(ev));
  expect(c.calls).toHaveLength(count);
  act(()=>c.tree.unmount());
});
