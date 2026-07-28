import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui';
import { QueryProvider } from '@/hooks/query-provider';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <QueryProvider>
        <TooltipProvider delayDuration={200}>
          <App />
        </TooltipProvider>
      </QueryProvider>
    </BrowserRouter>
  </StrictMode>,
);
