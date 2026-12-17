import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { aiProjectInterface, aiWorkspaceBox } from '../ai/AiStage';
import type { NativeBox } from './interface-coordinates';

const gaps = {
  compact:  { plugin: 3, status: 10, sheet: 5 },
  default:  { plugin: 5, status: 14, sheet: 7 },
  spacious: { plugin: 7, status: 18, sheet: 9 },
};
export type InterfaceDensity = keyof typeof gaps;
export const interfaceGaps = (density: InterfaceDensity = 'default') => gaps[density];

type Profile = { schema: 1; uiScale: number; density: InterfaceDensity };
type Ack = Profile & { effectiveScale: number; maxScale: number; viewport: NativeBox; stages: number };
type Pending = { profile: Profile; resolve: (ack: Ack) => void; reject: (error: Error) => void };
const wait = (delay: number) => new Promise<void>(resolve => setTimeout(resolve, delay));
const maxScale = (width: number) => Math.max(1, Math.min(1.5, Math.floor(width / 240 * 100) / 100));
const same = (a?: NativeBox, b?: NativeBox) => a && b && (['x', 'y', 'width', 'height'] as const).every(key => Math.abs(a[key] - b[key]) < .5);

// Ephemeral native projection. The renderer owns drafts, Apply and all
// persistence. Orientation/resize can cap presentation, never edit a profile.
export function useInterfaceDensity(publish: (frame: Ack) => void, layer: string) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [layout, setLayout] = useState({ width: 0, height: 0, epoch: 0 });
  const pending = useRef<Pending | null>(null);
  const sent = useRef<Ack | null>(null);
  const effectiveScale = Math.min(profile?.uiScale ?? 1, maxScale(layout.width));

  const onViewportLayout = useCallback(({ nativeEvent: { layout: { width, height } } }: LayoutChangeEvent) => {
    setLayout(prev => prev.width === width && prev.height === height ? prev : { width, height, epoch: prev.epoch + 1 });
  }, []);
  const refresh = useCallback(() => {
    sent.current = null;
    setLayout(prev => ({ ...prev, epoch: prev.epoch + 1 }));
  }, []);
  const request = useCallback(async (value: unknown) => {
    const input = value as { mode?: unknown; profile?: Partial<Profile> } | null;
    const proposed = input?.profile, density = proposed?.density, scale = proposed?.uiScale;
    if (!['register', 'project', 'restore'].includes(String(input?.mode)) || proposed?.schema !== 1 ||
        Object.keys(proposed).length !== 3 || typeof scale !== 'number' || !Number.isFinite(scale) || scale < .8 || scale > 1.5 ||
        Math.abs(Math.round(scale * 100) - scale * 100) > .00001 ||
        (density !== 'compact' && density !== 'default' && density !== 'spacious')) {
      throw new Error('INTERFACE_PROFILE_SHAPE');
    }
    let box: NativeBox | null = null;
    for (let i = 0; i < 20 && !box; i++) { box = await aiWorkspaceBox(); if (!box) await wait(40); }
    if (!box) throw new Error('INTERFACE_WINDOW_NOT_READY');
    if (input?.mode === 'project' && scale > maxScale(box.width)) {
      throw new Error(`INTERFACE_WINDOW_TOO_SMALL:${Math.round(maxScale(box.width) * 100)}`);
    }
    return new Promise<Ack>((resolve, reject) => {
      pending.current?.reject(new Error('INTERFACE_REQUEST_REPLACED'));
      const next: Profile = { schema: 1, uiScale: scale, density };
      pending.current = { profile: next, resolve, reject };
      // onLayout supplies the actual width before the first profile is read.
      // A stale/missing initial event must not acknowledge the wrong scale.
      setLayout(prev => prev.width ? prev : { width: box!.width, height: box!.height, epoch: prev.epoch + 1 });
      setProfile(next);
    });
  }, []);

  useLayoutEffect(() => {
    if (!profile) return;
    let obsolete = false;
    const finish = async () => {
      // Allow Fabric to publish the new header/status layout and any resulting
      // viewport frame before acknowledging the same render generation.
      await wait(32);
      if (obsolete) return;
      const viewport = await aiWorkspaceBox();
      if (obsolete) return;
      if (!viewport) return;
      if (Math.abs(viewport.width - layout.width) >= 2) {
        setLayout(prev => ({ width: viewport.width, height: viewport.height, epoch: prev.epoch + 1 }));
        return;
      }
      const current = pending.current;
      const prior = sent.current;
      if (!current && prior?.effectiveScale === effectiveScale && same(prior.viewport, viewport)) return;
      try {
        const stages = await aiProjectInterface(effectiveScale);
        if (obsolete) return;
        const final = await aiWorkspaceBox();
        if (obsolete) return;
        if (!same(final ?? undefined, viewport)) {
          // Rotation/IME resize can arrive during a sibling WebView ACK.
          setLayout(prev => ({ width: final?.width ?? prev.width, height: final?.height ?? prev.height, epoch: prev.epoch + 1 }));
          return;
        }
        const ack = { ...profile, effectiveScale, maxScale: maxScale(viewport.width), viewport, stages };
        sent.current = ack;
        if (current && current === pending.current) { pending.current = null; current.resolve(ack); }
        else publish(ack);
      } catch (error) {
        if (!obsolete && current && current === pending.current) {
          pending.current = null; current.reject(error instanceof Error ? error : new Error('INTERFACE_ZOOM_NOT_APPLIED'));
        }
      }
    };
    void finish();
    return () => { obsolete = true; };
  }, [profile, effectiveScale, layout, publish, layer]);

  useLayoutEffect(() => () => {
    pending.current?.reject(new Error('INTERFACE_WINDOW_NOT_READY'));
    pending.current = null;
  }, []);
  return { density: profile?.density, scale: effectiveScale, request, onViewportLayout, refresh };
}
