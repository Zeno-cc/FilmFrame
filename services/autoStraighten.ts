/**
 * 一键自动水平线检测（纯本地、纯计算）。
 *
 * 该服务只读取像素，不访问网络、不写入任何设置、不进入导出流程。
 * 在浏览器中用 OffscreenCanvas 处理位图，ImageData 则直接采样像素。
 * 两条路径均按 `quarterTurns × 90°` 对齐到显示坐标系；分析画布不参与渲染流水线的
 * `assertCanvasBudget` 准入。
 *
 * 算法为两级：
 *   1. 粗筛：Sobel 边缘按方向投票，用同一直线上的支持度筛选候选。
 *   2. 细化：在候选附近细扫 Hough 峰值并做二次插值，检查线段覆盖与方向歧义。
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
  drawImage(image: ImageBitmap, dx: number, dy: number, dw: number, dh: number): void;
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
} as const;

interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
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

function luminance(data: Uint8ClampedArray, pixel: number): number {
  const p = pixel * 4;
  return 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
}

function toGray({ width, height, data }: PixelBuffer): Float32Array {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i += 1) {
    gray[i] = luminance(data, i);
  }
  return gray;
}

/** ImageData is not a CanvasImageSource. Sample directly into the bounded analysis raster. */
function resampleGray(
  source: PixelBuffer,
  width: number,
  height: number,
  quarterTurns: DetectOptions['quarterTurns'],
  scale: number,
): Float32Array {
  if (quarterTurns === 0 && scale === 1) return toGray(source);
  const gray = new Float32Array(width * height);
  const cos = [1, 0, -1, 0][quarterTurns];
  const sin = [0, 1, 0, -1][quarterTurns];
  const cx = (source.width - 1) / 2;
  const cy = (source.height - 1) / 2;
  for (let y = 0; y < height; y += 1) {
    const dy = (y - (height - 1) / 2) / scale;
    for (let x = 0; x < width; x += 1) {
      const dx = (x - (width - 1) / 2) / scale;
      const sx = clamp(cx + dx * cos + dy * sin, 0, source.width - 1);
      const sy = clamp(cy - dx * sin + dy * cos, 0, source.height - 1);
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, source.width - 1);
      const y1 = Math.min(y0 + 1, source.height - 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const top = luminance(source.data, y0 * source.width + x0) * (1 - fx)
        + luminance(source.data, y0 * source.width + x1) * fx;
      const bottom = luminance(source.data, y1 * source.width + x0) * (1 - fx)
        + luminance(source.data, y1 * source.width + x1) * fx;
      gray[y * width + x] = top * (1 - fy) + bottom * fy;
    }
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

interface Edge {
  x: number;
  y: number;
  angle: number;
  weight: number;
}

const DEG_TO_RAD = Math.PI / 180;

function collectEdges({ gx, gy, mag, maxMag }: SobelResult, width: number, height: number) {
  const magnitudeThreshold = Math.max(
    AUTO_STRAIGHTEN_CONSTANTS.EDGE_MAGNITUDE_MIN,
    maxMag * AUTO_STRAIGHTEN_CONSTANTS.EDGE_MAGNITUDE_MAX_RATIO,
  );
  const binWidth = AUTO_STRAIGHTEN_CONSTANTS.COARSE_BIN_WIDTH_DEG;
  const bins: Edge[][] = Array.from({ length: 180 / binWidth }, () => []);
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const m = mag[i];
      if (m < magnitudeThreshold) continue;
      const normal = Math.abs(gx[i]) > Math.abs(gy[i]) ? 1 : width;
      if (m < mag[i - normal] || m <= mag[i + normal]) continue;
      const angle = (Math.atan2(gy[i], gx[i]) / DEG_TO_RAD + 270) % 180;
      const bin = Math.round(angle / binWidth) % bins.length;
      bins[bin].push({ x, y, angle, weight: Math.min(m, AUTO_STRAIGHTEN_CONSTANTS.EDGE_WEIGHT_MAX) });
      count += 1;
    }
  }
  return { bins, count };
}

