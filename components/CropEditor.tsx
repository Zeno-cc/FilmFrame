import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RenderTransform } from '../types';
import {
  changeZoomPreservingPoint,
  changeZoomPreservingView,
  createCoverPlacement,
  getVisibleFrameAspect,
  normalizeRenderTransform,
  type NormalizedRenderTransform,
} from '../services/renderTransform';
import { detectHorizon, type StraightenSource } from '../services/autoStraighten';
import { ResetIcon, RotateCwIcon } from './icons/FilmFrameIcons';
import { Button, IconButton } from './ui';

type Size = { width: number; height: number };

interface CropEditorProps {
  sourceUrl: string;
  initialTransform?: RenderTransform;
  landscapeFrameAspect?: number;
  renderConfigReady: boolean;
  onCancel: () => void;
  onCommit: (transform: NormalizedRenderTransform) => void;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function formatAspect(aspect: number): string {
  if (!Number.isFinite(aspect) || aspect <= 0) return '—';
  const known = [
    [1, '1:1'],
    [4 / 3, '4:3'],
    [3 / 2, '3:2'],
    [16 / 9, '16:9'],
  ] as const;
  const match = known.find(([ratio]) => Math.abs(aspect - ratio) < 0.01);
  if (match) return match[1];
  return aspect >= 1 ? `${aspect.toFixed(2)}:1` : `1:${(1 / aspect).toFixed(2)}`;
}

function computePlacementMatrix(
  placement: ReturnType<typeof createCoverPlacement>,
  viewportWidth: number,
  viewportHeight: number,
): string {
  const ox = placement.offsetX;
  const oy = placement.offsetY;
  const cx = viewportWidth / 2;
  const cy = viewportHeight / 2;
  const pivotX = cx - ox;
  const pivotY = cy - oy;

  const thetaRad = (placement.angleDeg * Math.PI) / 180;
  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);

  const r00 = cosT;
  const r01 = -sinT;
  const r02 = pivotX * (1 - cosT) + pivotY * sinT;
  const r10 = sinT;
  const r11 = cosT;
  const r12 = pivotY * (1 - cosT) - pivotX * sinT;

  let q00 = 1, q01 = 0, q02 = 0;
  let q10 = 0, q11 = 1, q12 = 0;

  switch (placement.totalQuarterTurns) {
    case 1:
      q00 = 0; q01 = -1; q02 = placement.drawWidth;
      q10 = 1; q11 = 0; q12 = 0;
      break;
    case 2:
      q00 = -1; q01 = 0; q02 = placement.drawWidth;
      q10 = 0; q11 = -1; q12 = placement.drawHeight;
      break;
    case 3:
      q00 = 0; q01 = 1; q02 = 0;
      q10 = -1; q11 = 0; q12 = placement.drawHeight;
      break;
  }

  const a = r00 * q00 + r01 * q10;
  const b = r10 * q00 + r11 * q10;
  const c = r00 * q01 + r01 * q11;
  const d = r10 * q01 + r11 * q11;
  const e = r00 * q02 + r01 * q12 + r02;
  const f = r10 * q02 + r11 * q12 + r12;

  const clean = (n: number) => {
    const rounded = Math.round(n * 1000000) / 1000000;
    return Object.is(rounded, -0) ? 0 : rounded;
  };

  return `matrix(${clean(a)}, ${clean(b)}, ${clean(c)}, ${clean(d)}, ${clean(e)}, ${clean(f)})`;
}

