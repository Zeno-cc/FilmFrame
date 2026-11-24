/**
 * 一键自动水平线检测（纯本地、纯计算）。
 *
 * 该服务只读取像素，不访问网络、不写入任何设置、不进入导出流程。
 * 在浏览器中默认使用 OffscreenCanvas 把位图 / ImageData 下采样并按
 * `quarterTurns × 90°` 对齐到显示坐标系；分析画布不参与渲染流水线的
 * `assertCanvasBudget` 准入。
 *
 * 算法为两级：
 *   1. 粗筛：Sobel 梯度 -> 幅值加权方向直方图（方向折叠到 [0°, 90°)）
 *      寻找主导候选；
 *   2. 细化：候选 ±3° 窗口内用投影剖面方差 + 二次插值，并用
 *      “候选方向 / 正交方向”的投影方差比判定水平结构，拒绝竖直结构。
 */

export type StraightenNoSuggestionReason =
  | 'no-dominant-line'
  | 'low-contrast'
  | 'ambiguous'
  | 'vertical-structure';

export type StraightenDetection =
  | { status: 'suggested'; angleDeg: number; confidence: number }
  | { status: 'level'; angleDeg: 0; confidence: number }
  | { status: 'none'; reason: StraightenNoSuggestionReason }
  | { status: 'failed'; reason: string };

export type StraightenSource =
  | { bitmap: ImageBitmap }
  | { data: ImageData };

export interface AnalysisCanvas2D {
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
  drawImage(image: ImageBitmap | ImageData, dx: number, dy: number, dw: number, dh: number): void;
  getImageData(sx: number, sy: number, sw: number, sh: number): ImageData;
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: 'low' | 'medium' | 'high';
}

export interface AnalysisCanvas {
  width: number;
  height: number;
  getContext(contextId: '2d'): AnalysisCanvas2D | null;
}

export type AnalysisCanvasFactory = (width: number, height: number) => AnalysisCanvas | null;

export interface DetectOptions {
  /** 显示方向的四分之一圈数（含 autoQuarterTurns），检测据此对齐坐标系。 */
  quarterTurns: 0 | 1 | 2 | 3;
  /** 下采样最长边，默认 512。 */
  maxSize?: number;
  signal?: AbortSignal;
  /** 测试注入：用桩替代 OffscreenCanvas。生产代码无需传入。 */
  canvasFactory?: AnalysisCanvasFactory;
}

/**
 * 阈值常量。取值由夹具标定后写死，单元测试会固定这些值，
 * 防止无意识地放宽判据。
 */
export const AUTO_STRAIGHTEN_CONSTANTS = {
  DEFAULT_MAX_SIZE: 512,
  COARSE_BIN_WIDTH_DEG: 1,
  EDGE_MAGNITUDE_MIN: 80,
  EDGE_MAGNITUDE_MAX_RATIO: 0.1,
  MIN_EDGE_ENERGY_RATIO: 0.001,
  PEAK_PROMINENCE_MIN: 2.5,
  SECOND_PEAK_RATIO_MIN: 1.5,
  SECOND_PEAK_SEPARATION_BINS: 8,
  AMBIGUOUS_HALF_BAND_DEG: 2,
  REFINE_WINDOW_DEG: 3,
  REFINE_COARSE_STEP_DEG: 0.5,
  REFINE_FINE_STEP_DEG: 0.1,
  REFINE_HORIZONTAL_RATIO_MIN: 1.6,
  COARSE_REFINE_MAX_DIFF_DEG: 3,
  LEVEL_BAND_DEG: 0.3,
} as const;

interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

interface CoarseResult {
  bins: Float64Array;
  binCount: number;
  binWidthDeg: number;
  edgeEnergyRatio: number;
  totalWeight: number;
  peakWeight: number;
  secondPeakWeight: number;
  prominence: number;
  /** 折叠到 [0°, 90°) 的主导方向。 */
  foldedAngleDeg: number;
}

function createAbortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, 0);
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function createDefaultCanvas(width: number, height: number): AnalysisCanvas | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  try {
    return new OffscreenCanvas(width, height) as unknown as AnalysisCanvas;
  } catch {
    return null;
  }
}

function toGray(buffer: PixelBuffer): Float32Array {
  const { width, height, data } = buffer;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  return gray;
}

function boxBlur3x3(gray: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(width - 1, x + 1);
      let sum = 0;
      for (let yy = y0; yy <= y1; yy += 1) {
        const row = yy * width;
        for (let xx = x0; xx <= x1; xx += 1) {
          sum += gray[row + xx];
        }
      }
      out[y * width + x] = sum / ((y1 - y0 + 1) * (x1 - x0 + 1));
    }
  }
  return out;
}

