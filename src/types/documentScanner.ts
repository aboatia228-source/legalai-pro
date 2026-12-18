export interface Point2D {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export interface CornerPoints {
  topLeft: Point2D;
  topRight: Point2D;
  bottomRight: Point2D;
  bottomLeft: Point2D;
}

export type WarpMode = 'perspective' | 'mesh';

// 4x4 grid of normalized control points [row][col] for flattening folds & curved pages
export type DewarpMesh = Point2D[][];

export interface FineCropRect {
  top: number;    // 0..0.35
  right: number;  // 0..0.35
  bottom: number; // 0..0.35
  left: number;   // 0..0.35
}

export type FilterPreset = 'magic' | 'bw' | 'grayscale' | 'original';

export interface PageAdjustments {
  brightness: number;    // -50 to 50
  contrast: number;      // -50 to 50
  sharpness: number;     // 0 to 100
  creaseRemoval: number; // 0 to 100
}

export interface ScannedPage {
  id: string;
  order: number;
  originalDataUrl: string;
  processedDataUrl: string;
  corners: CornerPoints;
  warpMode?: WarpMode;
  mesh?: DewarpMesh;
  trimCrop?: FineCropRect;
  rotation: number; // 0 | 90 | 180 | 270
  filter: FilterPreset;
  adjustments: PageAdjustments;
  extractedText: string;
  width: number;
  height: number;
}

export interface DocumentRecord {
  id: string;
  title: string;
  folderId: string;
  pages: ScannedPage[];
  thumbnailDataUrl: string;
  extractedText: string;
  sizeBytes: number;
  createdAt: number;
  updatedAt: number;
}

export interface Folder {
  id: string;
  name: string;
  color: string;
  createdAt: number;
}

export interface AiAnalysisResult {
  corners: CornerPoints;
  edgeMidpoints?: {
    top: Point2D;
    right: Point2D;
    bottom: Point2D;
    left: Point2D;
  };
  hasFoldOrCurvature?: boolean;
  suggestedTitle: string;
  suggestedCategory: 'invoices' | 'contracts' | 'ids' | 'notes' | 'general';
  recommendedFilter: FilterPreset;
  hasHeavyShadow: boolean;
  extractedText: string;
}

export type PdfPageSize = 'a4' | 'letter' | 'fit';
export type PdfQuality = 'high' | 'balanced' | 'compact';
export type PdfMargin = 'none' | 'small' | 'normal';

export interface PdfExportOptions {
  filename: string;
  pageSize: PdfPageSize;
  quality: PdfQuality;
  margin: PdfMargin;
}
