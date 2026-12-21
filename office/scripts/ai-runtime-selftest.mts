/**
 * فحص سريع لإعدادات الذكاء الصناعي المدمجة: الموديل الافتراضي، القيم المثبتة،
 * وتنضيف وسوم التفكير من رد الموديل.
 * بيتشغّل بـ: npx tsx scripts/ai-runtime-selftest.mts
 */
import assert from 'node:assert';
import { DEFAULT_MODEL, resolveAiConfig, stripReasoning } from '../src/server/aiService';

const OPEN = '<' + 'think>';
const CLOSE = '<' + '/think>';

let passed = 0;
let failed = 0;

function check(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (err: any) {
    failed += 1;
    console.log(`  FAIL ${name}: ${err?.message || err}`);
  }
}

const saved = { ...process.env };

function clearEnv() {
  for (const key of [
    'LEGALAI_AI_PROVIDER',
    'LEGALAI_AI_MODEL',
    'LEGALAI_AI_TEMPERATURE',
    'LEGALAI_AI_MAX_TOKENS',
    'LEGALAI_AI_TIMEOUT_MS',
    'LEGALAI_AI_BASE_URL',
  ]) {
    delete process.env[key];
  }
}

function restoreEnv() {
  for (const key of Object.keys(process.env)) {
    if (!(key in saved)) delete process.env[key];
  }
  Object.assign(process.env, saved);
}

console.log('AI runtime settings');

check('default model is the bundled qwen3-4b', () => {
  clearEnv();
  assert.strictEqual(DEFAULT_MODEL, 'qwen3-4b');
  assert.strictEqual(resolveAiConfig().model, 'qwen3-4b');
});

check('CPU-friendly defaults are pinned', () => {
  clearEnv();
  const cfg = resolveAiConfig();
  assert.strictEqual(cfg.temperature, 0.3);
  assert.strictEqual(cfg.maxTokens, 900);
  assert.strictEqual(cfg.timeoutMs, 300000);
  assert.strictEqual(cfg.provider, 'ollama');
});

check('environment still wins over the default', () => {
  clearEnv();
  process.env.LEGALAI_AI_MODEL = 'other-model';
  process.env.LEGALAI_AI_TEMPERATURE = '0.1';
  process.env.LEGALAI_AI_MAX_TOKENS = '1200';
  process.env.LEGALAI_AI_TIMEOUT_MS = '60000';
  process.env.LEGALAI_AI_PROVIDER = 'openai';
  const cfg = resolveAiConfig();
  assert.strictEqual(cfg.model, 'other-model');
  assert.strictEqual(cfg.temperature, 0.1);
  assert.strictEqual(cfg.maxTokens, 1200);
  assert.strictEqual(cfg.timeoutMs, 60000);
  assert.strictEqual(cfg.provider, 'openai');
});

check('explicit overrides win over the environment', () => {
  clearEnv();
  process.env.LEGALAI_AI_MODEL = 'other-model';
  const cfg = resolveAiConfig({ model: 'qwen3-4b' });
  assert.strictEqual(cfg.model, 'qwen3-4b');
});

console.log('Reasoning stripping');

check('plain text is untouched', () => {
  assert.strictEqual(stripReasoning('بسم الله الرحمن الرحيم'), 'بسم الله الرحمن الرحيم');
});

check('a complete think block is removed', () => {
  const raw = OPEN + 'أفكر في الدفوع' + CLOSE + '\n\nالبند الأول:';
  assert.strictEqual(stripReasoning(raw), 'البند الأول:');
});

check('two think blocks are both removed', () => {
  const raw = OPEN + 'أول' + CLOSE + 'نص' + OPEN + 'تاني' + CLOSE + 'آخر';
  assert.strictEqual(stripReasoning(raw), 'نص آخر');
});

check('an unterminated think block drops its tail', () => {
  const raw = 'البند الأول: صح.\n' + OPEN + 'لسه بفكر';
  assert.strictEqual(stripReasoning(raw), 'البند الأول: صح.');
});

check('a reply that is only thinking becomes empty', () => {
  assert.strictEqual(stripReasoning(OPEN + 'تفكير بس' + CLOSE), '');
});

check('empty input stays empty', () => {
  assert.strictEqual(stripReasoning(''), '');
});

restoreEnv();

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
