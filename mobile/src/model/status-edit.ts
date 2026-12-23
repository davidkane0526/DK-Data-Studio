import type { NativeStatusOverflowRow, StatusLayoutItem, StatusLayoutChange } from './shell-types';

export type NativeBarRow = NativeStatusOverflowRow & { side?: 'left' | 'right'; order?: number };
export type ChipBox = { x: number; y: number; width: number; height: number };
export function layoutKey(row: NativeBarRow) {
  if (row.synthetic === 'history') return 'core.mobile/history';
  if (row.synthetic === 'web-service') return 'builtin.status-monitor/lan-web';
  return row.pluginId + '/' + row.id;
}

// Native history and LAN service are native affordances, not duplicate renderer
// buttons. Project them against the same Core preferences as contributed rows.
export function projectNativeRows(rows: NativeBarRow[], layout: StatusLayoutItem[]) {
  const byKey = new Map(layout.map(row => [row.key, row]));
  return rows.filter(row => row.synthetic === 'web-service' && row.state === 'error' || byKey.get(layoutKey(row))?.visible !== false)
    .map((row,index) => ({row, order: byKey.get(layoutKey(row))?.order ?? row.order ?? (index + 1) * 10, index}))
    .sort((a,b) => a.order-b.order || a.index-b.index).map(({row}) => row);
}

// Native error evidence must not be hidden by a stale "server off" web sample.
export function editRows(layout: StatusLayoutItem[], webError: boolean) {
  return layout.map(row => webError && row.key === 'builtin.status-monitor/lan-web'
    ? {...row, visible:true, canHide:false, canMove:false} : row);
}

// Chips wrap to narrow screens. Their centers, touch deltas and layout boxes
// share the same DP coordinate space; do not compare viewport pixels to local DPs.
export function dropChange(rows: StatusLayoutItem[], boxes: ReadonlyMap<string,ChipBox>, key: string, dx: number, dy: number): Extract<StatusLayoutChange,{kind:'move'}> | null {
  const origin = boxes.get(key), index = rows.findIndex(r => r.key === key);
  if (!origin || index < 0 || !rows[index].canMove || Math.hypot(dx,dy)<5) return null;
  const x = origin.x+origin.width/2+dx, y = origin.y+origin.height/2+dy;
  const target = rows.find(r => {
    if (r.key === key || !r.canMove || r.side!==rows[index].side) return false;
    const b=boxes.get(r.key);
    return b && x>=b.x-3 && x<=b.x+b.width+3 && y>=b.y-3 && y<=b.y+b.height+3;
  });
  return target ? {kind:'move',key,target:target.key,after:rows.indexOf(target)>index} : null;
}

export function stepChange(rows: StatusLayoutItem[], key: string, direction: -1 | 1): Extract<StatusLayoutChange,{kind:'move'}> | null {
  const item=rows.find(r=>r.key===key);
  if (!item?.canMove) return null;
  const peers=rows.filter(r=>r.side===item.side && r.canMove), target=peers[peers.indexOf(item)+direction];
  return target ? {kind:'move',key,target:target.key,after:direction===1} : null;
}
