import { StrictMode } from 'react';
import * as ReactDOM from 'react-dom/client';
import './styles.css';
import App from './app/app';
import {
  ExpressWorkbench,
  registerPageTools,
} from '@soverius-ai/example-shared';

void registerPageTools();
ExpressWorkbench.define();

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement,
);

root.render(
  <StrictMode>
    <App />
  </StrictMode>,
);
