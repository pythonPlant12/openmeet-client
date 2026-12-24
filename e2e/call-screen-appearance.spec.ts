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

// Harbor surface values (RGB channels, see src/assets/index.css) that tell the palettes apart.
const LIGHT_SURFACE = '255 255 255';
const DARK_SURFACE = '30 33 36';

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

async function chooseInCall(page: Page, name: 'System' | 'Dark' | 'Light') {
  await page.mouse.move(30, 30);
  await page.getByRole('button', { name: 'Open meeting actions' }).click();
  await page.getByRole('menuitem', { name: /^Appearance/ }).click();
  await page.getByRole('menuitemradio', { name }).click();
  await page.keyboard.press('Escape');
}

test.describe('call screen appearance', () => {
  test('is the app appearance, in the room, the mini call, and the popout alike', async ({ page }) => {
    test.setTimeout(90_000);
    // A plain popup stands in for Document Picture-in-Picture, which automation cannot open.
    await page.addInitScript(() => {
      Object.defineProperty(window, 'documentPictureInPicture', {
        configurable: true,
        value: { requestWindow: async () => window.open('', '', 'popup,width=400,height=250') },
      });
    });
    await page.emulateMedia({ colorScheme: 'light' });
    const unique = await registerAndOpenWorkspace(page);
    // What an older version stored for the call screen alone no longer counts.
    await page.evaluate(() => localStorage.setItem('openmeet:appearance', '{"callScreen":"dark"}'));
    const html = page.locator('html');

    await page.goto(`/room/call-appearance-${unique}`);
    await expect(page.getByTestId('participant-tile')).toHaveCount(1, { timeout: 20_000 });
    const controls = page.locator('[data-meeting-controls]');
    await page.mouse.move(30, 30);
    await expect.poll(() => token(controls, '--harbor-surface')).toBe(LIGHT_SURFACE);

    // The device switches during the call.
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => token(controls, '--harbor-surface')).toBe(DARK_SURFACE);
    await expect(html).toHaveClass(/\bdark\b/);

    // A choice in the call is the app's choice.
    await chooseInCall(page, 'Light');
    await expect.poll(() => token(controls, '--harbor-surface')).toBe(LIGHT_SURFACE);
    await expect(html).not.toHaveClass(/\bdark\b/);
    await page.mouse.move(30, 30);
    await page.locator('[data-chat-trigger]').first().click();
    const panel = page.locator('.harbor-chat-panel');
    await expect(panel).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);

    // Back in the workspace, the app and the mini call show the same, and switch together.
    await page.getByRole('button', { name: 'Back to chats' }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    const miniCall = page.locator('[data-mini-call-view]');
    await expect.poll(() => token(miniCall, '--harbor-surface')).toBe(LIGHT_SURFACE);
    const chooseInApp = async (name: 'Dark' | 'Light') => {
      await page.getByRole('button', { name: /\bAccount$/ }).click();
      await page.getByRole('menuitem', { name: 'Appearance' }).click();
      await page.getByRole('menuitemradio', { name }).click();
      await page.keyboard.press('Escape');
    };
    await chooseInApp('Dark');
    await expect.poll(() => token(miniCall, '--harbor-surface')).toBe(DARK_SURFACE);

    // An open popout follows too.
    await miniCall.hover();
    const [popout] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-mini-call-pop-out]').click()]);
    const popoutCall = popout.locator('[data-mini-call-view]');
    await expect.poll(() => token(popoutCall, '--harbor-surface')).toBe(DARK_SURFACE);
    await chooseInApp('Light');
    await expect.poll(() => token(popoutCall, '--harbor-surface')).toBe(LIGHT_SURFACE);
    await expect(popout.locator('html')).not.toHaveClass(/\bdark\b/);
  });
});
