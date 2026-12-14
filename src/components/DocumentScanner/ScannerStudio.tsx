import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Crop,
  Eye,
  FileDown,
  FileText,
  FolderOpen,
  Grid3X3,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  RotateCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import type {
  AiAnalysisResult,
  CornerPoints,
  DewarpMesh,
  DocumentRecord,
  FilterPreset,
  FineCropRect,
  Folder,
  PageAdjustments,
  PdfExportOptions,
  ScannedPage,
  WarpMode,
} from '../../types/documentScanner';
import {
  buildMeshFromCorners,
  createThumbnail,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CORNERS,
  DEFAULT_TRIM_CROP,
  estimateDataUrlBytes,
  imageUrlToDataUrl,
  processPagePipeline,
} from '../../utils/documentScanner/imageProcessing';
import { CornerCropper } from './CornerCropper';
import { PdfExportModal } from './PdfExportModal';

interface ScannerStudioProps {
  folders: Folder[];
  editingDocument: DocumentRecord | null;
  pendingSample: { url: string; title: string } | null;
  onClearPendingSample: () => void;
  onSaveDocument: (doc: DocumentRecord) => Promise<void>;
  onCancelToLibrary: () => void;
  autoAnalyzeWithAi?: boolean;
  libraryLabel?: string;
  exportFilenamePrefix?: string;
  defaultFolderId?: string;
  saveButtonLabel?: string;
  onExportPdf?: (
    pdf: { blob: Blob; sizeBytes: number; filename: string },
    options: PdfExportOptions,
    pages: ScannedPage[],
    categoryId: string
  ) => Promise<void>;
}

type StudioMode = 'capture' | 'crop' | 'enhance';

const FILTER_OPTIONS: Array<{ id: FilterPreset; label: string; desc: string }> = [
  { id: 'magic', label: 'ألوان سحرية', desc: 'إزالة الظلال وتبييض الورق' },
  { id: 'bw', label: 'أبيض وأسود حاد', desc: 'تباين فائق للنصوص والطباعة' },
  { id: 'grayscale', label: 'رمادي نقي', desc: 'تدرج رمادي متوازن' },
  { id: 'original', label: 'الأصلية', desc: 'دون فلاتر لونية' },
];

const SAMPLE_INVOICE = '/assets/scan-samples/sample_invoice_desk_1795548873891.jpg';
const SAMPLE_CONTRACT = '/assets/scan-samples/sample_contract_page_1795548873326.jpg';

