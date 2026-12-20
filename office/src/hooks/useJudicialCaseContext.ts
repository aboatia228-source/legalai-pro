/**
 * سياق القضية اللي بيتبعت لمحرّك الذكاء القضائي: نفس الست مدخلات من نفس
 * المصادر. كان مكرّر في كل شاشة بتستخدم المحرّك.
 */
import { useMemo } from 'react';
import { buildJudicialCaseContext } from '../lib/judicialAiClient';

type Sources = {
  clients: any[];
  sessions: any[];
  executions: any[];
  notes: any[];
  documents: any[];
};

export function useJudicialCaseContext(caseItem: any, sources: Sources) {
  const { clients, sessions, executions, notes, documents } = sources;
  return useMemo(
    () => (caseItem ? buildJudicialCaseContext({ caseItem, clients, sessions, executions, notes, documents }) : null),
    [caseItem, clients, sessions, executions, notes, documents]
  );
}
