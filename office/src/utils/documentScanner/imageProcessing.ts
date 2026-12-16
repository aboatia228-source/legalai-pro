import type {
  CornerPoints,
  DewarpMesh,
  FilterPreset,
  FineCropRect,
  PageAdjustments,
  Point2D,
  WarpMode,
} from '../../types/documentScanner';

export const DEFAULT_CORNERS: CornerPoints = {
  topLeft: { x: 0.04, y: 0.04 },
  topRight: { x: 0.96, y: 0.04 },
  bottomRight: { x: 0.96, y: 0.96 },
  bottomLeft: { x: 0.04, y: 0.96 },
};

export const DEFAULT_ADJUSTMENTS: PageAdjustments = {
  brightness: 0,
  contrast: 10,
  sharpness: 35,
  creaseRemoval: 45,
};

export const DEFAULT_TRIM_CROP: FineCropRect = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

export function buildMeshFromCorners(
  corners: CornerPoints,
  edgeMidpoints?: { top: Point2D; right: Point2D; bottom: Point2D; left: Point2D }
): DewarpMesh {
  const { topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl } = corners;
  const rows = 4;
  const cols = 4;
  const mesh: DewarpMesh = [];

  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    const rowPts: Point2D[] = [];
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      // Base bilinear interpolation from corners
      let x =
        (1 - u) * (1 - v) * tl.x +
        u * (1 - v) * tr.x +
        u * v * br.x +
        (1 - u) * v * bl.x;
      let y =
        (1 - u) * (1 - v) * tl.y +
        u * (1 - v) * tr.y +
        u * v * br.y +
        (1 - u) * v * bl.y;

      // Apply quadratic edge curvature from AI-detected midpoints if present
      if (edgeMidpoints) {
        const topLinearX = (tl.x + tr.x) * 0.5;
        const topLinearY = (tl.y + tr.y) * 0.5;
        const botLinearX = (bl.x + br.x) * 0.5;
        const botLinearY = (bl.y + br.y) * 0.5;
        const leftLinearX = (tl.x + bl.x) * 0.5;
        const leftLinearY = (tl.y + bl.y) * 0.5;
        const rightLinearX = (tr.x + br.x) * 0.5;
        const rightLinearY = (tr.y + br.y) * 0.5;

        const wU = 4 * u * (1 - u);
        const wV = 4 * v * (1 - v);

        x +=
          wU * ((1 - v) * (edgeMidpoints.top.x - topLinearX) + v * (edgeMidpoints.bottom.x - botLinearX)) +
          wV * ((1 - u) * (edgeMidpoints.left.x - leftLinearX) + u * (edgeMidpoints.right.x - rightLinearX));
        y +=
          wU * ((1 - v) * (edgeMidpoints.top.y - topLinearY) + v * (edgeMidpoints.bottom.y - botLinearY)) +
          wV * ((1 - u) * (edgeMidpoints.left.y - leftLinearY) + u * (edgeMidpoints.right.y - rightLinearY));
      }

      rowPts.push({
        x: Math.max(0.005, Math.min(0.995, x)),
        y: Math.max(0.005, Math.min(0.995, y)),
      });
    }
    mesh.push(rowPts);
  }
  return mesh;
}

export function applyMeshPreset(
  corners: CornerPoints,
  preset: 'flat' | 'book_spine' | 'center_wave'
): DewarpMesh {
  const mesh = buildMeshFromCorners(corners);
  if (preset === 'flat') return mesh;

  const docHeight = Math.hypot(
    corners.bottomLeft.x - corners.topLeft.x,
    corners.bottomLeft.y - corners.topLeft.y
  );
  const offset = Math.min(0.07, docHeight * 0.065);

  if (preset === 'book_spine') {
    // Classic open-book spine dip along vertical center columns (cols 1 and 2)
    for (let r = 0; r < 4; r++) {
      const sign = r <= 1 ? 1 : -0.7;
      mesh[r][1].y = Math.max(0.01, Math.min(0.99, mesh[r][1].y + offset * sign * 0.85));
      mesh[r][2].y = Math.max(0.01, Math.min(0.99, mesh[r][2].y + offset * sign * 0.85));
    }
  } else if (preset === 'center_wave') {
    // Horizontal crease wave across rows 1 and 2
    mesh[1][1].y = Math.max(0.01, Math.min(0.99, mesh[1][1].y - offset * 0.65));
    mesh[1][2].y = Math.max(0.01, Math.min(0.99, mesh[1][2].y + offset * 0.65));
    mesh[2][1].y = Math.max(0.01, Math.min(0.99, mesh[2][1].y - offset * 0.65));
    mesh[2][2].y = Math.max(0.01, Math.min(0.99, mesh[2][2].y + offset * 0.65));
  }
  return mesh;
}