export function ScannerStudio({
  folders,
  editingDocument,
  pendingSample,
  onClearPendingSample,
  onSaveDocument,
  onCancelToLibrary,
  autoAnalyzeWithAi = true,
  libraryLabel = 'المكتبة',
  exportFilenamePrefix = '',
  defaultFolderId,
  saveButtonLabel = 'حفظ المستند',
  onExportPdf,
}: ScannerStudioProps) {
  const resolvedDefaultFolder = editingDocument?.folderId ?? defaultFolderId ?? folders[0]?.id ?? 'general';
  const resolvedDefaultFolderName = folders.find((f) => f.id === resolvedDefaultFolder)?.name ?? 'مستند ممسوح جديد';

  const [docId] = useState(() => editingDocument?.id ?? `doc_${Date.now()}`);
  const [title, setTitle] = useState(() => editingDocument?.title ?? resolvedDefaultFolderName);
  const [folderId, setFolderId] = useState(() => resolvedDefaultFolder);
  const [pages, setPages] = useState<ScannedPage[]>(() => editingDocument?.pages ?? []);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mode, setMode] = useState<StudioMode>(() =>
    editingDocument && editingDocument.pages.length > 0 ? 'enhance' : 'capture'
  );

  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [processingPage, setProcessingPage] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number; label: string } | null>(null);
  const [showOriginalCompare, setShowOriginalCompare] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);

  // Camera state (supports continuous multi-shot capture)
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [continuousCapture, setContinuousCapture] = useState(true);
  const [captureFlash, setCaptureFlash] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pagesLengthRef = useRef(pages.length);
  pagesLengthRef.current = pages.length;

  const activePage = pages[activeIndex] ?? null;

  const handleSelectFolder = useCallback(
    (nextFolderId: string) => {
      setFolderId(nextFolderId);
      const nextFolder = folders.find((f) => f.id === nextFolderId);
      if (!nextFolder) return;
      const defaultTitles = new Set(['مستند ممسوح جديد', 'مستندات عامة', ...folders.map((f) => f.name)]);
      setTitle((curr) => (!curr.trim() || defaultTitles.has(curr.trim()) ? nextFolder.name : curr));
    },
    [folders]
  );

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('المتصفح الحالي لا يدعم الوصول المباشر للكاميرا. يمكنك رفع الصور من جهازك.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      setCameraError(
        msg
          ? `تعذر تشغيل الكاميرا (${msg}). تأكد من منح الإذن أو ارفع صورة من جهازك.`
          : 'تعذر تشغيل الكاميرا. يمكنك رفع الصور من جهازك مباشرة.'
      );
    }
  };

  const analyzeImageWithAi = async (dataUrl: string): Promise<AiAnalysisResult | null> => {
    setAiBusy(true);
    setAiError(null);
    try {
      const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

      // Create smaller preview for fast AI analysis
      const thumbForAi = await createThumbnail(dataUrl, 1024);

      const res = await fetch('/api/ai/analyze-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: thumbForAi,
          mimeType,
        }),
      });

      const responseText = await res.text();
      let json: any;
      try {
        json = JSON.parse(responseText);
      } catch {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('text/html') || /^\s*<!doctype html|^\s*<html/i.test(responseText)) {
          throw new Error('وصل طلب التحليل إلى صفحة التطبيق بدلاً من خدمة API. شغّل خادم LegalAI Pro على المنفذ 3000 أو استخدم تشغيل سطح المكتب.');
        }
        throw new Error('أعادت خدمة التحليل استجابة غير صالحة. تحقق من تشغيل الخادم ثم أعد المحاولة.');
      }
      if (!res.ok) {
        setAiError(json.error ?? 'تعذر تحليل المستند بالذكاء الاصطناعي.');
        return null;
      }
      return json as AiAnalysisResult;
    } catch (err: unknown) {
      setAiError(
        err instanceof Error
          ? `تعذر الاتصال بخدمة التحليل الذكي: ${err.message}`
          : 'تعذر الاتصال بخدمة التحليل الذكي.'
      );
      return null;
    } finally {
      setAiBusy(false);
    }
  };

  const ingestDataUrlAsNewPage = useCallback(
    async (
      rawDataUrl: string,
      fallbackTitle?: string,
      options?: { keepCamera?: boolean; targetMode?: StudioMode; skipAi?: boolean }
    ) => {
      if (!options?.keepCamera) {
        stopCamera();
      }
      setProcessingPage(true);

      const newId = `page_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const initialCorners = { ...DEFAULT_CORNERS };
      const initialFilter: FilterPreset = 'magic';
      const initialAdj = { ...DEFAULT_ADJUSTMENTS };

      const initialMesh = buildMeshFromCorners(initialCorners);
      const initialTrim = { ...DEFAULT_TRIM_CROP };

      // Immediate initial processed version so page appears without delay
      const initialProcessed = await processPagePipeline(
        rawDataUrl,
        initialCorners,
        0,
        initialFilter,
        initialAdj,
        1650,
        { warpMode: 'perspective', mesh: initialMesh, trimCrop: initialTrim }
      );

      const newPage: ScannedPage = {
        id: newId,
        order: pagesLengthRef.current,
        originalDataUrl: rawDataUrl,
        processedDataUrl: initialProcessed.processedDataUrl,
        corners: initialCorners,
        warpMode: 'perspective',
        mesh: initialMesh,
        trimCrop: initialTrim,
        rotation: 0,
        filter: initialFilter,
        adjustments: initialAdj,
        extractedText: '',
        width: initialProcessed.width,
        height: initialProcessed.height,
      };

      const nextIdx = pagesLengthRef.current;
      pagesLengthRef.current = nextIdx + 1;
      setPages((prev) => [...prev, { ...newPage, order: prev.length }]);
      setActiveIndex(nextIdx);
      if (options?.targetMode) {
        setMode(options.targetMode);
      } else if (!options?.keepCamera) {
        setMode('crop');
      }
      setProcessingPage(false);

      // Run AI edge detection + OCR + smart title asynchronously (skip during rapid continuous/batch shooting)
      const ai = autoAnalyzeWithAi && !options?.skipAi ? await analyzeImageWithAi(rawDataUrl) : null;
      if (ai) {
        const aiWarpMode: WarpMode = ai.hasFoldOrCurvature ? 'mesh' : 'perspective';
        const aiMesh = buildMeshFromCorners(ai.corners, ai.edgeMidpoints);
        const aiAdj: PageAdjustments = {
          ...initialAdj,
          creaseRemoval: ai.hasHeavyShadow || ai.hasFoldOrCurvature ? 65 : initialAdj.creaseRemoval,
        };

        const reprocessed = await processPagePipeline(
          rawDataUrl,
          ai.corners,
          0,
          ai.recommendedFilter,
          aiAdj,
          1650,
          { warpMode: aiWarpMode, mesh: aiMesh, trimCrop: initialTrim }
        );

        setPages((prev) =>
          prev.map((p) =>
            p.id === newId
              ? {
                  ...p,
                  corners: ai.corners,
                  warpMode: aiWarpMode,
                  mesh: aiMesh,
                  filter: ai.recommendedFilter,
                  adjustments: aiAdj,
                  extractedText: ai.extractedText,
                  processedDataUrl: reprocessed.processedDataUrl,
                  width: reprocessed.width,
                  height: reprocessed.height,
                }
              : p
          )
        );

        setTitle((curr) =>
          curr === 'مستند ممسوح جديد' || curr === fallbackTitle
            ? ai.suggestedTitle || curr
            : curr
        );

        if (
          folderId === 'general' &&
          ai.suggestedCategory !== 'general' &&
          folders.some((f) => f.id === ai.suggestedCategory)
        ) {
          setFolderId(ai.suggestedCategory);
        }
      } else if (fallbackTitle) {
        setTitle((curr) => (curr === 'مستند ممسوح جديد' ? fallbackTitle : curr));
      }
    },
    [autoAnalyzeWithAi, folderId, folders, pages.length, stopCamera]
  );

  // Trigger sample ingestion if navigated with pendingSample
  useEffect(() => {
    if (!pendingSample) return;
    const { url, title: sampleTitle } = pendingSample;
    onClearPendingSample();
    imageUrlToDataUrl(url, 1800)
      .then((dataUrl) => ingestDataUrlAsNewPage(dataUrl, sampleTitle))
      .catch((err) => {
        setAiError(err instanceof Error ? err.message : 'تعذر تحميل النموذج.');
      });
  }, [pendingSample, onClearPendingSample, ingestDataUrlAsNewPage]);

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);

    if (continuousCapture) {
      setCaptureFlash(true);
      setTimeout(() => setCaptureFlash(false), 180);
      void ingestDataUrlAsNewPage(dataUrl, undefined, {
        keepCamera: true,
        targetMode: 'capture',
        skipAi: true,
      });
    } else {
      void ingestDataUrlAsNewPage(dataUrl, undefined, {
        keepCamera: false,
        targetMode: 'crop',
      });
    }
  };

  const handleFinishContinuousCapture = () => {
    stopCamera();
    if (pages.length > 0) {
      setActiveIndex(0);
      setMode('enhance');
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fileList = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (fileList.length === 0) return;

    const isMultiBatch = fileList.length > 1 || pagesLengthRef.current > 0;
    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      if (fileList.length > 1) {
        setBatchProgress({
          current: i + 1,
          total: fileList.length,
          label: 'جاري استيراد ومعالجة الصور...',
        });
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
        reader.readAsDataURL(file);
      });
      await ingestDataUrlAsNewPage(dataUrl, undefined, {
        keepCamera: false,
        targetMode: isMultiBatch ? 'enhance' : 'crop',
        skipAi: fileList.length > 1,
      });
    }
    setBatchProgress(null);
    if (fileList.length > 1) {
      setMode('enhance');
    }
  };

  const handleLoadSample = async (sampleUrl: string, sampleTitle: string) => {
    try {
      const dataUrl = await imageUrlToDataUrl(sampleUrl, 1800);
      await ingestDataUrlAsNewPage(dataUrl, sampleTitle);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'تعذر تحميل المستند النموذجي.');
    }
  };

  const reprocessActivePage = async (
    nextCorners: CornerPoints,
    nextRotation: number,
    nextFilter: FilterPreset,
    nextAdj: PageAdjustments,
    nextWarpMode?: WarpMode,
    nextMesh?: DewarpMesh,
    nextTrim?: FineCropRect
  ) => {
    if (!activePage) return;
    const warpModeToUse = nextWarpMode ?? activePage.warpMode ?? 'perspective';
    const meshToUse = nextMesh ?? activePage.mesh ?? buildMeshFromCorners(nextCorners);
    const trimToUse = nextTrim ?? activePage.trimCrop ?? DEFAULT_TRIM_CROP;

    setProcessingPage(true);
    try {
      const res = await processPagePipeline(
        activePage.originalDataUrl,
        nextCorners,
        nextRotation,
        nextFilter,
        nextAdj,
        1650,
        {
          warpMode: warpModeToUse,
          mesh: meshToUse,
          trimCrop: trimToUse,
        }
      );
      setPages((prev) =>
        prev.map((p, idx) =>
          idx === activeIndex
            ? {
                ...p,
                corners: nextCorners,
                warpMode: warpModeToUse,
                mesh: meshToUse,
                trimCrop: trimToUse,
                rotation: nextRotation,
                filter: nextFilter,
                adjustments: nextAdj,
                processedDataUrl: res.processedDataUrl,
                width: res.width,
                height: res.height,
              }
            : p
        )
      );
    } finally {
      setProcessingPage(false);
    }
  };

  const handleChangeCorners = (corners: CornerPoints) => {
    setPages((prev) =>
      prev.map((p, idx) => (idx === activeIndex ? { ...p, corners } : p))
    );
  };

  const handleChangeWarpMode = (nextMode: WarpMode) => {
    setPages((prev) =>
      prev.map((p, idx) => {
        if (idx !== activeIndex) return p;
        const mesh = p.mesh ?? buildMeshFromCorners(p.corners);
        return {
          ...p,
          warpMode: nextMode,
          mesh: nextMode === 'mesh' && !p.mesh ? mesh : p.mesh ?? buildMeshFromCorners(p.corners),
        };
      })
    );
  };

  const handleChangeMesh = (nextMesh: DewarpMesh) => {
    setPages((prev) =>
      prev.map((p, idx) => (idx === activeIndex ? { ...p, mesh: nextMesh } : p))
    );
  };

  const handleRotate = async (delta: number) => {
    if (!activePage) return;
    const nextRot = ((activePage.rotation + delta) % 360 + 360) % 360;
    setPages((prev) =>
      prev.map((p, idx) => (idx === activeIndex ? { ...p, rotation: nextRot } : p))
    );
    if (mode === 'enhance') {
      await reprocessActivePage(
        activePage.corners,
        nextRot,
        activePage.filter,
        activePage.adjustments
      );
    }
  };

  const handleRunAiDetectOnActive = async () => {
    if (!activePage) return;
    const ai = await analyzeImageWithAi(activePage.originalDataUrl);
    if (!ai) return;
    const aiWarpMode: WarpMode = ai.hasFoldOrCurvature ? 'mesh' : (activePage.warpMode ?? 'perspective');
    const aiMesh = buildMeshFromCorners(ai.corners, ai.edgeMidpoints);
    const aiAdj: PageAdjustments = {
      ...activePage.adjustments,
      creaseRemoval: ai.hasHeavyShadow || ai.hasFoldOrCurvature
        ? Math.max(activePage.adjustments.creaseRemoval ?? 0, 65)
        : activePage.adjustments.creaseRemoval ?? 45,
    };
    setPages((prev) =>
      prev.map((p, idx) =>
        idx === activeIndex
          ? {
              ...p,
              corners: ai.corners,
              warpMode: aiWarpMode,
              mesh: aiMesh,
              filter: ai.recommendedFilter,
              adjustments: aiAdj,
              extractedText: ai.extractedText || p.extractedText,
            }
          : p
      )
    );
    if (mode === 'enhance') {
      await reprocessActivePage(
        ai.corners,
        activePage.rotation,
        ai.recommendedFilter,
        aiAdj,
        aiWarpMode,
        aiMesh,
        activePage.trimCrop
      );
    }
  };

  const handleApplyCrop = async () => {
    if (!activePage) return;
    await reprocessActivePage(
      activePage.corners,
      activePage.rotation,
      activePage.filter,
      activePage.adjustments,
      activePage.warpMode,
      activePage.mesh,
      activePage.trimCrop
    );
    setMode('enhance');
  };

  const handleFilterChange = async (preset: FilterPreset) => {
    if (!activePage) return;
    await reprocessActivePage(
      activePage.corners,
      activePage.rotation,
      preset,
      activePage.adjustments
    );
  };

  const handleAdjustmentChange = async (key: keyof PageAdjustments, val: number) => {
    if (!activePage) return;
    const nextAdj = { ...activePage.adjustments, [key]: val };
    setPages((prev) =>
      prev.map((p, idx) => (idx === activeIndex ? { ...p, adjustments: nextAdj } : p))
    );
  };

  const handleAdjustmentCommit = async () => {
    if (!activePage) return;
    await reprocessActivePage(
      activePage.corners,
      activePage.rotation,
      activePage.filter,
      activePage.adjustments
    );
  };

  const handleTrimChange = (edge: keyof FineCropRect, val: number) => {
    if (!activePage) return;
    const currentTrim = activePage.trimCrop ?? { ...DEFAULT_TRIM_CROP };
    const nextTrim: FineCropRect = { ...currentTrim, [edge]: val };
    setPages((prev) =>
      prev.map((p, idx) => (idx === activeIndex ? { ...p, trimCrop: nextTrim } : p))
    );
  };

  const handleTrimCommit = async () => {
    if (!activePage) return;
    await reprocessActivePage(
      activePage.corners,
      activePage.rotation,
      activePage.filter,
      activePage.adjustments,
      activePage.warpMode,
      activePage.mesh,
      activePage.trimCrop
    );
  };

  const handleBatchApplyCurrentSettings = async () => {
    if (!activePage || pages.length === 0 || batchProgress) return;
    const targetFilter = activePage.filter;
    const targetAdj = { ...activePage.adjustments };
    const targetTrim = activePage.trimCrop ? { ...activePage.trimCrop } : { ...DEFAULT_TRIM_CROP };

    setProcessingPage(true);
    try {
      const updatedPages: ScannedPage[] = [];
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        setBatchProgress({
          current: i + 1,
          total: pages.length,
          label: 'جاري تطبيق النمط والتهذيب على كل الصفحات...',
        });
        const res = await processPagePipeline(
          p.originalDataUrl,
          p.corners,
          p.rotation,
          targetFilter,
          targetAdj,
          1650,
          {
            warpMode: p.warpMode ?? 'perspective',
            mesh: p.mesh ?? buildMeshFromCorners(p.corners),
            trimCrop: targetTrim,
          }
        );
        updatedPages.push({
          ...p,
          filter: targetFilter,
          adjustments: targetAdj,
          trimCrop: targetTrim,
          processedDataUrl: res.processedDataUrl,
          width: res.width,
          height: res.height,
        });
      }
      setPages(updatedPages);
    } finally {
      setBatchProgress(null);
      setProcessingPage(false);
    }
  };

  const handleBatchSmartClean = async () => {
    if (pages.length === 0 || batchProgress) return;
    const smartFilter: FilterPreset = 'magic';
    const smartAdj: PageAdjustments = {
      brightness: 6,
      contrast: 22,
      sharpness: 48,
      creaseRemoval: 65,
    };
    const smartTrim: FineCropRect = { top: 0.015, right: 0.015, bottom: 0.015, left: 0.015 };

    setProcessingPage(true);
    try {
      const updatedPages: ScannedPage[] = [];
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        setBatchProgress({
          current: i + 1,
          total: pages.length,
          label: 'جاري التهذيب الذكي السريع وتنظيف الخلفية...',
        });
        const res = await processPagePipeline(
          p.originalDataUrl,
          p.corners,
          p.rotation,
          smartFilter,
          smartAdj,
          1650,
          {
            warpMode: p.warpMode ?? 'perspective',
            mesh: p.mesh ?? buildMeshFromCorners(p.corners),
            trimCrop: smartTrim,
          }
        );
        updatedPages.push({
          ...p,
          filter: smartFilter,
          adjustments: smartAdj,
          trimCrop: smartTrim,
          processedDataUrl: res.processedDataUrl,
          width: res.width,
          height: res.height,
        });
      }
      setPages(updatedPages);
    } finally {
      setBatchProgress(null);
      setProcessingPage(false);
    }
  };

  const handleBatchRotateAll = async (delta: number) => {
    if (pages.length === 0 || batchProgress) return;
    setProcessingPage(true);
    try {
      const updatedPages: ScannedPage[] = [];
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        setBatchProgress({
          current: i + 1,
          total: pages.length,
          label: 'جاري تدوير كل الصفحات...',
        });
        const nextRot = ((p.rotation + delta) % 360 + 360) % 360;
        const res = await processPagePipeline(
          p.originalDataUrl,
          p.corners,
          nextRot,
          p.filter,
          p.adjustments,
          1650,
          {
            warpMode: p.warpMode ?? 'perspective',
            mesh: p.mesh ?? buildMeshFromCorners(p.corners),
            trimCrop: p.trimCrop ?? DEFAULT_TRIM_CROP,
          }
        );
        updatedPages.push({
          ...p,
          rotation: nextRot,
          processedDataUrl: res.processedDataUrl,
          width: res.width,
          height: res.height,
        });
      }
      setPages(updatedPages);
    } finally {
      setBatchProgress(null);
      setProcessingPage(false);
    }
  };

  const handleMovePage = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= pages.length) return;
    const copy = [...pages];
    const tmp = copy[idx];
    copy[idx] = copy[target];
    copy[target] = tmp;
    setPages(copy.map((p, i) => ({ ...p, order: i })));
    setActiveIndex(target);
  };

  const handleDeletePage = (idx: number) => {
    const next = pages.filter((_, i) => i !== idx).map((p, i) => ({ ...p, order: i }));
    setPages(next);
    if (next.length === 0) {
      setMode('capture');
      setActiveIndex(0);
    } else {
      setActiveIndex(Math.min(idx, next.length - 1));
    }
  };

  const handleSave = async () => {
    if (pages.length === 0 || saving) return;
    setSaving(true);
    try {
      const ordered = pages.map((p, i) => ({ ...p, order: i }));
      const thumbnailDataUrl = await createThumbnail(ordered[0].processedDataUrl, 480);
      const extractedText = ordered
        .map((p) => p.extractedText.trim())
        .filter(Boolean)
        .join('\n\n---\n\n');
      const sizeBytes = ordered.reduce(
        (acc, p) => acc + estimateDataUrlBytes(p.processedDataUrl),
        0
      );

      const now = Date.now();
      const record: DocumentRecord = {
        id: docId,
        title: title.trim() || 'مستند ممسوح',
        folderId,
        pages: ordered,
        thumbnailDataUrl,
        extractedText,
        sizeBytes,
        createdAt: editingDocument?.createdAt ?? now,
        updatedAt: now,
      };
      await onSaveDocument(record);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-slate-50 dark:bg-slate-950">
      {/* Studio Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onCancelToLibrary();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            <span>{libraryLabel}</span>
          </button>

          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="عنوان المستند"
            className="min-w-[180px] max-w-xs flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-display text-sm font-bold text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />

          <select
            value={folderId}
            onChange={(e) => handleSelectFolder(e.target.value)}
            aria-label="تصنيف الملف"
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            {!folders.some((f) => f.id === 'general') && <option value="general">مستندات عامة</option>}
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {pages.length > 0 && (
            <>
              <span className="hidden sm:inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-200">
                <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                <span>{pages.length} {pages.length === 1 ? 'صفحة' : 'صفحات'}</span>
              </span>

              <button
                type="button"
                onClick={() => setPdfModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <FileDown className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
                <span>خيارات تصدير PDF</span>
              </button>

              <button
                type="button"
                onClick={handleSave}
                disabled={saving || Boolean(batchProgress)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>{saveButtonLabel}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {batchProgress && (
        <div className="flex items-center justify-between gap-3 border-b border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/50 dark:text-blue-200">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            <span>{batchProgress.label}</span>
          </div>
          <span className="tabular-nums">
            {batchProgress.current} / {batchProgress.total}
          </span>
        </div>
      )}

      {/* AI Error Notification if any */}
      {aiError && (
        <div className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{aiError} — يمكنك متابعة القص والتحسين يدوياً بكل سلاسة.</span>
          </div>
          <button
            type="button"
            onClick={() => setAiError(null)}
            className="font-semibold underline"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* Main Studio Workspace */}
      <div className="flex flex-1 min-h-0 flex-col">
        {mode === 'capture' && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-8">
            <div className="mx-auto max-w-4xl space-y-6">
              <div className="text-center space-y-1.5">
                <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                  التصوير والمسح المتعدد للمستندات وتحويلها لملف PDF
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  التقط عدة صفحات متتالية بالكاميرا أو استورد مجموعة صور دفعة واحدة، ثم هذّبها جماعياً أو فردياً وادمجها في ملف PDF واحد.
                </p>
              </div>

              {/* Quick Category Selection Strip */}
              {folders.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="mb-2.5 flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                    <FolderOpen className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    <span>نوع الملف القضائي لملف PDF:</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {folders.map((f) => {
                      const active = folderId === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => handleSelectFolder(f.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-200'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: f.color }} />
                          <span>{f.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Camera Capture Card */}
                <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 text-slate-900 dark:text-white">
                        <Camera className="h-5 w-5 text-blue-700 dark:text-blue-400" />
                        <h2 className="font-display text-base font-bold">المسح المباشر بالكاميرا</h2>
                      </div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={continuousCapture}
                          onChange={(e) => setContinuousCapture(e.target.checked)}
                          className="accent-blue-700 rounded"
                        />
                        <span>تصوير متتالي لعدة صفحات</span>
                      </label>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      في وضع التصوير المتتالي تبقى الكاميرا مفتوحة لالتقاط جميع صفحات العريضة أو الإعلان أو الحكم دفعة واحدة قبل الانتقال للتهذيب.
                    </p>
                  </div>

                  {cameraActive ? (
                    <div className="mt-4 space-y-3">
                      <div className="relative overflow-hidden rounded-lg bg-slate-950 aspect-[4/3]">
                        <video
                          ref={videoRef}
                          autoPlay
                          playsInline
                          muted
                          className="h-full w-full object-cover"
                        />
                        {captureFlash && (
                          <div className="absolute inset-0 bg-white/70 pointer-events-none transition-opacity" />
                        )}
                        {pages.length > 0 && (
                          <div className="absolute top-2.5 right-2.5 rounded-lg bg-slate-900/85 px-2.5 py-1 text-xs font-bold text-white tabular-nums">
                            تم التقاط {pages.length} {pages.length === 1 ? 'صفحة' : 'صفحات'}
                          </div>
                        )}
                      </div>

                      {pages.length > 0 && (
                        <div className="flex items-center gap-2 overflow-x-auto pb-1">
                          {pages.map((p, idx) => (
                            <div key={p.id} className="relative shrink-0 rounded border border-slate-200 dark:border-slate-700 bg-white">
                              <img
                                src={p.processedDataUrl}
                                alt={`لقطة ${idx + 1}`}
                                className="h-14 w-10 object-cover rounded"
                              />
                              <span className="absolute bottom-0.5 right-0.5 rounded bg-slate-900/80 px-1 text-[10px] font-bold text-white tabular-nums">
                                {idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleDeletePage(idx)}
                                title="حذف اللقطة"
                                className="absolute -top-1.5 -left-1.5 rounded-full bg-red-600 p-0.5 text-white shadow hover:bg-red-700"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleCaptureFrame}
                          className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap dark:bg-blue-600"
                        >
                          <Camera className="h-4 w-4" />
                          <span>{continuousCapture ? 'التقاط صفحة وإضافة للملف' : 'التقاط الصورة'}</span>
                        </button>
                        {pages.length > 0 && (
                          <button
                            type="button"
                            onClick={handleFinishContinuousCapture}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                          >
                            <Wand2 className="h-3.5 w-3.5" />
                            <span>إنهاء التصوير والتهذيب ({pages.length})</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={stopCamera}
                          className="rounded-lg border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          إيقاف
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-5 space-y-3">
                      {cameraError && (
                        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                          {cameraError}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={startCamera}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                      >
                        <Camera className="h-4 w-4" />
                        <span>{pages.length > 0 ? 'تشغيل الكاميرا لإضافة صفحات' : 'تشغيل الكاميرا'}</span>
                      </button>
                      {pages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setMode('enhance')}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                          <span>الانتقال إلى تهذيب الصفحات الملتقطة ({pages.length})</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Upload Dropzone Card */}
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFilesSelected(e.dataTransfer.files);
                  }}
                  className="flex flex-col justify-between rounded-xl border border-dashed border-slate-300 bg-white p-5 transition-colors hover:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-blue-500"
                >
                  <div>
                    <div className="flex items-center gap-2.5 text-slate-900 dark:text-white">
                      <Upload className="h-5 w-5 text-blue-700 dark:text-blue-400" />
                      <h2 className="font-display text-base font-bold">استيراد مجموعة صور من الجهاز</h2>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      اسحب وأفلت صورة أو عدة صفحات معاً (JPG, PNG, WebP) ليتم تهذيبها ودمجها في ملف PDF واحد (مثل ملف العريضة أو الإعلانات أو الأحكام).
                    </p>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => handleFilesSelected(e.target.files)}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-5 w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <ImagePlus className="h-4 w-4" />
                    <span>اختيار صورة أو عدة صور</span>
                  </button>
                </div>
              </div>

              {/* Sample Documents Showcase */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      اختبار سريع بنماذج واقعية
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      جرّب كشف الحواف التلقائي وتقويم المنظور وإزالة الظلال على صور ملتقطة بزاوية مائلة.
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => handleLoadSample(SAMPLE_INVOICE, 'فاتورة استشارية')}
                    className="flex items-center gap-3.5 rounded-lg border border-slate-200 p-2.5 text-right transition-colors hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
                  >
                    <img
                      src={SAMPLE_INVOICE}
                      alt="نموذج فاتورة مائلة على مكتب"
                      referrerPolicy="no-referrer"
                      className="h-16 w-12 rounded object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        فاتورة أعمال بزاوية مائلة
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        تحتوي على ظل نافذة وإطار مكتب خشبي
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleLoadSample(SAMPLE_CONTRACT, 'اتفاقية سرية')}
                    className="flex items-center gap-3.5 rounded-lg border border-slate-200 p-2.5 text-right transition-colors hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60"
                  >
                    <img
                      src={SAMPLE_CONTRACT}
                      alt="نموذج اتفاقية قانونية"
                      referrerPolicy="no-referrer"
                      className="h-16 w-12 rounded object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        وثيقة اتفاقية نصية
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        نصوص كثيفة مثالية لفلتر الأبيض والأسود الحاد
                      </div>
                    </div>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {mode === 'crop' && activePage && (
          <CornerCropper
            originalDataUrl={activePage.originalDataUrl}
            corners={activePage.corners}
            warpMode={activePage.warpMode ?? 'perspective'}
            mesh={activePage.mesh ?? buildMeshFromCorners(activePage.corners)}
            rotation={activePage.rotation}
            aiBusy={aiBusy}
            onChangeCorners={handleChangeCorners}
            onChangeWarpMode={handleChangeWarpMode}
            onChangeMesh={handleChangeMesh}
            onRotate={handleRotate}
            onRunAiDetect={handleRunAiDetectOnActive}
            onApplyCrop={handleApplyCrop}
          />
        )}

        {mode === 'enhance' && activePage && (
          <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12">
            {/* Live Preview Canvas */}
            <div className="lg:col-span-8 flex flex-col min-h-0 bg-slate-100 dark:bg-slate-950">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      handleChangeWarpMode('perspective');
                      setMode('crop');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Crop className="h-3.5 w-3.5" />
                    <span>تعديل القص والزوايا</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleChangeWarpMode('mesh');
                      setMode('crop');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-300"
                  >
                    <Grid3X3 className="h-3.5 w-3.5" />
                    <span>فرد الثنيات والتشويهات</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRotate(90)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>تدوير 90°</span>
                  </button>
                </div>

                <button
                  type="button"
                  onPointerDown={() => setShowOriginalCompare(true)}
                  onPointerUp={() => setShowOriginalCompare(false)}
                  onPointerLeave={() => setShowOriginalCompare(false)}
                  onClick={() => setShowOriginalCompare((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    showOriginalCompare
                      ? 'border-blue-600 bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{showOriginalCompare ? 'عرض النسخة الأصلية' : 'مقارنة بالأصل'}</span>
                </button>
              </div>

              <div className="relative flex flex-1 min-h-0 items-center justify-center overflow-auto p-6">
                {processingPage && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-900/20 backdrop-blur-[1px]">
                    <div className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-md dark:bg-slate-900 dark:text-white">
                      <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
                      <span>جاري تحسين الصورة...</span>
                    </div>
                  </div>
                )}

                <img
                  src={
                    showOriginalCompare
                      ? activePage.originalDataUrl
                      : activePage.processedDataUrl
                  }
                  alt={`معاينة صفحة ${activeIndex + 1}`}
                  referrerPolicy="no-referrer"
                  className="max-h-full max-w-full rounded border border-slate-200 bg-white object-contain shadow-sm dark:border-slate-800"
                />
              </div>
            </div>

            {/* Enhancement Controls & OCR Panel */}
            <div className="lg:col-span-4 flex flex-col min-h-0 overflow-y-auto border-t lg:border-t-0 lg:border-r border-slate-200 bg-white p-4 space-y-5 dark:border-slate-800 dark:bg-slate-900">
              {/* Batch Tezheeb Tools */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 space-y-2.5 dark:border-blue-900/60 dark:bg-blue-950/30">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-900 dark:text-blue-200">
                    <Wand2 className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
                    <span>تهذيب جماعي لكل الصفحات</span>
                  </span>
                  <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800 tabular-nums dark:bg-blue-900/60 dark:text-blue-200">
                    {pages.length} {pages.length === 1 ? 'صفحة' : 'صفحات'}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={handleBatchSmartClean}
                    disabled={Boolean(batchProgress) || processingPage}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap dark:bg-blue-600"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>تهذيب ذكي وتبييض سريع لكل الصفحات</span>
                  </button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={handleBatchApplyCurrentSettings}
                      disabled={Boolean(batchProgress) || processingPage || pages.length < 2}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300"
                    >
                      <Layers className="h-3 w-3" />
                      <span>تعميم النمط للكل</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBatchRotateAll(90)}
                      disabled={Boolean(batchProgress) || processingPage}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300"
                    >
                      <RotateCw className="h-3 w-3" />
                      <span>تدوير الكل 90°</span>
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between pb-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    نمط التحسين الذكي (للصفحة الحالية)
                  </span>
                  {aiBusy && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-blue-700 dark:text-blue-400">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>تحليل الذكاء الاصطناعي...</span>
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {FILTER_OPTIONS.map((f) => {
                    const active = activePage.filter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => handleFilterChange(f.id)}
                        className={`rounded-lg border p-2.5 text-right transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white">
                            {f.label}
                          </span>
                          {active && <Check className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {f.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Fine-tune sliders */}
              <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    ضبط الإضاءة والحدة
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      reprocessActivePage(
                        activePage.corners,
                        activePage.rotation,
                        activePage.filter,
                        DEFAULT_ADJUSTMENTS
                      )
                    }
                    className="text-[11px] font-medium text-blue-700 hover:underline dark:text-blue-400"
                  >
                    إعادة الضبط
                  </button>
                </div>

                <div>
                  <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400 mb-1">
                    <span>السطوع</span>
                    <span className="tabular-nums">{activePage.adjustments.brightness}</span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={40}
                    value={activePage.adjustments.brightness}
                    onChange={(e) => handleAdjustmentChange('brightness', Number(e.target.value))}
                    onMouseUp={handleAdjustmentCommit}
                    onTouchEnd={handleAdjustmentCommit}
                    className="w-full accent-blue-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400 mb-1">
                    <span>التباين</span>
                    <span className="tabular-nums">{activePage.adjustments.contrast}</span>
                  </div>
                  <input
                    type="range"
                    min={-30}
                    max={50}
                    value={activePage.adjustments.contrast}
                    onChange={(e) => handleAdjustmentChange('contrast', Number(e.target.value))}
                    onMouseUp={handleAdjustmentCommit}
                    onTouchEnd={handleAdjustmentCommit}
                    className="w-full accent-blue-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400 mb-1">
                    <span>وضوح النص (الحدة)</span>
                    <span className="tabular-nums">{activePage.adjustments.sharpness}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={activePage.adjustments.sharpness}
                    onChange={(e) => handleAdjustmentChange('sharpness', Number(e.target.value))}
                    onMouseUp={handleAdjustmentCommit}
                    onTouchEnd={handleAdjustmentCommit}
                    className="w-full accent-blue-700"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400 mb-1">
                    <span>إزالة آثار الثنيات والظلال</span>
                    <span className="tabular-nums">{activePage.adjustments.creaseRemoval ?? 45}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={activePage.adjustments.creaseRemoval ?? 45}
                    onChange={(e) => handleAdjustmentChange('creaseRemoval', Number(e.target.value))}
                    onMouseUp={handleAdjustmentCommit}
                    onTouchEnd={handleAdjustmentCommit}
                    className="w-full accent-blue-700"
                  />
                </div>
              </div>

              {/* Fine Rectangular Trim Crop */}
              <div className="space-y-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    تقليم الحواف الدقيقة
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const reset = { ...DEFAULT_TRIM_CROP };
                      setPages((prev) =>
                        prev.map((p, idx) => (idx === activeIndex ? { ...p, trimCrop: reset } : p))
                      );
                      reprocessActivePage(
                        activePage.corners,
                        activePage.rotation,
                        activePage.filter,
                        activePage.adjustments,
                        activePage.warpMode,
                        activePage.mesh,
                        reset
                      );
                    }}
                    className="text-[11px] font-medium text-blue-700 hover:underline dark:text-blue-400"
                  >
                    تصفير القص
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                  {(
                    [
                      { key: 'top', label: 'أعلى' },
                      { key: 'bottom', label: 'أسفل' },
                      { key: 'right', label: 'يمين' },
                      { key: 'left', label: 'يسار' },
                    ] as const
                  ).map((edge) => {
                    const val = Math.round(((activePage.trimCrop?.[edge.key] ?? 0) * 100));
                    return (
                      <div key={edge.key}>
                        <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                          <span>{edge.label}</span>
                          <span className="tabular-nums">{val}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={25}
                          value={val}
                          onChange={(e) => handleTrimChange(edge.key, Number(e.target.value) / 100)}
                          onMouseUp={handleTrimCommit}
                          onTouchEnd={handleTrimCommit}
                          className="w-full accent-blue-700"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Extracted Text */}
              <div className="flex flex-1 min-h-[160px] flex-col border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex items-center justify-between pb-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                    <FileText className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
                    <span>النص المستخرج (قابل للتعديل)</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleRunAiDetectOnActive}
                    disabled={aiBusy}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-50 dark:text-blue-400"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>تحديث التحليل</span>
                  </button>
                </div>
                <textarea
                  value={activePage.extractedText}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPages((prev) =>
                      prev.map((p, idx) =>
                        idx === activeIndex ? { ...p, extractedText: val } : p
                      )
                    );
                  }}
                  placeholder="سيظهر النص المستخرج من المستند هنا بعد التحليل..."
                  className="flex-1 min-h-[130px] w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Multi-Page Strip Footer */}
      {pages.length > 0 && (
        <div className="border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3 overflow-x-auto">
            {pages.map((p, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <div
                  key={p.id}
                  className={`group relative flex shrink-0 items-center gap-2 rounded-lg border p-1.5 transition-colors ${
                    isSelected
                      ? 'border-blue-700 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/30'
                      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveIndex(idx);
                      if (mode === 'capture') setMode('enhance');
                    }}
                    className="relative block overflow-hidden rounded border border-slate-200 dark:border-slate-700"
                  >
                    <img
                      src={p.processedDataUrl}
                      alt={`صفحة ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="h-16 w-12 object-cover bg-white"
                    />
                    <span className="absolute bottom-0.5 right-0.5 rounded bg-slate-900/80 px-1 text-[10px] font-medium text-white tabular-nums">
                      {idx + 1}
                    </span>
                  </button>

                  {isSelected && (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleMovePage(idx, -1)}
                          disabled={idx === 0}
                          title="تقديم الصفحة"
                          className="rounded p-1 text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          <ArrowRight className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMovePage(idx, 1)}
                          disabled={idx === pages.length - 1}
                          title="تأخير الصفحة"
                          className="rounded p-1 text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          <ArrowLeft className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeletePage(idx)}
                        title="حذف الصفحة"
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3 w-3 mx-auto" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            <button
              type="button"
              onClick={() => setMode('capture')}
              className="flex h-[78px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 px-4 text-xs font-medium text-slate-600 hover:border-blue-600 hover:text-blue-700 dark:border-slate-700 dark:text-slate-400 dark:hover:border-blue-500 dark:hover:text-blue-400"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة صفحة</span>
            </button>
          </div>
        </div>
      )}

      <PdfExportModal
        isOpen={pdfModalOpen}
        onClose={() => setPdfModalOpen(false)}
        defaultFilename={`${exportFilenamePrefix ? `${exportFilenamePrefix}_` : ''}${title || 'مستند'}`}
        pages={pages}
        categoryId={folderId}
        onExportPdf={onExportPdf}
      />
    </div>
  );
}
