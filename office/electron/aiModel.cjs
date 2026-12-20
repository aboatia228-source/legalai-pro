'use strict';
/**
 * الموديل المحلي وإعداداته — مكان واحد بيتشارك فيه غلاف إلكترون وسكربت
 * التشغيل اللي بيشتغل في نسخة Tauri. مفيش أي اعتماد على إلكترون هنا.
 */
const MODEL = {
  id: 'jais3-3.7b',
  fileName: 'Jais-3-3.7B-Q4_K_M.gguf',
  url: 'https://huggingface.co/IFM/Jais-3-3.7B-GGUF/resolve/main/Jais-3-3.7B-Q4_K_M.gguf',
  sizeBytes: 3156606176,
  sha256: 'd2039e169049f0646f79bc27aec82ffc0842ff9af1bf75bfc16628929636e09a',
};

const SETTINGS = {
  contextSize: 4096,
  parallel: 1,
  temperature: 0.3,
  maxTokens: 900,
  timeoutMs: 300000,
};

module.exports = { MODEL, SETTINGS };