export function extractCornersFromMesh(mesh: DewarpMesh): CornerPoints {
  return {
    topLeft: mesh[0][0],
    topRight: mesh[0][3],
    bottomRight: mesh[3][3],
    bottomLeft: mesh[3][0],
  };
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('تعذر تحميل الصورة للمعالجة.'));
    img.src = src;
  });
}

export function drawRotatedSourceCanvas(
  img: HTMLImageElement,
  rotationDeg: number,
  maxDimension = 1800
): HTMLCanvasElement {
  const rot = ((rotationDeg % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const rawW = img.naturalWidth || img.width;
  const rawH = img.naturalHeight || img.height;

  const scale = Math.min(1, maxDimension / Math.max(rawW, rawH));
  const scaledW = Math.max(1, Math.round(rawW * scale));
  const scaledH = Math.max(1, Math.round(rawH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = swap ? scaledH : scaledW;
  canvas.height = swap ? scaledW : scaledH;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img, -scaledW / 2, -scaledH / 2, scaledW, scaledH);
  ctx.restore();

  return canvas;
}

/**
 * Solves 8x8 linear system Ax = b via Gaussian elimination with partial pivoting
 * to find projective homography mapping dst points -> src points.
 */
function solveHomography(
  src: Array<{ x: number; y: number }>,
  dst: Array<{ x: number; y: number }>
): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const dx = dst[i].x;
    const dy = dst[i].y;
    const sx = src[i].x;
    const sy = src[i].y;

    A.push([dx, dy, 1, 0, 0, 0, -dx * sx, -dy * sx]);
    b.push(sx);
    A.push([0, 0, 0, dx, dy, 1, -dx * sy, -dy * sy]);
    b.push(sy);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let maxRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        maxRow = row;
      }
    }

    if (maxRow !== col) {
      const tmpRow = A[col];
      A[col] = A[maxRow];
      A[maxRow] = tmpRow;
      const tmpB = b[col];
      b[col] = b[maxRow];
      b[maxRow] = tmpB;
    }

    const pivot = Math.abs(A[col][col]) < 1e-10 ? 1e-10 : A[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / pivot;
      for (let k = col; k < n; k++) {
        A[row][k] -= factor * A[col][k];
      }
      b[row] -= factor * b[col];
    }
  }

  const h = new Array<number>(8).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let j = i + 1; j < n; j++) {
      sum -= A[i][j] * h[j];
    }
    const diag = Math.abs(A[i][i]) < 1e-10 ? 1e-10 : A[i][i];
    h[i] = sum / diag;
  }

  return h;
}

