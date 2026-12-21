import { expect, type Page, type Route, test } from '@playwright/test';

async function registerAndOpenWorkspace(page: Page, prefix: string) {
  const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Appearance Tester');
  await page.getByLabel('Nickname').fill(`${prefix}_${unique}`);
  await page.getByLabel('Email address').fill(`${prefix}-${unique}@example.com`);
  await page.getByLabel('Password', { exact: true }).fill('appearance-password');
  await page.getByLabel('Confirm password').fill('appearance-password');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

const html = (page: Page) => page.locator('html');

/** Blocks every script except the first-paint appearance script, so the app itself never runs. */
const blockAppScripts = (route: Route) =>
  route.request().resourceType() === 'script' && !route.request().url().endsWith('/appearance.js')
    ? route.abort()
    : route.continue();

test.describe('app appearance', () => {
  test('follows the device, then keeps a choice from the profile menu across reloads', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await registerAndOpenWorkspace(page, 'appear');

    // System is the default: the app follows the device, also when it switches while the app is open.
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html(page)).toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(html(page)).not.toHaveClass(/\bdark\b/);

    await page.getByRole('button', { name: /\bAccount$/ }).click();
    await page.getByRole('menuitem', { name: 'Appearance' }).click();
    await expect(page.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('menuitemradio', { name: 'Dark' }).click();
    await expect(html(page)).toHaveClass(/\bdark\b/);

    // The choice is kept on this device, and shows from the first frame: with the app's own scripts blocked, only
    // the first-paint script runs, and the page is already dark.
    await page.reload();
    await expect(html(page)).toHaveClass(/\bdark\b/);
    await page.route('**/*', blockAppScripts);
    await page.reload();
    await expect(html(page)).toHaveClass(/\bdark\b/);
    await page.unroute('**/*', blockAppScripts);
    await page.reload();

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByRole('button', { name: /\bAccount$/ }).click();
    await page.getByRole('menuitem', { name: 'Appearance' }).click();
    await page.getByRole('menuitemradio', { name: 'Light' }).click();
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
  });

  test('the phone profile sheet offers the same three choices', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
    await registerAndOpenWorkspace(page, 'appear_phone');

    await page.getByRole('button', { name: 'Account Information' }).click();
    const sheet = page.getByRole('dialog', { name: 'Account navigation' });
    await sheet.getByRole('button', { name: /Appearance/ }).click();
    const choices = sheet.getByRole('radiogroup', { name: 'Appearance' });
    await expect(choices.getByRole('radio')).toHaveText(['System', 'Light', 'Dark']);
    await expect(choices.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
    await choices.getByRole('radio', { name: 'Dark' }).click();
    await expect(html(page)).toHaveClass(/\bdark\b/);

    await page.reload();
    await expect(html(page)).toHaveClass(/\bdark\b/);
  });
});
