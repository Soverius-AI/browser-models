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

test('draws a map with the CopilotKit Map component', async ({ page }) => {
  await send(page, 'Show me a map of Vienna');
  // MapLibre draws the map; each marker is a button named after its place.
  await expect(
    page.getByRole('button', { name: /Schönbrunn Palace/ }).first(),
  ).toBeVisible();
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
});

test('draws a chart with the CopilotKit Chart component', async ({ page }) => {
  await send(page, 'Show the sales numbers');
  await expect(page.getByText('Sales by quarter')).toBeVisible();
});

test('draws a sign-up card with the CopilotKit form components', async ({
  page,
}) => {
  // The prompt of the docs playground.
  await send(
    page,
    'Build a sign-up card with a title, a text field for the name, a select for the country, a checkbox for the newsletter, a slider for the age, a badge and a submit button',
  );
  await expect(page.getByText('Create your account')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Name' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Country' })).toBeVisible();
  await expect(
    page.getByRole('checkbox', { name: 'Send me the newsletter' }),
  ).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Age' })).toBeVisible();
  await expect(page.getByText('Free plan')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign up' })).toBeVisible();
});

test('shows which models are on this device', async ({ page }) => {
  await page.getByText('Models on this device').click();
  await expect(page.locator('tr[data-model="demo"]')).toContainText('Ready');
  await expect(page.getByTestId('storage')).toContainText(
    'Browser storage used by this site',
  );
});

test('shows model loading progress in the chat', async ({ page }) => {
  await send(page, 'Hello');
  await expect(page.getByText('Demo engine is ready')).toBeVisible();
});

test('shows how much context the chat takes', async ({ page }) => {
  const context = page.getByTestId('context');
  await expect(context).toHaveText('Context: no answer yet');
  await send(page, 'Hello');
  await expect(page.getByText('You said: Hello')).toBeVisible();
  await expect(context).toHaveText(/Context [\d,]+ tokens/);
});

async function send(page: Page, text: string): Promise<void> {
  const input = page.getByRole('textbox');
  await input.fill(text);
  await input.press('Enter');
}
