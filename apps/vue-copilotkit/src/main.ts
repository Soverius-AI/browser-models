import './styles.css';
import { GenerativeUIChart } from '@copilotkit/vue/generative-ui/chart';
import { GenerativeUIMap } from '@copilotkit/vue/generative-ui/map';
import { createApp } from 'vue';
import App from './app/App.vue';
import {
  ExpressWorkbench,
  registerPageTools,
} from '@soverius-ai/example-shared';

void registerPageTools();
ExpressWorkbench.define();
// Generative UI draws charts with Chart.js and maps with MapLibre.
createApp(App).use(GenerativeUIChart).use(GenerativeUIMap).mount('#root');