export function warpPerspectiveCanvas(
  sourceCanvas: HTMLCanvasElement,
  corners: CornerPoints,
  maxOutputDimension = 1650
): HTMLCanvasElement {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  const tl = { x: corners.topLeft.x * sw, y: corners.topLeft.y * sh };
  const tr = { x: corners.topRight.x * sw, y: corners.topRight.y * sh };
  const br = { x: corners.bottomRight.x * sw, y: corners.bottomRight.y * sh };
  const bl = { x: corners.bottomLeft.x * sw, y: corners.bottomLeft.y * sh };

  const widthTop = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const widthBottom = Math.hypot(br.x - bl.x, br.y - bl.y);
  const heightLeft = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const heightRight = Math.hypot(br.x - tr.x, br.y - tr.y);

  let dstW = Math.max(120, Math.round(Math.max(widthTop, widthBottom)));
  let dstH = Math.max(120, Math.round(Math.max(heightLeft, heightRight)));

  const scale = Math.min(1, maxOutputDimension / Math.max(dstW, dstH));
  dstW = Math.max(120, Math.round(dstW * scale));
  dstH = Math.max(120, Math.round(dstH * scale));

  const srcCtx = sourceCanvas.getContext('2d');
  if (!srcCtx) return sourceCanvas;
  const srcImg = srcCtx.getImageData(0, 0, sw, sh);
  const srcData = srcImg.data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = dstW;
  outCanvas.height = dstH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return outCanvas;

  const outImg = outCtx.createImageData(dstW, dstH);
  const outData = outImg.data;

  const dstPts = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 },
  ];
  const srcPts = [tl, tr, br, bl];
  const h = solveHomography(srcPts, dstPts);

  const [h0, h1, h2, h3, h4, h5, h6, h7] = h;

  for (let y = 0; y < dstH; y++) {
    const h1y_h2 = h1 * y + h2;
    const h4y_h5 = h4 * y + h5;
    const h7y_1 = h7 * y + 1;

    for (let x = 0; x < dstW; x++) {
      const denom = h6 * x + h7y_1;
      const sx = (h0 * x + h1y_h2) / denom;
      const sy = (h3 * x + h4y_h5) / denom;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(sw - 1, Math.max(0, x0 + 1));
      const y1 = Math.min(sh - 1, Math.max(0, y0 + 1));
      const cx0 = Math.min(sw - 1, Math.max(0, x0));
      const cy0 = Math.min(sh - 1, Math.max(0, y0));

      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const idx00 = (cy0 * sw + cx0) * 4;
      const idx10 = (cy0 * sw + x1) * 4;
      const idx01 = (y1 * sw + cx0) * 4;
      const idx11 = (y1 * sw + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const outIdx = (y * dstW + x) * 4;
      outData[outIdx] =
        srcData[idx00] * w00 +
        srcData[idx10] * w10 +
        srcData[idx01] * w01 +
        srcData[idx11] * w11;
      outData[outIdx + 1] =
        srcData[idx00 + 1] * w00 +
        srcData[idx10 + 1] * w10 +
        srcData[idx01 + 1] * w01 +
        srcData[idx11 + 1] * w11;
      outData[outIdx + 2] =
        srcData[idx00 + 2] * w00 +
        srcData[idx10 + 2] * w10 +
        srcData[idx01 + 2] * w01 +
        srcData[idx11 + 2] * w11;
      outData[outIdx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Evaluates 1D Catmull-Rom cubic spline weights for 4 control nodes along t in [0, 1].
 */
function getCatmullRomWeights4(t: number): [number, number, number, number] {
  const s = Math.max(0, Math.min(1, t)) * 3;
  const seg = Math.min(2, Math.floor(s));
  const u = s - seg;
  const u2 = u * u;
  const u3 = u2 * u;

  // Basis weights on [q0, q1, q2, q3]
  const b0 = 0.5 * (-u + 2 * u2 - u3);
  const b1 = 0.5 * (2 - 5 * u2 + 3 * u3);
  const b2 = 0.5 * (u + 4 * u2 - 3 * u3);
  const b3 = 0.5 * (-u2 + u3);

  const weights: [number, number, number, number] = [0, 0, 0, 0];

  if (seg === 0) {
    // q0 = 2*p0 - p1, q1 = p0, q2 = p1, q3 = p2
    weights[0] += 2 * b0 + b1;
    weights[1] += -b0 + b2;
    weights[2] += b3;
  } else if (seg === 1) {
    // q0 = p0, q1 = p1, q2 = p2, q3 = p3
    weights[0] += b0;
    weights[1] += b1;
    weights[2] += b2;
    weights[3] += b3;
  } else {
    // q0 = p1, q1 = p2, q2 = p3, q3 = 2*p3 - p2
    weights[1] += b0;
    weights[2] += b1 - b3;
    weights[3] += b2 + 2 * b3;
  }

  return weights;
}

/**
 * Flattens curved, folded, or distorted paper via 2D Catmull-Rom Spline surface interpolation
 * over a 4x4 control mesh.
 */
export function warpMeshCanvas(
  sourceCanvas: HTMLCanvasElement,
  mesh: DewarpMesh,
  maxOutputDimension = 1650
): HTMLCanvasElement {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  const polylineLength = (pts: Point2D[]): number => {
    let len = 0;
    for (let i = 1; i < pts.length; i++) {
      len += Math.hypot((pts[i].x - pts[i - 1].x) * sw, (pts[i].y - pts[i - 1].y) * sh);
    }
    return len;
  };

  const topLen = polylineLength(mesh[0]);
  const botLen = polylineLength(mesh[3]);
  const leftLen = polylineLength([mesh[0][0], mesh[1][0], mesh[2][0], mesh[3][0]]);
  const rightLen = polylineLength([mesh[0][3], mesh[1][3], mesh[2][3], mesh[3][3]]);

  let dstW = Math.max(120, Math.round(Math.max(topLen, botLen)));
  let dstH = Math.max(120, Math.round(Math.max(leftLen, rightLen)));

  const scale = Math.min(1, maxOutputDimension / Math.max(dstW, dstH));
  dstW = Math.max(120, Math.round(dstW * scale));
  dstH = Math.max(120, Math.round(dstH * scale));

  const srcCtx = sourceCanvas.getContext('2d');
  if (!srcCtx) return sourceCanvas;
  const srcImg = srcCtx.getImageData(0, 0, sw, sh);
  const srcData = srcImg.data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = dstW;
  outCanvas.height = dstH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return outCanvas;

  const outImg = outCtx.createImageData(dstW, dstH);
  const outData = outImg.data;

  // Precompute horizontal Catmull-Rom weights for every output column
  const colWeights = new Array<[number, number, number, number]>(dstW);
  for (let x = 0; x < dstW; x++) {
    colWeights[x] = getCatmullRomWeights4(dstW > 1 ? x / (dstW - 1) : 0);
  }

  for (let y = 0; y < dstH; y++) {
    const [rv0, rv1, rv2, rv3] = getCatmullRomWeights4(dstH > 1 ? y / (dstH - 1) : 0);

    // Collapse the 4x4 grid vertically for this scanline into 4 row-blended points
    const rowX0 = (rv0 * mesh[0][0].x + rv1 * mesh[1][0].x + rv2 * mesh[2][0].x + rv3 * mesh[3][0].x) * sw;
    const rowX1 = (rv0 * mesh[0][1].x + rv1 * mesh[1][1].x + rv2 * mesh[2][1].x + rv3 * mesh[3][1].x) * sw;
    const rowX2 = (rv0 * mesh[0][2].x + rv1 * mesh[1][2].x + rv2 * mesh[2][2].x + rv3 * mesh[3][2].x) * sw;
    const rowX3 = (rv0 * mesh[0][3].x + rv1 * mesh[1][3].x + rv2 * mesh[2][3].x + rv3 * mesh[3][3].x) * sw;

    const rowY0 = (rv0 * mesh[0][0].y + rv1 * mesh[1][0].y + rv2 * mesh[2][0].y + rv3 * mesh[3][0].y) * sh;
    const rowY1 = (rv0 * mesh[0][1].y + rv1 * mesh[1][1].y + rv2 * mesh[2][1].y + rv3 * mesh[3][1].y) * sh;
    const rowY2 = (rv0 * mesh[0][2].y + rv1 * mesh[1][2].y + rv2 * mesh[2][2].y + rv3 * mesh[3][2].y) * sh;
    const rowY3 = (rv0 * mesh[0][3].y + rv1 * mesh[1][3].y + rv2 * mesh[2][3].y + rv3 * mesh[3][3].y) * sh;

    for (let x = 0; x < dstW; x++) {
      const [cu0, cu1, cu2, cu3] = colWeights[x];
      const sx = cu0 * rowX0 + cu1 * rowX1 + cu2 * rowX2 + cu3 * rowX3;
      const sy = cu0 * rowY0 + cu1 * rowY1 + cu2 * rowY2 + cu3 * rowY3;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(sw - 1, Math.max(0, x0 + 1));
      const y1 = Math.min(sh - 1, Math.max(0, y0 + 1));
      const cx0 = Math.min(sw - 1, Math.max(0, x0));
      const cy0 = Math.min(sh - 1, Math.max(0, y0));

      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const idx00 = (cy0 * sw + cx0) * 4;
      const idx10 = (cy0 * sw + x1) * 4;
      const idx01 = (y1 * sw + cx0) * 4;
      const idx11 = (y1 * sw + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const outIdx = (y * dstW + x) * 4;
      outData[outIdx] =
        srcData[idx00] * w00 +
        srcData[idx10] * w10 +
        srcData[idx01] * w01 +
        srcData[idx11] * w11;
      outData[outIdx + 1] =
        srcData[idx00 + 1] * w00 +
        srcData[idx10 + 1] * w10 +
        srcData[idx01 + 1] * w01 +
        srcData[idx11 + 1] * w11;
      outData[outIdx + 2] =
        srcData[idx00 + 2] * w00 +
        srcData[idx10 + 2] * w10 +
        srcData[idx01 + 2] * w01 +
        srcData[idx11 + 2] * w11;
      outData[outIdx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

export function applyTrimCrop(
  canvas: HTMLCanvasElement,
  trim: FineCropRect
): HTMLCanvasElement {
  if (trim.top <= 0 && trim.right <= 0 && trim.bottom <= 0 && trim.left <= 0) {
    return canvas;
  }
  const w = canvas.width;
  const h = canvas.height;
  const sx = Math.round(Math.min(0.45, Math.max(0, trim.left)) * w);
  const sy = Math.round(Math.min(0.45, Math.max(0, trim.top)) * h);
  const ex = Math.round((1 - Math.min(0.45, Math.max(0, trim.right))) * w);
  const ey = Math.round((1 - Math.min(0.45, Math.max(0, trim.bottom))) * h);
  const cw = Math.max(40, ex - sx);
  const ch = Math.max(40, ey - sy);

  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.drawImage(canvas, sx, sy, cw, ch, 0, 0, cw, ch);
  }
  return out;
}

/**
 * Computes fast separable 2D box blur on luminance channel to estimate smooth local paper brightness.
 */
function computeLocalPaperBackground(luma: Float32Array, w: number, h: number, radius: number): Float32Array {
  const horiz = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(w - 1, radius); x++) {
      sum += luma[rowOff + x];
      count++;
    }
    for (let x = 0; x < w; x++) {
      horiz[rowOff + x] = sum / count;
      const nextRight = x + radius + 1;
      const prevLeft = x - radius;
      if (nextRight < w) {
        sum += luma[rowOff + nextRight];
        count++;
      }
      if (prevLeft >= 0) {
        sum -= luma[rowOff + prevLeft];
        count--;
      }
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(h - 1, radius); y++) {
      sum += horiz[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / count;
      const nextBottom = y + radius + 1;
      const prevTop = y - radius;
      if (nextBottom < h) {
        sum += horiz[nextBottom * w + x];
        count++;
      }
      if (prevTop >= 0) {
        sum -= horiz[prevTop * w + x];
        count--;
      }
    }
  }

  return out;
}

/**
 * Computes O(W*H) separable sliding-window morphological dilation (local max) on luminance
 * followed by a gentle box blur to isolate sharp fold/crease shading without darkening ink strokes.
 */
function computePaperEnvelope(luma: Float32Array, w: number, h: number, radius: number): Float32Array {
  const horizMax = new Float32Array(w * h);
  const vertMax = new Float32Array(w * h);
  const deque = new Int32Array(Math.max(w, h) + 2);

  // Horizontal sliding max
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let head = 0;
    let tail = 0;
    for (let x = 0; x < Math.min(w, radius); x++) {
      const val = luma[rowOff + x];
      while (tail > head && luma[rowOff + deque[tail - 1]] <= val) tail--;
      deque[tail++] = x;
    }
    for (let x = 0; x < w; x++) {
      const addIdx = x + radius;
      if (addIdx < w) {
        const val = luma[rowOff + addIdx];
        while (tail > head && luma[rowOff + deque[tail - 1]] <= val) tail--;
        deque[tail++] = addIdx;
      }
      const minIdx = x - radius;
      while (head < tail && deque[head] < minIdx) head++;
      horizMax[rowOff + x] = luma[rowOff + deque[head]];
    }
  }

  // Vertical sliding max
  for (let x = 0; x < w; x++) {
    let head = 0;
    let tail = 0;
    for (let y = 0; y < Math.min(h, radius); y++) {
      const val = horizMax[y * w + x];
      while (tail > head && horizMax[deque[tail - 1] * w + x] <= val) tail--;
      deque[tail++] = y;
    }
    for (let y = 0; y < h; y++) {
      const addIdx = y + radius;
      if (addIdx < h) {
        const val = horizMax[addIdx * w + x];
        while (tail > head && horizMax[deque[tail - 1] * w + x] <= val) tail--;
        deque[tail++] = addIdx;
      }
      const minIdx = y - radius;
      while (head < tail && deque[head] < minIdx) head++;
      vertMax[y * w + x] = horizMax[deque[head] * w + x];
    }
  }

  return computeLocalPaperBackground(vertMax, w, h, Math.max(4, Math.round(radius * 0.55)));
}

export function applyDocumentEnhancements(
  warpedCanvas: HTMLCanvasElement,
  preset: FilterPreset,
  adjustments: PageAdjustments
): HTMLCanvasElement {
  const w = warpedCanvas.width;
  const h = warpedCanvas.height;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d');
  const srcCtx = warpedCanvas.getContext('2d');
  if (!outCtx || !srcCtx) return warpedCanvas;

  const srcImg = srcCtx.getImageData(0, 0, w, h);
  const src = srcImg.data;
  const dst = new Uint8ClampedArray(src.length);

  const total = w * h;
  const luma = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    luma[i] = 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
  }

  const creaseStrength = Math.max(0, Math.min(1, (adjustments.creaseRemoval ?? 0) / 100));
  const needsIllumination = preset !== 'original' || creaseStrength > 0;
  const bgMap = needsIllumination
    ? computeLocalPaperBackground(luma, w, h, Math.max(16, Math.round(Math.min(w, h) / 18)))
    : null;
  const envelopeMap =
    creaseStrength > 0.05
      ? computePaperEnvelope(luma, w, h, Math.max(8, Math.round(Math.min(w, h) / 70)))
      : null;

  const brightOffset = adjustments.brightness * 1.4;
  const contrastFactor = Math.pow((100 + adjustments.contrast) / 100, 1.35);

  const clampByte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    let r = src[p];
    let g = src[p + 1];
    let b = src[p + 2];

    const effectiveBg = bgMap
      ? envelopeMap
        ? bgMap[i] * (1 - creaseStrength * 0.72) + envelopeMap[i] * (creaseStrength * 0.72)
        : bgMap[i]
      : 255;

    if (preset === 'magic' && bgMap) {
      const bg = Math.max(55, effectiveBg);
      const gain = 250 / bg;
      r = r * gain;
      g = g * gain;
      b = b * gain;

      const lumNorm = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lumNorm > 0.83) {
        const pull = Math.min(1, (lumNorm - 0.83) / 0.14);
        r = r + (255 - r) * pull * 0.88;
        g = g + (255 - g) * pull * 0.88;
        b = b + (255 - b) * pull * 0.88;
      } else {
        r = Math.max(0, r * 0.94);
        g = Math.max(0, g * 0.94);
        b = Math.max(0, b * 0.94);
      }
    } else if (preset === 'bw' && bgMap) {
      const bg = Math.max(45, effectiveBg);
      const ratio = luma[i] / bg;
      const thresh = 0.81 - adjustments.brightness * 0.0022;
      const edge = 0.09;
      let val: number;
      if (ratio <= thresh - edge) {
        val = 12;
      } else if (ratio >= thresh + edge) {
        val = 255;
      } else {
        const t = (ratio - (thresh - edge)) / (2 * edge);
        val = 12 + t * 243;
      }
      r = g = b = val;
    } else if (preset === 'grayscale' && bgMap) {
      const bg = Math.max(55, effectiveBg);
      let gray = (luma[i] / bg) * 244;
      if (gray > 220) {
        gray = 220 + ((gray - 220) / 35) * 35;
      }
      r = g = b = gray;
    } else if (preset === 'original' && envelopeMap && creaseStrength > 0.05) {
      // Gentle fold-shadow lift on original photo
      const targetPaper = Math.max(120, Math.min(248, envelopeMap[i]));
      const lift = 1 + creaseStrength * 0.35 * ((245 - targetPaper) / 245);
      r *= lift;
      g *= lift;
      b *= lift;
    }

    if (preset !== 'bw') {
      r = (r - 128) * contrastFactor + 128 + brightOffset;
      g = (g - 128) * contrastFactor + 128 + brightOffset;
      b = (b - 128) * contrastFactor + 128 + brightOffset;
    }

    dst[p] = clampByte(r);
    dst[p + 1] = clampByte(g);
    dst[p + 2] = clampByte(b);
    dst[p + 3] = 255;
  }

  // Optional crisp unsharp mask for text legibility
  if (adjustments.sharpness > 0 && w > 4 && h > 4) {
    const amount = (adjustments.sharpness / 100) * 0.65;
    const sharpened = new Uint8ClampedArray(dst);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = (y * w + x) * 4;
        const up = ((y - 1) * w + x) * 4;
        const down = ((y + 1) * w + x) * 4;
        const left = (y * w + (x - 1)) * 4;
        const right = (y * w + (x + 1)) * 4;

        for (let c = 0; c < 3; c++) {
          const center = dst[idx + c];
          const blur = (dst[up + c] + dst[down + c] + dst[left + c] + dst[right + c]) * 0.25;
          sharpened[idx + c] = clampByte(center + (center - blur) * amount);
        }
      }
    }
    outCtx.putImageData(new ImageData(sharpened, w, h), 0, 0);
  } else {
    outCtx.putImageData(new ImageData(dst, w, h), 0, 0);
  }

  return outCanvas;
}

export async function processPagePipeline(
  originalDataUrl: string,
  corners: CornerPoints,
  rotation: number,
  filter: FilterPreset,
  adjustments: PageAdjustments,
  maxOutputDimension = 1650,
  options?: {
    warpMode?: WarpMode;
    mesh?: DewarpMesh;
    trimCrop?: FineCropRect;
  }
): Promise<{ processedDataUrl: string; width: number; height: number }> {
  const img = await loadImageElement(originalDataUrl);
  const rotated = drawRotatedSourceCanvas(img, rotation, 1900);
  const warped =
    options?.warpMode === 'mesh' && options.mesh
      ? warpMeshCanvas(rotated, options.mesh, maxOutputDimension)
      : warpPerspectiveCanvas(rotated, corners, maxOutputDimension);
  const trimmed = options?.trimCrop ? applyTrimCrop(warped, options.trimCrop) : warped;
  const enhanced = applyDocumentEnhancements(trimmed, filter, adjustments);
  const processedDataUrl = enhanced.toDataURL('image/jpeg', 0.92);
  return {
    processedDataUrl,
    width: enhanced.width,
    height: enhanced.height,
  };
}

export async function createThumbnail(dataUrl: string, maxWidth = 360): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const scale = Math.min(1, maxWidth / (img.naturalWidth || img.width));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(img, 0, 0, w, h);
  }
  return canvas.toDataURL('image/jpeg', 0.82);
}

export async function imageUrlToDataUrl(url: string, maxDimension = 1800): Promise<string> {
  const img = await loadImageElement(url);
  const canvas = drawRotatedSourceCanvas(img, 0, maxDimension);
  return canvas.toDataURL('image/jpeg', 0.92);
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.split(',')[1] ?? '';
  return Math.round((base64.length * 3) / 4);
}
