/**
 * The pleading page's furniture: letterhead block, rule, watermark and the هامش column.
 *
 * Geometry is the one measured from his own form and verified against it: Letter 612x792 pt,
 * page border 24 pt in, three-column header (Arabic right / logo centre / English left) closed by a
 * thin rule, the هامش box at x 31-100 pt and y 172-647 pt, the pale scales watermark centred.
 *
 * Every value here comes from the letterhead preferences the app already stores under
 * pro_court_letterhead_prefs, so nothing is baked into the file.
 */

import { DEFAULT_DESIGN, PAPER_POINTS } from './design';
import type { PleadingDesign } from './design';

export interface LetterheadValues {
  officeTitle: string;
  lawyerName: string;
  lawyerTitle: string;
  officeSubtitleAr: string;
  officePhone: string;
  lawyerAddress: string;
  officeNameEn: string;
  officeSubtitleEn: string;
  showEnglishHeader: boolean;
  showWatermark: boolean;
}

export interface HeaderImageRels {
  logoRelId: string;
  watermarkRelId: string;
}

export const escapeXmlText = (value: string): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const FULL_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:v="urn:schemas-microsoft-com:vml" ' +
  'xmlns:o="urn:schemas-microsoft-com:office:office" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const PAGE_WIDTH_PT = 612;
const PAGE_HEIGHT_PT = 792;

function arParagraph(text: string, sizePt: number, opts: { bold?: boolean; align?: string } = {}): string {
  if (!text) return '';
  const sz = Math.round(sizePt * 2);
  return (
    `<w:p><w:pPr><w:bidi/><w:jc w:val="${opts.align || 'right'}"/>` +
    `<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${opts.bold ? '<w:b/><w:bCs/>' : ''}` +
    `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/><w:rtl/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r></w:p>`
  );
}

function enParagraph(text: string, sizePt: number, opts: { bold?: boolean } = {}): string {
  if (!text) return '';
  const sz = Math.round(sizePt * 2);
  return (
    `<w:p><w:pPr><w:jc w:val="left"/>` +
    `<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>` +
    `${opts.bold ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXmlText(text)}</w:t></w:r></w:p>`
  );
}

function logoOnlyHeader(rels: HeaderImageRels, design: PleadingDesign): string {
  // His blank form: a header box closed by the blue rule, the logo centred in it, no office text.
  const side = (val: string, sz: number, color: string) =>
    `<w:${val} w:val="single" w:sz="${sz}" w:space="0" w:color="${color}"/>`;
  const rule = design.letterhead.showRule
    ? side('bottom', 8, design.letterhead.ruleColor || '4472C4')
    : side('bottom', 4, '000000');
  const size = Math.round((design.letterhead.logoWidthPt || 62) * 12700);
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="9180" w:type="dxa"/><w:jc w:val="center"/>` +
    `<w:tblBorders>${side('top', 4, '000000')}${side('left', 4, '000000')}${rule}${side(
      'right',
      4,
      '000000'
    )}<w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/></w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="9180"/></w:tblGrid>` +
    `<w:tr><w:trPr><w:trHeight w:val="1120" w:hRule="atLeast"/></w:trPr>` +
    `<w:tc><w:tcPr><w:tcW w:w="9180" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>` +
    `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/></w:pPr>` +
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<wp:extent cx="${size}" cy="${size}"/><wp:docPr id="1" name="شعار المكتب"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="1" name="logo"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rels.logoRelId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${size}" cy="${size}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:tc></w:tr></w:tbl>`
  );
}

