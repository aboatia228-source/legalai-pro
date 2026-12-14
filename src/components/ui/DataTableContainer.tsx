import React from 'react';
import { useWorkspaceFullscreen } from './WorkspaceCardShell';

interface DataTableContainerProps {
  children: React.ReactNode;
  isEmpty?: boolean;
  emptyState?: React.ReactNode;
  pagination?: React.ReactNode;
  className?: string;
}

export const DataTableContainer: React.FC<DataTableContainerProps> = ({
  children,
  isEmpty = false,
  emptyState,
  pagination,
  className = '',
}) => {
  const isFullscreen = useWorkspaceFullscreen();

  return (
    <>
      <div
        className={
          isFullscreen
            ? `flex-1 min-h-0 overflow-x-auto overflow-y-auto mx-3 mb-3 mt-2 rounded-xl border border-slate-200 dark:border-white/10 flex flex-col ${className}`
            : `overflow-x-auto mx-2.5 sm:mx-3 mb-2.5 mt-1.5 rounded-xl border border-slate-200 dark:border-white/10 ${className}`
        }
      >
        {isEmpty && emptyState ? (
          <div className="flex-1 min-h-[200px] md:min-h-[200px] max-md:min-h-[96px] max-md:py-4 flex flex-col items-center justify-center p-4 md:p-8 text-center">
            {emptyState}
          </div>
        ) : (
          children
        )}
      </div>
      {pagination && (
        <div className="shrink-0 border-t border-slate-200/80 dark:border-white/10 px-4 py-2">
          {pagination}
        </div>
      )}
    </>
  );
};
