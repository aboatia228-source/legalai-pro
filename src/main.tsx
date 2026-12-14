import { installStorageNamespace } from './lib/storageNamespace';
import { installHubFetchRewrite } from './lib/hubEndpoint';
import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

installStorageNamespace();
installHubFetchRewrite();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
