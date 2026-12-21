import React, { useEffect, createContext, useContext } from 'react';

const WorkspaceFullscreenContext = createContext<boolean>(false);

export const useWorkspaceFullscreen = () => useContext(WorkspaceFullscreenContext);

interface WorkspaceCardShellProps {
  isFullscreen?: boolean;
  onCloseFullscreen?: () => void;
  fitContentHeight?: boolean;
  children: React.ReactNode;
  className?: string;
}

export const WorkspaceCardShell: React.FC<WorkspaceCardShellProps> = ({
  isFullscreen = false,
  onCloseFullscreen,
  fitContentHeight = false,
  children,
  className = '',
}) => {
  useEffect(() => {
    if (!isFullscreen || !onCloseFullscreen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseFullscreen();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isFullscreen, onCloseFullscreen]);

  if (isFullscreen) {
    return (
      <WorkspaceFullscreenContext.Provider value={true}>
        <div className="fixed inset-0 z-[100] p-3 sm:p-5 overflow-hidden bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-2xl flex flex-col animate-in fade-in duration-150">
          <div
            className={`flex-1 min-h-0 liquid-glass liquid-glass-card rounded-2xl border border-amber-400/35 shadow-[0_25px_70px_rgba(0,0,0,0.45)] flex flex-col overflow-hidden${className ? ` ${className}` : ''}`}
          >
            {children}
          </div>
        </div>
      </WorkspaceFullscreenContext.Provider>
    );
  }

  return (
    <WorkspaceFullscreenContext.Provider value={false}>
      <div
        className={`w-full ${fitContentHeight ? '' : 'min-h-full'} liquid-glass liquid-glass-card rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-xl flex flex-col fast-gpu${className ? ` ${className}` : ''}`}
      >
        {children}
      </div>
    </WorkspaceFullscreenContext.Provider>
  );
};