interface SobelResult {
  gx: Float32Array;
  gy: Float32Array;
  mag: Float32Array;
  maxMag: number;
}

function sobel(gray: Float32Array, width: number, height: number): SobelResult {
  const gx = new Float32Array(width * height);
  const gy = new Float32Array(width * height);
  const mag = new Float32Array(width * height);
  let maxMag = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const rowUp = (y - 1) * width;
    const rowMid = y * width;
    const rowDown = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = rowMid + x;
      const gxVal =
        gray[rowUp + x + 1] + 2 * gray[rowMid + x + 1] + gray[rowDown + x + 1]
        - (gray[rowUp + x - 1] + 2 * gray[rowMid + x - 1] + gray[rowDown + x - 1]);
      const gyVal =
        gray[rowDown + x - 1] + 2 * gray[rowDown + x] + gray[rowDown + x + 1]
        - (gray[rowUp + x - 1] + 2 * gray[rowUp + x] + gray[rowUp + x + 1]);
      gx[i] = gxVal;
      gy[i] = gyVal;
      const m = Math.hypot(gxVal, gyVal);
      mag[i] = m;
      if (m > maxMag) maxMag = m;
    }
  }
  return { gx, gy, mag, maxMag };
}

function buildCoarse(
  gx: Float32Array,
  gy: Float32Array,
  mag: Float32Array,
  maxMag: number,
  width: number,
  height: number,
): CoarseResult {
  const binWidthDeg = AUTO_STRAIGHTEN_CONSTANTS.COARSE_BIN_WIDTH_DEG;
  const binCount = Math.ceil(90 / binWidthDeg);
  const bins = new Float64Array(binCount);
  const magnitudeThreshold = Math.max(
    AUTO_STRAIGHTEN_CONSTANTS.EDGE_MAGNITUDE_MIN,
    maxMag * AUTO_STRAIGHTEN_CONSTANTS.EDGE_MAGNITUDE_MAX_RATIO,
  );

  let strongCount = 0;
  const totalPixels = width * height;
  for (let i = 0; i < totalPixels; i += 1) {
    const m = mag[i];
    if (m < magnitudeThreshold) continue;
    strongCount += 1;

    let lineAngleDeg = (Math.atan2(gy[i], gx[i]) * 180) / Math.PI - 90;
    lineAngleDeg = ((lineAngleDeg % 180) + 180) % 180;
    if (lineAngleDeg >= 90) lineAngleDeg -= 90;
    if (lineAngleDeg < 0) lineAngleDeg += 90;

    let bin = Math.floor(lineAngleDeg / binWidthDeg);
    if (bin >= binCount) bin = binCount - 1;
    if (bin < 0) bin = 0;
    bins[bin] += m;
  }

  let totalWeight = 0;
  let peakWeight = 0;
  let peakBin = 0;
  for (let i = 0; i < binCount; i += 1) {
    totalWeight += bins[i];
    if (bins[i] > peakWeight) {
      peakWeight = bins[i];
      peakBin = i;
    }
  }

  const meanWeight = totalWeight / binCount;
  const prominence = totalWeight > 0 ? peakWeight / meanWeight : 0;

  let secondPeakWeight = 0;
  for (let i = 0; i < binCount; i += 1) {
    if (i === peakBin) continue;
    const linearSeparation = Math.abs(i - peakBin);
    const separation = Math.min(linearSeparation, binCount - linearSeparation);
    if (separation >= AUTO_STRAIGHTEN_CONSTANTS.SECOND_PEAK_SEPARATION_BINS && bins[i] > secondPeakWeight) {
      secondPeakWeight = bins[i];
    }
  }

  // Refine coarse peak angle by local circular centroid around peakBin
  let localWeightSum = 0;
  let localAngleOffsetSum = 0;
  for (let offset = -2; offset <= 2; offset += 1) {
    const b = (peakBin + offset + binCount) % binCount;
    const w = bins[b];
    localWeightSum += w;
    localAngleOffsetSum += offset * binWidthDeg * w;
  }
  const localAngleOffset = localWeightSum > 0 ? localAngleOffsetSum / localWeightSum : 0;
  let peakAngleDeg = (peakBin + 0.5) * binWidthDeg + localAngleOffset;
  peakAngleDeg = ((peakAngleDeg % 90) + 90) % 90;

  return {
    bins,
    binCount,
    binWidthDeg,
    edgeEnergyRatio: strongCount / totalPixels,
    totalWeight,
    peakWeight,
    secondPeakWeight,
    prominence,
    foldedAngleDeg: peakAngleDeg,
  };
}

