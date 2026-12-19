/**
 * إشعارات المكتبات مفتوحة المصدر اللي بتتشحن جوه التطبيق. مكان واحد للنص،
 * وبيتعرض من الإعدادات. الترخيصان (Apache 2.0 وMIT) بيسمحوا بالاستخدام في
 * تطبيق مقفول المصدر بشرط شحن الإشعارات دي.
 */
export const THIRD_PARTY_NOTICES = [
  {
    name: 'ZXing Android Embedded (com.journeyapps:zxing-android-embedded 4.3.0)',
    license: 'Apache License 2.0',
    url: 'https://github.com/journeyapps/zxing-android-embedded',
    copyright: 'Copyright (C) 2012-2022 ZXing authors, Journey Mobile',
  },
  {
    name: 'ZXing Core (com.google.zxing:core 3.3.0)',
    license: 'Apache License 2.0',
    url: 'https://github.com/zxing/zxing',
    copyright: 'Copyright (C) 2007-2013 ZXing authors',
  },
  {
    // محرّك الموديل المحلي اللي بيشتغل جوه البرنامج (llama-server.exe)
    name: 'llama.cpp (llama-server)',
    license: 'MIT License',
    url: 'https://github.com/ggml-org/llama.cpp',
    copyright: 'Copyright (c) 2023-2026 The ggml authors',
  },
  {
    // الموديل نفسه اللي بيتنزّل على جهاز المكتب ويشتغل محلياً
    name: 'Qwen3-4B (Q4_K_M)',
    license: 'Apache License 2.0',
    url: 'https://huggingface.co/Qwen/Qwen3-4B',
    copyright: 'Alibaba Cloud — Qwen team',
  },
] as const;

export const THIRD_PARTY_LICENSE_TEXTS: Record<string, string> = {
  'Apache License 2.0': 'Licensed under the Apache License, Version 2.0. You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0. Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.',
  'MIT License': 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files, to deal in the Software without restriction, subject to the condition that the above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.',
};
