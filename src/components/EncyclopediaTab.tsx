import React, { useState } from 'react';
import { isNativeShell } from '../lib/hubEndpoint';
import { 
  BookOpen, 
  FolderOpen, 
  Settings, 
  Stamp, 
  Sparkles, 
  Scroll, 
  Scale, 
  Gavel, 
  FileText,
} from 'lucide-react';
import { LegalNoticeActionModal } from './Modals/LegalNoticeActionModal';
import { CaseItem, ExecutionItem, LawyerProfile } from '../types';
import { JudicialCategory } from './JudicialAIStudio';

interface Props {
  basePath: string;
  clientsBasePath?: string;
  profile?: LawyerProfile;
  onNavigateSettings: () => void;
  onOpenFolder: (path: string, title: string) => void;
  onOpenAddNoticeModal?: () => void;
  onNavigateNotices?: () => void;
  onNavigateCases?: () => void;
  onNavigateClients?: () => void;
  onAddCase?: (newCase: Partial<CaseItem>) => void;
  onAddNotice?: (newNotice: Partial<ExecutionItem>) => void;
  onNotify?: (msg: string) => void;
  onOpenAIStudio?: (
    category?: JudicialCategory,
    draftTitle?: string
  ) => void;
}

interface CategoryItem {
  title: string;
  desc: string;
  isSpecial?: boolean;
  hasNoticeAction?: boolean;
  hasAIDraftAction?: boolean;
  aiCategory?: JudicialCategory;
  aiDraftTitle?: string;
  actionLabel?: string;
  actionType?: 'notices' | 'cases' | 'clients';
  icon?: React.ComponentType<{ className?: string }>;
}