function letterheadTable(values: LetterheadValues, rels: HeaderImageRels, design: PleadingDesign): string {
  if (!design.letterhead.showText) return logoOnlyHeader(rels, design);
  const arabicBlock =
    arParagraph(`${values.officeTitle || ''} ${values.lawyerName || ''}`.trim(), 10, { bold: true }) +
    arParagraph(values.lawyerTitle || '', 8) +
    arParagraph(values.officeSubtitleAr || '', 7) +
    arParagraph(values.officePhone ? `ت: \u202A${values.officePhone}\u202C` : '', 9, { bold: true });

  const englishBlock = values.showEnglishHeader && design.letterhead.showEnglish
    ? enParagraph(values.officeNameEn || '', 9, { bold: true }) +
      enParagraph(values.officeSubtitleEn || '', 7) +
      enParagraph(values.officePhone ? `Tel: ${values.officePhone}` : '', 8, { bold: true })
    : '';

  const logoCell = `<w:tc><w:tcPr><w:tcW w:w="1800" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>` +
    `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0"/></w:pPr>` +
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<wp:extent cx="${Math.round((design.letterhead.logoWidthPt || 85) * 12700)}" cy="${Math.round(
      (design.letterhead.logoWidthPt || 85) * 12700
    )}"/><wp:docPr id="1" name="شعار المكتب"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="1" name="logo"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rels.logoRelId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(
      (design.letterhead.logoWidthPt || 85) * 12700
    )}" cy="${Math.round((design.letterhead.logoWidthPt || 85) * 12700)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:tc>`;

  return (
    `<w:tbl><w:tblPr><w:tblW w:w="9180" w:type="dxa"/><w:jc w:val="center"/>` +
    `<w:tblBorders>` +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((side) => `<w:${side} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`)
      .join('') +
    `</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="4140"/><w:gridCol w:w="1800"/><w:gridCol w:w="3240"/></w:tblGrid>` +
    `<w:tr><w:trPr><w:trHeight w:val="1430" w:hRule="exact"/></w:trPr>` +
    `<w:tc><w:tcPr><w:tcW w:w="4140" w:type="dxa"/></w:tcPr>${arabicBlock}</w:tc>` +
    logoCell +
    `<w:tc><w:tcPr><w:tcW w:w="3240" w:type="dxa"/></w:tcPr>${englishBlock || '<w:p/>'}</w:tc>` +
    `</w:tr></w:tbl>`
  );
}

function headerRule(design: PleadingDesign): string {
  if (!design.letterhead.showRule) {
    return `<w:p><w:pPr><w:spacing w:before="60" w:after="60" w:line="240" w:lineRule="auto"/></w:pPr></w:p>`;
  }
  return (
    `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="${design.letterhead.ruleColor || '000000'}"/></w:pBdr>` +
    `<w:spacing w:before="60" w:after="60" w:line="240" w:lineRule="auto"/></w:pPr></w:p>`
  );
}

function watermarkShape(rels: HeaderImageRels, design: PleadingDesign): string {
  if (!rels.watermarkRelId || !design.watermark.show) return '';
  const size = design.watermark.sizePt || 470;
  const page = PAPER_POINTS[design.pageSize] || PAPER_POINTS.a4;
  const left = (page.w - size) / 2;
  const top = (page.h - size) / 2;
  return (
    `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="exact"/>` +
    `<w:rPr><w:sz w:val="2"/></w:rPr></w:pPr><w:r><w:pict>` +
    `<v:shape id="LetterWatermark" o:spid="_x0000_s2049" ` +
    `style="position:absolute;left:${left.toFixed(0)}pt;top:${top.toFixed(0)}pt;width:${size}pt;height:${size}pt;` +
    `z-index:-2;mso-position-horizontal-relative:page;mso-position-vertical-relative:page" stroked="f">` +
    `<v:imagedata r:id="${rels.watermarkRelId}" o:title="" gain="${Math.max(
      1,
      Math.round((design.watermark.opacity || 0.3) * 65536)
    ).toString(16)}f" blacklevel="22938f"/></v:shape>` +
    `</w:pict></w:r></w:p>`
  );
}

function marginFrame(design: PleadingDesign): string {
  if (!design.marginBox.show) return '';
  const width = design.marginBox.widthPt || 68;
  const page = PAPER_POINTS[design.pageSize] || PAPER_POINTS.a4;
  const left = design.marginBox.side === 'left' ? 33 : page.w - 33 - width;
  const stroke = design.marginBox.border ? 'strokecolor="#4472c4" strokeweight="1pt"' : 'stroked="f"';
  return (
    `<w:p><w:r><w:pict>` +
    `<v:roundrect id="MarginColumn" o:spid="_x0000_s2050" ` +
    `style="position:absolute;margin-left:${left.toFixed(0)}pt;margin-top:${(design.marginBox.topPt || 172).toFixed(0)}pt;` +
    `width:${width.toFixed(0)}pt;height:${(design.marginBox.heightPt || 475).toFixed(0)}pt;` +
    `z-index:-1;mso-position-horizontal-relative:page;mso-position-vertical-relative:page" ` +
    `arcsize="10923f" ${stroke} fillcolor="white"/>` +
    `</w:pict></w:r></w:p>`
  );
}

