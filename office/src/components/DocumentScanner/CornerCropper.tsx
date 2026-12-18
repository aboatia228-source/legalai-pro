import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import {
  Check,
  Crop,
  Grid3X3,
  Loader2,
  Maximize2,
  RotateCcw,
  RotateCw,
  Sparkles,
} from 'lucide-react';
import type { CornerPoints, DewarpMesh, Point2D, WarpMode } from '../../types/documentScanner';
import {
  applyMeshPreset,
  buildMeshFromCorners,
  DEFAULT_CORNERS,
  drawRotatedSourceCanvas,
  extractCornersFromMesh,
  loadImageElement,
} from '../../utils/documentScanner/imageProcessing';

interface CornerCropperProps {
  originalDataUrl: string;
  corners: CornerPoints;
  warpMode: WarpMode;
  mesh: DewarpMesh;
  rotation: number;
  aiBusy: boolean;
  onChangeCorners: (corners: CornerPoints) => void;
  onChangeWarpMode: (mode: WarpMode) => void;
  onChangeMesh: (mesh: DewarpMesh) => void;
  onRotate: (delta: number) => void;
  onRunAiDetect: () => void;
  onApplyCrop: () => void;
}

type HandleKey = keyof CornerPoints;
type ActiveDrag =
  | { kind: 'corner'; key: HandleKey }
  | { kind: 'mesh'; r: number; c: number };

