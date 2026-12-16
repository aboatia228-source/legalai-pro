/**
 * The app's single AI client.
 *
 * Every AI feature goes through this module, and this module only talks to the
 * office hub (`/api/ai`, `/api/ai/status`, and the hub's drafting endpoints).
 * The hub owns the model: a local Ollama server (or any OpenAI-compatible local
 * server) on the office PC. No API key, and no client data leaves the office.
 *
 * The model name is a configuration value on the hub — never hard-coded here.
 */

import { resolveHubWsUrl } from './hubEndpoint';

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiGenerateInput {
  system?: string;
  prompt?: string;
  messages?: AiMessage[];
  temperature?: number;
  maxTokens?: number;
  model?: string;
}

export interface AiGenerateOutput {
  text: string;
  model: string;
  provider: string;
}

export interface AiStatus {
  config: {
    provider: string;
    baseUrl: string;
    model: string | null;
    configured: boolean;
    localOnly: boolean;
  };
  health: {
    ok: boolean;
    provider: string;
    baseUrl: string;
    model: string | null;
    models: string[];
    detail?: string;
  };
}

function isHttpRuntime(): boolean {
  return typeof window !== 'undefined' && window.location.protocol.startsWith('http');
}

async function postJson(path: string, body: unknown, timeoutMs = 180000): Promise<any | null> {
  if (!isHttpRuntime()) return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller ? controller.signal : undefined,
    });
    return await res.json().catch(() => null);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Text generation through the hub. Throws when the local model is unavailable. */
export async function aiGenerate(input: AiGenerateInput): Promise<AiGenerateOutput> {
  const data = await postJson('/api/ai', input);
  if (!data || !data.success || !data.text) {
    throw new Error(data?.error || 'خدمة الذكاء الصناعي المحلية غير متاحة.');
  }
  return { text: String(data.text), model: String(data.model || ''), provider: String(data.provider || 'local') };
}

/** Model and backend health, for a settings screen or a diagnostics toast. */
export async function aiStatus(): Promise<AiStatus | null> {
  if (!isHttpRuntime()) return null;
  try {
    const res = await fetch('/api/ai/status');
    if (!res.ok) return null;
    return (await res.json()) as AiStatus;
  } catch {
    return null;
  }
}

export interface LawsuitDraftInput {
  category?: string;
  lawsuitType?: string;
  court?: string;
  plaintiff?: string;
  plaintiffRole?: string;
  defendant?: string;
  defendantRole?: string;
  facts?: string;
  legalArticles?: string;
  customRequests?: string;
}

/**
 * Lawsuit / petition drafting. The prompt lives on the hub so the same text is
 * used by every install; the model behind it is the local one.
 */
export async function aiDraftLawsuit(
  input: LawsuitDraftInput
): Promise<{ text: string; source: string; notice?: string }> {
  const data = await postJson('/api/ai/judicial-draft', input);
  if (!data || !data.text) {
    throw new Error(data?.error || 'تعذر توليد العريضة من النموذج المحلي.');
  }
  return { text: String(data.text), source: String(data.source || 'النموذج المحلي'), notice: data.notice };
}

/** Legal memo / defence drafting. */
export async function aiDraftMemo(input: {
  prompt: string;
  caseType?: string;
  systemPrompt?: string;
}): Promise<{ text: string; source: string; notice?: string }> {
  const data = await postJson('/api/ai/judicial-draft', input);
  if (!data || !data.text) {
    throw new Error(data?.error || 'تعذر توليد المذكرة من النموذج المحلي.');
  }
  return { text: String(data.text), source: String(data.source || 'النموذج المحلي'), notice: data.notice };
}

/** Chat with the legal assistant (role presets stay on the hub). */
export async function aiChat(input: {
  messages: AiMessage[];
  rolePreset?: 'general' | 'complex' | 'fast';
  officeContext?: Record<string, unknown>;
}): Promise<{
  text: string;
  model: string;
  actionRecommendation?: { type: string; target: string; label: string } | null;
  notice?: string;
}> {
  const data = await postJson('/api/ai/assistant-chat', input);
  if (!data || !data.text) {
    throw new Error(data?.error || 'تعذر توليد الرد من النموذج المحلي.');
  }
  return {
    text: String(data.text),
    model: String(data.model || ''),
    actionRecommendation: data.actionRecommendation || null,
    notice: data.notice,
  };
}

/** WebSocket URL for the live (text) assistant on the hub (honours the hub URL). */
export function aiLiveUrl(): string {
  if (typeof window === 'undefined') return '';
  return resolveHubWsUrl('/api/live');
}
