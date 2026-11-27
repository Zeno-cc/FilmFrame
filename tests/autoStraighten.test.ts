import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  AUTO_STRAIGHTEN_CONSTANTS,
  detectHorizon,
  type AnalysisCanvas,
  type AnalysisCanvasFactory,
} from '../services/autoStraighten';

/**
 * 测试专用 OffscreenCanvas 桩。它真的把像素画进后备缓冲区，
 * 并实现服务用到的 canvas 2D 变换子集（save/restore/translate/rotate/scale/
 * drawImage/getImageData），因此 quarterTurns 对齐测试不是“假绿”。
 */
interface RasterSource {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

class FakeCanvas2D {
  imageSmoothingEnabled = true;
  imageSmoothingQuality: 'low' | 'medium' | 'high' = 'high';

  private stack: Array<{ a: number; b: number; c: number; d: number; e: number; f: number }> = [];
  private a = 1;
  private b = 0;
  private c = 0;
  private d = 1;
  private e = 0;
  private f = 0;

  constructor(private readonly canvas: FakeOffscreenCanvas) {}

  save(): void {
    this.stack.push({ a: this.a, b: this.b, c: this.c, d: this.d, e: this.e, f: this.f });
  }

  restore(): void {
    const state = this.stack.pop();
    if (!state) return;
    this.a = state.a;
    this.b = state.b;
    this.c = state.c;
    this.d = state.d;
    this.e = state.e;
    this.f = state.f;
  }

  translate(x: number, y: number): void {
    this.e += this.a * x + this.c * y;
    this.f += this.b * x + this.d * y;
  }

  rotate(angle: number): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const { a, b, c, d } = this;
    this.a = a * cos + c * sin;
    this.c = -a * sin + c * cos;
    this.b = b * cos + d * sin;
    this.d = -b * sin + d * cos;
  }

  scale(x: number, y: number): void {
    this.a *= x;
    this.b *= x;
    this.c *= y;
    this.d *= y;
  }

  drawImage(image: ImageBitmap | ImageData, dx: number, dy: number, dw: number, dh: number): void {
    const source = image as unknown as RasterSource;
    const rectSx = dw / source.width;
    const rectSy = dh / source.height;

    // 组合矩阵 = CTM * RectTransform。
    const ma = this.a * rectSx;
    const mb = this.b * rectSx;
    const mc = this.c * rectSy;
    const md = this.d * rectSy;
    const me = this.a * dx + this.c * dy + this.e;
    const mf = this.b * dx + this.d * dy + this.f;
    const det = ma * md - mb * mc;
    if (Math.abs(det) < 1e-12) return;

    const { width, height, data } = source;
    const target = this.canvas.buffer;
    const targetWidth = this.canvas.width;
    const targetHeight = this.canvas.height;
    const useSmoothing = this.imageSmoothingEnabled;

    for (let oy = 0; oy < targetHeight; oy += 1) {
      for (let ox = 0; ox < targetWidth; ox += 1) {
        const u = ox - me;
        const v = oy - mf;
        const sx = (md * u - mc * v) / det;
        const sy = (-mb * u + ma * v) / det;
        const targetIndex = (oy * targetWidth + ox) * 4;

        if (!useSmoothing) {
          const ix = Math.round(sx);
          const iy = Math.round(sy);
          const [r, g, b, a] = sampleNearest(data, width, height, ix, iy);
          target[targetIndex] = r;
          target[targetIndex + 1] = g;
          target[targetIndex + 2] = b;
          target[targetIndex + 3] = a;
          continue;
        }

        const [r, g, b, a] = sampleBilinear(data, width, height, sx, sy);
        target[targetIndex] = r;
        target[targetIndex + 1] = g;
        target[targetIndex + 2] = b;
        target[targetIndex + 3] = a;
      }
    }
  }

  getImageData(sx: number, sy: number, sw: number, sh: number): ImageData {
    const out = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const sourceX = sx + x;
        const sourceY = sy + y;
        const outIndex = (y * sw + x) * 4;
        if (
          sourceX < 0
          || sourceY < 0
          || sourceX >= this.canvas.width
          || sourceY >= this.canvas.height
        ) {
          continue;
        }
        const sourceIndex = (sourceY * this.canvas.width + sourceX) * 4;
        out[outIndex] = this.canvas.buffer[sourceIndex];
        out[outIndex + 1] = this.canvas.buffer[sourceIndex + 1];
        out[outIndex + 2] = this.canvas.buffer[sourceIndex + 2];
        out[outIndex + 3] = this.canvas.buffer[sourceIndex + 3];
      }
    }
    return { width: sw, height: sh, data: out, colorSpace: 'srgb' } as unknown as ImageData;
  }
}

