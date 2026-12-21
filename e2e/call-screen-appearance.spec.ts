import { type Locator, type Page, expect, test } from '@playwright/test';

test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  },
});

// Harbor token values (RGB channels, see src/assets/index.css) that tell the palettes apart.
const LIGHT_SURFACE = '255 255 255';
const APP_DARK_SURFACE = '30 33 36';
/** The dark call screen's accent is a light grey; the app's dark appearance keeps a teal one. */
const CALL_DARK_ACCENT = '209 215 219';
const APP_DARK_ACCENT = '22 150 142';

const token = (locator: Locator, name: string) =>
  locator.evaluate((element, property) => getComputedStyle(element).getPropertyValue(property).trim(), name);

async function registerAndOpenWorkspace(page: Page) {
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Call Appearance Tester');
  await page.getByLabel('Nickname').fill(`callappear_${unique}`);
  await page.getByLabel('Email address').fill(`callappear-${unique}@example.com`);
  await page.getByLabel('Password', { exact: true }).fill('call-appearance-password');
  await page.getByLabel('Confirm password').fill('call-appearance-password');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  return unique;
}

async function chooseCallScreenAppearance(page: Page, name: 'Dark' | 'Light' | 'Match app') {
  await page.mouse.move(30, 30);
  await page.getByRole('button', { name: 'Open meeting actions' }).click();
  await page.getByRole('menuitem', { name: /^Appearance/ }).click();
  await page.getByRole('menuitemradio', { name }).click();
  await page.keyboard.press('Escape');
}

test.describe('call screen appearance', () => {
  test('overrides the app appearance inside the room only, and is kept across reloads', async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: 'light' });
    const unique = await registerAndOpenWorkspace(page);
    const html = page.locator('html');

    // The app is dark.
    await page.getByRole('button', { name: /\bAccount$/ }).click();
    await page.getByRole('menuitem', { name: 'Appearance' }).click();
    await page.getByRole('menuitemradio', { name: 'Dark' }).click();
    await expect(html).toHaveClass(/\bdark\b/);

    await page.goto(`/room/call-appearance-${unique}`);
    await expect(page.getByTestId('participant-tile')).toHaveCount(1, { timeout: 20_000 });
    const controls = page.locator('[data-meeting-controls]');

    // Dark is the default: today's dark call screen, with its own grey accent.
    await page.mouse.move(30, 30);
    await expect.poll(() => token(controls, '--harbor-accent')).toBe(CALL_DARK_ACCENT);

    // Light wins over the dark app inside the room, chat panel included, while the app stays dark.
    await chooseCallScreenAppearance(page, 'Light');
    await expect.poll(() => token(controls, '--harbor-surface')).toBe(LIGHT_SURFACE);
    await expect(html).toHaveClass(/\bdark\b/);
    await page.mouse.move(30, 30);
    await page.locator('[data-chat-trigger]').first().click();
    const panel = page.locator('.harbor-chat-panel');
    await expect(panel).toBeVisible();
    await expect.poll(() => token(panel, '--harbor-surface')).toBe(LIGHT_SURFACE);
    await expect(panel).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);

    // The choice is kept on this device.
    await page.reload();
    await expect(page.getByTestId('participant-tile')).toHaveCount(1, { timeout: 20_000 });
    await page.mouse.move(30, 30);
    await expect.poll(() => token(controls, '--harbor-surface')).toBe(LIGHT_SURFACE);

    // Back in the workspace, the app keeps its dark appearance, and only the mini call is light.
    await page.getByRole('button', { name: 'Back to chats' }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(html).toHaveClass(/\bdark\b/);
    await expect(html).not.toHaveClass(/meeting-immersive/);
    await expect.poll(() => token(page.locator('body'), '--harbor-surface')).toBe(APP_DARK_SURFACE);
    const miniCall = page.locator('[data-mini-call-view]');
    await expect(miniCall).toBeVisible();
    await expect.poll(() => token(miniCall, '--harbor-surface')).toBe(LIGHT_SURFACE);

    // Match app sets no palette of its own: the call screen shows the app's dark appearance.
    await miniCall.hover();
    await page.locator('[data-mini-call-expand]').click();
    await expect(page).toHaveURL(/\/room\//);
    await chooseCallScreenAppearance(page, 'Match app');
    await expect.poll(() => token(controls, '--harbor-accent')).toBe(APP_DARK_ACCENT);
    await expect(html).not.toHaveClass(/meeting-immersive/);
  });
});
