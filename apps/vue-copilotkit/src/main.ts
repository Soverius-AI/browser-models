import './styles.css';
import { createApp } from 'vue';
import App from './app/App.vue';
import {
  ExpressWorkbench,
  registerPageTools,
} from '@soverius-ai/example-shared';

void registerPageTools();
ExpressWorkbench.define();
createApp(App).mount('#root');
