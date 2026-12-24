import { type Page, type Route, expect, test } from '@playwright/test';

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

/** The pages a signed-out visitor sees. Reset and verification links without a token show their error state. */
const PUBLIC_PAGES = [
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/idea',
  '/freedom',
  '/technologies',
  '/no-such-page',
];

/**
 * Describes every visible element that breaks the dark appearance: a light, mostly opaque surface, or dark text.
 * Pictures and illustrations are not elements with a background colour, so they never count.
 */
function darkAppearanceBreaks(page: Page) {
  return page.evaluate(() => {
    const channels = (color: string) => color.match(/[\d.]+/g)?.map(Number) ?? [];
    const luminance = ([r = 0, g = 0, b = 0]: number[]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const label = (element: Element) =>
      `<${element.tagName.toLowerCase()} class="${element.getAttribute('class') ?? ''}">`;
    const isVisible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && Number(style.opacity) > 0;
    };

    const breaks: string[] = [];
    for (const element of [document.documentElement, document.body, ...document.body.querySelectorAll('*')]) {
      if (!isVisible(element)) continue;
      const style = getComputedStyle(element);
      const background = channels(style.backgroundColor);
      const rect = element.getBoundingClientRect();
      // Small dots, such as a status dot, are accents rather than surfaces.
      const isSurface = rect.width >= 24 && rect.height >= 24;
      if (isSurface && (background[3] ?? 1) >= 0.5 && luminance(background) > 0.6) {
        breaks.push(`light background ${label(element)}`);
      }
      const hasText = [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      if (hasText && luminance(channels(style.color)) < 0.3) breaks.push(`dark text ${label(element)}`);
    }
    return breaks;
  });
}

test.describe('public pages appearance', () => {
  test('before sign-in, the public pages follow a dark device with nothing left light', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });

    for (const path of PUBLIC_PAGES) {
      await page.goto(path);
      await expect(html(page), path).toHaveClass(/\bdark\b/);
      await expect(page.locator('h1').first(), path).toBeVisible();
      // Entrance animations fade content in, so keep reading colours until they settle.
      await expect.poll(() => darkAppearanceBreaks(page), { message: path }).toEqual([]);
    }
  });

  test('before sign-in, the public pages stay light on a light device', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/login');
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html(page)).toHaveClass(/\bdark\b/);
  });

  test('a dark device gets a dark sign-in page from the first frame', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.route('**/*', blockAppScripts);
    await page.goto('/login');
    await expect(html(page)).toHaveClass(/\bdark\b/);
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).toBe('rgb(17, 20, 22)');
  });
});
