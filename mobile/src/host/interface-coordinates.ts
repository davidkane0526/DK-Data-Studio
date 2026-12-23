// Bridge coordinates are Android window DPs, never device pixels or CSS px.
export type NativeBox = { x: number; y: number; width: number; height: number };
export type NativeMeasurable = { measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) => void };
export type CssViewport = { width: number; height: number; offsetLeft: number; offsetTop: number; scale?: number };
export type Point = { x: number; y: number };

export const measureNative = (node: NativeMeasurable | null | undefined) => new Promise<NativeBox | null>(resolve => {
  if (!node) { resolve(null); return; }
  const timer = setTimeout(() => resolve(null), 160);
  node.measureInWindow((x, y, width, height) => {
    clearTimeout(timer);
    resolve(width > 1 && height > 1 && [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : null);
  });
});

export function validViewport(v?: CssViewport | null): v is CssViewport {
  return !!v && v.width > 1 && v.height > 1 && [v.width, v.height, v.offsetLeft, v.offsetTop].every(Number.isFinite);
}

export function cssToWindow(point: Point, view: CssViewport, box: NativeBox): Point {
  return { x: box.x + (point.x - view.offsetLeft) * box.width / view.width,
    y: box.y + (point.y - view.offsetTop) * box.height / view.height };
}
export function windowToCss(point: Point, view: CssViewport, box: NativeBox): Point {
  return { x: (point.x - box.x) * view.width / box.width + view.offsetLeft,
    y: (point.y - box.y) * view.height / box.height + view.offsetTop };
}