export const EncyclopediaTab: React.FC<Props> = ({
  basePath,
  clientsBasePath,
  profile,
  onNavigateSettings,
  onOpenFolder,
  onOpenAddNoticeModal,
  onNavigateNotices,
  onNavigateCases,
  onNavigateClients,
  onAddCase,
  onAddNotice,
  onNotify,
  onOpenAIStudio,
}) => {
  const phoneMode = isNativeShell();
  const [isNoticeModalOpen, setIsNoticeModalOpen] = useState<boolean>(false);

  const openAIDraft = (cat: JudicialCategory, title?: string) => {
    onOpenAIStudio?.(cat, title);
  };

  const categories: CategoryItem[] = [
    { 
      title: 'الإعلانات والإنذارات القانونية', 
      desc: 'صيغ ونماذج الإنذارات على يد محضر، إعلانات أصل الصحيفة، إعادة الإعلان، والتكليف بالوفاء مع حاسبة مواعيد السقوط', 
      isSpecial: true,
      hasNoticeAction: true,
      actionLabel: 'إجراء',
      actionType: 'notices',
      icon: Stamp,
    },
    { 
      title: 'الموكلين', 
      desc: 'ملفات الموكلين التلقائية على الجهاز ومجلداتهم المستقلة وقوائم التوكيلات', 
      isSpecial: true,
      hasNoticeAction: false,
      actionLabel: 'الموكلين',
      actionType: 'clients',
      icon: FolderOpen,
    },
    { 
      title: 'قضايا المكتب', 
      desc: 'أرشيف ملفات ومستندات قضايا وموكلي المكتب والعرائض القضائية', 
      isSpecial: true,
      hasNoticeAction: false,
      actionLabel: 'القضايا',
      actionType: 'cases',
      icon: Gavel,
    },
    { 
      title: 'صيغ دعوي مدنية', 
      desc: 'دعاوى صحة ونفاذ، الفسخ، التعويض، والطرد ومنازعات العقود والريع مع التأصيل القضائي وأحكام النقض',
      hasAIDraftAction: true,
      aiCategory: 'civil',
      aiDraftTitle: 'دعوى صحة ونفاذ عقد بيع عقار',
      icon: FileText,
    },
    { 
      title: 'صيغ دعوى أحوال', 
      desc: 'دعاوى النفقات بأنواعها، الخلع، الطلاق للضرر، الحضانة، والرؤية وإثبات الزواج والنسب وحبس المتجمد',
      hasAIDraftAction: true,
      aiCategory: 'family',
      aiDraftTitle: 'دعوى تطليق خلعاً',
      icon: Scroll,
    },
    { 
      title: 'صيغ دعوى الجنائية', 
      desc: 'عرائض الجنح المباشرة (شيك، إيصال أمانة، تبديد منقولات)، الشكاوى، والطعن بالتزوير والتظلمات',
      hasAIDraftAction: true,
      aiCategory: 'criminal',
      aiDraftTitle: 'عريضة جنحة مباشرة خيانة أمانة (إيصال أمانة)',
      icon: Gavel,
    },
    { 
      title: 'إجراءات دعاوي', 
      desc: 'أوامر الأداء، الأوامر الوقتية، مواعيد الاستئناف، النقض، المعارضة، وسقوط الخصومة وقيد الدعاوى',
      hasAIDraftAction: true,
      aiCategory: 'order',
      aiDraftTitle: 'طلب واستصدار أمر أداء بمبلغ نقدي',
      icon: Scale,
    },
    { 
      title: 'صيغ العقود', 
      desc: 'عقود البيع، الإيجار، المقاولة، والتأسيس التجاري والشركات والوكالات والشروط الجزائية',
      hasAIDraftAction: true,
      aiCategory: 'contract',
      aiDraftTitle: 'صياغة عقد بيع ابتدائي مع الشرط الفاسخ والجزائي',
      icon: FileText,
    },
    { 
      title: 'أحكام محكمة النقض', 
      desc: 'موسوعات مبادئ الدوائر المدنية والتجارية والجنائية والعمالية ومجلس الدولة المتسقة',
      icon: BookOpen,
    },
    { 
      title: 'الدفوع القانونية', 
      desc: 'الدفوع الشكلية والموضوعية وفقاً للمرافعات والمدني والإثبات مع أسانيد النقض',
      hasAIDraftAction: true,
      aiCategory: 'civil',
      aiDraftTitle: 'صياغة الدفوع القانونية الجوهرية والشكلية',
      icon: Scale,
    },
    { 
      title: 'المذكرات القانونية', 
      desc: 'مذكرات الدفاع والرد على التقارير الختامية وإبداء الدفوع الجوهرية والطلبات الجازمة',
      hasAIDraftAction: true,
      aiCategory: 'civil',
      aiDraftTitle: 'مذكرة بدفوع وأوجه دفاع قانونية نموذجية',
      icon: FileText,
    },
  ];



  return (
    <div className="min-h-full flex flex-col">
      <div className="p-4 sm:p-5 liquid-glass liquid-glass-card rounded-2xl gap-4 fast-gpu border border-slate-200/70 dark:border-white/10 shadow-xl min-h-full flex flex-col">
        
        {/* Header */}
        <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-amber-400" />
              <span>مفاتيح الإجراءات والموسوعة القانونية والصيغ</span>
            </h3>
            {!phoneMode && (
              <p className="text-xs text-slate-800 dark:text-slate-300/80 mt-0.5">
                المسار المعتمد: <code className="text-amber-300 font-mono text-[11px] liquid-glass px-2.5 py-0.5 rounded-lg border border-slate-200/70 dark:border-white/10 shadow-inner">{basePath}</code>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Direct AI Lawsuit Studio Button */}
            <button
              onClick={() => openAIDraft('civil', 'دعوى صحة ونفاذ عقد بيع')}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 text-xs font-black transition-all shadow-md shadow-amber-500/25 cursor-pointer active:scale-95"
            >
              <Sparkles className="w-4 h-4" />
              <span>⚡ صياغة العرائض والدعاوى (AI)</span>
            </button>

            {/* Direct Procedure Button in Top Toolbar */}
            <button
              id="encyclopedia-notice-action-top-btn"
              onClick={() => setIsNoticeModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-bold transition-all border border-slate-200/70 dark:border-white/10 cursor-pointer"
            >
              <Stamp className="w-4 h-4 text-amber-400" />
              <span>إجراءات الإعلانات والإنذارات</span>
            </button>

            {!phoneMode && (
              <button
                onClick={onNavigateSettings}
                className="flex items-center gap-1.5 px-3.5 py-2 liquid-glass-btn bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 rounded-xl text-xs font-medium transition-all border border-slate-200/70 dark:border-white/10 shrink-0 self-start sm:self-auto cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5 text-amber-400" />
                <span>إعدادات المسارات</span>
              </button>
            )}
          </div>
        </div>

        {/* Categories Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 content-start">
          {categories.map((cat, idx) => {
            const folderPath = cat.title === 'الموكلين' && clientsBasePath ? clientsBasePath : `${basePath}\\${cat.title}`;
            const IconComp = cat.icon || FolderOpen;

            return (
              <div
                key={idx}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (phoneMode) {
                    // على الهاتف: نفتح الشاشة المناسبة داخل التطبيق، مش مجلد على الكمبيوتر.
                    if (cat.actionType === 'notices' && onNavigateNotices) return onNavigateNotices();
                    if (cat.actionType === 'cases' && onNavigateCases) return onNavigateCases();
                    if (cat.actionType === 'clients' && onNavigateClients) return onNavigateClients();
                    if (cat.hasAIDraftAction && onOpenAIStudio) return onOpenAIStudio(cat.aiCategory, cat.aiDraftTitle);
                    onNotify?.('هذا القسم متاح على جهاز المكتب. الأقسام المتاحة على الهاتف تفتح من القائمة.');
                    return;
                  }
                  onOpenFolder(folderPath, cat.title);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (phoneMode) {
                      if (cat.actionType === 'clients' && onNavigateClients) return onNavigateClients();
                      if (cat.actionType === 'cases' && onNavigateCases) return onNavigateCases();
                      if (cat.actionType === 'notices' && onNavigateNotices) return onNavigateNotices();
                      return;
                    }
                    onOpenFolder(folderPath, cat.title);
                  }
                }}
                title={phoneMode ? `فتح ${cat.title} داخل التطبيق` : `انقر لفتح مجلد: ${folderPath}`}
                className={`p-3.5 liquid-glass rounded-xl border transition-all flex flex-col justify-between cursor-pointer active:scale-[0.99] ${
                  cat.hasNoticeAction
                    ? 'border-amber-400/50 bg-gradient-to-br from-amber-500/[0.08] via-slate-900/60 to-slate-900/90 shadow-lg shadow-amber-500/10 ring-1 ring-amber-400/20 hover:border-amber-400'
                    : cat.hasAIDraftAction
                    ? 'border-amber-400/30 bg-gradient-to-br from-amber-500/[0.04] to-slate-900/50 hover:border-amber-400/70 shadow-md'
                    : cat.isSpecial
                    ? 'border-amber-400/30 bg-amber-500/[0.03] hover:border-amber-400/60 shadow-md'
                    : 'border-slate-200/70 dark:border-white/10 hover:border-amber-400/50 hover:shadow-[0_0_15px_var(--accent-glow)]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold text-xs sm:text-sm text-slate-100 flex items-center gap-1.5">
                      <IconComp className={`w-4 h-4 shrink-0 ${cat.hasNoticeAction || cat.hasAIDraftAction ? 'text-amber-400' : cat.isSpecial ? 'text-amber-400' : 'text-amber-300'}`} />
                      <span>{cat.title}</span>
                    </h4>

                    <FolderOpen className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
                  </div>

                  <p className="text-[11px] text-slate-500 dark:text-slate-300 mt-1.5 leading-relaxed line-clamp-2">{cat.desc}</p>
                </div>

                {!phoneMode && (
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-2 truncate dir-ltr text-right pt-1.5 border-t border-slate-200/70 dark:border-white/10" title={folderPath}>
                    {folderPath}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive Modal for Legal Notices & Warnings Procedures */}
      <LegalNoticeActionModal
        isOpen={isNoticeModalOpen}
        onClose={() => setIsNoticeModalOpen(false)}
        basePath={basePath}
        profile={profile}
        onOpenFolder={onOpenFolder}
        onOpenAddNoticeModal={onOpenAddNoticeModal}
        onNavigateNotices={onNavigateNotices}
        onNotify={onNotify}
      />


    </div>
  );
};