export default function CropEditor({ sourceUrl, initialTransform, landscapeFrameAspect, renderConfigReady, onCancel, onCommit }: CropEditorProps) {
  const [draft, setDraft] = useState(() => normalizeRenderTransform(initialTransform));
  const [imageSize, setImageSize] = useState<Size | null>(null);
  const [stageSize, setStageSize] = useState<Size>({ width: 0, height: 0 });
  const [announcement, setAnnouncement] = useState('');
  const [angleText, setAngleText] = useState(() => draft.angleDeg.toFixed(2));
  const [isDetecting, setIsDetecting] = useState(false);
  const isAngleEditingRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const imageElementRef = useRef<HTMLImageElement | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef(draft);
  const imageSizeRef = useRef<Size | null>(imageSize);
  const viewportSizeRef = useRef<Size>({ width: 0, height: 0 });
  const dragRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    focusX: number;
    focusY: number;
    overflowX: number;
    overflowY: number;
    angleDeg: number;
  } | null>(null);

  useEffect(() => {
    if (!isAngleEditingRef.current) {
      setAngleText(draft.angleDeg.toFixed(2));
    }
  }, [draft.angleDeg]);

  useLayoutEffect(() => {
    // 切换照片或卸载时取消在途请求并丢弃结果
    setIsDetecting(false);
    setAnnouncement('');
    return () => {
      requestIdRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [sourceUrl]);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const update = () => setStageSize({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => viewportRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const numericAspect = imageSize
    ? getVisibleFrameAspect(imageSize.width, imageSize.height, draft.quarterTurns, landscapeFrameAspect)
    : landscapeFrameAspect ?? 1.5;
  const sourceAspect = imageSize
    ? getVisibleFrameAspect(imageSize.width, imageSize.height, draft.quarterTurns)
    : null;
  const aspectRatio = String(numericAspect);
  const viewportSize = useMemo(() => {
    if (stageSize.width === 0 || stageSize.height === 0) return { width: 0, height: 0 };
    const width = Math.min(stageSize.width - 8, (stageSize.height - 8) * numericAspect);
    return { width: Math.max(0, width), height: Math.max(0, width / numericAspect) };
  }, [numericAspect, stageSize]);
  draftRef.current = draft;
  imageSizeRef.current = imageSize;
  viewportSizeRef.current = viewportSize;

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;

    const handleWheel = (event: WheelEvent) => {
      const currentImageSize = imageSizeRef.current;
      const currentViewportSize = viewportSizeRef.current;
      if (!currentImageSize || currentViewportSize.width <= 0 || currentViewportSize.height <= 0) return;

      event.preventDefault();
      const deltaPixels = event.deltaY * (
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? currentViewportSize.height
            : 1
      );
      const nextZoom = draftRef.current.zoom * Math.exp(-deltaPixels * 0.0015);
      const bounds = element.getBoundingClientRect();
      const cursorX = event.clientX - bounds.left;
      const cursorY = event.clientY - bounds.top;
      const cx = currentViewportSize.width / 2;
      const cy = currentViewportSize.height / 2;
      const theta = (draftRef.current.angleDeg * Math.PI) / 180;
      const cosNegT = Math.cos(-theta);
      const sinNegT = Math.sin(-theta);
      const dx = cursorX - cx;
      const dy = cursorY - cy;
      const mappedX = cx + dx * cosNegT - dy * sinNegT;
      const mappedY = cy + dx * sinNegT + dy * cosNegT;
      setDraft(changeZoomPreservingPoint(
        currentImageSize.width,
        currentImageSize.height,
        currentViewportSize.width,
        currentViewportSize.height,
        draftRef.current,
        nextZoom,
        mappedX,
        mappedY,
      ));
    };

    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, []);

  const placement = useMemo(() => {
    if (!imageSize || viewportSize.width === 0 || viewportSize.height === 0) return null;
    return createCoverPlacement(
      imageSize.width,
      imageSize.height,
      viewportSize.width,
      viewportSize.height,
      draft,
    );
  }, [draft, imageSize, viewportSize]);

  const canPan = Boolean(placement && (
    placement.overflowX > 0.5
    || placement.overflowY > 0.5
  ));

  const quantizeAngle = (val: number): number => Math.round(val * 100) / 100;
  const clampAngle = (val: number): number => Math.min(45, Math.max(-45, quantizeAngle(val)));

  const cancelDetection = () => {
    const controller = abortControllerRef.current;
    if (!controller) return;
    requestIdRef.current += 1;
    controller.abort();
    abortControllerRef.current = null;
    setIsDetecting(false);
    setAnnouncement('');
  };

  const updateAngle = (angle: number) => {
    cancelDetection();
    setDraft(current => normalizeRenderTransform({ ...current, angleDeg: clampAngle(angle) }));
  };

  const commitAngleInput = () => {
    isAngleEditingRef.current = false;
    const num = Number.parseFloat(angleText);
    if (!Number.isFinite(num) || num < -45 || num > 45) {
      setAngleText(draft.angleDeg.toFixed(2));
    } else {
      const clamped = clampAngle(num);
      updateAngle(clamped);
      setAngleText(clamped.toFixed(2));
    }
  };

  const handleAutoStraighten = async () => {
    const img = imageElementRef.current;
    if (!renderConfigReady || !img || !imageSize || abortControllerRef.current) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqId = ++requestIdRef.current;
    const turns = draft.quarterTurns;

    setIsDetecting(true);
    setAnnouncement('检测中');

    let bitmap: ImageBitmap | undefined;
    try {
      let source: StraightenSource;
      try {
        bitmap = await createImageBitmap(img);
        source = { bitmap };
      } catch {
        if (controller.signal.aborted) return;
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas-context-unavailable');
        ctx.drawImage(img, 0, 0);
        source = { data: ctx.getImageData(0, 0, canvas.width, canvas.height) };
      }

      if (controller.signal.aborted) return;
      const result = await detectHorizon(source, {
        quarterTurns: turns,
        signal: controller.signal,
      });

      if (reqId !== requestIdRef.current) return;

      if (result.status === 'suggested') {
        const quant = quantizeAngle(result.angleDeg);
        setDraft(current => normalizeRenderTransform({ ...current, angleDeg: quant }));
        setAngleText(quant.toFixed(2));
        setAnnouncement(`已校正 ${Math.abs(quant).toFixed(2)}°`);
      } else if (result.status === 'level') {
        setAnnouncement('已经是水平的');
      } else if (result.status === 'none') {
        setAnnouncement('没找到明确的水平线');
      } else {
        setAnnouncement('检测失败，可手动调整');
      }
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError' || reqId !== requestIdRef.current) {
        return;
      }
      setAnnouncement('检测失败，可手动调整');
    } finally {
      bitmap?.close();
      if (reqId === requestIdRef.current) {
        abortControllerRef.current = null;
        setIsDetecting(false);
      }
    }
  };

  const nudge = (deltaX: number, deltaY: number) => {
    if (!placement) return;
    const theta = (draft.angleDeg * Math.PI) / 180;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const overflowX = placement.overflowX > 0.001 ? placement.overflowX : 0;
    const overflowY = placement.overflowY > 0.001 ? placement.overflowY : 0;
    const screenDx = deltaX * (overflowX || overflowY);
    const screenDy = deltaY * (overflowY || overflowX);
    const localDeltaX = overflowX > 0 ? (screenDx * cosT + screenDy * sinT) / overflowX : 0;
    const localDeltaY = overflowY > 0 ? (-screenDx * sinT + screenDy * cosT) / overflowY : 0;
    setDraft(current => normalizeRenderTransform({
      ...current,
      focusX: clamp(current.focusX + localDeltaX),
      focusY: clamp(current.focusY + localDeltaY),
    }));
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.focus({ preventScroll: true });
    if (!placement || !canPan) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      focusX: draft.focusX,
      focusY: draft.focusY,
      overflowX: placement.overflowX,
      overflowY: placement.overflowY,
      angleDeg: draft.angleDeg,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const theta = (drag.angleDeg * Math.PI) / 180;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const localDx = dx * cosT + dy * sinT;
    const localDy = -dx * sinT + dy * cosT;
    const nextX = drag.overflowX > 0.001
      ? clamp(drag.focusX - localDx / drag.overflowX)
      : drag.focusX;
    const nextY = drag.overflowY > 0.001
      ? clamp(drag.focusY - localDy / drag.overflowY)
      : drag.focusY;
    setDraft(current => normalizeRenderTransform({ ...current, focusX: nextX, focusY: nextY }));
  };

  const finishPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const baseScale0 = placement && placement.rotatedWidth > 0 && placement.rotatedHeight > 0
    ? Math.max(viewportSize.width / placement.rotatedWidth, viewportSize.height / placement.rotatedHeight)
    : 0;
  const effectiveZoom = baseScale0 > 0 && placement ? placement.scale / baseScale0 : draft.zoom;

  return (
    <section data-crop-editor className="mx-auto flex h-full min-h-0 w-full max-w-[1180px] flex-1 flex-col gap-3 py-1 md:py-2">
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <header className="flex shrink-0 items-center justify-between px-1">
        <div>
          <p className="font-mono text-[10px] text-[var(--ff-amber)]" aria-hidden="true">FRAME · CROP</p>
          <h2 className="mt-1 text-sm font-semibold text-[var(--ff-paper)]">调整构图</h2>
          <div data-crop-aspect className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--ff-paper-dim)]">
            <span>照片 {sourceAspect ? formatAspect(sourceAspect) : '加载中'}</span>
            {typeof landscapeFrameAspect === 'number' && (
              <>
                <span aria-hidden="true">→</span>
                <span>片窗 {formatAspect(numericAspect)}</span>
              </>
            )}
          </div>
        </div>
        <output aria-live="off" className="font-mono text-xs text-[var(--ff-paper-muted)]">{Math.round(effectiveZoom * 100)}%</output>
      </header>

      <div
        ref={stageRef}
        data-crop-stage
        className="relative flex min-h-[180px] w-full flex-1 items-center justify-center overflow-hidden rounded-[6px] border border-[var(--ff-line-soft)] bg-[var(--ff-bg-deep)] px-1 py-1 md:min-h-[260px]"
      >
        <div
          ref={viewportRef}
          role="region"
          tabIndex={0}
          aria-label={canPan
            ? '裁切预览，拖动照片、滚轮缩放或使用方向键调整位置'
            : '裁切预览，当前构图已居中；放大后可拖动照片'}
          data-crop-viewport
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          onKeyDown={event => {
            const step = event.shiftKey ? 0.1 : 0.02;
            if (event.key === 'ArrowLeft') nudge(step, 0);
            else if (event.key === 'ArrowRight') nudge(-step, 0);
            else if (event.key === 'ArrowUp') nudge(0, step);
            else if (event.key === 'ArrowDown') nudge(0, -step);
            else return;
            event.preventDefault();
          }}
          className={`crop-viewport relative shrink-0 touch-none overflow-hidden border border-[var(--ff-paper)] bg-[var(--ff-bg-deep)] shadow-[0_12px_32px_rgba(0,0,0,.34)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--ff-focus)] ${canPan ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'}`}
          style={{ aspectRatio, width: viewportSize.width, height: viewportSize.height }}
        >
          <img
            ref={imageElementRef}
            src={sourceUrl}
            alt=""
            draggable={false}
            onLoad={event => setImageSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })}
            className="pointer-events-none absolute max-w-none select-none"
            style={placement && imageSize ? {
              left: placement.offsetX,
              top: placement.offsetY,
              width: imageSize.width * placement.scale,
              height: imageSize.height * placement.scale,
              // The global responsive-image rule must not clamp only the width.
              // Crop scaling owns both dimensions so the source aspect stays intact.
              maxWidth: 'none',
              maxHeight: 'none',
              transform: computePlacementMatrix(placement, viewportSize.width, viewportSize.height),
              transformOrigin: '0 0',
            } : { opacity: 0 }}
          />
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
            {Array.from({ length: 9 }, (_, index) => (
              <span key={index} className="border-[0.5px] border-[var(--ff-paper)]/25" />
            ))}
          </div>
        </div>
      </div>

      <footer data-crop-controls className="mx-auto flex w-full max-w-[900px] shrink-0 flex-col gap-2 rounded-[6px] border border-[var(--ff-line)] bg-[var(--ff-panel)] p-2.5 text-[var(--ff-paper)] shadow-[0_12px_32px_rgba(0,0,0,.28)] sm:flex-row sm:flex-wrap sm:items-center" style={{ paddingBottom: 'max(0.625rem, env(safe-area-inset-bottom))' }}>
        <label className="flex min-h-11 min-w-[180px] flex-1 items-center gap-3 text-xs text-[var(--ff-paper-muted)]">
          <span className="shrink-0">等比放大</span>
          <input
            type="range"
            min="1"
            max="3"
            step="0.01"
            value={draft.zoom}
            aria-valuetext={`${Math.round(draft.zoom * 100)}%`}
            onChange={event => {
              const nextZoom = Number(event.target.value);
              setDraft(current => imageSize && viewportSize.width > 0 && viewportSize.height > 0
                ? changeZoomPreservingView(
                    imageSize.width,
                    imageSize.height,
                    viewportSize.width,
                    viewportSize.height,
                    current,
                    nextZoom,
                  )
                : normalizeRenderTransform({ ...current, zoom: nextZoom }));
            }}
            className="h-11 w-full accent-[var(--ff-amber)]"
          />
        </label>
        <div className="flex min-h-11 min-w-[240px] flex-1 items-center gap-2 text-xs text-[var(--ff-paper-muted)]">
          <label htmlFor="crop-angle-slider" className="shrink-0">角度</label>
          <input
            id="crop-angle-slider"
            type="range"
            min="-45"
            max="45"
            step="0.01"
            aria-label="角度"
            aria-description="PageUp/PageDown 粗调 5°，Shift+方向键 1°"
            aria-valuetext={`${draft.angleDeg.toFixed(2)} 度`}
            value={draft.angleDeg}
            onKeyDown={event => {
              let step = 0;
              if (event.key === 'PageUp') step = 5;
              else if (event.key === 'PageDown') step = -5;
              else if (event.shiftKey && (event.key === 'ArrowRight' || event.key === 'ArrowUp')) step = 1;
              else if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowDown')) step = -1;
              if (step !== 0) {
                event.preventDefault();
                updateAngle(draft.angleDeg + step);
              }
            }}
            onChange={event => updateAngle(Number(event.target.value))}
            className="h-11 w-full accent-[var(--ff-amber)]"
          />
          <input
            type="number"
            min="-45"
            max="45"
            step="0.01"
            aria-label="角度数值"
            value={angleText}
            onFocus={() => {
              isAngleEditingRef.current = true;
            }}
            onChange={e => {
              const text = e.target.value;
              setAngleText(text);
              const num = Number.parseFloat(text);
              if (Number.isFinite(num) && num >= -45 && num <= 45) {
                updateAngle(num);
              }
            }}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitAngleInput();
                e.currentTarget.blur();
              }
            }}
            onBlur={commitAngleInput}
            className="h-8 w-16 shrink-0 rounded border border-[var(--ff-line)] bg-[var(--ff-bg-deep)] px-1 text-center font-mono text-xs text-[var(--ff-paper)] focus:border-[var(--ff-amber)] focus:outline-none"
          />
          <div data-crop-auto-level-slot className="shrink-0">
            <Button
              variant="secondary"
              size="sm"
              disabled={!renderConfigReady || isDetecting || !imageSize}
              loading={isDetecting}
              aria-label="自动"
              onClick={handleAutoStraighten}
              className="h-8 px-2 text-xs"
            >
              自动
            </Button>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <IconButton
            icon={<RotateCwIcon />}
            label="顺时针旋转 90 度"
            title="旋转 90°"
            onClick={() => {
              cancelDetection();
              setDraft(current => normalizeRenderTransform({ ...current, quarterTurns: ((current.quarterTurns + 1) % 4) as 0 | 1 | 2 | 3 }));
            }}
          />
          <IconButton
            icon={<ResetIcon />}
            label="重置位置与角度"
            title="重置位置与角度"
            onClick={() => {
              cancelDetection();
              setDraft(current => normalizeRenderTransform({ ...DEFAULT_POSITION, quarterTurns: current.quarterTurns }));
              setAnnouncement('已重置构图位置与角度');
            }}
          />
        </div>
        <div className="grid shrink-0 grid-cols-2 gap-2">
          <Button variant="ghost" onClick={onCancel}>取消</Button>
          <Button variant="primary" onClick={() => {
            cancelDetection();
            setAnnouncement('已应用构图');
            onCommit(draft);
          }}>完成</Button>
        </div>
      </footer>
    </section>
  );
}

const DEFAULT_POSITION = { focusX: 0.5, focusY: 0.5, zoom: 1, angleDeg: 0 };