/** Vote only with gradients whose edge orientation supports this angle. */
function forAlignedEdges(bins: Edge[][], theta: number, visit: (edge: Edge) => void): void {
  const tolerance = AUTO_STRAIGHTEN_CONSTANTS.EDGE_ANGLE_TOLERANCE_DEG;
  const binWidth = AUTO_STRAIGHTEN_CONSTANTS.COARSE_BIN_WIDTH_DEG;
  const first = Math.ceil((theta - tolerance) / binWidth - 0.5);
  const last = Math.floor((theta + tolerance) / binWidth + 0.5);
  for (let bin = first; bin <= last; bin += 1) {
    const wrapped = (bin + bins.length) % bins.length;
    for (const edge of bins[wrapped]) {
      const distance = Math.abs(theta - edge.angle);
      if (Math.min(distance, Math.abs(distance - 180)) <= tolerance) visit(edge);
    }
  }
}

function smoothedVote(votes: Float64Array, index: number): number {
  return votes[index] + 0.5 * (votes[index - 1] + votes[index + 1]);
}

function linePeak(bins: Edge[][], votes: Float64Array, offset: number, theta: number) {
  const radians = theta * DEG_TO_RAD;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  votes.fill(0);
  forAlignedEdges(bins, theta, ({ x, y, weight }) => {
    const rho = offset + y * cos - x * sin;
    const bin = Math.floor(rho);
    const fraction = rho - bin;
    votes[bin] += weight * (1 - fraction);
    votes[bin + 1] += weight * fraction;
  });
  let score = 0;
  let index = 0;
  for (let i = 1; i < votes.length - 1; i += 1) {
    const value = smoothedVote(votes, i);
    if (value > score) {
      score = value;
      index = i;
    }
  }
  return { theta, score, rho: index - offset };
}

function lineCoverage(bins: Edge[][], theta: number, rho: number, width: number): number {
  const radians = theta * DEG_TO_RAD;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const columns = new Uint8Array(width);
  forAlignedEdges(bins, theta, ({ x, y }) => {
    if (Math.abs(y * cos - x * sin - rho) <= 1.5) columns[x] = 1;
  });
  return columns.reduce((total, value) => total + value, 0) / width;
}

/** Several similarly strong lines in both directions indicate a repeating grid. */
function hasRepeatedLines(bins: Edge[][], votes: Float64Array, offset: number, theta: number): boolean {
  const peak = linePeak(bins, votes, offset, theta);
  const threshold = peak.score * AUTO_STRAIGHTEN_CONSTANTS.GRID_PEAK_RATIO_MIN;
  if (threshold === 0) return false;
  let count = 0;
  for (let i = 1; i < votes.length - 1; i += 1) {
    if (smoothedVote(votes, i) < threshold) continue;
    count += 1;
    if (count >= AUTO_STRAIGHTEN_CONSTANTS.GRID_PEAK_COUNT_MIN) return true;
    // Consecutive bins in the same peak describe one line.
    while (i + 1 < votes.length - 1 && smoothedVote(votes, i + 1) >= threshold) i += 1;
  }
  return false;
}