const HANDLE_KEYS: HandleKey[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

function evalCatmullCurve1D(pts: Point2D[], steps = 20): Point2D[] {
  const result: Point2D[] = [];
  for (let sIdx = 0; sIdx <= steps; sIdx++) {
    const t = sIdx / steps;
    const s = t * 3;
    const seg = Math.min(2, Math.floor(s));
    const u = s - seg;
    const u2 = u * u;
    const u3 = u2 * u;

    const p0 = pts[0];
    const p1 = pts[1];
    const p2 = pts[2];
    const p3 = pts[3];

    const q0 = seg === 0 ? { x: 2 * p0.x - p1.x, y: 2 * p0.y - p1.y } : pts[seg - 1];
    const q1 = pts[seg];
    const q2 = pts[seg + 1];
    const q3 = seg === 2 ? { x: 2 * p3.x - p2.x, y: 2 * p3.y - p2.y } : pts[seg + 2];

    const x =
      0.5 *
      (2 * q1.x +
        (-q0.x + q2.x) * u +
        (2 * q0.x - 5 * q1.x + 4 * q2.x - q3.x) * u2 +
        (-q0.x + 3 * q1.x - 3 * q2.x + q3.x) * u3);
    const y =
      0.5 *
      (2 * q1.y +
        (-q0.y + q2.y) * u +
        (2 * q0.y - 5 * q1.y + 4 * q2.y - q3.y) * u2 +
        (-q0.y + 3 * q1.y - 3 * q2.y + q3.y) * u3);

    result.push({ x, y });
  }
  return result;
}

function ptsToPath(pts: Point2D[]): string {
  return pts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${(p.x * 100).toFixed(2)} ${(p.y * 100).toFixed(2)}`)
    .join(' ');
}

export function CornerCropper({
  originalDataUrl,
  corners,
  warpMode,
  mesh,
  rotation,
  aiBusy,
  onChangeCorners,
  onChangeWarpMode,
  onChangeMesh,
  onRotate,
  onRunAiDetect,
  onApplyCrop,
}: CornerCropperProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [rotatedSize, setRotatedSize] = useState<{ w: number; h: number }>({ w: 800, h: 1000 });
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null);

  // Render rotated source onto preview canvas
  useEffect(() => {
    let cancelled = false;
    loadImageElement(originalDataUrl).then((img) => {
      if (cancelled) return;
      const rotated = drawRotatedSourceCanvas(img, rotation, 1200);
      setRotatedSize({ w: rotated.width, h: rotated.height });
      const canvas = previewCanvasRef.current;
      if (canvas) {
        canvas.width = rotated.width;
        canvas.height = rotated.height;
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.drawImage(rotated, 0, 0);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [originalDataUrl, rotation]);

  const activePoint: Point2D | null = useMemo(() => {
    if (!activeDrag) return null;
    if (activeDrag.kind === 'corner') return corners[activeDrag.key];
    return mesh[activeDrag.r]?.[activeDrag.c] ?? null;
  }, [activeDrag, corners, mesh]);

  // Draw live magnifier loupe when dragging any handle
  useEffect(() => {
    if (!activePoint) return;
    const srcCanvas = previewCanvasRef.current;
    const loupe = loupeCanvasRef.current;
    if (!srcCanvas || !loupe) return;

    const cx = activePoint.x * srcCanvas.width;
    const cy = activePoint.y * srcCanvas.height;
    const sampleRadius = Math.max(28, Math.round(Math.min(srcCanvas.width, srcCanvas.height) * 0.08));

    const lCtx = loupe.getContext('2d');
    if (!lCtx) return;
    lCtx.clearRect(0, 0, loupe.width, loupe.height);
    lCtx.fillStyle = '#0f172a';
    lCtx.fillRect(0, 0, loupe.width, loupe.height);
    lCtx.drawImage(
      srcCanvas,
      cx - sampleRadius,
      cy - sampleRadius,
      sampleRadius * 2,
      sampleRadius * 2,
      0,
      0,
      loupe.width,
      loupe.height
    );
  }, [activePoint]);

  const updatePointer = (clientX: number, clientY: number, drag: ActiveDrag) => {
    const el = previewCanvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = Math.max(0.01, Math.min(0.99, (clientX - rect.left) / rect.width));
    const ny = Math.max(0.01, Math.min(0.99, (clientY - rect.top) / rect.height));

    if (drag.kind === 'corner') {
      const updatedCorners: CornerPoints = {
        ...corners,
        [drag.key]: { x: nx, y: ny },
      };
      onChangeCorners(updatedCorners);
    } else {
      const nextMesh = mesh.map((row, rIdx) =>
        row.map((pt, cIdx) => (rIdx === drag.r && cIdx === drag.c ? { x: nx, y: ny } : pt))
      );
      onChangeMesh(nextMesh);
      // Keep corners synced with outer mesh corners
      if (
        (drag.r === 0 || drag.r === 3) &&
        (drag.c === 0 || drag.c === 3)
      ) {
        onChangeCorners(extractCornersFromMesh(nextMesh));
      }
    }
  };

  const handlePointerDown = (drag: ActiveDrag, e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setActiveDrag(drag);
    updatePointer(e.clientX, e.clientY, drag);
  };

  const handlePointerMove = (drag: ActiveDrag, e: PointerEvent<HTMLDivElement>) => {
    if (!activeDrag) return;
    if (drag.kind === 'corner' && activeDrag.kind === 'corner' && drag.key === activeDrag.key) {
      updatePointer(e.clientX, e.clientY, drag);
    } else if (
      drag.kind === 'mesh' &&
      activeDrag.kind === 'mesh' &&
      drag.r === activeDrag.r &&
      drag.c === activeDrag.c
    ) {
      updatePointer(e.clientX, e.clientY, drag);
    }
  };

  const handlePointerUp = () => {
    setActiveDrag(null);
  };

  const polygonPoints = HANDLE_KEYS.map((k) => {
    const p: Point2D = corners[k];
    return `${p.x * 100},${p.y * 100}`;
  }).join(' ');

  // Smooth Catmull-Rom curves for Mesh overlay
  const meshCurves = useMemo(() => {
    if (warpMode !== 'mesh') return null;
    const hLines = mesh.map((row) => evalCatmullCurve1D(row, 22));
    const vLines = [0, 1, 2, 3].map((c) =>
      evalCatmullCurve1D([mesh[0][c], mesh[1][c], mesh[2][c], mesh[3][c]], 22)
    );

    const topPts = hLines[0];
    const rightPts = vLines[3];
    const bottomPts = [...hLines[3]].reverse();
    const leftPts = [...vLines[0]].reverse();
    const perimeterPts = [...topPts, ...rightPts, ...bottomPts, ...leftPts];
    const perimeterPoly = perimeterPts
      .map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`)
      .join(' ');

    return { hLines, vLines, perimeterPoly };
  }, [warpMode, mesh]);

  return (
    <div className="flex flex-1 flex-col min-h-0">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          {/* Warp mode toggle */}
          <div className="flex items-center rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => onChangeWarpMode('perspective')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                warpMode === 'perspective'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <Crop className="h-3.5 w-3.5" />
              <span>قص المنظور (4 نقاط)</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeWarpMode('mesh')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                warpMode === 'mesh'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              <span>فرد الثنيات والتشويهات (شبكة)</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onRotate(-90)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>تدوير يسار</span>
          </button>
          <button
            type="button"
            onClick={() => onRotate(90)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCw className="h-3.5 w-3.5" />
            <span>تدوير يمين</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeCorners(DEFAULT_CORNERS);
              onChangeMesh(buildMeshFromCorners(DEFAULT_CORNERS));
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>تحديد كامل الصورة</span>
          </button>
          <button
            type="button"
            onClick={onRunAiDetect}
            disabled={aiBusy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300"
          >
            {aiBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{aiBusy ? 'جاري التحليل...' : 'كشف الحواف والانحناء بالذكاء الاصطناعي'}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onApplyCrop}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          <Check className="h-4 w-4" />
          <span>{warpMode === 'mesh' ? 'تطبيق فرد الثنيات والقص' : 'تطبيق القص وتقويم المنظور'}</span>
        </button>
      </div>

      {/* Mesh Distortion Presets Bar */}
      {warpMode === 'mesh' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-slate-600 dark:text-slate-400">
              قوالب فرد سريعة:
            </span>
            <button
              type="button"
              onClick={() => onChangeMesh(applyMeshPreset(corners, 'flat'))}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              تسطيح من الزوايا
            </button>
            <button
              type="button"
              onClick={() => onChangeMesh(applyMeshPreset(corners, 'book_spine'))}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              انحناء صفحة كتاب
            </button>
            <button
              type="button"
              onClick={() => onChangeMesh(applyMeshPreset(corners, 'center_wave'))}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              تموّج / ثنية وسطى
            </button>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            اسحب نقاط الشبكة الداخلية أو الحواف لتتبع انحناء الورقة وسيتم فردها تلقائياً
          </span>
        </div>
      )}

      {/* Interactive Crop & Mesh Canvas */}
      <div
        ref={containerRef}
        className="relative flex flex-1 min-h-0 items-center justify-center overflow-hidden bg-slate-900/95 p-6 select-none"
      >
        <div
          className="relative inline-block max-h-full max-w-full"
          style={{ aspectRatio: `${rotatedSize.w} / ${rotatedSize.h}` }}
        >
          <canvas
            ref={previewCanvasRef}
            className="block max-h-[62vh] max-w-full h-auto w-auto rounded shadow-lg"
          />

          {/* SVG Overlay */}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            <defs>
              <mask id="crop-hole-mask">
                <rect x="0" y="0" width="100" height="100" fill="white" />
                <polygon
                  points={warpMode === 'mesh' && meshCurves ? meshCurves.perimeterPoly : polygonPoints}
                  fill="black"
                />
              </mask>
            </defs>

            <rect
              x="0"
              y="0"
              width="100"
              height="100"
              fill="rgba(15, 23, 42, 0.55)"
              mask="url(#crop-hole-mask)"
            />

            {warpMode === 'perspective' ? (
              <polygon
                points={polygonPoints}
                fill="rgba(37, 99, 235, 0.08)"
                stroke="#3b82f6"
                strokeWidth="0.6"
                vectorEffect="non-scaling-stroke"
              />
            ) : (
              meshCurves && (
                <g>
                  <polygon
                    points={meshCurves.perimeterPoly}
                    fill="rgba(37, 99, 235, 0.06)"
                    stroke="#3b82f6"
                    strokeWidth="0.6"
                    vectorEffect="non-scaling-stroke"
                  />
                  {meshCurves.hLines.map((pts, idx) => (
                    <path
                      key={`h-${idx}`}
                      d={ptsToPath(pts)}
                      fill="none"
                      stroke={idx === 0 || idx === 3 ? '#3b82f6' : 'rgba(96, 165, 250, 0.85)'}
                      strokeWidth={idx === 0 || idx === 3 ? '0.6' : '0.45'}
                      strokeDasharray={idx === 0 || idx === 3 ? undefined : '1.5 1'}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                  {meshCurves.vLines.map((pts, idx) => (
                    <path
                      key={`v-${idx}`}
                      d={ptsToPath(pts)}
                      fill="none"
                      stroke={idx === 0 || idx === 3 ? '#3b82f6' : 'rgba(96, 165, 250, 0.85)'}
                      strokeWidth={idx === 0 || idx === 3 ? '0.6' : '0.45'}
                      strokeDasharray={idx === 0 || idx === 3 ? undefined : '1.5 1'}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </g>
              )
            )}
          </svg>

          {/* Draggable Handles */}
          {warpMode === 'perspective'
            ? HANDLE_KEYS.map((key) => {
                const pt = corners[key];
                const isDragging = activeDrag?.kind === 'corner' && activeDrag.key === key;
                return (
                  <div
                    key={key}
                    role="slider"
                    aria-label={`زاوية ${key}`}
                    aria-valuenow={Math.round(pt.x * 100)}
                    tabIndex={0}
                    onPointerDown={(e) => handlePointerDown({ kind: 'corner', key }, e)}
                    onPointerMove={(e) => handlePointerMove({ kind: 'corner', key }, e)}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    style={{
                      left: `${pt.x * 100}%`,
                      top: `${pt.y * 100}%`,
                    }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 touch-none cursor-grab active:cursor-grabbing flex h-9 w-9 items-center justify-center rounded-full transition-transform ${
                      isDragging ? 'scale-125' : 'hover:scale-110'
                    }`}
                  >
                    <span className="h-4 w-4 rounded-full border-2 border-white bg-blue-600 shadow-md ring-2 ring-blue-600/30" />
                  </div>
                );
              })
            : mesh.map((row, r) =>
                row.map((pt, c) => {
                  const isCorner = (r === 0 || r === 3) && (c === 0 || c === 3);
                  const isDragging =
                    activeDrag?.kind === 'mesh' && activeDrag.r === r && activeDrag.c === c;
                  return (
                    <div
                      key={`${r}-${c}`}
                      role="slider"
                      aria-label={`نقطة شبكة ${r}-${c}`}
                      aria-valuenow={Math.round(pt.x * 100)}
                      tabIndex={0}
                      onPointerDown={(e) => handlePointerDown({ kind: 'mesh', r, c }, e)}
                      onPointerMove={(e) => handlePointerMove({ kind: 'mesh', r, c }, e)}
                      onPointerUp={handlePointerUp}
                      onPointerCancel={handlePointerUp}
                      style={{
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`,
                      }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 touch-none cursor-grab active:cursor-grabbing flex h-8 w-8 items-center justify-center rounded-full transition-transform ${
                        isDragging ? 'scale-125' : 'hover:scale-110'
                      }`}
                    >
                      <span
                        className={
                          isCorner
                            ? 'h-4 w-4 rounded-full border-2 border-white bg-blue-600 shadow-md ring-2 ring-blue-600/30'
                            : 'h-3 w-3 rounded-full border-2 border-blue-600 bg-white shadow-md'
                        }
                      />
                    </div>
                  );
                })
              )}
        </div>

        {/* Precision Magnifier Loupe */}
        {activeDrag && (
          <div className="pointer-events-none absolute top-4 left-4 overflow-hidden rounded-full border-2 border-white bg-slate-950 shadow-xl">
            <canvas ref={loupeCanvasRef} width={112} height={112} className="block" />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-4 w-px bg-blue-400/90" />
              <div className="absolute h-px w-4 bg-blue-400/90" />
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        {warpMode === 'mesh'
          ? 'اسحب النقاط البيضاء والزرقاء لتمتد الشبكة مع انحناء الورقة أو الثنيات، ثم اضغط «تطبيق فرد الثنيات والقص».'
          : 'اسحب النقاط الزرقاء الأربع لمحاذاة حواف الورقة، أو بدّل إلى «فرد الثنيات والتشويهات» للورق المثني والمقوّس.'}
      </div>
    </div>
  );
}
