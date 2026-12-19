import React, { useState, useRef, useEffect } from 'react';
import { registerPlugin } from '@capacitor/core';
import { 
  Landmark, 
  ExternalLink, 
  Globe, 
  ShieldCheck, 
  RotateCw, 
  Home, 
  Copy, 
  Maximize2, 
  Minimize2, 
  Check, 
  Lock, 
  Scale, 
  Users, 
  Building2, 
  Gavel, 
  Sparkles, 
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  Printer,
  ZoomIn,
  ZoomOut,
  KeyRound,
  Laptop,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { DEFAULT_UI_ZOOM } from '../types';

const AndroidGovBrowser = registerPlugin<{ open(options: { url: string }): Promise<void>; openExternal(options: { url: string }): Promise<void> }>('GovBrowser');

interface PortalItem {
  id: string;
  title: string;
  shortTitle: string;
  url: string;
  icon: React.ComponentType<{ className?: string }>;
  badge: string;
  category: string;
  description: string;
}

interface QuickService {
  title: string;
  url: string;
  icon: React.ComponentType<{ className?: string }>;
  portalName: string;
}

export const GovBrowserTab: React.FC<{
  appUiZoom?: number;
  onNotify?: (msg: string) => void;
}> = ({ appUiZoom = DEFAULT_UI_ZOOM, onNotify }) => {
  const portals: PortalItem[] = [
    {
      id: 'ppo',
      title: 'بوابة النيابة العامة المصرية',
      shortTitle: 'النيابة العامة',
      url: 'https://ppo.gov.eg/ppo/r/ppoportal/ppoportal/home',
      icon: Landmark,
      badge: 'عرائض ونيابات الأسرة',
      category: 'قضائي',
      description: 'تقديم العرائض الإلكترونية، متابعة شكاوى المحامين، وخدمات نيابة الأسرة.',
    },
    {
      id: 'moj',
      title: 'بوابة وزارة العدل المصرية',
      shortTitle: 'وزارة العدل',
      url: 'https://moj.gov.eg',
      icon: Gavel,
      badge: 'رول الجلسات والدعاوى',
      category: 'قضائي',
      description: 'الاستعلام عن رول الجلسات اليومي، معرفة الدوائر القضائية ومواعيد قيد الدعاوى.',
    },
    {
      id: 'digital',
      title: 'بوابة مصر الرقمية (التوثيق والمحاكم)',
      shortTitle: 'مصر الرقمية',
      url: 'https://digital.gov.eg',
      icon: Globe,
      badge: 'توثيق وشهر عقاري',
      category: 'خدمات حكومية',
      description: 'استخراج التوكيلات الرسمية، الاستعلام عن القضايا المدنية، وخدمات الشهر العقاري.',
    },
    {
      id: 'cc',
      title: 'بوابة محكمة النقض المصرية',
      shortTitle: 'محكمة النقض',
      url: 'https://cc.gov.eg',
      icon: Scale,
      badge: 'أحكام ومبادئ النقض',
      category: 'قضائي عليا',
      description: 'الاطلاع على أحدث المبادئ القانونية، جداول الطعون بالنقض، وأحكام الدوائر الجنائية والمدنية.',
    },
    {
      id: 'econ',
      title: 'بوابة المحاكم الاقتصادية المصرية',
      shortTitle: 'المحاكم الاقتصادية',
      url: 'https://elec.eecourts.gov.eg',
      icon: Building2,
      badge: 'دعاوى تجارية وإفلاس',
      category: 'قضائي تخصصي',
      description: 'إقامة الدعاوى الاقتصادية الإلكترونية عن بُعد ومتابعة الإفلاس والمنازعات التجارية.',
    },
    {
      id: 'dstate',
      title: 'مركز معلومات مجلس الدولة',
      shortTitle: 'مجلس الدولة',
      url: 'https://esc.gov.eg',
      icon: Landmark,
      badge: 'المحاكم الإدارية والتأديبية',
      category: 'قضاء إداري',
      description: 'متابعة طعون محكمة القضاء الإداري، هيئة مفوضي الدولة، والمحكمة الإدارية العليا.',
    },
    {
      id: 'lawyers',
      title: 'بوابة نقابة المحامين المصرية',
      shortTitle: 'نقابة المحامين',
      url: 'https://egyls.com',
      icon: Users,
      badge: 'خدمات المحامين والعلاج',
      category: 'نقابي مهني',
      description: 'مشروع العلاج، سداد الاشتراكات، استخراج البطاقات، ودليل مقرات النقابات الفرعية.',
    },
  ];

  const quickServices: QuickService[] = [
    {
      title: 'استعلام رول جلسات المحاكم بالرقم',
      url: 'https://moj.gov.eg',
      icon: Gavel,
      portalName: 'وزارة العدل',
    },
    {
      title: 'تقديم عريضة إلكترونية للنائب العام',
      url: 'https://ppo.gov.eg/ppo/r/ppoportal/ppoportal/home',
      icon: Landmark,
      portalName: 'النيابة العامة',
    },
    {
      title: 'استعلام طعون وأحكام النقض',
      url: 'https://cc.gov.eg',
      icon: Scale,
      portalName: 'محكمة النقض',
    },
    {
      title: 'توثيق وتوكيلات الشهر العقاري',
      url: 'https://digital.gov.eg',
      icon: Globe,
      portalName: 'مصر الرقمية',
    },
  ];

  // Environment check
  const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron || (window as any).nativeAPI?.isElectron);
  // على التليفون مفيش iframe: بنفتح الموقع في نافذة تصفح حقيقية جوه التطبيق
  // (GovBrowserPlugin). مواقع الحكومة بترفض الإطارات، لكن بيفتحوا عادي كصفحة كاملة.
  const isNativeShell =
    typeof window !== 'undefined' && Boolean((window as any).Capacitor?.isNativePlatform?.());
  const [nativeOpenMessage, setNativeOpenMessage] = useState('');
  const [nativeStarting, setNativeStarting] = useState(false);
  const openNativeWebView = async (url: string) => {
    if (!url || nativeStarting) return;
    setNativeOpenMessage('');
    setNativeStarting(true);
    try { await AndroidGovBrowser.open({ url }); }
    catch { setNativeOpenMessage('نافذة التصفح الداخلية ما اتفتحتش. جرّب «متصفح الجهاز» لفتح الرابط مباشرة.'); }
    finally { setNativeStarting(false); }
  };
  const isLocalHost =
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const initialPortal = isElectron || isLocalHost ? portals[0] : portals[1];

  const defaultZoomPercent = Math.round((Number(appUiZoom) > 0 ? Number(appUiZoom) : DEFAULT_UI_ZOOM) * 100);
  const [selectedPortal, setSelectedPortal] = useState<PortalItem>(initialPortal);
  const [currentUrl, setCurrentUrl] = useState<string>(initialPortal.url);
  const [inputUrl, setInputUrl] = useState<string>(initialPortal.url);
  const [pageTitle, setPageTitle] = useState<string>(initialPortal.title);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [iframeKey, setIframeKey] = useState<number>(1);
  const [zoomFactor, setZoomFactor] = useState<number>(defaultZoomPercent);
  const [canGoBack, setCanGoBack] = useState<boolean>(false);
  const [canGoForward, setCanGoForward] = useState<boolean>(false);
  const [useProxy, setUseProxy] = useState<boolean>(true);
  const [hasIframeError, setHasIframeError] = useState<boolean>(false);
  const [iframeErrorReason, setIframeErrorReason] = useState<string>('');
  const [isHeaderCollapsed, setIsHeaderCollapsed] = useState<boolean>(false);

  // على التليفون: الموقع يتفتح لوحده في نافذة التصفح الداخلية بدل ما المستخدم
  // يدوس زرار. مرة واحدة لكل رابط، واللوحة بتفضل كاحتياطي لو ما اتفتحتش.
  const autoOpenedNativeRef = useRef<string>('');
  React.useEffect(() => {
    if (!isNativeShell || isElectron || !currentUrl) return;
    if (autoOpenedNativeRef.current === currentUrl) return;
    autoOpenedNativeRef.current = currentUrl;
    void openNativeWebView(currentUrl);
  }, [isNativeShell, isElectron, currentUrl]);

  const webHistoryRef = useRef<{ stack: string[]; index: number }>({
    stack: [initialPortal.url],
    index: 0,
  });

  // لا شاشة بيضا أبدًا: لو الإطار ما حمّلش خلال 10 ثوانٍ (موقع بيرفض العرض
  // جوه إطار، أو DNS/DNS/شهادة/مهلة) بنقول السبب والرابط ونعرض إعادة محاولة.
  useEffect(() => {
    if (isElectron) return;
    if (!currentUrl) return;
    setHasIframeError(false);
    setIframeErrorReason('');
    const timer = setTimeout(() => {
      setHasIframeError(true);
      setIframeErrorReason(
        'الموقع ما رجعش خلال 10 ثوانٍ. غالبًا بيرفض يفتح جوه إطار داخل التطبيق، أو الشبكة بطيئة/مقطوعة.'
      );
    }, 10000);
    return () => clearTimeout(timer);
  }, [currentUrl, iframeKey, isElectron]);


  const webviewRef = useRef<any>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const zoomFactorRef = useRef<number>(zoomFactor);
  const lastAppZoomRef = useRef<number>(defaultZoomPercent);
  zoomFactorRef.current = zoomFactor;

  // Keep embedded browser zoom synchronized when user updates app-wide display zoom in Settings
  useEffect(() => {
    if (lastAppZoomRef.current !== defaultZoomPercent) {
      lastAppZoomRef.current = defaultZoomPercent;
      setZoomFactor(defaultZoomPercent);
    }
  }, [defaultZoomPercent]);

  const pushWebHistory = (url: string) => {
    const h = webHistoryRef.current;
    if (h.stack[h.index] === url) return;
    const nextStack = h.stack.slice(0, h.index + 1);
    nextStack.push(url);
    webHistoryRef.current = { stack: nextStack, index: nextStack.length - 1 };
    setCanGoBack(webHistoryRef.current.index > 0);
    setCanGoForward(false);
  };

  // Compute effective iframe src in web mode
  const getIframeSource = (url: string) => {
    if (!url) return '';
    if (!useProxy) return url;
    return `/api/gov-proxy?url=${encodeURIComponent(url)}`;
  };

  // Listen to reverse-proxy navigation postMessage events in Web mode
  useEffect(() => {
    if (isElectron) return;

    const handleProxyMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (iframeRef.current?.contentWindow && event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || data.type !== 'gov-proxy-navigate') return;

      if (typeof data.url === 'string' && (data.url.startsWith('http://') || data.url.startsWith('https://'))) {
        setCurrentUrl(data.url);
        setInputUrl(data.url);
        pushWebHistory(data.url);
      }
      if (typeof data.title === 'string' && data.title.trim()) {
        setPageTitle(data.title.trim());
      }
      setIsLoading(false);
      setHasIframeError(false);
    };

    window.addEventListener('message', handleProxyMessage);
    return () => window.removeEventListener('message', handleProxyMessage);
  }, [isElectron]);

  // Apply zoomFactor to Electron webview whenever zoomFactor changes after dom-ready
  useEffect(() => {
    if (!isElectron || !webviewRef.current) return;
    try {
      if (typeof webviewRef.current.setZoomFactor === 'function') {
        webviewRef.current.setZoomFactor(zoomFactor / 100);
      }
    } catch {}
  }, [isElectron, zoomFactor]);

  // Wire up Electron Webview events for true embedded browser synchronization
  useEffect(() => {
    if (!isElectron) return;

    let cleanupEvents: (() => void) | undefined;
    const timer = setTimeout(() => {
      const webview = webviewRef.current;
      if (!webview) return;

      const applyWebviewZoom = () => {
        try {
          if (typeof webview.setZoomFactor === 'function') {
            webview.setZoomFactor(zoomFactorRef.current / 100);
          }
        } catch {}
      };

      const handleDomReady = () => {
        applyWebviewZoom();
      };

      const handleStartLoading = () => setIsLoading(true);
      const handleStopLoading = () => {
        setIsLoading(false);
        applyWebviewZoom();
        try {
          if (webview.canGoBack) setCanGoBack(webview.canGoBack());
          if (webview.canGoForward) setCanGoForward(webview.canGoForward());
        } catch {}
      };

      const handleNavigate = (e: any) => {
        if (e.url) {
          setCurrentUrl(e.url);
          setInputUrl(e.url);
          setHasIframeError(false);
        }
        applyWebviewZoom();
        try {
          if (webview.canGoBack) setCanGoBack(webview.canGoBack());
          if (webview.canGoForward) setCanGoForward(webview.canGoForward());
        } catch {}
      };

      const handleTitleUpdate = (e: any) => {
        if (e.title) setPageTitle(e.title);
      };

      const handleFailLoad = (e: any) => {
        setIsLoading(false);
        // Ignore ERR_ABORTED (-3) and subframe load failures so redirects/ads don't block main page
        if (e.errorCode === -3 || e.isMainFrame === false) return;
        setHasIframeError(true);
        console.warn('Webview did-fail-load:', e.errorCode, e.errorDescription);
      };

      webview.addEventListener('dom-ready', handleDomReady);
      webview.addEventListener('did-start-loading', handleStartLoading);
      webview.addEventListener('did-stop-loading', handleStopLoading);
      webview.addEventListener('did-navigate', handleNavigate);
      webview.addEventListener('did-navigate-in-page', handleNavigate);
      webview.addEventListener('page-title-updated', handleTitleUpdate);
      webview.addEventListener('did-fail-load', handleFailLoad);

      cleanupEvents = () => {
        try {
          webview.removeEventListener('dom-ready', handleDomReady);
          webview.removeEventListener('did-start-loading', handleStartLoading);
          webview.removeEventListener('did-stop-loading', handleStopLoading);
          webview.removeEventListener('did-navigate', handleNavigate);
          webview.removeEventListener('did-navigate-in-page', handleNavigate);
          webview.removeEventListener('page-title-updated', handleTitleUpdate);
          webview.removeEventListener('did-fail-load', handleFailLoad);
        } catch {}
      };
    }, 200);

    return () => {
      clearTimeout(timer);
      cleanupEvents?.();
    };
  }, [isElectron]);

  const navigateToUrl = (url: string, title?: string) => {
    setCurrentUrl(url);
    setInputUrl(url);
    if (title) setPageTitle(title);
    setIsLoading(true);
    setHasIframeError(false);

    if (isElectron && webviewRef.current) {
      try {
        webviewRef.current.loadURL(url);
      } catch {}
    } else {
      pushWebHistory(url);
      setIframeKey((prev) => prev + 1);
    }
  };

  const handleSelectPortal = (portal: PortalItem) => {
    setSelectedPortal(portal);
    navigateToUrl(portal.url, portal.title);
    setIsHeaderCollapsed(true);
  };

  const handleQuickService = (service: QuickService) => {
    const matchedPortal = portals.find((p) => service.url.startsWith(p.url) || p.shortTitle === service.portalName);
    if (matchedPortal) setSelectedPortal(matchedPortal);
    navigateToUrl(service.url, service.title);
    setIsHeaderCollapsed(true);
    if (onNotify) {
      onNotify(`تم فتح الخدمة: ${service.title}`);
    }
  };

  const handleGoBack = () => {
    if (isElectron && webviewRef.current) {
      try {
        if (webviewRef.current.canGoBack()) {
          webviewRef.current.goBack();
        }
      } catch {}
      return;
    }
    const h = webHistoryRef.current;
    if (h.index > 0) {
      h.index -= 1;
      const target = h.stack[h.index];
      setCurrentUrl(target);
      setInputUrl(target);
      setCanGoBack(h.index > 0);
      setCanGoForward(h.index < h.stack.length - 1);
      setIsLoading(true);
      setHasIframeError(false);
      setIframeKey((prev) => prev + 1);
    }
  };

  const handleGoForward = () => {
    if (isElectron && webviewRef.current) {
      try {
        if (webviewRef.current.canGoForward()) {
          webviewRef.current.goForward();
        }
      } catch {}
      return;
    }
    const h = webHistoryRef.current;
    if (h.index < h.stack.length - 1) {
      h.index += 1;
      const target = h.stack[h.index];
      setCurrentUrl(target);
      setInputUrl(target);
      setCanGoBack(h.index > 0);
      setCanGoForward(h.index < h.stack.length - 1);
      setIsLoading(true);
      setHasIframeError(false);
      setIframeKey((prev) => prev + 1);
    }
  };

  // على التليفون: الفتح الخارجي هو الطريق المضمون لمواقع بترفض الإطارات.
  const openExternally = (url: string) => {
    if (!url) return;
    if (isNativeShell) {
      void AndroidGovBrowser.openExternal({ url }).catch(() => setNativeOpenMessage('متصفح الجهاز ما اتفتحش. انسخ الرابط وافتحه في متصفح التليفون.'));
      return;
    }
    const cap = (window as any).Capacitor;
    const browser = cap?.Plugins?.Browser;
    if (browser?.open) {
      browser.open({ url }).catch(() => window.open(url, '_blank', 'noopener'));
      return;
    }
    const opened = window.open(url, '_blank', 'noopener');
    if (!opened) window.location.href = url;
  };

  const handleReload = () => {
    setIsLoading(true);
    setHasIframeError(false);
    if (isElectron && webviewRef.current) {
      try {
        webviewRef.current.reload();
      } catch {
        setIsLoading(false);
      }
    } else {
      setIframeKey((prev) => prev + 1);
    }
  };

  const handleHome = () => {
    handleSelectPortal(selectedPortal);
  };

  const handleNavigate = (e: React.FormEvent) => {
    e.preventDefault();
    let url = inputUrl.trim();
    if (!url) return;
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      url = `https://${url}`;
    }
    navigateToUrl(url);
    setIsHeaderCollapsed(true);
  };

  const handlePrint = () => {
    if (isElectron && webviewRef.current) {
      try {
        webviewRef.current.print();
        if (onNotify) onNotify('جاري توجيه صفحة المحكمة أو التوثيق للطابعة المكتبية...');
        return;
      } catch {}
    }
    try {
      if (iframeRef.current?.contentWindow) {
        iframeRef.current.contentWindow.print();
        return;
      }
    } catch {}
    window.print();
  };

  const handleZoomChange = (delta: number) => {
    const nextZoom = Math.min(Math.max(zoomFactor + delta, 65), 150);
    setZoomFactor(nextZoom);
    if (isElectron && webviewRef.current) {
      try {
        if (webviewRef.current.setZoomFactor) {
          webviewRef.current.setZoomFactor(nextZoom / 100);
        }
      } catch {}
    }
  };

  const handleResetZoom = () => {
    setZoomFactor(defaultZoomPercent);
    if (isElectron && webviewRef.current) {
      try {
        if (webviewRef.current.setZoomFactor) {
          webviewRef.current.setZoomFactor(defaultZoomPercent / 100);
        }
      } catch {}
    }
  };

  const handleOpenElectronWindow = (targetUrl = currentUrl) => {
    if (window.electronAPI?.openGovWindow) {
      window.electronAPI.openGovWindow(targetUrl);
      if (onNotify) {
        onNotify('تم فتح البوابة في نافذة رسمية مستقلة مع بقاء جلسة تسجيل الدخول وكلمات المرور محفوظة');
      }
      return;
    }
    // الغلاف اللي شغّال ما بيعرفش يفتح نافذة مستقلة. بنقولها بدل ما الزرار
    // يبقى ميّت: البوابة نفسها شغالة جوه البرنامج في التاب ده.
    if (onNotify) {
      onNotify('النافذة المستقلة مش متاحة في الغلاف اللي شغّال دلوقتي — البوابة مفتوحة جوه البرنامج في نفس الشاشة.');
    }
  };

  const handleCopyUrl = () => {
    navigator.clipboard.writeText(currentUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    if (onNotify) {
      onNotify('تم نسخ رابط البوابة للحافظة');
    }
  };

  const ActivePortalIcon = selectedPortal.icon;

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 p-3 liquid-glass flex flex-col gap-2 overflow-hidden transition-all'
          : 'flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-0.5 transition-all'
      }
    >
      {/* Top Header & Compact Action Keys (CSS Selector 1 — shrinks & auto-collapses after destination pick) */}
      <div
        className={`shrink-0 liquid-glass liquid-glass-card rounded-2xl border border-[#f1fcfc] shadow-[0_8px_24px_rgba(15,23,42,0.05)] transition-all ${
          isHeaderCollapsed ? 'px-3 py-2' : 'p-2.5 sm:p-3 space-y-2'
        }`}
      >
        {isHeaderCollapsed ? (
          /* Auto-Collapsed Slim Single-Row Bar */
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-white to-slate-200/80 border border-[#f1fcfc] flex items-center justify-center text-slate-800 shadow-2xs shrink-0">
                <ActivePortalIcon className="w-4 h-4 text-amber-600" />
              </div>
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <span className="font-black text-slate-900 truncate">{selectedPortal.shortTitle}</span>
                <span aria-hidden="true" className="text-slate-500 dark:text-slate-400 hidden sm:inline">·</span>
                <span className="text-[11px] text-slate-600 truncate hidden md:inline">{selectedPortal.category}</span>
                <span aria-hidden="true" className="text-slate-500 dark:text-slate-400 hidden lg:inline">·</span>
                <span className="text-[11px] font-semibold text-emerald-700 hidden lg:inline whitespace-nowrap">
                  {isElectron ? 'Chromium مدمج' : isNativeShell ? 'نافذة أندرويد مباشرة' : 'معاينة داخل الصفحة'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <select
                value={selectedPortal.id}
                onChange={(e) => {
                  const found = portals.find((p) => p.id === e.target.value);
                  if (found) handleSelectPortal(found);
                }}
                aria-label="التبديل السريع بين البوابات"
                className="liquid-glass-input rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-800 cursor-pointer"
              >
                {portals.map((portal) => (
                  <option key={portal.id} value={portal.id}>
                    {portal.shortTitle}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setIsHeaderCollapsed(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/85 hover:bg-white text-slate-800 border border-slate-200/90 text-xs font-bold shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
                title="توسيع الترويسة لعرض كل البوابات والإجراءات السريعة"
              >
                <ChevronDown className="w-3.5 h-3.5 text-amber-600" />
                <span>تغيير الوجهة</span>
              </button>

              {isElectron ? (
                <button
                  id="gov-open-detached-btn"
                  type="button"
                  onClick={() => handleOpenElectronWindow()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gradient-to-b from-white to-slate-200/85 hover:from-white hover:to-slate-200 text-slate-900 border border-[#f1fcfc] text-xs font-bold transition shadow-2xs cursor-pointer whitespace-nowrap shrink-0"
                  title="فتح البوابة في نافذة رسمية مستقلة كاملة الصلاحيات"
                >
                  <span>نافذة مستقلة</span>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-700" />
                </button>
              ) : (
                <a
                  id="gov-open-detached-btn"
                  href={currentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gradient-to-b from-white to-slate-200/85 hover:from-white hover:to-slate-200 text-slate-900 border border-[#f1fcfc] text-xs font-bold transition shadow-2xs whitespace-nowrap shrink-0"
                  title="فتح البوابة مباشرة في تبويب متصفح خارجي"
                >
                  <span>فتح خارجياً</span>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-700" />
                </a>
              )}
            </div>
          </div>
        ) : (
          /* Compact Expanded Header */
          <>
            {/* Compact Header Title Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-white to-slate-200/80 border border-[#f1fcfc] flex items-center justify-center text-slate-800 shadow-2xs shrink-0">
                  <Landmark className="w-4 h-4 text-slate-700" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm sm:text-base font-black text-slate-900 whitespace-nowrap">
                      المتصفح القضائي والحكومي المدمج
                    </h2>
                    <span aria-hidden="true" className="text-slate-500 dark:text-slate-400 hidden sm:inline">·</span>
                    <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1 whitespace-nowrap">
                      {isElectron ? (
                        <>
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          <span>محرك Chromium مدمج</span>
                        </>
                      ) : (
                        <>
                          <Laptop className="w-3 h-3 text-emerald-600" />
                          <span>{isNativeShell ? 'نافذة أندرويد مباشرة' : 'معاينة داخل الصفحة'}</span>
                        </>
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 truncate">
                    اختر البوابة للفتح المباشر أدناه مع حفظ الجلسة والكوكيز تلقائياً.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsHeaderCollapsed(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/85 hover:bg-white text-slate-700 border border-slate-200/90 text-xs font-semibold shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
                  title="ضم الترويسة لتوسيع مساحة شاشة المستعرض"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>ضم الترويسة</span>
                </button>

                {isElectron ? (
                  <button
                    id="gov-open-detached-btn"
                    type="button"
                    onClick={() => handleOpenElectronWindow()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-b from-white to-slate-200/85 hover:from-white hover:to-slate-200 text-slate-900 border border-[#f1fcfc] text-xs font-bold transition shadow-2xs cursor-pointer whitespace-nowrap shrink-0"
                    title="فتح البوابة في نافذة رسمية مستقلة كاملة الصلاحيات"
                  >
                    <span>نافذة مستقلة</span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-700" />
                  </button>
                ) : (
                  <a
                    id="gov-open-detached-btn"
                    href={currentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-b from-white to-slate-200/85 hover:from-white hover:to-slate-200 text-slate-900 border border-[#f1fcfc] text-xs font-bold transition shadow-2xs whitespace-nowrap shrink-0"
                    title="فتح البوابة مباشرة في تبويب متصفح خارجي"
                  >
                    <span>فتح مباشرة</span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-700" />
                  </a>
                )}
              </div>
            </div>

            {/* Compact Security & Session Metadata Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 rounded-lg liquid-glass-strip border border-[#f1fcfc] text-[11px]">
              <div className="flex items-center gap-1.5 text-slate-700">
                <KeyRound className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="font-semibold text-emerald-700">الجلسات محفوظة تلقائياً</span>
                <span aria-hidden="true" className="text-slate-500 dark:text-slate-400">·</span>
                <span className="truncate">
                  {isElectron ? 'جلسة GovPortals الدائمة' : 'خزانة الجلسات المشفرة TLS 1.3'}
                </span>
              </div>

              <div className="flex items-center gap-2 text-[10px] text-slate-600 whitespace-nowrap">
                <Lock className="w-3 h-3 text-emerald-600" />
                <span>تخطي قيود التضمين تلقائياً</span>
              </div>
            </div>

            {/* Compact Portal Action Keys */}
            <div className="pt-1.5 border-t border-slate-200/70 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span className="font-semibold flex items-center gap-1.5 text-slate-800">
                  <Sparkles className="w-3 h-3 text-amber-600" />
                  <span>البوابات الرسمية (تنضم الترويسة تلقائياً بعد الاختيار):</span>
                </span>
                <span className="hidden sm:inline text-[10px] text-slate-600">
                  النشطة: <strong className="text-slate-900">{selectedPortal.shortTitle}</strong>
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {portals.map((portal) => {
                  const IconComp = portal.icon;
                  const isActive = selectedPortal.id === portal.id;
                  return (
                    <button
                      key={portal.id}
                      id={`portal-btn-${portal.id}`}
                      type="button"
                      onClick={() => handleSelectPortal(portal)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'bg-gradient-to-b from-slate-200/95 via-slate-100 to-white text-slate-900 shadow-2xs border border-slate-400/70 ring-1 ring-[#f1fcfc]'
                          : 'bg-white/85 hover:bg-white text-slate-700 border border-slate-200/90 hover:border-slate-300'
                      }`}
                    >
                      <IconComp className={`w-3.5 h-3.5 ${isActive ? 'text-amber-600' : 'text-slate-600'}`} />
                      <span>{portal.shortTitle}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compact Quick Services Row */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-600 text-[10px] font-semibold whitespace-nowrap">إجراءات سريعة:</span>
              {quickServices.map((qs, i) => {
                const Icon = qs.icon;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => handleQuickService(qs)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/85 hover:bg-white border border-slate-200/90 text-slate-700 hover:text-slate-950 text-[10px] font-semibold shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Icon className="w-3 h-3 text-sky-600" />
                    <span>{qs.title}</span>
                    <ArrowUpRight className="w-2.5 h-2.5 opacity-60" />
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Embedded Integrated Web Browser Window (Prioritized Viewport Height) */}
      <div
        className={`liquid-glass rounded-2xl border border-[#f1fcfc] shadow-[0_14px_40px_rgba(15,23,42,0.08)] overflow-hidden flex flex-col transition-all ${
          isFullscreen
            ? 'flex-1 min-h-0'
            : isHeaderCollapsed
            ? 'h-[calc((100vh/var(--ui-zoom,1))-10.5rem)] min-h-[680px]'
            : 'h-[calc(78vh/var(--ui-zoom,1))] min-h-[640px]'
        }`}
      >
        {/* Browser Top Navigation & Address Bar Frame */}
        <div className="shrink-0 px-3 py-2 liquid-glass-strip border-b border-slate-200/60 flex flex-wrap items-center justify-between gap-2">
          {/* Controls: Back, Forward, Home, Reload */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              id="gov-browser-back-btn"
              onClick={handleGoBack}
              disabled={!canGoBack}
              title="الرجوع للصفحة السابقة"
              className={`p-1.5 rounded-lg border border-slate-200/90 transition ${
                canGoBack
                  ? 'bg-white/95 hover:bg-white text-slate-800 shadow-2xs cursor-pointer'
                  : 'bg-slate-100/70 text-slate-500 dark:text-slate-400 cursor-not-allowed opacity-60'
              }`}
            >
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              id="gov-browser-forward-btn"
              onClick={handleGoForward}
              disabled={!canGoForward}
              title="التقدم للأمام"
              className={`p-1.5 rounded-lg border border-slate-200/90 transition ${
                canGoForward
                  ? 'bg-white/95 hover:bg-white text-slate-800 shadow-2xs cursor-pointer'
                  : 'bg-slate-100/70 text-slate-500 dark:text-slate-400 cursor-not-allowed opacity-60'
              }`}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <button
              id="gov-browser-home-btn"
              onClick={handleHome}
              title="العودة للصفحة الرئيسية للبوابة"
              className="p-1.5 rounded-lg bg-white/95 hover:bg-white text-slate-700 hover:text-slate-950 border border-slate-200/90 shadow-2xs transition cursor-pointer"
            >
              <Home className="w-4 h-4" />
            </button>

            <button
              id="gov-browser-reload-btn"
              onClick={handleReload}
              title="إعادة تحميل الصفحة"
              className="p-1.5 rounded-lg bg-white/95 hover:bg-white text-slate-700 hover:text-slate-950 border border-slate-200/90 shadow-2xs transition cursor-pointer"
            >
              <RotateCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-sky-600' : ''}`} />
            </button>

            {/* SSL Badge */}
            <div className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50/90 border border-emerald-200 text-emerald-700 text-[10px] font-semibold">
              <Lock className="w-3 h-3 text-emerald-600" />
              <span>اتصال آمن وموثق</span>
            </div>
          </div>

          {/* Address Input Bar */}
          <form onSubmit={handleNavigate} className="flex-1 min-w-[240px] flex items-center gap-1.5">
            <div className="relative flex-1">
              <Globe className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gov-browser-url-input"
                type="text"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                placeholder="https://..."
                dir="ltr"
                className="w-full bg-white/95 border border-slate-200/90 rounded-xl pr-9 pl-3 py-1.5 text-xs text-slate-800 font-mono focus:outline-none focus:border-slate-400 shadow-inner transition truncate"
              />
            </div>

            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl bg-gradient-to-b from-white to-slate-100 hover:from-white hover:to-slate-200/80 text-slate-800 border border-slate-200/90 text-xs font-bold shadow-2xs transition cursor-pointer shrink-0"
            >
              انتقال
            </button>
          </form>

          {/* Utilities: Print, Zoom, Copy URL, Popout, Fullscreen */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
                data-print-trigger="gov-browser"
              id="gov-browser-print-btn"
              onClick={handlePrint}
              title="طباعة الصفحة أو الإيصال أو رول الجلسات مباشرة"
              className="p-1.5 rounded-lg bg-white/95 hover:bg-white text-slate-700 hover:text-slate-950 border border-slate-200/90 shadow-2xs transition cursor-pointer flex items-center gap-1 text-xs"
            >
              <Printer className="w-4 h-4" />
            </button>

            <div className="hidden md:flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-white/95 border border-slate-200/90 shadow-2xs text-[11px] text-slate-700">
              <button
                onClick={() => handleZoomChange(-10)}
                title="تصغير الخط"
                className="px-1 hover:text-slate-950 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleResetZoom}
                title={`إعادة ضبط الحجم إلى الافتراضي (${defaultZoomPercent}%)`}
                className="px-1 text-[10px] font-mono tabular-nums min-w-[2.4rem] text-center hover:text-slate-950 cursor-pointer"
              >
                {zoomFactor}%
              </button>
              <button
                onClick={() => handleZoomChange(10)}
                title="تكبير الخط"
                className="px-1 hover:text-slate-950 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              id="gov-browser-copy-btn"
              onClick={handleCopyUrl}
              title="نسخ الرابط"
              className="p-1.5 rounded-lg bg-white/95 hover:bg-white text-slate-700 hover:text-slate-950 border border-slate-200/90 shadow-2xs transition cursor-pointer flex items-center gap-1 text-xs"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            </button>

            {isElectron ? (
              <button
                id="gov-browser-popout-btn"
                onClick={() => handleOpenElectronWindow()}
                title="فتح في نافذة متصفح مستقلة"
                className="p-1.5 rounded-lg bg-white/95 hover:bg-white text-amber-600 hover:text-amber-700 border border-slate-200/90 shadow-2xs transition cursor-pointer flex items-center gap-1 text-xs"
              >
                <ExternalLink className="w-4 h-4" />
              </button>
            ) : (
              <a
                id="gov-browser-popout-btn"
                href={currentUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="فتح في تبويب متصفح خارجي"
                className="p-1.5 rounded-lg bg-white/95 hover:bg-white text-amber-600 hover:text-amber-700 border border-slate-200/90 shadow-2xs transition flex items-center gap-1 text-xs"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            )}

            <button
              id="gov-browser-fullscreen-btn"
              onClick={() => setIsFullscreen(!isFullscreen)}
              title={isFullscreen ? 'الخروج من ملء الشاشة' : 'تكبير الشاشة بالكامل'}
              className="p-1.5 rounded-lg bg-white/95 hover:bg-white text-slate-700 hover:text-slate-950 border border-slate-200/90 shadow-2xs transition cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Loading Progress Bar */}
        {isLoading && (
          <div className="w-full h-1 bg-slate-200/80 overflow-hidden">
            <div className="w-full h-full bg-gradient-to-r from-slate-300 via-sky-500 to-emerald-500 animate-pulse" />
          </div>
        )}

        {/* Browser Security Notice Bar */}
        <div className="shrink-0 px-3 py-1.5 liquid-glass-strip border-b border-slate-200/60 flex flex-wrap items-center justify-between text-[11px] text-slate-700 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0" />
            <span className="truncate">
              {isNativeShell ? 'البوابة المختارة: ' : 'أنت تتصفح حالياً: '}<strong className="text-slate-900">{pageTitle || selectedPortal.title}</strong>
            </span>
          </div>

          <div className="flex items-center gap-3 text-[10px] text-slate-600 shrink-0">
            {isElectron ? (
              <span className="text-emerald-700 flex items-center gap-1 font-semibold">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                نافذة Chromium مباشرة
              </span>
            ) : isNativeShell ? (
              <span className="font-semibold text-slate-700">اتصال مباشر من التليفون • من غير وسيط المكتب</span>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setUseProxy(!useProxy);
                    setIframeKey((prev) => prev + 1);
                    setHasIframeError(false);
                  }}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                    useProxy
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                  title="التبديل بين وسيط التخطي الداخلي للروابط والاتصال المباشر"
                >
                  {useProxy ? 'اتصال عن طريق وسيط المكتب' : '🌐 اتصال مباشر'}
                </button>

                <a
                  href={currentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-amber-700 hover:text-amber-800 font-bold underline"
                >
                  فتح مباشرة
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Browser Screen Viewport */}
        <div className="relative w-full bg-white/95 overflow-hidden flex-1 min-h-0">
          {isElectron ? (
            /* Official Native Chromium Embedded Browser in Desktop Electron EXE */
            React.createElement('webview', {
              ref: webviewRef,
              src: currentUrl,
              partition: 'persist:government_sessions',
              allowpopups: 'true',
              webpreferences: 'nativeWindowOpen=yes, contextIsolation=false',
              useragent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
              className: 'w-full h-full border-0 bg-white',
              style: { display: 'inline-flex', width: '100%', height: '100%' },
            })
          ) : (
            /* على التليفون: نافذة تصفح حقيقية بدل الإطار */
            isNativeShell ? (
              <div className="w-full min-h-0 flex flex-col items-center gap-3 p-5 pt-7 bg-white dark:bg-slate-900 text-center">
                <div className="w-14 h-14 rounded-2xl bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center border border-amber-200 dark:border-amber-400/30">
                  <Landmark className="w-7 h-7" />
                </div>
                <div className="space-y-1.5 max-w-lg">
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">المتصفح الحكومي</h3>
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 leading-relaxed">
                    دي شاشة من داخل التطبيق، مش رسالة من الموقع.
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    الموقع بيتفتح في نافذة تصفح داخلية لوحده. لو النافذة ما ظهرتش، الزرار اللي تحت بيفتحها،
                    وزرار «متصفح الجهاز» بيفتح نفس الرابط في كروم على التليفون.
                  </p>
                  <p dir="ltr" className="text-[10px] font-mono text-slate-500 dark:text-slate-400 break-all">
                    {currentUrl}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    disabled={nativeStarting}
                    onClick={() => void openNativeWebView(currentUrl)}
                    className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
                  >
                    {nativeStarting ? 'جاري فتح النافذة…' : 'فتح الموقع في المتصفح الداخلي'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openExternally(currentUrl)}
                    className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold text-xs border border-slate-200 dark:border-white/10 cursor-pointer"
                  >
                    متصفح الجهاز
                  </button>
                </div>
                {nativeOpenMessage && <p role="status" className="text-xs text-rose-700 dark:text-rose-300">{nativeOpenMessage}</p>}
              </div>
            ) : (
            <div className="w-full h-full relative overflow-auto bg-white">
              <iframe
                key={`${iframeKey}-${useProxy ? 'proxied' : 'direct'}`}
                ref={iframeRef}
                src={getIframeSource(currentUrl)}
                title={pageTitle || selectedPortal.title}
                onLoad={() => {
                  setIsLoading(false);
                  setHasIframeError(false);
                  setIframeErrorReason('');
                }}
                onError={() => {
                  setIsLoading(false);
                  setHasIframeError(true);
                  setIframeErrorReason('المتصفح الداخلي ما قدرش يجيب الصفحة (DNS أو شهادة أو حجب).');
                }}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
                referrerPolicy="no-referrer"
                className="w-full h-full border-0 bg-white"
                style={(() => {
                  const parentScale = Math.max(0.5, Number(appUiZoom) || DEFAULT_UI_ZOOM);
                  const relativeScale = (zoomFactor / 100) / parentScale;
                  if (Math.abs(relativeScale - 1) <= 0.002) {
                    return undefined;
                  }
                  const invPercent = `${(100 / relativeScale).toFixed(2)}%`;
                  return {
                    width: invPercent,
                    height: invPercent,
                    transform: `scale(${relativeScale})`,
                    transformOrigin: 'top right',
                  };
                })()}
              />
            </div>
            )
          )}

          {hasIframeError && (
            <div className="absolute inset-0 bg-gradient-to-br from-white/95 via-slate-50/95 to-slate-200/90 backdrop-blur-xl flex flex-col items-center justify-center p-6 text-center z-30 space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center border border-amber-200 shadow-xs">
                <AlertCircle className="w-8 h-8" />
              </div>
              <div className="space-y-1.5 max-w-lg">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  تعذر تحميل الصفحة داخل التطبيق
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {iframeErrorReason || 'الموقع رفض العرض داخل إطار، أو الشبكة غير متاحة.'}
                </p>
                <p dir="ltr" className="text-[10px] font-mono text-slate-500 dark:text-slate-400 break-all">
                  {currentUrl}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {isElectron ? (
                  <button
                    onClick={() => handleOpenElectronWindow()}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-b from-white to-slate-200 hover:from-white hover:to-slate-200 text-slate-900 border border-[#f1fcfc] font-bold text-xs shadow-sm transition cursor-pointer flex items-center gap-2"
                  >
                    <ExternalLink className="w-4 h-4 text-slate-700" />
                    <span>فتح في نافذة مستقلة (حفظ الجلسة)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => openExternally(currentUrl)}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-b from-white to-slate-200 hover:from-white hover:to-slate-200 text-slate-900 border border-[#f1fcfc] font-bold text-xs shadow-sm transition flex items-center gap-2 cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4 text-slate-700" />
                    <span>فتح البوابة في متصفح الجهاز</span>
                  </button>
                )}

                <button
                  onClick={handleReload}
                  className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-slate-800 font-semibold text-xs border border-slate-200 shadow-2xs transition cursor-pointer flex items-center gap-1.5"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>إعادة المحاولة</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Info */}
        <div className="shrink-0 px-3 py-1.5 liquid-glass-strip border-t border-slate-200/60 flex flex-wrap items-center justify-between text-[10px] text-slate-600 gap-2">
          <div className="flex items-center gap-1.5 text-slate-600">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>
              {isElectron
                ? 'محرك متصفح رسمي مدمج (Chromium Native View) • كلمات المرور والجلسات مسجلة ومحفوظة تلقائياً على هذا الجهاز.'
                : 'الوسيط العكسي المدمج مفعّل • يتم تمرير الكوكيز والروابط والنماذج داخلياً مع إزالة قيود التضمين.'}
            </span>
          </div>
          <div className="font-mono text-[10px] text-slate-600 truncate max-w-sm" dir="ltr">
            {currentUrl}
          </div>
        </div>
      </div>
    </div>
  );
};
