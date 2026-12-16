import { jsPDF } from 'jspdf';
import type { PdfExportOptions, ScannedPage } from '../../types/documentScanner';
import { loadImageElement } from './imageProcessing';

const MARGIN_MM: Record<PdfExportOptions['margin'], number> = {
  none: 0,
  small: 6,
  normal: 14,
};

const QUALITY_JPEG: Record<PdfExportOptions['quality'], number> = {
  high: 0.95,
  balanced: 0.84,
  compact: 0.68,
};

async function reencodeForPdf(dataUrl: string, jpegQuality: number, scaleMax?: number): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const img = await loadImageElement(dataUrl);
  const rawW = img.naturalWidth || img.width;
  const rawH = img.naturalHeight || img.height;
  const scale = scaleMax ? Math.min(1, scaleMax / Math.max(rawW, rawH)) : 1;
  const w = Math.max(1, Math.round(rawW * scale));
  const h = Math.max(1, Math.round(rawH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
  }
  return {
    dataUrl: canvas.toDataURL('image/jpeg', jpegQuality),
    width: w,
    height: h,
  };
}

export async function generateHighQualityPdf(
  pages: ScannedPage[],
  options: PdfExportOptions
): Promise<{ blob: Blob; sizeBytes: number; filename: string }> {
  if (pages.length === 0) {
    throw new Error('لا توجد صفحات لتصديرها إلى ملف PDF.');
  }

  const ordered = [...pages].sort((a, b) => a.order - b.order);
  const jpegQuality = QUALITY_JPEG[options.quality];
  const maxDim = options.quality === 'compact' ? 1250 : options.quality === 'balanced' ? 1550 : undefined;
  const margin = MARGIN_MM[options.margin];

  let pdf: jsPDF | null = null;

  for (let i = 0; i < ordered.length; i++) {
    const page = ordered[i];
    const encoded = await reencodeForPdf(page.processedDataUrl, jpegQuality, maxDim);
    const isLandscape = encoded.width > encoded.height;
    const orientation: 'portrait' | 'landscape' = isLandscape ? 'landscape' : 'portrait';

    if (options.pageSize === 'fit') {
      // Convert pixels to mm at ~150 DPI
      const mmW = Math.max(50, (encoded.width / 150) * 25.4) + margin * 2;
      const mmH = Math.max(50, (encoded.height / 150) * 25.4) + margin * 2;
      if (!pdf) {
        pdf = new jsPDF({
          orientation: mmW > mmH ? 'landscape' : 'portrait',
          unit: 'mm',
          format: [mmW, mmH],
          compress: true,
        });
      } else {
        pdf.addPage([mmW, mmH], mmW > mmH ? 'landscape' : 'portrait');
      }
      pdf.addImage(
        encoded.dataUrl,
        'JPEG',
        margin,
        margin,
        mmW - margin * 2,
        mmH - margin * 2,
        undefined,
        options.quality === 'high' ? 'NONE' : 'FAST'
      );
    } else {
      const format = options.pageSize === 'letter' ? 'letter' : 'a4';
      if (!pdf) {
        pdf = new jsPDF({
          orientation,
          unit: 'mm',
          format,
          compress: true,
        });
      } else {
        pdf.addPage(format, orientation);
      }

      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2;

      const imgRatio = encoded.width / encoded.height;
      const boxRatio = availW / availH;

      let drawW = availW;
      let drawH = availH;
      if (imgRatio > boxRatio) {
        drawH = availW / imgRatio;
      } else {
        drawW = availH * imgRatio;
      }

      const offsetX = margin + (availW - drawW) / 2;
      const offsetY = margin + (availH - drawH) / 2;

      pdf.addImage(
        encoded.dataUrl,
        'JPEG',
        offsetX,
        offsetY,
        drawW,
        drawH,
        undefined,
        options.quality === 'high' ? 'NONE' : 'FAST'
      );
    }
  }

  if (!pdf) {
    throw new Error('تعذر إنشاء ملف PDF.');
  }

  const cleanName = (options.filename || 'document').replace(/[\\/:*?"<>|]+/g, '-').trim();
  const finalName = cleanName.toLowerCase().endsWith('.pdf') ? cleanName : `${cleanName}.pdf`;
  const blob = pdf.output('blob');

  return {
    blob,
    sizeBytes: blob.size,
    filename: finalName,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
