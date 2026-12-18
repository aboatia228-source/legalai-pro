import { installStorageNamespace } from './lib/storageNamespace';
import { initSecureStore } from './lib/secureStore';
import { isDemoMode, seedDemoData } from './demo/demoMode';
import { installHubFetchRewrite, isNativeShell, loadOfficeUiSecret } from './lib/hubEndpoint';
import { bootLog } from './lib/bootLog';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

installStorageNamespace();
installHubFetchRewrite();

// وضع العرض: بيانات تجريبية من غير ربط (لقطات الموقع والنسخة التجريبية بس).
if (isDemoMode()) seedDemoData();

// على التليفون بس: علامة تخلي الشريط العلوي والسفلي بلون التطبيق (شوف index.css).
if (isNativeShell()) document.documentElement.classList.add('native-shell');

// التوكن ومعرّف الجهاز بيتحملوا من التخزين المشفّر قبل أول رسم، عشان أي قراءة
// متزامنة بعد كده تلاقيهم في الذاكرة — ومفيش نسخة منهم في localStorage.
bootLog('renderer-start');
void Promise.all([initSecureStore(), loadOfficeUiSecret()]).catch((err) => {
  // فشل تحميل التوكن ما يمنعش الرسم: الشاشة بتفتح وبتقول للمستخدم إن المزامنة واقفة.
  bootLog('secret+store-failed: ' + String((err as Error)?.message || err));
}).finally(() => {
  bootLog('secret+store-ready');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  bootLog('render');
});
