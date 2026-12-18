import { expect, test, type Page } from '@playwright/test';

// Uses the scripted demo engine: headless Chromium has no built-in model.
test.beforeEach(async ({ page }) => {
  await page.goto('/?model=demo');
  await expect(page.getByTestId('model')).toContainText('demo · available');
});

test('chats through CopilotKit with the in-browser agent', async ({ page }) => {
  await send(page, 'Hello');
  await expect(page.getByText('You said: Hello')).toBeVisible();
});

test('runs a local tool and answers with its result', async ({ page }) => {
  await send(page, 'What time is it?');
  await expect(
    page.getByText(/The tool answered: \d{2}:\d{2}:\d{2}/),
  ).toBeVisible();
});

// The two tests below use examples from the CopilotKit React docs.

test('frontend tool: the documented addTodo tool updates the page', async ({
  page,
}) => {
  await send(page, 'Add a todo');
  await expect(page.locator('header li')).toHaveText('Buy milk');
});

test('generative UI: the documented weather render shows the result', async ({
  page,
}) => {
  const states = await watch(page, 'div.animate-pulse');
  await send(page, 'What is the weather in Vienna?');
  // The card from the docs example (its root has the classes "p-4 border rounded").
  const card = page.locator('div.p-4.border.rounded');
  await expect(card.getByRole('heading', { name: 'Vienna' })).toBeVisible();
  await expect(card).toContainText('Sunny');
  // While the model was still writing the call: in progress, with the city so far.
  expect(states).toContainEqual(
    expect.stringMatching(/Fetching weather for V/),
  );
});

// The two tests below use examples from the CopilotKit Angular docs, offered in every example.

test('generative UI: shows the incident card', async ({ page }) => {
  const states = await watch(page, 'p[data-testid="incident"]');
  await send(page, 'Show me incident INC-4711');

  const card = page.locator('article[data-testid="incident"]');
  await expect(card).toContainText('INC-4711');
  await expect(card).toContainText('sev1');
  // While the model was still writing the call: in progress, with the id so far.
  expect(states).toContainEqual(expect.stringMatching(/Loading incident INC/));
});

test('frontend tool: change_background changes the page', async ({ page }) => {
  await send(page, 'Change the background to light blue');

  await expect(page.locator('main')).toHaveAttribute(
    'style',
    /linear-gradient/,
  );
});

test('streaming tool call: the trip card grows while its arguments arrive', async ({
  page,
}) => {
  const states = await watch(page, '[data-testid="trip"]');
  await send(page, 'Plan a trip to Vienna');

  const card = page.getByTestId('trip');
  await expect(card).toHaveAttribute('data-status', 'complete');
  await expect(card.locator('li')).toHaveText([
    'St. Stephen’s Cathedral',
    'Schönbrunn Palace',
    'Prater',
    'Naschmarkt',
  ]);
  await expect(
    page.getByText('The tool answered: Planned 4 stops in Vienna'),
  ).toBeVisible();

  // While the model was still writing the call: the city and some, but not all, of the stops.
  expect(
    states.some(
      (text) =>
        text.includes('inProgress') &&
        text.includes('Trip to Vienna') &&
        text.includes('Schönbrunn') &&
        !text.includes('Naschmarkt'),
    ),
  ).toBe(true);
});

test('open generative UI: runs the page the model wrote in a sandboxed iframe', async ({
  page,
}) => {
  await send(page, 'Build a tip calculator');

  // CopilotKit renders the generated HTML, CSS and JavaScript with JetBrains websandbox.
  const sandbox = page.frameLocator('iframe');
  await expect(sandbox.getByRole('heading')).toHaveText('Tip calculator');
  // The generated script ran, and it reacts to input.
  await expect(sandbox.locator('#total')).toHaveText('Total: 46.00');
  await sandbox.locator('#bill').fill('100');
  await expect(sandbox.locator('#total')).toHaveText('Total: 115.00');
  await expect(page.getByText('The tool answered: UI generated')).toBeVisible();
});

test('generative UI (A2UI): the model draws a map and a chart with CopilotKit components', async ({
  page,
}) => {
  await send(page, 'Show me a map of Vienna');
  // MapLibre draws the map; each marker is a button named after its place.
  await expect(
    page.getByRole('button', { name: /Schönbrunn Palace/ }).first(),
  ).toBeVisible();
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();

  await send(page, 'Show the sales numbers');
  await expect(page.getByText('Sales by quarter')).toBeVisible();
});

test('shows which models are on this device', async ({ page }) => {
  await page.getByText('Models on this device').click();
  await expect(page.locator('tr[data-model="demo"]')).toContainText('Ready');
  await expect(page.getByTestId('storage')).toContainText(
    'Browser storage used by this site',
  );
});

test('uses a WebMCP page tool', async ({ page }) => {
  await send(page, 'What is the page title?');
  await expect(
    page.getByText(/The tool answered: .*browser-models/),
  ).toBeVisible();
});

test('shows model loading progress in the chat', async ({ page }) => {
  await send(page, 'Hello');
  await expect(page.getByText('Demo engine is ready')).toBeVisible();
});

test('A2UI Express: offers the fine-tuned models and the four samples', async ({
  page,
}) => {
  await page.goto('/?ui=express');
  // No scripted model on this side: the smaller fine-tune is the default, and a download.
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue(
    'gemmaExpressE2b',
  );
  const workbench = page.getByRole('region', {
    name: 'A2UI Express workbench',
  });
  for (const sample of [
    'Aquarium card',
    'Podcast card',
    'Fitting form',
    'Book delivery form',
  ])
    await expect(
      workbench.getByRole('button', { name: new RegExp(sample) }),
    ).toBeVisible();
  // The tools of the other side are not on the page: an Express run offers the model none.
  await expect(page.getByTestId('express-source')).toBeAttached();
});

async function send(page: Page, text: string): Promise<void> {
  const input = page.getByRole('textbox');
  await input.fill(text);
  await input.press('Enter');
}

/**
 * Records every text the elements matching `selector` show from now on. A state that lasts
 * only a few frames (a tool call that is still streaming) is easy to miss by polling.
 */
async function watch(page: Page, selector: string): Promise<string[]> {
  const seen: string[] = [];
  await page.exposeFunction('seen', (text: string) => seen.push(text));
  await page.evaluate((selector) => {
    const report = (window as unknown as { seen(text: string): void }).seen;
    new MutationObserver(() => {
      for (const element of document.querySelectorAll(selector)) {
        report(element.textContent ?? '');
      }
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, selector);
  return seen;
}
