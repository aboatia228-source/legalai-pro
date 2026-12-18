/**
 * Export the pleading he formatted in the app as a real .docx: his formatting on top of the
 * letterhead, opened by Word with the same fonts, sizes, colours, alignment, lists and tables.
 *
 * No npm package and no network: the ZIP and the OOXML are written here, so the export works on a
 * machine that has never been online.
 */

import { zipStore } from './zip';
import type { ZipEntry } from './zip';
import { htmlToWordBody } from './html';
import { buildFirstPageHeader, buildDefaultHeader, MARGIN_TRIO } from './letterhead';
import type { LetterheadValues } from './letterhead';
import { DEFAULT_DESIGN } from './design';
import type { PleadingDesign } from './design';

export interface PleadingDocxInput {
  /** The body, exactly as the in-app editor holds it (contentEditable HTML). */
  bodyHtml: string;
  letterhead: LetterheadValues;
  /** The document-type label at the top of the هامش, e.g. «إنذار بوقف التعامل ونقل والتصرف». */
  marginTitle: string;
  /** The fixed trio under it; when omitted it is built from the client's gender. */
  marginLines?: string[];
  clientGender?: 'male' | 'female';
  lawyerWord?: string;
  pageSize?: 'letter' | 'a4';
  fontFamily?: string;
  fontSizePt?: number;
  lineSpacing?: number;
  /** التصميم المحفوظ في البرنامج: مقاس الورق والهوامش والهامش والعلامة المائية والمتن */
  design?: PleadingDesign;
  /** PNG bytes for the office logo and the pale watermark. */
  logoPng?: Uint8Array | null;
  watermarkPng?: Uint8Array | null;
  title?: string;
  author?: string;
}

const PAGE_SIZES = {
  letter: { w: 12240, h: 15840 },
  a4: { w: 11906, h: 16838 },
} as const;

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

function relsXml(entries: Array<{ id: string; type: string; target: string }>): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    entries
      .map(
        (e) =>
          `<Relationship Id="${e.id}" Type="http://schemas.openxmlformats.org/${e.type}" Target="${e.target}"/>`
      )
      .join('') +
    `</Relationships>`
  );
}

const STYLES_XML = (font: string, sizeHalfPt: number) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
  `<w:docDefaults><w:rPrDefault><w:rPr>` +
  `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}" w:eastAsia="${font}"/>` +
  `<w:sz w:val="${sizeHalfPt}"/><w:szCs w:val="${sizeHalfPt}"/><w:rtl/>` +
  `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>` +
  `<w:spacing w:after="60" w:line="420" w:lineRule="auto"/><w:jc w:val="both"/>` +
  `</w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style>` +
  `</w:styles>`;

function coreXml(title: string, author: string): string {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ` +
    `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${escapeXmlAttr(title)}</dc:title><dc:creator>${escapeXmlAttr(author)}</dc:creator>` +
    `<cp:lastModifiedBy>${escapeXmlAttr(author)}</cp:lastModifiedBy>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
    `</cp:coreProperties>`
  );
}

