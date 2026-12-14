/**
 * HTML (what the in-app editor produces) -> WordprocessingML (what a .docx body is made of).
 *
 * The editor is a contentEditable region, so its markup is a small, predictable subset:
 * p / div / br / span[style] / b / i / u / s / font[color] / ul / ol / li / table / h1-h3.
 * This converter reads exactly that subset and maps every visible property onto a Word run or
 * paragraph property, so what he formats on screen is what Word opens.
 *
 * It is deliberately dependency-free and DOM-free: the same code runs in the app and in a plain
 * Node test, which is how the exported file is verified before it ships.
 */

export interface HtmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  text: string;
}

const VOID_TAGS = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'col']);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  laquo: '\u00ab',
  raquo: '\u00bb',
};

function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    if (body.startsWith('#')) {
      const code = parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Parse the editor's HTML into a tree. Tolerant: unknown or broken tags are skipped, not fatal. */
export function parseHtml(html: string): HtmlNode {
  const root: HtmlNode = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack: HtmlNode[] = [root];
  const token = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = token.exec(html)) !== null) {
    const [whole, closeTag, openTag, rawAttrs, selfClose, textChunk] = match;
    if (whole.startsWith('<!--')) continue;

    if (textChunk !== undefined) {
      const parent = stack[stack.length - 1];
      parent.children.push({ tag: '#text', attrs: {}, children: [], text: decodeEntities(textChunk) });
      continue;
    }

    if (closeTag) {
      const name = closeTag.toLowerCase();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tag === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (openTag) {
      const name = openTag.toLowerCase();
      const attrs: Record<string, string> = {};
      const attrPattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
      let attrMatch: RegExpExecArray | null;
      while ((attrMatch = attrPattern.exec(rawAttrs || '')) !== null) {
        attrs[attrMatch[1].toLowerCase()] = decodeEntities(attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '');
      }
      const node: HtmlNode = { tag: name, attrs, children: [], text: '' };
      stack[stack.length - 1].children.push(node);
      if (!VOID_TAGS.has(name) && selfClose !== '/') stack.push(node);
    }
  }
  return root;
}

export function parseStyle(style: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!style) return out;
  for (const part of style.split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

function colourToHex(raw: string | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  if (value === 'transparent' || value === 'inherit' || value === 'initial') return null;
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const body = hex[1];
    if (body.length === 3) return body.split('').map((c) => c + c).join('').toUpperCase();
    return body.toUpperCase();
  }
  const rgb = value.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (rgb) {
    return [rgb[1], rgb[2], rgb[3]]
      .map((n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }
  const named: Record<string, string> = {
    black: '000000',
    white: 'FFFFFF',
    red: 'FF0000',
    green: '008000',
    blue: '0000FF',
    yellow: 'FFFF00',
    gray: '808080',
    grey: '808080',
    orange: 'FFA500',
    purple: '800080',
    navy: '000080',
    maroon: '800000',
    teal: '008080',
    silver: 'C0C0C0',
  };
  return named[value] ?? null;
}

function lengthToPt(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(-?[\d.]+)\s*(px|pt|cm|mm|in|em|rem|%)?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] || 'px').toLowerCase();
  if (unit === 'pt') return n;
  if (unit === 'px') return n * 0.75;
  if (unit === 'cm') return n * 28.3465;
  if (unit === 'mm') return n * 2.83465;
  if (unit === 'in') return n * 72;
  if (unit === 'em' || unit === 'rem') return n * 12;
  return null;
}

const ptToTwips = (pt: number): number => Math.round(pt * 20);