function sampleBilinear(gray: Float32Array, width: number, height: number, x: number, y: number): number {
  let cx = x;
  let cy = y;
  if (cx < 0) cx = 0;
  else if (cx > width - 1) cx = width - 1;
  if (cy < 0) cy = 0;
  else if (cy > height - 1) cy = height - 1;

  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const i00 = y0 * width + x0;
  const i10 = y0 * width + x1;
  const i01 = y1 * width + x0;
  const i11 = y1 * width + x1;
  const top = gray[i00] * (1 - fx) + gray[i10] * fx;
  const bottom = gray[i01] * (1 - fx) + gray[i11] * fx;
  return top * (1 - fy) + bottom * fy;
}

/**
 * 计算把图像按 -theta 旋转后的水平投影（逐行求和）方差。
 * 当图像中存在方向为 theta（顺时针，从水平线起算）的直线时，
 * 该值会明显高于其正交方向。
 */
function projectionVariance(gray: Float32Array, width: number, height: number, thetaDeg: number): number {
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const theta = (thetaDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  const rowSums = new Float64Array(height);
  let total = 0;
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = cx + dx * cosT - dy * sinT;
      const sy = cy + dx * sinT + dy * cosT;
      rowSum += sampleBilinear(gray, width, height, sx, sy);
    }
    rowSums[y] = rowSum;
    total += rowSum;
  }

  const mean = total / height;
  let variance = 0;
  for (let y = 0; y < height; y += 1) {
    const delta = rowSums[y] - mean;
    variance += delta * delta;
  }
  return variance / height;
}

interface RefineResult {
  thetaDeg: number;
  score: number;
  horizontalRatio: number;
}

function refineAngle(gray: Float32Array, width: number, height: number, theta0Deg: number): RefineResult {
  const windowDeg = AUTO_STRAIGHTEN_CONSTANTS.REFINE_WINDOW_DEG;
  const coarseStep = AUTO_STRAIGHTEN_CONSTANTS.REFINE_COARSE_STEP_DEG;
  const fineStep = AUTO_STRAIGHTEN_CONSTANTS.REFINE_FINE_STEP_DEG;

  let bestTheta = theta0Deg;
  let bestScore = -Infinity;
  for (let t = theta0Deg - windowDeg; t <= theta0Deg + windowDeg + 1e-9; t += coarseStep) {
    const score = projectionVariance(gray, width, height, t);
    if (score > bestScore) {
      bestScore = score;
      bestTheta = t;
    }
  }

  for (let t = bestTheta - coarseStep; t <= bestTheta + coarseStep + 1e-9; t += fineStep) {
    const score = projectionVariance(gray, width, height, t);
    if (score > bestScore) {
      bestScore = score;
      bestTheta = t;
    }
  }

  const left = projectionVariance(gray, width, height, bestTheta - fineStep);
  const right = projectionVariance(gray, width, height, bestTheta + fineStep);
  let interpolated = bestTheta;
  const denominator = left - 2 * bestScore + right;
  if (denominator !== 0) {
    const delta = 0.5 * (left - right) / denominator;
    if (Number.isFinite(delta) && Math.abs(delta) <= 1) {
      interpolated = bestTheta + delta * fineStep;
    }
  }

  const scoreAtTheta = projectionVariance(gray, width, height, interpolated);
  const scoreAtOrthogonal = projectionVariance(gray, width, height, interpolated + 90);
  const horizontalRatio = scoreAtTheta / (scoreAtOrthogonal + 1e-6);

  return { thetaDeg: interpolated, score: scoreAtTheta, horizontalRatio };
}

function confidenceFrom(
  edgeEnergyRatio: number,
  coarseProminence: number,
  horizontalRatio: number,
): number {
  const energy = clamp(edgeEnergyRatio / 0.02, 0, 1);
  const prominence = clamp((coarseProminence - 1) / (AUTO_STRAIGHTEN_CONSTANTS.PEAK_PROMINENCE_MIN - 1), 0, 1);
  const horizontal = clamp(
    (horizontalRatio - 1) / (AUTO_STRAIGHTEN_CONSTANTS.REFINE_HORIZONTAL_RATIO_MIN - 1),
    0,
    1,
  );
  return clamp((energy + prominence + horizontal) / 3, 0, 1);
}