function escapeXmlAttr(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const APP_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ` +
  `xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">` +
  `<Application>LegalAI Pro</Application></Properties>`;

export function buildPleadingDocx(input: PleadingDocxInput): Uint8Array {
  const design = input.design || DEFAULT_DESIGN;
  const pageSize = input.pageSize || design.pageSize;
  const page = PAGE_SIZES[pageSize] || PAGE_SIZES.a4;
  const font = input.fontFamily || design.body.fontFamily;
  const sizePt = input.fontSizePt || design.body.fontSizePt;
  const sizeHalfPt = Math.round(sizePt * 2);
  const lineSpacing = input.lineSpacing || design.body.lineSpacing;

  // The هامش column floats over the page, so the body is inset past it on whichever side it sits.
  const boxOnLeft = design.marginBox.show && design.marginBox.side === 'left';
  const boxWidth = design.marginBox.widthPt || 68;
  const bodyIndentLeftPt = boxOnLeft ? Math.max(0, 33 + boxWidth + 12 - design.marginLeftPt) : 0;

  const { bodyXml, numberingXml } = htmlToWordBody(input.bodyHtml, {
    font,
    sizePt,
    lineSpacing,
    indentLeftPt: bodyIndentLeftPt,
  });

  const gender = input.clientGender || 'male';
  const marginLines = input.marginLines && input.marginLines.length > 0
    ? input.marginLines
    : [input.marginTitle || '', '', ...MARGIN_TRIO(gender, input.lawyerWord || 'المحامى')];

  const hasLogo = Boolean(input.logoPng && input.logoPng.length > 0);
  const hasWatermark = Boolean(input.watermarkPng && input.watermarkPng.length > 0) && design.watermark.show;

  const headerRels: Array<{ id: string; type: string; target: string }> = [];
  if (hasLogo) {
    headerRels.push({
      id: 'rIdLogo',
      type: 'officeDocument/2006/relationships/image',
      target: 'media/logo.png',
    });
  }
  if (hasWatermark) {
    headerRels.push({
      id: 'rIdWatermark',
      type: 'officeDocument/2006/relationships/image',
      target: 'media/watermark.png',
    });
  }
  const headerRelsXml = relsXml(headerRels);

  const headerImages = {
    logoRelId: hasLogo ? 'rIdLogo' : '',
    watermarkRelId: hasWatermark ? 'rIdWatermark' : '',
  };

  const firstHeader = buildFirstPageHeader(input.letterhead, headerImages, marginLines, design);
  const defaultHeader = buildDefaultHeader(input.letterhead, headerImages, design);

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<w:body>` +
    bodyXml +
    `<w:sectPr>` +
    `<w:headerReference w:type="first" r:id="rIdHdrFirst"/>` +
    `<w:headerReference w:type="default" r:id="rIdHdrDefault"/>` +
    `<w:pgSz w:w="${page.w}" w:h="${page.h}"/>` +
    `<w:pgMar w:top="${Math.round(design.marginTopPt * 20)}" w:right="${Math.round(design.marginRightPt * 20)}" ` +
    `w:bottom="${Math.round(design.marginBottomPt * 20)}" w:left="${Math.round(design.marginLeftPt * 20)}" ` +
    `w:header="600" w:footer="400" w:gutter="0"/>` +
    (design.pageBorder
      ? `<w:pgBorders w:offsetFrom="page">` +
        ['top', 'left', 'bottom', 'right']
          .map(
            (side) =>
              `<w:${side} w:val="${design.borderStyle || 'thinThickMediumGap'}" w:sz="24" w:space="${Math.round(
                design.borderSpacePt || 24
              )}" w:color="auto"/>`
          )
          .join('') +
        `</w:pgBorders>`
      : '') +
    `<w:titlePg/>` +
    `</w:sectPr>` +
    `</w:body></w:document>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Default Extension="png" ContentType="image/png"/>` +
    `<Default Extension="jpeg" ContentType="image/jpeg"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
    `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
    `<Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
    `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
    `</Types>`;

  const rootRels = relsXml([
    { id: 'rId1', type: 'officeDocument/2006/relationships/officeDocument', target: 'word/document.xml' },
    { id: 'rId2', type: 'package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' },
    { id: 'rId3', type: 'officeDocument/2006/relationships/extended-properties', target: 'docProps/app.xml' },
  ]);

  const documentRels = relsXml([
    { id: 'rId1', type: 'officeDocument/2006/relationships/styles', target: 'styles.xml' },
    { id: 'rId2', type: 'officeDocument/2006/relationships/numbering', target: 'numbering.xml' },
    { id: 'rIdHdrFirst', type: 'officeDocument/2006/relationships/header', target: 'header1.xml' },
    { id: 'rIdHdrDefault', type: 'officeDocument/2006/relationships/header', target: 'header2.xml' },
  ]);

  const entries: ZipEntry[] = [
    { path: '[Content_Types].xml', data: utf8(contentTypes) },
    { path: '_rels/.rels', data: utf8(rootRels) },
    { path: 'word/document.xml', data: utf8(documentXml) },
    { path: 'word/styles.xml', data: utf8(STYLES_XML(font, sizeHalfPt)) },
    { path: 'word/numbering.xml', data: utf8(numberingXml) },
    { path: 'word/header1.xml', data: utf8(firstHeader) },
    { path: 'word/header2.xml', data: utf8(defaultHeader) },
    { path: 'word/_rels/document.xml.rels', data: utf8(documentRels) },
    { path: 'docProps/core.xml', data: utf8(coreXml(input.title || 'صحيفة قضائية', input.author || 'LegalAI Pro')) },
    { path: 'docProps/app.xml', data: utf8(APP_XML) },
  ];

  if (headerRels.length > 0) {
    const relsPart = utf8(headerRelsXml);
    entries.push({ path: 'word/_rels/header1.xml.rels', data: relsPart });
    entries.push({ path: 'word/_rels/header2.xml.rels', data: utf8(headerRelsXml) });
  }
  if (hasLogo && input.logoPng) entries.push({ path: 'word/media/logo.png', data: input.logoPng });
  if (hasWatermark && input.watermarkPng) entries.push({ path: 'word/media/watermark.png', data: input.watermarkPng });

  return zipStore(entries);
}

/** Decode a data: URL (how the app stores its logo) into bytes. */
export function dataUriToBytes(dataUri: string | undefined | null): Uint8Array | null {
  if (!dataUri) return null;
  const comma = dataUri.indexOf(',');
  if (comma < 0) return null;
  const meta = dataUri.slice(0, comma);
  const payload = dataUri.slice(comma + 1);
  if (!meta.includes('base64')) return null;
  const binary = typeof atob === 'function' ? atob(payload) : '';
  if (!binary) return null;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Trigger the browser/Electron download of the built package. */
export function saveDocx(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName.endsWith('.docx') ? fileName : `${fileName}.docx`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