async function analyzeGray(
  pixels: Float32Array,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<StraightenDetection> {
  if (width < 8 || height < 8) {
    return { status: 'none', reason: 'low-contrast' };
  }

  const gray = boxBlur3x3(pixels, width, height);
  const { bins, count } = collectEdges(sobel(gray, width, height), width, height);
  const edgeRatio = count / (width * height);
  if (edgeRatio < AUTO_STRAIGHTEN_CONSTANTS.MIN_EDGE_ENERGY_RATIO) {
    return { status: 'none', reason: 'low-contrast' };
  }

  const offset = Math.ceil(Math.hypot(width, height)) + 2;
  const votes = new Float64Array(2 * offset);
  const binWidth = AUTO_STRAIGHTEN_CONSTANTS.COARSE_BIN_WIDTH_DEG;
  const angleScores = Array.from({ length: bins.length }, (_, index) => linePeak(bins, votes, offset, index * binWidth - 45));
  // Keep orthogonal candidates separate: folding them together lets vertical-only
  // scenes lend their votes to directions with no horizontal support.
  const horizontal = angleScores.filter(({ theta }) => theta <= 45);
  const vertical = angleScores.filter(({ theta }) => theta > 45);
  const strongest = (peak: (typeof angleScores)[number], candidate: (typeof angleScores)[number]) =>
    candidate.score > peak.score ? candidate : peak;
  const best = horizontal.reduce(strongest);
  const upright = vertical.reduce(strongest);
  if (
    Math.abs(best.theta) >= 45 - AUTO_STRAIGHTEN_CONSTANTS.AMBIGUOUS_HALF_BAND_DEG
    || best.score < upright.score * AUTO_STRAIGHTEN_CONSTANTS.HORIZONTAL_TO_VERTICAL_MIN
  ) {
    return { status: 'none', reason: 'vertical-structure' };
  }

  const mean = horizontal.reduce((sum, peak) => sum + peak.score, 0) / horizontal.length;
  const prominence = mean > 0 ? best.score / mean : 0;
  if (prominence < AUTO_STRAIGHTEN_CONSTANTS.PEAK_PROMINENCE_MIN) {
    return { status: 'none', reason: 'no-dominant-line' };
  }
  const separation = AUTO_STRAIGHTEN_CONSTANTS.SECOND_PEAK_SEPARATION_BINS * binWidth;
  const second = horizontal.reduce((score, candidate) =>
    Math.abs(best.theta - candidate.theta) >= separation ? Math.max(score, candidate.score) : score, 0);
  if (best.score < second * AUTO_STRAIGHTEN_CONSTANTS.SECOND_PEAK_RATIO_MIN) {
    return { status: 'none', reason: 'ambiguous' };
  }

  throwIfAborted(signal);
  await yieldToEventLoop();
  throwIfAborted(signal);

  const fineStep = AUTO_STRAIGHTEN_CONSTANTS.REFINE_FINE_STEP_DEG;
  const fineSteps = Math.round(AUTO_STRAIGHTEN_CONSTANTS.REFINE_WINDOW_DEG / fineStep);
  let refined = best;
  for (let step = -fineSteps; step <= fineSteps; step += 1) {
    const candidate = linePeak(bins, votes, offset, best.theta + step * fineStep);
    if (candidate.score > refined.score) refined = candidate;
  }
  const coverage = lineCoverage(bins, refined.theta, refined.rho, width);
  if (coverage < AUTO_STRAIGHTEN_CONSTANTS.MIN_LINE_COVERAGE) {
    return { status: 'none', reason: 'no-dominant-line' };
  }
  if (
    hasRepeatedLines(bins, votes, offset, refined.theta)
    && hasRepeatedLines(bins, votes, offset, upright.theta)
  ) {
    return { status: 'none', reason: 'ambiguous' };
  }

  const left = linePeak(bins, votes, offset, refined.theta - fineStep).score;
  const right = linePeak(bins, votes, offset, refined.theta + fineStep).score;
  const denominator = left - 2 * refined.score + right;
  const delta = denominator < 0 ? clamp(0.5 * (left - right) / denominator, -0.5, 0.5) : 0;
  const theta = refined.theta + delta * fineStep;
  if (Math.abs(theta) >= 45 - AUTO_STRAIGHTEN_CONSTANTS.AMBIGUOUS_HALF_BAND_DEG) {
    return { status: 'none', reason: 'vertical-structure' };
  }
  const suggestedAngle = -theta;
  const prominenceConfidence = clamp(prominence / (2 * AUTO_STRAIGHTEN_CONSTANTS.PEAK_PROMINENCE_MIN), 0, 1);
  const angularAgreement = 1 - clamp(Math.abs(refined.theta - best.theta) / (2 * binWidth), 0, 1);
  const confidence = (coverage + prominenceConfidence + angularAgreement) / 3;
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

  if ('data' in source) {
    const gray = resampleGray(source.data, analysisWidth, analysisHeight, quarterTurns, scale);
    return analyzeGray(gray, analysisWidth, analysisHeight, signal);
  }

  const canvasFactory = options.canvasFactory ?? createDefaultCanvas;
  const canvas = canvasFactory(analysisWidth, analysisHeight);
  if (!canvas) return { status: 'failed', reason: 'canvas-unavailable' };
  const context = canvas.getContext('2d');
  if (!context) return { status: 'failed', reason: 'canvas-context-unavailable' };

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.save();
  context.translate(analysisWidth / 2, analysisHeight / 2);
  context.rotate((quarterTurns * Math.PI) / 2);
  context.scale(scale, scale);
  context.drawImage(source.bitmap, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight);
  context.restore();

  const imageData = context.getImageData(0, 0, analysisWidth, analysisHeight);
  throwIfAborted(signal);

  return analyzeGray(toGray(imageData), imageData.width, imageData.height, signal);
}