function marginTable(lines: string[], design: PleadingDesign): string {
  if (!design.marginBox.show) return '';
  const width = design.marginBox.widthPt || 68;
  const page = PAPER_POINTS[design.pageSize] || PAPER_POINTS.a4;
  const leftPt = design.marginBox.side === 'left' ? 33 : page.w - 33 - width;
  const leftTwips = Math.round(leftPt * 20);
  const topTwips = Math.round((design.marginBox.topPt || 172) * 20 + 100);
  const widthTwips = Math.round(width * 20);
  const paragraphs = lines
    .map((line) => {
      if (!line) {
        return `<w:p><w:pPr><w:bidi/><w:jc w:val="center"/><w:spacing w:before="0" w:after="40"/></w:pPr></w:p>`;
      }
      return (
        `<w:p><w:pPr><w:bidi/><w:jc w:val="center"/><w:spacing w:before="0" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:b/><w:bCs/>` +
        `<w:sz w:val="15"/><w:szCs w:val="15"/><w:rtl/></w:rPr>` +
        `<w:t xml:space="preserve">${escapeXmlText(line)}</w:t></w:r></w:p>`
      );
    })
    .join('');

  return (
    `<w:tbl><w:tblPr>` +
    `<w:tblpPr w:leftFromText="0" w:rightFromText="0" w:topFromText="0" w:bottomFromText="0" ` +
    `w:vertAnchor="page" w:horzAnchor="page" w:tblpX="${leftTwips}" w:tblpY="${topTwips}"/>` +
    `<w:tblOverlap w:val="never"/><w:tblW w:w="${widthTwips}" w:type="dxa"/><w:tblLayout w:type="fixed"/>` +
    `<w:tblBorders>` +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((side) => `<w:${side} w:val="none" w:sz="0" w:space="0" w:color="auto"/>`)
      .join('') +
    `</w:tblBorders><w:tblCellMar><w:left w:w="20" w:type="dxa"/><w:right w:w="20" w:type="dxa"/></w:tblCellMar>` +
    `</w:tblPr><w:tblGrid><w:gridCol w:w="${widthTwips}"/></w:tblGrid>` +
    `<w:tr><w:tc><w:tcPr><w:tcW w:w="${widthTwips}" w:type="dxa"/></w:tcPr>${paragraphs}</w:tc></w:tr></w:tbl>`
  );
}

/** First page: letterhead, rule, watermark, and the هامش column with its label and fixed trio. */
export function buildFirstPageHeader(
  values: LetterheadValues,
  rels: HeaderImageRels,
  marginLines: string[],
  design: PleadingDesign = DEFAULT_DESIGN
): string {
  const watermark = values.showWatermark ? watermarkShape(rels, design) : '';
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:hdr ${FULL_NS}>` +
    letterheadTable(values, rels, design) +
    headerRule(design) +
    marginFrame(design) +
    marginTable(marginLines, design) +
    watermark +
    `</w:hdr>`
  );
}

/** Every later page: the same letterhead and watermark, no هامش column (his form is one page). */
export function buildDefaultHeader(
  values: LetterheadValues,
  rels: HeaderImageRels,
  design: PleadingDesign = DEFAULT_DESIGN
): string {
  const watermark = values.showWatermark ? watermarkShape(rels, design) : '';
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:hdr ${FULL_NS}>` +
    letterheadTable(values, rels, design) +
    headerRule(design) +
    watermark +
    `</w:hdr>`
  );
}

export const MARGIN_TRIO = (gender: 'male' | 'female', lawyerWord = 'المحامى'): string[] => {
  const male = gender === 'male';
  return [
    `كطلب ${male ? 'الطالب' : 'الطالبة'}`,
    'وتحت',
    male ? 'مسؤوليته' : 'مسؤليتها',
    '',
    `وكيل ${male ? 'الطالب' : 'الطالبة'}`,
    '',
    lawyerWord,
  ];
};

export { W_NS, FULL_NS };
