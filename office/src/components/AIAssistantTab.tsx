import React, { useEffect, useState } from 'react';
import { BookOpen, CalendarClock, FileSearch, FolderTree, Scale, Stamp } from 'lucide-react';
import {
  CaseItem,
  Client,
  DocumentItem,
  ExecutionItem,
  LawyerProfile,
  NoteItem,
  Session,
  TabId,
} from '../types';
import { JudicialDraftSeed } from '../lib/judicialAiClient';
import { JudicialAIStudio, JudicialCategory } from './JudicialAIStudio';
import { CaseIntelligenceAnalyzer } from './CaseIntelligenceAnalyzer';
import { LegalDeadlinesResearcher } from './LegalDeadlinesResearcher';

type JudicialWorkspaceMode = 'studio' | 'analyzer' | 'deadlines';

interface Props {
  onNavigateTab?: (tab: TabId) => void;
  onOpenCaseModal?: () => void;
  onOpenClientModal?: () => void;
  onOpenSessionModal?: () => void;
  onOpenTransactionModal?: () => void;
  onAddCase?: (newCase: Partial<CaseItem>) => void;
  onAddNotice?: (newNotice: Partial<ExecutionItem>) => void;
  onAddSession?: (session: Omit<Session, 'id'>) => void;
  onAddNote?: (note: Omit<NoteItem, 'id'>) => void;
  onNotify?: (msg: string) => void;
  initialCategory?: JudicialCategory;
  initialType?: string;
  draftSeed?: JudicialDraftSeed | null;
  profile?: LawyerProfile;
  onSaveProfile?: (profile: LawyerProfile) => void;
  cases?: CaseItem[];
  clients?: Client[];
  sessions?: Session[];
  executions?: ExecutionItem[];
  notes?: NoteItem[];
  documents?: DocumentItem[];
  clientsCount?: number;
  casesCount?: number;
  todaySessionsCount?: number;
  financeBalance?: number;
  officeName?: string;
}

export const AIAssistantTab: React.FC<Props> = ({
  onNavigateTab,
  onAddCase,
  onAddNotice,
  onAddSession,
  onAddNote,
  onNotify,
  initialCategory,
  initialType,
  draftSeed = null,
  profile,
  onSaveProfile,
  cases = [],
  clients = [],
  sessions = [],
  executions = [],
  notes = [],
  documents = [],
}) => {
  const [workspaceMode, setWorkspaceMode] = useState<JudicialWorkspaceMode>('studio');
  const [localDraftSeed, setLocalDraftSeed] = useState<JudicialDraftSeed | null>(draftSeed);

  useEffect(() => {
    if (draftSeed) {
      setLocalDraftSeed(draftSeed);
      setWorkspaceMode('studio');
    }
  }, [draftSeed]);

  const handleExportToDraftStudio = (seed: Omit<JudicialDraftSeed, 'id'>) => {
    setLocalDraftSeed({ ...seed, id: Date.now() });
    setWorkspaceMode('studio');
    onNotify?.('تم نقل التحليل والدفوع إلى استوديو الصياغة الرسمية A4');
  };

  return (
    <div className="flex flex-col gap-3 animate-fadeIn" dir="rtl">
      {/* Top Bar & Workspace Mode Switcher */}
      <div
        style={{ borderColor: '#f1fcfc' }}
        className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 liquid-glass liquid-glass-card rounded-2xl border shadow-[0_8px_28px_rgba(15,23,42,0.06)] shrink-0"
      >
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="text-xs text-slate-800 dark:text-slate-100 font-bold whitespace-nowrap">
            منظومة الذكاء القضائي
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setWorkspaceMode('studio')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                workspaceMode === 'studio'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Scale className="w-3.5 h-3.5" />
              <span>استوديو الصياغة A4</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('analyzer')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                workspaceMode === 'analyzer'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileSearch className="w-3.5 h-3.5" />
              <span>تحليل القضايا والمستندات</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('deadlines')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                workspaceMode === 'deadlines'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>المواعيد والسوابق والإجراءات</span>
            </button>
          </div>
        </div>

        {onNavigateTab && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('cases')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gradient-to-b from-white to-slate-100/90 hover:from-white hover:to-slate-200/80 text-slate-800 border border-[#f1fcfc] shadow-xs text-[11px] font-bold transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <FolderTree className="w-3.5 h-3.5 text-slate-700" />
              <span>قضايا المكتب</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('execution-notices')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gradient-to-b from-white to-slate-100/90 hover:from-white hover:to-slate-200/80 text-slate-800 border border-[#f1fcfc] shadow-xs text-[11px] font-bold transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <Stamp className="w-3.5 h-3.5 text-slate-700" />
              <span>جدول الإعلانات</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('encyclopedia')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gradient-to-b from-white to-slate-100/90 hover:from-white hover:to-slate-200/80 text-slate-800 border border-[#f1fcfc] shadow-xs text-[11px] font-bold transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <BookOpen className="w-3.5 h-3.5 text-slate-700" />
              <span>الموسوعة القضائية</span>
            </button>
          </div>
        )}
      </div>

      {workspaceMode === 'studio' && (
        <JudicialAIStudio
          mode="tab"
          initialCategory={initialCategory}
          initialType={initialType}
          profile={profile}
          onSaveProfile={onSaveProfile}
          cases={cases}
          clients={clients}
          sessions={sessions}
          executions={executions}
          notes={notes}
          documents={documents}
          draftSeed={localDraftSeed}
          onAddCase={onAddCase}
          onAddNotice={onAddNotice}
          onAddNote={onAddNote}
          onNotify={onNotify}
        />
      )}

      {workspaceMode === 'analyzer' && (
        <CaseIntelligenceAnalyzer
          cases={cases}
          clients={clients}
          sessions={sessions}
          executions={executions}
          notes={notes}
          documents={documents}
          onExportToDraftStudio={handleExportToDraftStudio}
          onAddNotice={onAddNotice}
          onAddSession={onAddSession}
          onAddNote={onAddNote}
          onNotify={onNotify}
        />
      )}

      {workspaceMode === 'deadlines' && (
        <LegalDeadlinesResearcher
          cases={cases}
          clients={clients}
          sessions={sessions}
          executions={executions}
          notes={notes}
          documents={documents}
          onAddNotice={onAddNotice}
          onAddSession={onAddSession}
          onAddNote={onAddNote}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};

export default AIAssistantTab;
