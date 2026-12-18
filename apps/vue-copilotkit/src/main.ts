import './styles.css';
import { GenerativeUIMap } from '@copilotkit/vue/generative-ui/map';
import { createApp } from 'vue';
import App from './app/App.vue';
import {
  ExpressExample,
  ExpressWorkbench,
  registerPageTools,
} from '@soverius-ai/example-shared';

void registerPageTools();
ExpressWorkbench.define();
const app = createApp(App);
// A2UI Express draws maps with MapLibre.
if (ExpressExample.enabled) app.use(GenerativeUIMap);
app.mount('#root');
