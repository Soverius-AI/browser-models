/**
 * `@soverius-ai/browser-models-tools/a2ui-express`: generative UI in A2UI Express for an agent
 * in the page. The model writes a compact notation, the A2UI agent SDK compiles it, and
 * CopilotKit draws the views (`A2uiExpress`).
 *
 * @module a2ui-express
 */
export { A2uiExpress } from './lib/express/a2ui-express.ts';
export type {
  A2uiExpressAction,
  A2uiExpressOptions,
} from './lib/express/options.ts';
export {
  A2UI_EXPRESS_EVENT,
  type A2uiExpressProgress,
} from './lib/express/progress.ts';
