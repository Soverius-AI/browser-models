import {
  Skills,
  type Skill,
  type ToolPrepare,
} from '@soverius-ai/browser-models-tools';

/** Whether a page's scripts call `chart()`, or Chart.js's `new Chart()`. */
const CALLS_CHART = /(?<![\w$.])chart\s*\(/;
const CALLS_CHART_JS = /(?<![\w$.])Chart\s*\(/;
/** Whether a page loads Chart.js itself. */
const LOADS_CHART_JS = /chart(\.umd)?(\.min)?\.js/i;

/**
 * How to draw a chart with `generateSandboxedUi`. The model reads the instructions; `prepare`
 * adds the code they promise to a page that draws a chart, so the model only writes the call
 * with its data.
 */
class ChartsSkill implements Skill {
  /**
   * The script a page gets: `chart()`, and Chart.js loaded for it. No comments in it: it
   * travels in the call.
   * - `drawChart` draws in a box of fixed height that is there at once, on a canvas of its own:
   *   CopilotKit sizes the sandbox once, and the page's rules for its canvas would not fit.
   * - The box takes the place of the canvas the page names, or of the room the page left for a
   *   chart: an empty canvas, or an empty div named for a chart.
   * - `Chart` is `drawChart` until Chart.js has loaded, for a page that calls `new Chart()`.
   */
  static readonly #CODE = `function drawChart(item, config) {
  var place = typeof item === 'string' ? document.getElementById(item) : item && (item.canvas || item);
  var box = document.createElement('div');
  box.style.cssText = 'position: relative; height: 300px';
  box.dataset.chart = '';
  if (place) place.replaceWith(box);
  else document.body.appendChild(box);
  var canvas = box.appendChild(document.createElement('canvas'));
  config.options = Object.assign({}, config.options, { maintainAspectRatio: false });
  var loaded = function () { return window.Chart && window.Chart !== drawChart; };
  if (!loaded() && !document.getElementById('chart-js')) {
    var script = document.createElement('script');
    script.id = 'chart-js';
    script.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.5.0/dist/chart.umd.min.js';
    document.head.appendChild(script);
  }
  (function draw() {
    if (!loaded()) { setTimeout(draw, 50); return; }
    new window.Chart(canvas, config);
  })();
}
var Chart = window.Chart || drawChart;
function chart(type, labels, values, label) {
  var room = [].filter.call(document.body.querySelectorAll('canvas, div[id*=chart i], div[class*=chart i]'), function (el) {
    return !el.closest('[data-chart]') && (el.tagName === 'CANVAS' || !el.childElementCount && !el.textContent.trim());
  })[0];
  if (room && room.tagName !== 'CANVAS') room = room.appendChild(document.createElement('canvas'));
  var round = type === 'pie' || type === 'doughnut';
  drawChart(room, {
    type: type,
    data: { labels: labels, datasets: [{ label: label || '', data: values }] },
    options: {
      plugins: { legend: { display: round || Boolean(label) } },
      scales: round ? {} : { y: { beginAtZero: true } },
    },
  });
}`;

  readonly name = 'charts';
  readonly description =
    'Read before you draw a chart with generateSandboxedUi.';
  readonly instructions = `Every generateSandboxedUi page has a function chart(type, labels, values, label) that draws a chart with Chart.js. Do not define it, do not load Chart.js, write no canvas: write a heading in html and call chart() in jsExpressions, once per chart. A whole call:
{"name": "generateSandboxedUi", "arguments": {"html": "<h3>Visitors</h3>", "jsExpressions": ["chart('bar', ['Mon', 'Tue', 'Wed'], [12, 19, 7], 'Visitors')"]}}
type: 'bar', 'line', 'pie' or 'doughnut', with one number per label. 'scatter' takes points instead: [{ x: 1, y: 3 }].
When the user gives no data, invent sensible numbers and draw the chart: do not ask for data.`;
  readonly prepare: readonly ToolPrepare[] = [
    {
      tool: 'generateSandboxedUi',
      prepare: (args) => ChartsSkill.#withCode(args),
    },
  ];

  /**
   * The page with the code, when its scripts call `chart()`, or Chart.js without loading it.
   * After the model's functions, so a `chart()` of its own does not replace this one.
   */
  static #withCode(
    args: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    const functions = String(args['jsFunctions'] ?? '');
    const scripts = `${functions}\n${JSON.stringify(args['jsExpressions'] ?? [])}`;
    const page = `${String(args['html'] ?? '')}\n${functions}`;
    const needed =
      CALLS_CHART.test(scripts) ||
      (CALLS_CHART_JS.test(scripts) && !LOADS_CHART_JS.test(page));
    if (!needed || functions.includes(ChartsSkill.#CODE)) return args;
    return { ...args, jsFunctions: `${functions}\n${ChartsSkill.#CODE}` };
  }
}

/**
 * The skills of the examples: what a small model needs to know about a library, read only when
 * a task needs it.
 */
export const exampleSkills = new Skills([new ChartsSkill()]);
