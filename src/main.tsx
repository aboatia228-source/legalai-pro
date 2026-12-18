import { installStorageNamespace } from './lib/storageNamespace';
import { isDemoMode, seedDemoData } from './demo/demoMode';
import { installHubFetchRewrite, isNativeShell } from './lib/hubEndpoint';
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
