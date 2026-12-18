/**
 * Bridges the app's own draft data (CourtDocumentData) to the Word export: the letterhead values,
 * the هامش lines and the starting body HTML.
 *
 * The seed mirrors exactly what the on-screen preview shows, so switching to free formatting starts
 * from the draft he already reviewed, not from a blank page.
 */

import type { CourtDocumentData } from '../lawsuitDraftEngine';
import type { LetterheadValues } from './letterhead';

export const escapeHtml = (value: string): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const cleanPartyPrefix = (name: string): string =>
  String(name || '')
    .replace(/^السيد\s*\/\s*/, '')
    .replace(/^السادة\s*\/\s*/, '')
    .trim();

export function letterheadFromCourtDoc(doc: CourtDocumentData): LetterheadValues {
  return {
    officeTitle: doc.officeTitle,
    lawyerName: doc.lawyerName,
    lawyerTitle: doc.lawyerTitle,
    officeSubtitleAr: doc.officeSubtitleAr,
    officePhone: doc.officePhone,
    lawyerAddress: doc.lawyerAddress,
    officeNameEn: doc.officeNameEn,
    officeSubtitleEn: doc.officeSubtitleEn,
    showEnglishHeader: doc.showEnglishHeader,
    showWatermark: doc.showWatermark,
  };
}

/** The هامش column exactly as the app composes it: document-type label, then the fixed trio. */
export function marginLinesFromCourtDoc(doc: CourtDocumentData): string[] {
  const blocks: string[][] = [
    doc.marginDocTitleLines || [],
    doc.marginResponsibilityLines || [],
    doc.marginAgentLines || [],
    doc.marginLawyerLines || [],
  ];
  const lines: string[] = [];
  blocks.forEach((block, index) => {
    if (!block.length) return;
    if (index > 0) lines.push('');
    lines.push(...block);
  });
  return lines;
}

export function marginTitleFromCourtDoc(doc: CourtDocumentData): string {
  return (doc.marginDocTitleLines || []).join(' ');
}

/** The draft as editable HTML: the same paragraphs the preview renders, each one freely formattable. */
export function buildRichBodySeed(doc: CourtDocumentData): string {
  const parts: string[] = [];

  if (doc.openingLine) parts.push(`<p>${escapeHtml(doc.openingLine)}</p>`);
  if (doc.requestorLine) parts.push(`<p>${escapeHtml(doc.requestorLine)}</p>`);
  if (doc.domicileLine) parts.push(`<p>${escapeHtml(doc.domicileLine)}</p>`);
  if (doc.bailiffLine) parts.push(`<p>${escapeHtml(doc.bailiffLine)}</p>`);

  (doc.defendants || []).forEach((def, index) => {
    const prefix = (doc.defendants || []).length > 1 ? `${index + 1}. ` : '';
    const role = def.role ? ` (${escapeHtml(def.role)})` : '';
    parts.push(
      `<p>${prefix}السيد / ${escapeHtml(cleanPartyPrefix(def.name) || '........................................')}${role}، المقيم: ${escapeHtml(
        def.address || '......................................................'
      )}.</p>`
    );
  });

  if (doc.addressedWith) {
    parts.push(`<p>مخاطباً مع / ${escapeHtml(doc.addressedWith)}</p>`);
  }

  if (doc.subjectHeading) {
    parts.push(`<p style="text-align:center;font-weight:bold;font-size:16pt">${escapeHtml(doc.subjectHeading)}</p>`);
  }
  if (doc.subjectBody) parts.push(`<p>${escapeHtml(doc.subjectBody)}</p>`);

  if (doc.summonsHeading) {
    parts.push(`<p style="text-align:center;font-weight:bold;font-size:16pt">${escapeHtml(doc.summonsHeading)}</p>`);
  }
  if (doc.summonsText) parts.push(`<p>${escapeHtml(doc.summonsText)}</p>`);

  const requests = String(doc.requestsBody || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (requests.length > 0) {
    parts.push(`<ul>${requests.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`);
  }

  if (doc.closingNote) parts.push(`<p style="font-weight:bold">${escapeHtml(doc.closingNote)}</p>`);

  return parts.join('');
}

/**
 * Build the pale watermark PNG the page carries, from the app's own logo, at export time.
 * Browser-only; returns null when a canvas is unavailable, and the page then exports without it.
 */
export async function makeWatermarkPng(logoDataUri: string, opacity = 0.12): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('logo load failed'));
      img.src = logoDataUri;
    });
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, size, size);
    const scale = Math.min(size / image.width, size / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
    // Wash it the way Word does (gain 30% + blacklevel): light greys vanish, so a stock
    // credit line or a white background never shows, and only the drawing stays, pale.
    const frame = ctx.getImageData(0, 0, size, size);
    const pixels = frame.data;
    const black = 105;
    const span = 255 - black;
    for (let i = 0; i < pixels.length; i += 4) {
      const luminance = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
      const ink = Math.max(0, Math.min(1, (luminance - black) / span));
      pixels[i + 3] = Math.round(ink * 255 * Math.min(1, opacity * 2.6));
    }
    ctx.putImageData(frame, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] || '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}
