/**
 * What a model would write for CopilotKit's `generateSandboxedUi` tool (Open Generative UI):
 * a small page as CSS, HTML and JavaScript. The demo engine "writes" these. The parameter order
 * is the one the tool asks for.
 */
export interface SandboxDemo {
  readonly initialHeight: number;
  readonly placeholderMessages: readonly string[];
  readonly css: string;
  readonly html: string;
  readonly jsFunctions: string;
  readonly jsExpressions: readonly string[];
}

/** "Build a tip calculator": plain HTML with two inputs and a live total. */
export const tipCalculator: SandboxDemo = {
  initialHeight: 260,
  placeholderMessages: ['Designing a tip calculator…'],
  css: `body { font-family: system-ui, sans-serif; margin: 0; padding: 16px; color: #04131d; }
.card { border: 1px solid #d4dce2; border-radius: 8px; padding: 16px; max-width: 320px; }
h2 { margin: 0 0 12px; font-size: 18px; }
label { display: block; margin-bottom: 10px; font-size: 14px; }
input { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid #d4dce2; border-radius: 6px; font-size: 14px; }
.total { margin-top: 12px; font-weight: 600; color: #004871; }`,
  html: `<div class="card">
  <h2>Tip calculator</h2>
  <label>Bill <input id="bill" type="number" value="40" min="0"></label>
  <label>Tip % <input id="tip" type="number" value="15" min="0"></label>
  <div class="total" id="total"></div>
</div>`,
  jsFunctions: `function updateTotal() {
  const bill = Number(document.getElementById('bill').value);
  const tip = Number(document.getElementById('tip').value);
  document.getElementById('total').textContent = 'Total: ' + (bill * (1 + tip / 100)).toFixed(2);
}
function initializeCalculator() {
  document.getElementById('bill').addEventListener('input', updateTotal);
  document.getElementById('tip').addEventListener('input', updateTotal);
  updateTotal();
}`,
  jsExpressions: ['initializeCalculator()'],
};

/**
 * Design guidelines for the model, for CopilotKit's `openGenerativeUI.designSkill`. CopilotKit's
 * own are written for large models; these are short and concrete, so that a small model in the
 * browser has rules to follow.
 */
export const sandboxDesignSkill = `Rules for generateSandboxedUi. Keep the page small.
- Use it only when the user asks you to build a page or an app. Never for a map or a chart: render_ui draws those. Never for what another tool already shows, such as the weather.
- css: a few plain rules.
- html: plain HTML, single quotes for attributes.
- jsFunctions: define EVERY function you call. Never leave it empty when jsExpressions calls a function.
- jsExpressions: only calls of functions from jsFunctions, for example ["draw()"].
- Show results in an element the html already has, for example <p id='result'></p>: the frame keeps the height of the first page.
- Invent sensible sample data when the user gives none. Do not ask for data.`;
