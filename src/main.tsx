import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (import.meta.env.MODE === 'single') {
  void import('./fonts-offline.css');
}

createRoot(document.getElementById('root')!).render(<App />);
