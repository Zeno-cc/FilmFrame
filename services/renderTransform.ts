import type { FocusAnchor, QuarterTurn, RenderTransform } from '../types';

export type NormalizedRenderTransform = Required<RenderTransform>;

export const DEFAULT_RENDER_TRANSFORM: Readonly<NormalizedRenderTransform> = Object.freeze({
  focusX: 0.5,
  focusY: 0.5,
  zoom: 1,
  quarterTurns: 0,
  angleDeg: 0,
});

const QUARTER_TURNS = new Set<unknown>([0, 1, 2, 3]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeFinite(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, min, max)
    : fallback;
}

function quantize(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function normalizeRenderTransform(value?: unknown): NormalizedRenderTransform {
  const candidate = value && typeof value === 'object'
    ? value as Partial<RenderTransform>
    : undefined;
  return {
    focusX: normalizeFinite(candidate?.focusX, 0.5, 0, 1),
    focusY: normalizeFinite(candidate?.focusY, 0.5, 0, 1),
    zoom: normalizeFinite(candidate?.zoom, 1, 1, 3),
    quarterTurns: QUARTER_TURNS.has(candidate?.quarterTurns)
      ? candidate!.quarterTurns as QuarterTurn
      : 0,
    angleDeg: normalizeFinite(candidate?.angleDeg, 0, -45, 45),
  };
}

export function createRenderTransformKey(value?: unknown): string {
  const transform = normalizeRenderTransform(value);
  return JSON.stringify([
    quantize(transform.focusX),
    quantize(transform.focusY),
    quantize(transform.zoom),
    transform.quarterTurns,
    quantize(transform.angleDeg),
  ]);
}

export function rotateFocusAnchor(
  focusX: FocusAnchor,
  focusY: FocusAnchor,
  quarterTurns: QuarterTurn,
): { x: FocusAnchor; y: FocusAnchor } {
  switch (quarterTurns) {
    case 1: return { x: (1 - focusY) as FocusAnchor, y: focusX };
    case 2: return { x: (1 - focusX) as FocusAnchor, y: (1 - focusY) as FocusAnchor };
    case 3: return { x: focusY, y: (1 - focusX) as FocusAnchor };
    default: return { x: focusX, y: focusY };
  }
}

export function getRotatedDimensions(
  width: number,
  height: number,
  quarterTurns: QuarterTurn,
): { width: number; height: number } {
  return quarterTurns % 2 === 0
    ? { width, height }
    : { width: height, height: width };
}

export function getVisibleFrameAspect(
  imageWidth: number,
  imageHeight: number,
  quarterTurns: QuarterTurn,
  landscapeFrameAspect?: number,
): number {
  const rotated = getRotatedDimensions(imageWidth, imageHeight, quarterTurns);
  if (typeof landscapeFrameAspect !== 'number' || !Number.isFinite(landscapeFrameAspect) || landscapeFrameAspect <= 0) {
    return rotated.width / rotated.height;
  }
  return rotated.height > rotated.width ? 1 / landscapeFrameAspect : landscapeFrameAspect;
}

export function getAutoQuarterTurns(
  imageWidth: number,
  imageHeight: number,
  frameWidth: number,
  frameHeight: number,
  userQuarterTurns: QuarterTurn,
): 0 | 1 {
  const rotated = getRotatedDimensions(imageWidth, imageHeight, userQuarterTurns);
  return rotated.height > rotated.width && frameWidth > frameHeight ? 1 : 0;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

export interface CoverPlacement {
  userQuarterTurns: QuarterTurn;
  autoQuarterTurns: 0 | 1;
  totalQuarterTurns: QuarterTurn;
  rotatedWidth: number;
  rotatedHeight: number;
  scale: number;
  drawWidth: number;
  drawHeight: number;
  offsetX: number;
  offsetY: number;
  angleDeg: number;
  gateBoxWidth: number;
  gateBoxHeight: number;
  overflowX: number;
  overflowY: number;
  biasX: number;
  biasY: number;
}

export function createCoverPlacement(
  imageWidth: number,
  imageHeight: number,
  frameWidth: number,
  frameHeight: number,
  value?: Partial<RenderTransform> | null,
  autoRotatePortrait = false,
): CoverPlacement {
  const transform = normalizeRenderTransform(value);
  const autoQuarterTurns = autoRotatePortrait
    ? getAutoQuarterTurns(imageWidth, imageHeight, frameWidth, frameHeight, transform.quarterTurns)
    : 0;
  const totalQuarterTurns = ((transform.quarterTurns + autoQuarterTurns) % 4) as QuarterTurn;
  const rotated = getRotatedDimensions(imageWidth, imageHeight, totalQuarterTurns);
  // Focus is expressed in the user-rotated view. Only the internal film-frame
  // auto rotation changes that coordinate space.
  const focus = rotateFocusAnchor(transform.focusX, transform.focusY, autoQuarterTurns);

  const thetaRad = (transform.angleDeg * Math.PI) / 180;
  const cosT = Math.cos(thetaRad);
  const sinT = Math.abs(Math.sin(thetaRad));
  const gateBoxWidth = frameWidth * cosT + frameHeight * sinT;
  const gateBoxHeight = frameWidth * sinT + frameHeight * cosT;

  const scale = Math.max(gateBoxWidth / rotated.width, gateBoxHeight / rotated.height) * transform.zoom;
  const drawWidth = rotated.width * scale;
  const drawHeight = rotated.height * scale;
  const overflowX = Math.max(0, drawWidth - gateBoxWidth);
  const overflowY = Math.max(0, drawHeight - gateBoxHeight);

  const biasX = frameWidth / 2 - gateBoxWidth / 2;
  const biasY = frameHeight / 2 - gateBoxHeight / 2;

  const offsetX = biasX - overflowX * focus.x;
  const offsetY = biasY - overflowY * focus.y;

  return {
    userQuarterTurns: transform.quarterTurns,
    autoQuarterTurns,
    totalQuarterTurns,
    rotatedWidth: rotated.width,
    rotatedHeight: rotated.height,
    scale,
    drawWidth,
    drawHeight,
    offsetX: normalizeZero(offsetX),
    offsetY: normalizeZero(offsetY),
    angleDeg: transform.angleDeg,
    gateBoxWidth,
    gateBoxHeight,
    overflowX: normalizeZero(overflowX),
    overflowY: normalizeZero(overflowY),
    biasX: normalizeZero(biasX),
    biasY: normalizeZero(biasY),
  };
}

export function changeZoomPreservingView(
  imageWidth: number,
  imageHeight: number,
  frameWidth: number,
  frameHeight: number,
  value: Partial<RenderTransform> | null | undefined,
  zoom: number,
): NormalizedRenderTransform {
  return changeZoomPreservingPoint(
    imageWidth,
    imageHeight,
    frameWidth,
    frameHeight,
    value,
    zoom,
    frameWidth / 2,
    frameHeight / 2,
  );
}

export function changeZoomPreservingPoint(
  imageWidth: number,
  imageHeight: number,
  frameWidth: number,
  frameHeight: number,
  value: Partial<RenderTransform> | null | undefined,
  zoom: number,
  pointX: number,
  pointY: number,
): NormalizedRenderTransform {
  const current = normalizeRenderTransform(value);
  const currentPlacement = createCoverPlacement(imageWidth, imageHeight, frameWidth, frameHeight, current);
  const next = normalizeRenderTransform({ ...current, zoom });
  const nextPlacement = createCoverPlacement(imageWidth, imageHeight, frameWidth, frameHeight, next);
  const clampedPointX = clamp(pointX, 0, frameWidth);
  const clampedPointY = clamp(pointY, 0, frameHeight);
  const sourcePointX = (-currentPlacement.offsetX + clampedPointX) / currentPlacement.scale;
  const sourcePointY = (-currentPlacement.offsetY + clampedPointY) / currentPlacement.scale;
  const overflowX = nextPlacement.overflowX;
  const overflowY = nextPlacement.overflowY;
  const desiredOffsetX = clampedPointX - sourcePointX * nextPlacement.scale;
  const desiredOffsetY = clampedPointY - sourcePointY * nextPlacement.scale;

  return normalizeRenderTransform({
    ...next,
    focusX: overflowX > 0 ? clamp((nextPlacement.biasX - desiredOffsetX) / overflowX, 0, 1) : 0.5,
    focusY: overflowY > 0 ? clamp((nextPlacement.biasY - desiredOffsetY) / overflowY, 0, 1) : 0.5,
  });
}
