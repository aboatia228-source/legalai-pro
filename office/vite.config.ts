import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  // رقم النسخة من مكان واحد: package.json. مفيش قيمة افتراضية — لو القراءة
  // فشلت أو الرقم فاضي، البناء بيقف بدل ما يعرض للمستخدم رقم قديم (1.2.1 كان
  // هنا ومش من الإصدارات اللي اتنشرت في الخط ده). قاعدة صاحب المكتب: الكمبيوتر
  // والتليفون يعرضوا نفس الرقم.
  const pkg = require('./package.json');
  const pkgVersion = String(pkg.version || '').trim();
  if (!pkgVersion) {
    throw new Error('package.json فيه version فاضي — البناء وقف بدل ما يعرض رقم نسخة غلط.');
  }
  // اللي بيتعرض للمستخدم: من package.json (displayVersion) — مكان واحد.
  const pkgDisplay = String(pkg.displayVersion || '').trim();
  const buildNumber = String(process.env.APP_BUILD_NUMBER || process.env.GITHUB_RUN_NUMBER || '0');
  // نسخة الإصدار اللي بتتبني فعلاً بتيجي من الـworkflow (version_name/version)،
  // مش من package.json، عشان الشاشة ما تقولش 1.2.2 والتطبيق يبقى 1.2.7.
  const releaseVersion = String(process.env.APP_VERSION_NAME || '').trim() || pkgVersion;
  return {
    base: './',
    define: {
      __APP_VERSION__: JSON.stringify(releaseVersion),
      __APP_DISPLAY_VERSION__: JSON.stringify(pkgDisplay || `M-${releaseVersion}`),
      __APP_BUILD__: JSON.stringify(buildNumber),
    },
    plugins: [
      {
        // مسار اختبار محصور: بيسمح للاختبار إنه يدخل البرنامج بدور معيّن.
        // موجود بس لما LEGALAI_TEST_ROLE_ENTRY=1 وقت البناء؛ في نسخة الإصدار
        // الموديول بيرجع null، والكود بيتشال من الحزمة (مش بيتقفل وقت التشغيل).
        name: 'legalai-test-role-entry',
        resolveId(id: string) {
          if (id === 'virtual:legalai-test-role-entry') return '\0virtual:legalai-test-role-entry';
          return null;
        },
        load(id: string) {
          if (id !== '\0virtual:legalai-test-role-entry') return null;
          const enabled = String(process.env.LEGALAI_TEST_ROLE_ENTRY || '') === '1';
          if (!enabled) return 'export const roleEntry = null;';
          // الدور بيتقرا وقت التشغيل من ?test_role= — الحزمة دي بتتبني للاختبار
          // بس، ونسخة الإصدار مفيهاش الموديول ده أصلاً.
          return `const __params = new URLSearchParams(window.location.search);
const __role = __params.get('test_role') || '';
export const roleEntry = __role
  ? { marker: 'LEGALAI_TEST_ROLE_ENTRY_V1', uid: 'test_' + __role, role: __role, name: 'مستخدم اختبار (' + __role + ')', branchId: 'main' }
  : null;`;
        },
      },
      {
        // لوحة الألوان في index.html كانت نسخة تالتة مكتوبة بالأرقام، وبتفضل
        // ذهبي بعد أي تغيير في themePalettes.ts. بقت بتتولد من نفس الإعدادات
        // وقت البناء، فمفيش نسخة تالتة تتفرقع.
        name: 'inject-palettes-from-config',
        transformIndexHtml: {
          order: 'pre',
          handler(html: string) {
            const { PALETTE_CONFIGS } = require('./src/config/themePalettes.ts');
            return html.replace('__PALETTES_JSON__', JSON.stringify(PALETTE_CONFIGS));
          },
        },
      },
      {
        name: 'suppress-vite-hmr-noise',
        transformIndexHtml: {
          order: 'pre',
          handler() {
            return [
              {
                tag: 'script',
                attrs: { type: 'text/javascript' },
                children: `(function(){const OrigWS=window.WebSocket;if(OrigWS){window.WebSocket=function(url,protocols){if(protocols==='vite-ping'||protocols==='vite-hmr'||(typeof url==='string'&&(url.includes('24678')||url.includes('vite')))){const emitter=new EventTarget();emitter.send=function(){};emitter.close=function(){};emitter.readyState=1;emitter.addEventListener=emitter.addEventListener.bind(emitter);emitter.removeEventListener=emitter.removeEventListener.bind(emitter);emitter.dispatchEvent=emitter.dispatchEvent.bind(emitter);setTimeout(()=>{emitter.dispatchEvent(new Event('open'));},0);return emitter;}return new OrigWS(url,protocols);};window.WebSocket.prototype=OrigWS.prototype;}const filterLog=(method)=>{const orig=console[method];if(!orig)return;console[method]=function(...args){if(args.some(a=>typeof a==='string'&&(a.includes('[vite]')||a.includes('vite:')||a.includes('vite-ping')||a.includes('WebSocket')))){return;}orig.apply(console,args);};};['error','warn','log','info','debug'].forEach(filterLog);window.addEventListener('error',function(e){if(e&&e.message&&(e.message.includes('vite')||e.message.includes('WebSocket'))){e.preventDefault();e.stopImmediatePropagation();}},true);})();`,
                injectTo: 'head-prepend',
              },
            ];
          },
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icon.svg', 'designer-signature.jpg'],
        manifest: {
          id: '/',
          name: 'المحامي الرقمي • LegalAI Pro',
          short_name: 'المحامي',
          description: 'نظام إدارة مكاتب المحاماة الرقمي - نسخة الأندرويد المرتبطة بكمبيوتر المكتب',
          theme_color: '#020617',
          background_color: '#020617',
          display: 'standalone',
          orientation: 'portrait',
          start_url: './',
          scope: './',
          dir: 'rtl',
          lang: 'ar',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          // Never answer an API path with the app shell: that turned a direct
          // GET of /api/access/whoami into a blank page in the browser.
          navigateFallbackDenylist: [/^\/api\//, /^\/sync/, /^\/p2p\//],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    // Keep the API endpoint reachable when the built UI is served with `vite preview`.
    // Without this proxy, Vite's SPA fallback returns index.html for /api requests,
    // which the scanner then tries to parse as JSON.
    preview: {
      proxy: {
        '/api': {
          target: process.env.LEGALAI_API_ORIGIN || 'http://127.0.0.1:3000',
          changeOrigin: true,
        },
      },
    },
  };
});
