import {createRoot} from 'react-dom/client';
import App, { downloadEmergencyProjectBackup } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

if (import.meta.env.MODE === 'single') {
  void import('./fonts-offline.css');
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary variant="app" onEmergencyExport={downloadEmergencyProjectBackup}>
    <App />
  </ErrorBoundary>
);
