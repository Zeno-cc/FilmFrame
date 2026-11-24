import { describe, expect, it } from 'vitest';
import { FilmType } from '../types';
import type { FilmSettings } from '../types';
import {
  createArtifactFilename,
  createImageRenderKey,
  createOrderedStripKey,
  createRenderSettingsKey,
  extensionForMime,
  isRenderArtifactCurrent,
} from '../services/renderResult';

const settings: FilmSettings = {
  brandText: FilmType.KODAK_GOLD_200,
  customText: '',
  frameNumber: 1,
  showDate: true,
  dateStr: '2026/07/11',
  borderColor: '#111111',
  holeColor: '#eeeeee',
  textColor: '#eab308',
  borderSize: 16,
  grainIntensity: 12,
  holeType: 'rounded',
  outputFormat: 'image/jpeg',
  outputQuality: 0.92,
  processingMode: 'preview',
  frameRenderMode: 'real135',
  scanOutputAspect: 'native',
  autoCropToFilmRatio: true,
  enableRealisticRebate: true,
  maxRollFrames: 36,
  useFilmOverlayTemplate: true,
  filmOverlayUrl: '/film-overlays/kodak-gold-200.png',
};

describe('render result identity', () => {
  it.each([
    ['format', { outputFormat: 'image/png' as const }],
    ['quality', { outputQuality: 0.8 }],
    ['grain', { grainIntensity: 30 }],
    ['scan background', { scanBackgroundColor: '#b8c4d8' }],
    ['frame number', { frameNumber: 12 }],
    ['frame number color', { frameNumberColor: '#44cc88' }],
    ['real 135 sprocket color', { real135SprocketColor: '#112233' }],
    ['render mode', { frameRenderMode: 'classic' as const }],
    ['imaging mode', { imagingMode: 'spectral' as const }],
    ['spectral backend', { spectralBackend: 'cpu' as const }],
    ['edge renderer', { edgeRenderMode: 'physical135' as const }],
    ['backing', { physicalBacking: 'black' as const }],
    ['body seed', { physicalBodySeed: 99 }],
    ['frame seed', { physicalFrameSeed: 99 }],
    ['fog', { physicalFog: 0 }],
    ['leaks', { physicalLeaks: 0.5 }],
    ['straighten', { physicalStraighten: 1.5 }],
    ['aperture', { physicalAperture: 2.8 }],
  ])('marks an artifact stale after a %s change', (_name, patch) => {
    const artifact = {
      url: 'blob:result',
      mime: settings.outputFormat,
      settingsKey: createRenderSettingsKey(settings),
    };

    expect(isRenderArtifactCurrent(artifact, { ...settings, ...patch })).toBe(false);
  });

  it('is independent of object property insertion order', () => {
    const reordered = Object.fromEntries(
      Object.entries(settings).reverse()
    ) as unknown as FilmSettings;

    expect(createRenderSettingsKey(reordered)).toBe(createRenderSettingsKey(settings));
  });

  it('ignores settings that are not read by a renderer', () => {
    expect(createRenderSettingsKey({ ...settings, autoCropToFilmRatio: false }))
      .toBe(createRenderSettingsKey(settings));
  });

  it('includes the configured overlay URL', () => {
    expect(createRenderSettingsKey({ ...settings, filmOverlayUrl: '/other-overlay.png' }))
      .not.toBe(createRenderSettingsKey(settings));
  });

  it('uses artifact MIME for filename extensions', () => {
    expect(extensionForMime('image/jpeg')).toBe('jpg');
    expect(extensionForMime('image/png')).toBe('png');
    expect(createArtifactFilename('scan.source.webp', 'image/jpeg')).toBe('scan_source.jpg');
    expect(createArtifactFilename('scan.source.webp', 'image/png')).toBe('scan_source.png');
  });

  it('changes a strip key when image order changes', () => {
    expect(createOrderedStripKey(settings, ['a', 'b', 'c']))
      .not.toBe(createOrderedStripKey(settings, ['b', 'a', 'c']));
  });

  it('changes an image key when its EXIF date override changes', () => {
    expect(createImageRenderKey(settings, '2026/07/11'))
      .not.toBe(createImageRenderKey(settings, '2026/07/12'));
  });

  it('changes only the transformed image key', () => {
    const centered = { focusX: 0.5, focusY: 0.5, zoom: 1, quarterTurns: 0 } as const;
    const left = { ...centered, focusX: 0 } as const;
    const zoomed = { ...centered, zoom: 1.5 } as const;

    expect(createImageRenderKey(settings, undefined, centered))
      .not.toBe(createImageRenderKey(settings, undefined, left));
    expect(createImageRenderKey(settings, undefined, centered))
      .toBe(createImageRenderKey(settings, undefined, centered));
    expect(createImageRenderKey(settings, undefined, centered))
      .not.toBe(createImageRenderKey(settings, undefined, zoomed));
  });

  it('changes only the affected photo and the ordered strip when a frame seed changes', () => {
    expect(createImageRenderKey(settings, undefined, undefined, 7))
      .not.toBe(createImageRenderKey(settings, undefined, undefined, 1));
    expect(createOrderedStripKey(settings, [
      { id: 'a', physicalFrameSeed: 1 },
      { id: 'b', physicalFrameSeed: 1 },
    ])).not.toBe(createOrderedStripKey(settings, [
      { id: 'a', physicalFrameSeed: 1 },
      { id: 'b', physicalFrameSeed: 7 },
    ]));
  });

  it('changes a strip key when any ordered image transform changes', () => {
    const centered = { focusX: 0.5, focusY: 0.5, zoom: 1, quarterTurns: 0 } as const;
    const rotated = { ...centered, zoom: 1.25, quarterTurns: 1 } as const;

    expect(createOrderedStripKey(settings, [
      { id: 'a', transform: centered },
      { id: 'b', transform: centered },
    ])).not.toBe(createOrderedStripKey(settings, [
      { id: 'a', transform: centered },
      { id: 'b', transform: rotated },
    ]));
  });

  it('changes a strip key when a curated image retains a different full-roll position', () => {
    expect(createOrderedStripKey(settings, [
      { id: 'a', rollIndex: 0 },
      { id: 'c', rollIndex: 2 },
    ])).not.toBe(createOrderedStripKey(settings, [
      { id: 'a', rollIndex: 0 },
      { id: 'c', rollIndex: 1 },
    ]));
  });

  it('changes image and strip keys when angleDeg changes (CA5)', () => {
    const unrotated = { focusX: 0.5, focusY: 0.5, zoom: 1, quarterTurns: 0, angleDeg: 0 } as const;
    const tilted = { ...unrotated, angleDeg: 2.5 } as const;
    const moreTilted = { ...unrotated, angleDeg: 5 } as const;

    expect(createImageRenderKey(settings, undefined, unrotated))
      .not.toBe(createImageRenderKey(settings, undefined, tilted));
    expect(createImageRenderKey(settings, undefined, tilted))
      .not.toBe(createImageRenderKey(settings, undefined, moreTilted));

    expect(createOrderedStripKey(settings, [
      { id: 'a', transform: unrotated },
    ])).not.toBe(createOrderedStripKey(settings, [
      { id: 'a', transform: tilted },
    ]));
  });
});
