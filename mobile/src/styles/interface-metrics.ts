import { createContext, useContext } from 'react';

export const InterfaceScaleContext = createContext(1);
export const useInterfaceScale = () => useContext(InterfaceScaleContext);
// Style dimensions are design DPs. Percentages, hairlines, flex factors, color,
// Opacity, transforms and the Android fontScale accessibility policy stay as-is.
const dimension = /^(?:min|max)?(?:width|height)$|^(?:padding|margin)(?:Top|Right|Bottom|Left|Start|End|Block|Inline|Vertical|Horizontal)*$|^(?:top|right|bottom|left|start|end|gap|rowGap|columnGap|fontSize|lineHeight|letterSpacing|border(?:TopLeft|TopRight|BottomLeft|BottomRight)?Radius)$/i;
export function scaleStyle<T extends object>(style: T, scale: number): T {
  if (scale === 1) return style;
  return Object.fromEntries(Object.entries(style).map(([key, value]) =>
    [key, typeof value === 'number' && dimension.test(key) ? value * scale : value])) as T;
}
export function useScaledStyles<T extends Record<string, object>>(defaults: T): T {
  const scale = useInterfaceScale();
  if (scale === 1) return defaults;
  let variants = cache.get(defaults);
  if (!variants) cache.set(defaults, variants = new Map());
  if (!variants.has(scale)) variants.set(scale, Object.fromEntries(Object.entries(defaults).map(([key, style]) => [key, scaleStyle(style, scale)])));
  return variants.get(scale) as T;
}
const cache = new WeakMap<object, Map<number, unknown>>();