class FakeOffscreenCanvas implements AnalysisCanvas {
  width: number;
  height: number;
  buffer: Uint8ClampedArray;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.buffer = new Uint8ClampedArray(width * height * 4);
  }

  getContext(contextId: '2d'): FakeCanvas2D | null {
    if (contextId !== '2d') return null;
    return new FakeCanvas2D(this);
  }
}

function sampleNearest(data: Uint8ClampedArray, width: number, height: number, x: number, y: number): [number, number, number, number] {
  const ix = Math.min(width - 1, Math.max(0, x));
  const iy = Math.min(height - 1, Math.max(0, y));
  const i = (iy * width + ix) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

function sampleBilinear(data: Uint8ClampedArray, width: number, height: number, x: number, y: number): [number, number, number, number] {
  const cx = Math.min(width - 1, Math.max(0, x));
  const cy = Math.min(height - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;

  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let channel = 0; channel < 4; channel += 1) {
    const top = data[i00 + channel] * (1 - fx) + data[i10 + channel] * fx;
    const bottom = data[i01 + channel] * (1 - fx) + data[i11 + channel] * fx;
    out[channel] = top * (1 - fy) + bottom * fy;
  }
  return out;
}

function makeImageData(
  width: number,
  height: number,
  painter: (x: number, y: number) => [number, number, number, number],
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = painter(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data, colorSpace: 'srgb' } as unknown as ImageData;
}

/**
 * 生成一条穿过画面中心、按 angleDeg（顺时针为正）倾斜的阶跃边缘。
 * 当 angleDeg=0 时为水平线，angleDeg=90 时为竖直线。
 */
function makeTiltedEdgeImageData(
  angleDeg: number,
  width = 400,
  height = 300,
  dark = 40,
  light = 220,
): ImageData {
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const rad = (angleDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  return makeImageData(width, height, (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const distance = cosR * dy - sinR * dx;
    const t = Math.max(0, Math.min(1, distance + 0.5));
    const val = Math.round(dark + t * (light - dark));
    return [val, val, val, 255];
  });
}

class FakeImageBitmap {
  constructor(
    readonly width: number,
    readonly height: number,
    readonly data: Uint8ClampedArray,
  ) {}
}

const canvasFactory: AnalysisCanvasFactory = (width, height) => new FakeOffscreenCanvas(width, height);

function toleranceFor(tiltDeg: number): number {
  return Math.abs(tiltDeg) <= 10 ? 0.5 : 1.0;
}

describe('autoStraighten synthetic fixtures', () => {
  it.each([3.5, -7.25, 20, -20, 35, -35, 42])(
    'returns the opposite correction for a %s° clockwise-tilted horizon',
    async (tiltDeg) => {
      const source = makeTiltedEdgeImageData(tiltDeg);
      const result = await detectHorizon({ data: source }, { quarterTurns: 0, canvasFactory });

      expect(result.status).toBe('suggested');
      if (result.status !== 'suggested') return;
      expect(Math.abs(result.angleDeg - -tiltDeg)).toBeLessThanOrEqual(toleranceFor(tiltDeg));
      expect(result.confidence).toBeGreaterThan(0);
      reportAcceptance({ tiltDeg, estimatedDeg: result.angleDeg });
    },
  );

  it('rejects the 45° horizontal/vertical ambiguity', async () => {
    const result = await detectHorizon({ data: makeTiltedEdgeImageData(45) }, { quarterTurns: 0 });
    expect(result).toEqual({ status: 'none', reason: 'vertical-structure' });
  });

  it('downsamples and rotates ImageData without a canvas', async () => {
    const result = await detectHorizon(
      { data: makeTiltedEdgeImageData(96, 720, 540) },
      { quarterTurns: 1, maxSize: 256 },
    );
    expect(result.status).toBe('suggested');
    if (result.status === 'suggested') expect(Math.abs(result.angleDeg + 6)).toBeLessThanOrEqual(0.5);
  });

  it('reports level for a horizontal line', async () => {
    const result = await detectHorizon({ data: makeTiltedEdgeImageData(0) }, { quarterTurns: 0, canvasFactory });
    expect(result.status).toBe('level');
  });

  it('aligns quarterTurns=1 with the display coordinate system (bitmap path)', async () => {
    // 源图为竖直线：不旋转时是竖直结构，旋转 90° 后应变成水平线。
    const vertical = makeTiltedEdgeImageData(90);
    const bitmap = new FakeImageBitmap(vertical.width, vertical.height, vertical.data);

    const unaligned = await detectHorizon(
      { bitmap: bitmap as unknown as ImageBitmap },
      { quarterTurns: 0, canvasFactory },
    );
    expect(unaligned.status).toBe('none');
    if (unaligned.status === 'none') expect(unaligned.reason).toBe('vertical-structure');

    const aligned = await detectHorizon(
      { bitmap: bitmap as unknown as ImageBitmap },
      { quarterTurns: 1, canvasFactory },
    );
    expect(aligned.status).toBe('level');
  });
});

describe('autoStraighten failure fixtures (zero false positives)', () => {
  it('rejects a pure sky', async () => {
    const sky = makeImageData(320, 240, () => [128, 128, 128, 255]);
    const result = await detectHorizon({ data: sky }, { quarterTurns: 0, canvasFactory });
    expect(result.status).toBe('none');
    if (result.status === 'none') expect(result.reason).toBe('low-contrast');
  });

  it('rejects a low-contrast horizon', async () => {
    const lowContrast = makeTiltedEdgeImageData(5, 320, 240, 100, 110);
    const result = await detectHorizon({ data: lowContrast }, { quarterTurns: 0, canvasFactory });
    expect(result.status).toBe('none');
    if (result.status === 'none') expect(result.reason).toBe('low-contrast');
  });

  it('rejects a vertical building structure', async () => {
    const vertical = makeTiltedEdgeImageData(90);
    const result = await detectHorizon({ data: vertical }, { quarterTurns: 0, canvasFactory });
    expect(result.status).toBe('none');
    if (result.status === 'none') expect(result.reason).toBe('vertical-structure');
  });

  it('rejects competing tilted vertical edges in a facade with a short slanted ledge', async () => {
    const facade = makeImageData(480, 512, (x, y) => {
      const leftMullion = Math.abs(x - 115 - 0.12 * (y - 256)) < 9;
      const rightMullion = Math.abs(x - 342 + 0.18 * (y - 256)) < 12;
      const ledge = x > 190 && x < 285 && Math.abs(y - 330 - 0.1 * (x - 190)) < 5;
      const gray = leftMullion || rightMullion ? 35 : ledge ? 125 : 218;
      return [gray, gray, gray, 255];
    });
    const result = await detectHorizon({ data: facade }, { quarterTurns: 0 });
    reportAcceptance({ name: 'competing-vertical-facade', ...result });
    expect(result).toEqual({ status: 'none', reason: 'vertical-structure' });
  });

  it('rejects a strong checkerboard fabric texture', async () => {
    const fabric = makeImageData(320, 240, (x, y) => {
      const cell = (Math.floor(x / 16) + Math.floor(y / 16)) % 2 === 0;
      const value = cell ? 220 : 40;
      return [value, value, value, 255];
    });
    const result = await detectHorizon({ data: fabric }, { quarterTurns: 0, canvasFactory });
    expect(result.status).toBe('none');
  });

  it('rejects an image with no horizon (soft blobs)', async () => {
    const blobs = makeImageData(320, 240, (x, y) => {
      const dx1 = x - 80;
      const dy1 = y - 80;
      const dx2 = x - 230;
      const dy2 = y - 160;
      const r1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
      const r2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
      const value = 60 + 140 * Math.exp(-((r1 / 70) ** 2)) + 100 * Math.exp(-((r2 / 50) ** 2));
      const gray = Math.round(value);
      return [gray, gray, gray, 255];
    });
    const result = await detectHorizon({ data: blobs }, { quarterTurns: 0, canvasFactory });
    expect(result.status).toBe('none');
  });
});

describe('autoStraighten abort and constants', () => {
  it('locks the calibrated threshold constants', () => {
    expect(AUTO_STRAIGHTEN_CONSTANTS).toEqual({
      DEFAULT_MAX_SIZE: 512,
      COARSE_BIN_WIDTH_DEG: 1,
      EDGE_MAGNITUDE_MIN: 80,
      EDGE_MAGNITUDE_MAX_RATIO: 0.1,
      MIN_EDGE_ENERGY_RATIO: 0.001,
      PEAK_PROMINENCE_MIN: 2.5,
      SECOND_PEAK_RATIO_MIN: 1.3,
      SECOND_PEAK_SEPARATION_BINS: 8,
      AMBIGUOUS_HALF_BAND_DEG: 2,
      REFINE_WINDOW_DEG: 1,
      REFINE_FINE_STEP_DEG: 0.1,
      EDGE_ANGLE_TOLERANCE_DEG: 20,
      EDGE_WEIGHT_MAX: 320,
      HORIZONTAL_TO_VERTICAL_MIN: 0.8,
      MIN_LINE_COVERAGE: 0.32,
      GRID_PEAK_RATIO_MIN: 0.7,
      GRID_PEAK_COUNT_MIN: 4,
      LEVEL_BAND_DEG: 0.3,
    });
  });

  it('aborts when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      detectHorizon({ data: makeTiltedEdgeImageData(15) }, { quarterTurns: 0, canvasFactory, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('aborts between the coarse and refine stages', async () => {
    const controller = new AbortController();
    const source = makeTiltedEdgeImageData(15, 600, 450);
    const promise = detectHorizon(
      { data: source },
      { quarterTurns: 0, canvasFactory, signal: controller.signal, maxSize: 512 },
    );
    // 在粗筛之后、细化之前取消；检测应被拒绝而不是给出结果。
    setTimeout(() => controller.abort(), 0);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('autoStraighten textured synthetic fixtures and portrait rejection', () => {
  function makeTexturedSyntheticFixture(
    angleDeg: number,
    options: {
      width?: number;
      height?: number;
      skyBase?: number;
      groundBase?: number;
      textureScale?: number;
    } = {},
  ): ImageData {
    const width = options.width ?? 480;
    const height = options.height ?? 360;
    const skyBase = options.skyBase ?? 210;
    const groundBase = options.groundBase ?? 70;
    const textureScale = options.textureScale ?? 1.0;
    const cx = (width - 1) / 2;
    const cy = (height - 1) / 2;
    const rad = (angleDeg * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    return makeImageData(width, height, (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      const dist = cosR * dy - sinR * dx;
      const skyTexture = 12 * Math.sin(x * 0.03) * Math.cos(y * 0.02) + 6 * Math.sin((x + y) * 0.07);
      const skyVal = Math.min(255, Math.max(0, skyBase - (y / height) * 30 + skyTexture * textureScale));
      const groundTexture = 14 * Math.sin(x * 0.08) * Math.sin(y * 0.05) + 8 * Math.cos(x * 0.15 - y * 0.04);
      const groundVal = Math.min(255, Math.max(0, groundBase + groundTexture * textureScale));
      const t = Math.max(0, Math.min(1, dist + 0.5));
      const val = Math.round(Math.min(255, Math.max(0, skyVal * (1 - t) + groundVal * t)));
      return [val, val, val, 255];
    });
  }

  const syntheticScenes = [
    { name: 'coastline-horizon', angle: 2.4 },
    { name: 'mountain-sky-ridge', angle: -4.8 },
    { name: 'prairie-sunset-horizon', angle: 8.2 },
    { name: 'beach-water-line', angle: -14.5 },
    { name: 'desert-dune-ridge', angle: 22.0 },
    { name: 'breakwater-pier', angle: -27.5 },
  ];

  it('preserves accuracy and runtime on textured synthetic scenes', async () => {
    const errorList: number[] = [];
    const executionTimes: number[] = [];

    for (const scene of syntheticScenes) {
      const fixture = makeTexturedSyntheticFixture(scene.angle);
      const start = performance.now();
      const res = await detectHorizon({ data: fixture }, { quarterTurns: 0, canvasFactory });
      const elapsed = performance.now() - start;
      executionTimes.push(elapsed);

      expect(res.status).toBe('suggested');
      if (res.status !== 'suggested') continue;

      const estimatedCorrection = res.angleDeg;
      const groundTruthCorrection = -scene.angle;
      const err = Math.abs(estimatedCorrection - groundTruthCorrection);
      errorList.push(err);
    }

    expect(errorList).toHaveLength(syntheticScenes.length);
    const sortedErrors = [...errorList].sort((a, b) => a - b);
    const medianError = sortedErrors[Math.floor(sortedErrors.length / 2)];
    const p90Error = sortedErrors[Math.floor(sortedErrors.length * 0.9)];

    // Preserve the existing bounds on textured synthetic inputs.
    expect(medianError).toBeLessThanOrEqual(1.0);
    expect(p90Error).toBeLessThanOrEqual(2.5);

    // Preserve the existing 1000 ms smoke-test ceiling.
    const maxElapsed = Math.max(...executionTimes);
    expect(maxElapsed).toBeLessThan(1000);
  });

  it('returns none for portrait composition with vertical structures and no horizontal line (AC5)', async () => {
    // 竖构图（300x500），画面中只有竖直结构（例如树木或门柱）
    const portraitVertical = makeTiltedEdgeImageData(90, 300, 500);
    const res = await detectHorizon({ data: portraitVertical }, { quarterTurns: 0, canvasFactory });
    expect(res.status).toBe('none');
    if (res.status === 'none') {
      expect(res.reason).toBe('vertical-structure');
    }
  });
});

function loadPhotoFixture(name: string): ImageBitmap {
  const pgm = gunzipSync(readFileSync(new URL(`./fixtures/auto-straighten/${name}.pgm.gz`, import.meta.url)));
  const header = /^P5\n(\d+) (\d+)\n255\n/.exec(pgm.toString('ascii', 0, 32));
  if (!header) throw new Error(`Invalid PGM header for ${name}`);
  const width = Number(header[1]);
  const height = Number(header[2]);
  const pixels = pgm.subarray(header[0].length);
  if (pixels.length !== width * height) throw new Error(`Invalid pixel count for ${name}`);
  const rgba = new Uint8ClampedArray(pixels.length * 4);
  for (let i = 0; i < pixels.length; i += 1) {
    const p = i * 4;
    rgba[p] = rgba[p + 1] = rgba[p + 2] = pixels[i];
    rgba[p + 3] = 255;
  }
  return new FakeImageBitmap(width, height, rgba) as unknown as ImageBitmap;
}

const annotatedPhotos = [
  { name: 'shoeshine', from: [40, 108.5], to: [250, 133.5] },
  { name: 'watson-family', from: [40, 180.5], to: [190, 173.5] },
  { name: 'street-corner', from: [12, 27], to: [310, 44] },
  { name: 'sandwich-shop', from: [32, 199.5], to: [275, 137.5] },
  { name: 'picture-display', from: [8, 293], to: [398, 312] },
  { name: 'general-store', from: [57, 86], to: [375, 34] },
];

function reportAcceptance(metrics: object): void {
  if (process.env.FILMFRAME_AUTO_LEVEL_REPORT === '1') {
    console.info(JSON.stringify(metrics));
  }
}

function median(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

describe('autoStraighten photographic acceptance', () => {
  it('meets median and P90 limits across six manually annotated photographs', async () => {
    const measurements = [];
    for (const { name, from, to } of annotatedPhotos) {
      const correctionDeg = -Math.atan2(to[1] - from[1], to[0] - from[0]) * 180 / Math.PI;
      const bitmap = loadPhotoFixture(name);
      expect(Math.max(bitmap.width, bitmap.height), name).toBe(512);
      const start = performance.now();
      const result = await detectHorizon({ bitmap }, { quarterTurns: 0, canvasFactory });
      const elapsedMs = performance.now() - start;
      if (result.status !== 'suggested') {
        throw new Error(`${name}: expected a correction, received ${JSON.stringify(result)}`);
      }
      const errorDeg = Math.abs(result.angleDeg - correctionDeg);
      const measurement = { name, correctionDeg, estimatedDeg: result.angleDeg, errorDeg, elapsedMs };
      reportAcceptance(measurement);
      measurements.push(measurement);
    }

    expect(measurements.length).toBeGreaterThanOrEqual(6);
    const errors = measurements.map(({ errorDeg }) => errorDeg).sort((a, b) => a - b);
    const durations = measurements.map(({ elapsedMs }) => elapsedMs).sort((a, b) => a - b);
    const medianErrorDeg = median(errors);
    const p90ErrorDeg = errors[Math.ceil(0.9 * errors.length) - 1];
    reportAcceptance({ medianErrorDeg, p90ErrorDeg, medianMs: median(durations), maxMs: durations.at(-1) });
    expect(medianErrorDeg).toBeLessThanOrEqual(1);
    expect(p90ErrorDeg).toBeLessThanOrEqual(2.5);
  });

  const failureScenes = [
    ['sky only', 'sky'],
    ['low contrast', 'low-contrast'],
    ['portrait with tilted vertical stripes', 'vertical'],
    ['plaid fabric close-up', 'fabric'],
    ['crowd without a horizon', 'no-horizon'],
    ['competing perspective lines', 'competing-perspective'],
  ] as const;

  it.each(failureScenes)('returns no correction for %s', async (scene, name) => {
    const bitmap = loadPhotoFixture(name);
    const result = await detectHorizon({ bitmap }, { quarterTurns: 0, canvasFactory });
    reportAcceptance({ name, ...result });
    expect(result.status, scene).toBe('none');
  });
});
