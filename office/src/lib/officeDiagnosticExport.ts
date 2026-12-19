import { APP_VERSION_NUMERIC } from './appVersion';
import type { OfficeSyncReport, OfficeSyncStep } from '../hooks/useOfficeSyncEngine';

function healthStep(step: OfficeSyncStep | undefined) {
  if (!step) return null;
  const at = Date.parse(step.at);
  return {
    at: Number.isFinite(at) ? new Date(at).toISOString() : null,
    elapsedMs: Number.isFinite(step.ms) && step.ms >= 0 ? Math.round(step.ms) : null,
    httpStatus: Number.isInteger(step.status) && step.status >= 100 && step.status <= 599 ? step.status : null,
    completed: step.ok === true,
  };
}

export function makeOfficeDiagnosticExport(report: OfficeSyncReport, now = new Date()) {
  // Never spread state here. Request paths, details, logs, record counts,
  // document names and device identities are deliberately not exported.
  return {
    schema: 'legalai-office-diagnostics-v1',
    exportedAt: now.toISOString(),
    appVersion: /^\d+(?:\.\d+){2}$/.test(APP_VERSION_NUMERIC) ? APP_VERSION_NUMERIC : 'unknown',
    officeStoreRead: healthStep(report.read),
    officeStoreWrite: healthStep(report.write),
  };
}

export function downloadOfficeDiagnostics(report: OfficeSyncReport) {
  const content = JSON.stringify(makeOfficeDiagnosticExport(report), null, 2) + '\n';
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'legalai-office-diagnostics.json' });
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}