function firstFontFamily(raw: string | undefined): string | null {
  if (!raw) return null;
  const first = raw.split(',')[0].trim().replace(/^["']|["']$/g, '');
  return first || null;
}

interface InlineStyle {
  fontFamily?: string;
  sizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  fill?: string;
  superscript?: boolean;
  subscript?: boolean;
}

function mergeInline(base: InlineStyle, node: HtmlNode): InlineStyle {
  const next: InlineStyle = { ...base };
  const css = parseStyle(node.attrs.style);
  const tag = node.tag;

  if (tag === 'b' || tag === 'strong') next.bold = true;
  if (tag === 'i' || tag === 'em') next.italic = true;
  if (tag === 'u' || tag === 'ins') next.underline = true;
  if (tag === 's' || tag === 'strike' || tag === 'del') next.strike = true;
  if (tag === 'sup') next.superscript = true;
  if (tag === 'sub') next.subscript = true;

  if (node.attrs.color) {
    const hex = colourToHex(node.attrs.color);
    if (hex) next.color = hex;
  }
  if (node.attrs.face) next.fontFamily = node.attrs.face;

  const family = firstFontFamily(css['font-family']);
  if (family) next.fontFamily = family;

  const size = lengthToPt(css['font-size']);
  if (size) next.sizePt = size;

  const weight = css['font-weight'];
  if (weight) next.bold = weight === 'bold' || weight === 'bolder' || parseInt(weight, 10) >= 600;

  if (css['font-style']) next.italic = css['font-style'].includes('italic') || css['font-style'] === 'oblique';

  const decoration = `${css['text-decoration'] || ''} ${css['text-decoration-line'] || ''}`;
  if (decoration.includes('underline')) next.underline = true;
  if (decoration.includes('line-through')) next.strike = true;

  const fg = colourToHex(css.color);
  if (fg) next.color = fg;

  const bg = colourToHex(css['background-color']);
  if (bg) next.fill = bg;

  return next;
}

function runProperties(style: InlineStyle, defaults: { font: string; sizePt: number }): string {
  const parts: string[] = [];
  const font = style.fontFamily || defaults.font;
  parts.push(`<w:rFonts w:ascii="${escapeXml(font)}" w:hAnsi="${escapeXml(font)}" w:cs="${escapeXml(font)}"/>`);
  if (style.bold) parts.push('<w:b/><w:bCs/>');
  if (style.italic) parts.push('<w:i/><w:iCs/>');
  if (style.underline) parts.push('<w:u w:val="single"/>');
  if (style.strike) parts.push('<w:strike/>');
  if (style.color) parts.push(`<w:color w:val="${style.color}"/>`);
  if (style.fill) parts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${style.fill}"/>`);
  if (style.superscript) parts.push('<w:vertAlign w:val="superscript"/>');
  if (style.subscript) parts.push('<w:vertAlign w:val="subscript"/>');
  const sizePt = style.sizePt || defaults.sizePt;
  const halfPoints = Math.max(2, Math.round(sizePt * 2));
  parts.push(`<w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`);
  parts.push('<w:rtl/>');
  return `<w:rPr>${parts.join('')}</w:rPr>`;
}

function textRun(text: string, style: InlineStyle, defaults: { font: string; sizePt: number }): string {
  if (!text) return '';
  const pieces = text.split('\n');
  const runs: string[] = [];
  pieces.forEach((piece, index) => {
    if (index > 0) runs.push(`<w:r>${runProperties(style, defaults)}<w:br/></w:r>`);
    if (piece) {
      runs.push(
        `<w:r>${runProperties(style, defaults)}<w:t xml:space="preserve">${escapeXml(piece)}</w:t></w:r>`
      );
    }
  });
  return runs.join('');
}

function inlineXml(nodes: HtmlNode[], style: InlineStyle, defaults: { font: string; sizePt: number }): string {
  let out = '';
  for (const node of nodes) {
    if (node.tag === '#text') {
      out += textRun(node.text, style, defaults);
      continue;
    }
    if (node.tag === 'br') {
      out += `<w:r>${runProperties(style, defaults)}<w:br/></w:r>`;
      continue;
    }
    if (node.tag === 'img') continue; // images are not part of the pleading body; text only
    if (node.tag === 'p' || node.tag === 'div') {
      out += `<w:r>${runProperties(style, defaults)}<w:br/></w:r>` + inlineXml(node.children, style, defaults);
      continue;
    }
    out += inlineXml(node.children, mergeInline(style, node), defaults);
  }
  return out;
}

interface BlockDefaults {
  font: string;
  sizePt: number;
  align: 'right' | 'center' | 'left' | 'both';
  lineSpacing: number;
  /** Extra inset from the page margins, in points, so the body clears the هامش column. */
  indentLeftPt?: number;
  indentRightPt?: number;
}

// start/end are direction-relative: in an RTL paragraph start = right edge, end = left edge.
const ALIGN_MAP: Record<string, 'start' | 'center' | 'end' | 'both'> = {
  right: 'start',
  center: 'center',
  left: 'end',
  justify: 'both',
  start: 'start',
  end: 'end',
};

function paragraphProperties(
  css: Record<string, string>,
  defaults: BlockDefaults,
  extra: { numId?: number; ilvl?: number } = {}
): string {
  // WordprocessingML requires pPr children in schema order: numPr, bidi, spacing, ind, jc.
  const numPr: string[] = [];
  const indents: string[] = [];
  const align = css['text-align'] ? ALIGN_MAP[css['text-align']] : undefined;
  const jc = `<w:jc w:val="${align || defaults.align}"/>`;

  const lineHeightRaw = css['line-height'];
  let line = Math.round(defaults.lineSpacing * 240);
  if (lineHeightRaw) {
    const numeric = parseFloat(lineHeightRaw);
    if (Number.isFinite(numeric) && !lineHeightRaw.includes('p') && numeric <= 4) line = Math.round(numeric * 240);
    else {
      const pt = lengthToPt(lineHeightRaw);
      if (pt) line = Math.round(pt * 20);
    }
  }
  const spacing = `<w:spacing w:line="${line}" w:lineRule="auto"/>`;

  // These paragraphs are RTL, so a physical left inset is written as right/end: that is the side
  // the هامش column floats over. CSS padding stays symmetric, as the editor drew it.
  const indentRaw = css['padding-left'] || css['padding-inline-start'] || css['margin-left'];
  const cssIndentPt = lengthToPt(indentRaw) || 0;
  const leftPhysical = cssIndentPt;
  const rightPhysical = (defaults.indentLeftPt || 0) + cssIndentPt;
  if (leftPhysical > 0 || rightPhysical > 0) {
    indents.push(
      `<w:ind w:left="${ptToTwips(leftPhysical)}" w:start="${ptToTwips(leftPhysical)}" ` +
        `w:right="${ptToTwips(rightPhysical)}" w:end="${ptToTwips(rightPhysical)}"/>`
    );
  }

  if (extra.numId !== undefined) {
    numPr.push(`<w:numPr><w:ilvl w:val="${extra.ilvl || 0}"/><w:numId w:val="${extra.numId}"/></w:numPr>`);
    const level = extra.ilvl || 0;
    indents.push(`<w:ind w:right="${425 * (level + 1)}" w:hanging="425"/>`);
  }
  return `<w:pPr>${numPr.join('')}<w:bidi/>${spacing}${indents.join('')}${jc}</w:pPr>`;
}

function paragraph(
  nodes: HtmlNode[],
  style: InlineStyle,
  blockCss: Record<string, string>,
  defaults: BlockDefaults,
  extra: { numId?: number; ilvl?: number } = {}
): string {
  const content = inlineXml(nodes, style, defaults);
  return `<w:p>${paragraphProperties(blockCss, defaults, extra)}${content || ''}</w:p>`;
}

function tableXml(node: HtmlNode, defaults: BlockDefaults): string {
  const rows = node.children.filter((child) => child.tag === 'tr');
  if (rows.length === 0) return '';
  const columnCount = Math.max(
    1,
    ...rows.map((row) => row.children.filter((cell) => cell.tag === 'td' || cell.tag === 'th').length)
  );
  const totalWidth = 9180;
  const cellWidth = Math.floor(totalWidth / columnCount);

  const grid = `<w:tblGrid>${Array.from({ length: columnCount }, () => `<w:gridCol w:w="${cellWidth}"/>`).join('')}</w:tblGrid>`;
  const borders =
    '<w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`)
      .join('') +
    '</w:tblBorders>';

  const body = rows
    .map((row) => {
      const cells = row.children.filter((child) => child.tag === 'td' || child.tag === 'th');
      const cellsXml = cells
        .map((cell) => {
          const cellStyle = mergeInline({}, cell);
          const blocks = cell.children.filter((child) => child.tag !== '#text' && child.tag !== 'span');
          const inlineOnly = cell.children.filter((child) => child.tag === '#text' || child.tag === 'span' || cell.tag === 'th');
          const paragraphs: string[] = [];
          for (const block of blocks) {
            if (block.tag === 'p' || block.tag === 'div') {
              paragraphs.push(paragraph(block.children, cellStyle, parseStyle(block.attrs.style), defaults));
            }
          }
          if (paragraphs.length === 0 || inlineOnly.length > 0) {
            const inlineNodes = cell.children.filter((child) => child.tag === '#text' || child.tag === 'span' || child.tag === 'b' || child.tag === 'i' || child.tag === 'u');
            paragraphs.unshift(paragraph(inlineNodes, cellStyle, {}, defaults));
          }
          return `<w:tc><w:tcPr><w:tcW w:w="${cellWidth}" w:type="dxa"/></w:tcPr>${paragraphs.join('')}</w:tc>`;
        })
        .join('');
      return `<w:tr>${cellsXml}</w:tr>`;
    })
    .join('');

  return `<w:tbl><w:tblPr><w:tblW w:w="${totalWidth}" w:type="dxa"/><w:jc w:val="right"/>${borders}<w:tblLayout w:type="fixed"/></w:tblPr>${grid}${body}</w:tbl>`;
}

const HEADING_SIZES: Record<string, number> = { h1: 18, h2: 16, h3: 14, h4: 13 };

function blocksXml(
  nodes: HtmlNode[],
  style: InlineStyle,
  defaults: BlockDefaults,
  listState: { numId?: number; ilvl?: number } = {}
): string {
  let out = '';
  let pendingInline: HtmlNode[] = [];

  const flushInline = () => {
    if (pendingInline.length === 0) return;
    const hasContent = pendingInline.some((n) => (n.tag === '#text' ? n.text.trim().length > 0 : n.tag !== 'br'));
    if (hasContent) out += paragraph(pendingInline, style, {}, defaults, listState);
    pendingInline = [];
  };

  for (const node of nodes) {
    if (node.tag === '#text' || node.tag === 'span' || node.tag === 'b' || node.tag === 'i' || node.tag === 'u' || node.tag === 's' || node.tag === 'strong' || node.tag === 'em' || node.tag === 'br' || node.tag === 'font' || node.tag === 'a') {
      pendingInline.push(node);
      continue;
    }

    flushInline();

    if (node.tag === 'p' || node.tag === 'div' || node.tag === 'blockquote' || node.tag === 'pre') {
      const hasBlocks = node.children.some((child) =>
        ['p', 'div', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'blockquote'].includes(child.tag)
      );
      if (hasBlocks) {
        out += blocksXml(node.children, mergeInline(style, node), defaults, listState);
      } else {
        out += paragraph(node.children, mergeInline(style, node), parseStyle(node.attrs.style), defaults, listState);
      }
      continue;
    }

    if (node.tag === 'ul' || node.tag === 'ol') {
      const numId = node.tag === 'ul' ? 1 : 2;
      const level = Math.min(2, (listState.ilvl || 0) + 1) - 1;
      for (const item of node.children.filter((child) => child.tag === 'li')) {
        const nested = item.children.filter((child) => child.tag === 'ul' || child.tag === 'ol');
        const content = item.children.filter((child) => child.tag !== 'ul' && child.tag !== 'ol');
        out += paragraph(content, mergeInline(style, item), parseStyle(item.attrs.style), defaults, {
          numId,
          ilvl: Math.max(0, level),
        });
        for (const sub of nested) {
          out += blocksXml([sub], style, defaults, { numId: sub.tag === 'ul' ? 1 : 2, ilvl: Math.min(2, level + 1) });
        }
      }
      continue;
    }

    if (node.tag === 'table') {
      out += tableXml(node, defaults);
      out += `<w:p>${paragraphProperties({}, defaults)}</w:p>`;
      continue;
    }

    if (node.tag === 'hr') {
      out += `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="808080"/></w:pBdr></w:pPr></w:p>`;
      continue;
    }

    if (HEADING_SIZES[node.tag]) {
      const headingStyle: InlineStyle = { ...mergeInline(style, node), bold: true, sizePt: HEADING_SIZES[node.tag] };
      const css = parseStyle(node.attrs.style);
      out += paragraph(node.children, headingStyle, { 'text-align': 'center', ...css }, defaults);
      continue;
    }

    out += blocksXml(node.children, mergeInline(style, node), defaults, listState);
  }

  flushInline();
  return out;
}

export interface HtmlToWordOptions {
  font?: string;
  sizePt?: number;
  lineSpacing?: number;
  indentLeftPt?: number;
  indentRightPt?: number;
}

/** Convert editor HTML into the body XML of word/document.xml plus the numbering part it needs. */
export function htmlToWordBody(html: string, options: HtmlToWordOptions = {}): { bodyXml: string; numberingXml: string } {
  const defaults: BlockDefaults = {
    font: options.font || 'Traditional Arabic',
    sizePt: options.sizePt || 13,
    align: 'both',
    lineSpacing: options.lineSpacing || 1.75,
    indentLeftPt: options.indentLeftPt || 0,
    indentRightPt: options.indentRightPt || 0,
  };
  const tree = parseHtml(html || '');
  const bodyXml = blocksXml(tree.children, {}, defaults);
  return { bodyXml: bodyXml || `<w:p>${paragraphProperties({}, defaults)}</w:p>`, numberingXml: NUMBERING_XML };
}

const bulletLevels = [0, 1, 2]
  .map(
    (level) => `<w:lvl w:ilvl="${level}">
      <w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${level === 0 ? '\u2022' : level === 1 ? '\u25e6' : '\u25aa'}"/>
      <w:lvlJc w:val="right"/><w:pPr><w:ind w:right="${(level + 1) * 425}" w:hanging="425"/></w:pPr>
      <w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/></w:rPr>
    </w:lvl>`
  )
  .join('');

const decimalLevels = [0, 1, 2]
  .map(
    (level) => `<w:lvl w:ilvl="${level}">
      <w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%${level + 1}."/>
      <w:lvlJc w:val="right"/><w:pPr><w:ind w:right="${(level + 1) * 425}" w:hanging="425"/></w:pPr>
      <w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/></w:rPr>
    </w:lvl>`
  )
  .join('');

const NUMBERING_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${bulletLevels}</w:abstractNum>
  <w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${decimalLevels}</w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;
