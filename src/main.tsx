import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/base.css';
import './index.css';
import './styles/calendar.css';
import './styles/daily.css';
import App from './App.tsx';
import { BudgetEditingLease } from './components/Common/BudgetEditingLease';
import { ErrorBoundary } from './components/Common/ErrorBoundary';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BudgetEditingLease><App /></BudgetEditingLease>
    </ErrorBoundary>
  </StrictMode>,
);
