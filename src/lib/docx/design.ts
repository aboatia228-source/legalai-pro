/**
 * The pleading design: everything about the page that is not the words.
 *
 * It is stored once, in the app, under the drafting engine's own preferences key, and every
 * pleading comes out with it — on screen, in the printed PDF and in the exported .docx.
 */

export type PaperSize = 'a4' | 'letter';

export interface PleadingDesign {
  pageSize: PaperSize;
  /** Page margins in points, measured from the paper edge. */
  marginTopPt: number;
  marginRightPt: number;
  marginBottomPt: number;
  marginLeftPt: number;
  /** The double frame around the page, as on his form. */
  pageBorder: boolean;
  /** Word's own border style for that frame: his form uses thinThickMediumGap at 24 pt. */
  borderStyle: string;
  borderSpacePt: number;

  /** The هامش column on the left of the page. */
  marginBox: {
    show: boolean;
    /** Which side of the page the box sits on. His blank form had it right; he chose left, as the original studio page had it. */
    side: 'right' | 'left';
    widthPt: number;
    topPt: number;
    heightPt: number;
    border: boolean;
    /** The fixed lines under the document-type label: كطلب الطالب / وتحت مسؤوليته / وكيل الطالب / المحامى */
    fixedLines: string[];
  };

  watermark: {
    show: boolean;
    /** صورة العلامة المائية (base64). لو فاضية تُستخدم صورة شعار المكتب. */
    imageDataUri?: string;
    /** 0.04 - 0.5 */
    opacity: number;
    sizePt: number;
  };

  body: {
    fontFamily: string;
    fontSizePt: number;
    lineSpacing: number;
  };

  letterhead: {
    showRule: boolean;
    /** Office text either side of the logo. Off gives his blank form's logo-only header box. */
    showText: boolean;
    ruleColor: string;
    showEnglish: boolean;
    logoWidthPt: number;
  };
}

export const PAPER_POINTS: Record<PaperSize, { w: number; h: number }> = {
  a4: { w: 595.28, h: 841.89 },
  letter: { w: 612, h: 792 },
};

export const DEFAULT_DESIGN: PleadingDesign = {
  // The original studio page: A4 inside a single thin frame, box on the left.
  pageSize: 'a4',
  marginTopPt: 36,
  marginRightPt: 36,
  marginBottomPt: 36,
  marginLeftPt: 36,
  pageBorder: true,
  borderStyle: 'single',
  borderSpacePt: 18,
  marginBox: {
    show: true,
    side: 'left',
    widthPt: 68,
    topPt: 172,
    heightPt: 474,
    border: true,
    fixedLines: ['كطلب الطالب', 'وتحت', 'مسؤوليته', '', 'وكيل الطالب', '', 'المحامى'],
  },
  watermark: {
    show: true,
    // نفس تعتيم نموذجه: gain 30% و blacklevel 35% (Word washout)
    opacity: 0.3,
    sizePt: 476,
  },
  body: {
    fontFamily: 'Traditional Arabic',
    fontSizePt: 15.5,
    lineSpacing: 1.75,
  },
  letterhead: {
    showRule: true,
    showText: true,
    ruleColor: '000000',
    showEnglish: true,
    logoWidthPt: 62,
  },
};

export const DESIGN_STORAGE_KEY = 'pro_pleading_design';

/** Merge whatever is stored over the defaults, so an older saved design still opens. */
export function normalizeDesign(raw: unknown): PleadingDesign {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<PleadingDesign> & { layoutVersion?: number };
  // Designs saved before the side decision keep his blank form's right-hand box;
  // once he picks a side in the panel it is saved with layoutVersion 2 and honoured.
  const keptSide = source.layoutVersion === 2 ? source.marginBox?.side : undefined;
  return {
    ...DEFAULT_DESIGN,
    ...source,
    marginBox: {
      ...DEFAULT_DESIGN.marginBox,
      ...(source.marginBox || {}),
      side: keptSide || DEFAULT_DESIGN.marginBox.side,
    },
    watermark: { ...DEFAULT_DESIGN.watermark, ...(source.watermark || {}) },
    body: { ...DEFAULT_DESIGN.body, ...(source.body || {}) },
    letterhead: { ...DEFAULT_DESIGN.letterhead, ...(source.letterhead || {}) },
  };
}

export function loadDesign(): PleadingDesign {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DESIGN_STORAGE_KEY) : null;
    return normalizeDesign(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_DESIGN;
  }
}

export function saveDesign(design: PleadingDesign): void {
  try {
    localStorage.setItem(DESIGN_STORAGE_KEY, JSON.stringify({ ...design, layoutVersion: 2 }));
  } catch {
    /* storage full or blocked: the design still applies for this session */
  }
}

/** The هامش fixed lines follow the client's gender, unless he has written his own. */
export function fixedLinesForGender(gender: 'male' | 'female'): string[] {
  const male = gender === 'male';
  return [
    `كطلب ${male ? 'الطالب' : 'الطالبة'}`,
    'وتحت',
    male ? 'مسؤوليته' : 'مسؤليتها',
    '',
    `وكيل ${male ? 'الطالب' : 'الطالبة'}`,
    '',
    'المحامى',
  ];
}

/** Points to the CSS pixels the on-screen sheet is drawn in (96 dpi). */
export const ptToPx = (pt: number): number => Math.round(pt * (96 / 72));