async function analyzeImageData(buffer: PixelBuffer, signal?: AbortSignal): Promise<StraightenDetection> {
  const width = buffer.width;
  const height = buffer.height;
  if (width < 8 || height < 8) {
    return { status: 'none', reason: 'low-contrast' };
  }

  const gray = boxBlur3x3(toGray(buffer), width, height);
  const { gx, gy, mag, maxMag } = sobel(gray, width, height);
  const coarse = buildCoarse(gx, gy, mag, maxMag, width, height);

  if (coarse.edgeEnergyRatio < AUTO_STRAIGHTEN_CONSTANTS.MIN_EDGE_ENERGY_RATIO || coarse.totalWeight <= 0) {
    return { status: 'none', reason: 'low-contrast' };
  }
  if (coarse.prominence < AUTO_STRAIGHTEN_CONSTANTS.PEAK_PROMINENCE_MIN) {
    return { status: 'none', reason: 'no-dominant-line' };
  }
  if (
    coarse.secondPeakWeight > 0
    && coarse.peakWeight / coarse.secondPeakWeight < AUTO_STRAIGHTEN_CONSTANTS.SECOND_PEAK_RATIO_MIN
  ) {
    return { status: 'none', reason: 'ambiguous' };
  }

  const foldedAngle = coarse.foldedAngleDeg;
  if (Math.abs(foldedAngle - 45) <= AUTO_STRAIGHTEN_CONSTANTS.AMBIGUOUS_HALF_BAND_DEG) {
    return { status: 'none', reason: 'vertical-structure' };
  }

  // 折叠直方图丢失了极性，这里把 [0°, 90°) 归约回 [-45°, 45°]。
  const theta0Deg = foldedAngle <= 45 ? foldedAngle : foldedAngle - 90;

  throwIfAborted(signal);
  // 在粗筛与细化之间让出一次事件循环并检查 signal，使取消生效。
  await yieldToEventLoop();
  throwIfAborted(signal);

  const refined = refineAngle(gray, width, height, theta0Deg);
  if (Math.abs(refined.thetaDeg - theta0Deg) > AUTO_STRAIGHTEN_CONSTANTS.COARSE_REFINE_MAX_DIFF_DEG) {
    return { status: 'none', reason: 'vertical-structure' };
  }
  if (refined.horizontalRatio < AUTO_STRAIGHTEN_CONSTANTS.REFINE_HORIZONTAL_RATIO_MIN) {
    return { status: 'none', reason: 'vertical-structure' };
  }

  // 检测得到的是“线方向”（顺时针为正）；产品 angleDeg 是校正角，
  // 取相反数后归约到 ±45°。
  let suggestedAngle = -refined.thetaDeg;
  suggestedAngle = clamp(suggestedAngle, -45, 45);

  const confidence = confidenceFrom(coarse.edgeEnergyRatio, coarse.prominence, refined.horizontalRatio);
  if (Math.abs(suggestedAngle) <= AUTO_STRAIGHTEN_CONSTANTS.LEVEL_BAND_DEG) {
    return { status: 'level', angleDeg: 0, confidence };
  }
  return { status: 'suggested', angleDeg: suggestedAngle, confidence };
}

export async function detectHorizon(
  source: StraightenSource,
  options: DetectOptions,
): Promise<StraightenDetection> {
  const { quarterTurns } = options;
  const maxSize = options.maxSize ?? AUTO_STRAIGHTEN_CONSTANTS.DEFAULT_MAX_SIZE;
  const signal = options.signal;
  throwIfAborted(signal);

  // 让出一次事件循环，界面才能进入“检测中”。
  await yieldToEventLoop();
  throwIfAborted(signal);

  const sourceWidth = 'bitmap' in source ? source.bitmap.width : source.data.width;
  const sourceHeight = 'bitmap' in source ? source.bitmap.height : source.data.height;
  const rotated = quarterTurns % 2 === 1;
  const displayWidth = rotated ? sourceHeight : sourceWidth;
  const displayHeight = rotated ? sourceWidth : sourceHeight;

  const scale = Math.min(1, maxSize / Math.max(displayWidth, displayHeight));
  const analysisWidth = Math.max(1, Math.round(displayWidth * scale));
  const analysisHeight = Math.max(1, Math.round(displayHeight * scale));

  const canvasFactory = options.canvasFactory ?? createDefaultCanvas;
  const canvas = canvasFactory(analysisWidth, analysisHeight);
  if (!canvas) return { status: 'failed', reason: 'canvas-unavailable' };
  const context = canvas.getContext('2d');
  if (!context) return { status: 'failed', reason: 'canvas-context-unavailable' };

  const drawable = 'bitmap' in source ? source.bitmap : source.data;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.save();
  context.translate(analysisWidth / 2, analysisHeight / 2);
  context.rotate((quarterTurns * Math.PI) / 2);
  context.scale(scale, scale);
  context.drawImage(drawable, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight);
  context.restore();

  const imageData = context.getImageData(0, 0, analysisWidth, analysisHeight);
  throwIfAborted(signal);

  return analyzeImageData(
    { width: imageData.width, height: imageData.height, data: imageData.data },
    signal,
  );
}
