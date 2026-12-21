import { type APIRequestContext, type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';
import process from 'node:process';

// The SFU/API the dev stack exposes; the e2e run points PLAYWRIGHT_BASE_URL at the matching frontend.
const apiBaseUrl = process.env.PLAYWRIGHT_API_URL ?? 'http://localhost:8081';

interface Account {
  id: string;
  accessToken: string;
  refreshToken: string;
  name: string;
  nickname: string;
}

test.describe('profile addresses', () => {
  test('a profile link opens the profile, also after a reload, and Back closes it', async ({
    browser,
    request,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const unique = uniqueSuffix();
    const alice = await registerAccount(request, `alice_${unique}`, 'Alice Profile');
    const bob = await registerAccount(request, `bob_${unique}`, 'Bob Profile');
    await makeFriends(request, alice, bob);

    const contexts: BrowserContext[] = [];
    try {
      const page = await signedInPage(browser, baseURL!, alice, contexts);

      // A deep link opens Bob's profile in the workspace, and a reload keeps it open.
      await page.goto(`/account/${bob.nickname}`);
      await expect(profilePage(page)).toContainText(bob.name, { timeout: 15_000 });
      await page.reload();
      await expect(page).toHaveURL(new RegExp(`/account/${bob.nickname}$`));
      await expect(profilePage(page)).toContainText(bob.name, { timeout: 15_000 });

      // Closing a profile that was opened from a link returns to the workspace.
      await profilePage(page).getByRole('button', { name: 'Go back' }).click();
      await expect(profilePage(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/dashboard$/);

      // Opening a profile from the workspace changes the address, and Back closes it.
      await page.goto('/dashboard?panel=friends');
      await page.locator('[data-friend-row]', { hasText: bob.name }).first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'View profile' }).click();
      await expect(page).toHaveURL(new RegExp(`/account/${bob.nickname}$`));
      await expect(profilePage(page)).toContainText(bob.name, { timeout: 15_000 });
      await page.goBack();
      await expect(profilePage(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/dashboard/);

      // The profile's own back button also returns to the route before it.
      await page.locator('[data-friend-row]', { hasText: bob.name }).first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'View profile' }).click();
      await expect(page).toHaveURL(new RegExp(`/account/${bob.nickname}$`));
      await profilePage(page).getByRole('button', { name: 'Go back' }).click();
      await expect(profilePage(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/dashboard$/);
      await page.goForward();
      await expect(profilePage(page)).toContainText(bob.name, { timeout: 15_000 });
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });

  test('my own account lives at /account/me', async ({ browser, request, baseURL }) => {
    test.setTimeout(60_000);
    const alice = await registerAccount(request, `alice_${uniqueSuffix()}`, 'Alice Own');

    const contexts: BrowserContext[] = [];
    try {
      const page = await signedInPage(browser, baseURL!, alice, contexts);

      await page.goto('/account');
      await expect(page).toHaveURL(/\/account\/me$/);
      await expect(page.locator('[data-account-log-out]')).toBeVisible({ timeout: 15_000 });

      await page.goto(`/account/${alice.nickname}`);
      await expect(page).toHaveURL(/\/account\/me$/, { timeout: 15_000 });
      await expect(page.locator('[data-account-log-out]')).toBeVisible({ timeout: 15_000 });
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });

  test('an unknown nickname shows Profile not found', async ({ browser, request, baseURL }) => {
    const unique = uniqueSuffix();
    const alice = await registerAccount(request, `alice_${unique}`, 'Alice Lost');

    const contexts: BrowserContext[] = [];
    try {
      const page = await signedInPage(browser, baseURL!, alice, contexts);
      await page.goto(`/account/nobody_${unique}`);
      await expect(profilePage(page)).toContainText('Profile not found', { timeout: 15_000 });
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });

  test('a signed-out visitor is sent to sign in first', async ({ page }) => {
    await page.goto(`/account/someone_${uniqueSuffix()}`);
    await expect(page).toHaveURL(/\/login/);
    await page.goto('/account/me');
    await expect(page).toHaveURL(/\/login/);
  });
});

function uniqueSuffix() {
  return `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
}

function profilePage(page: Page) {
  return page.getByRole('dialog', { name: 'Profile info' });
}

async function registerAccount(request: APIRequestContext, nickname: string, name: string): Promise<Account> {
  const response = await request.post(`${apiBaseUrl}/auth/register`, {
    data: { email: `${nickname}@example.com`, name, nickname, password: 'profile-address-password' },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as {
    user: { id: string };
    access_token: string;
    refresh_token: string;
  };
  return { id: body.user.id, accessToken: body.access_token, refreshToken: body.refresh_token, name, nickname };
}

async function social(
  request: APIRequestContext,
  account: Account,
  method: 'get' | 'post',
  path: string,
  data?: unknown,
) {
  const response = await request[method](`${apiBaseUrl}/social${path}`, {
    headers: { Authorization: `Bearer ${account.accessToken}`, 'Content-Type': 'application/json' },
    data,
  });
  expect(response.ok(), `${method.toUpperCase()} ${path}: ${await response.text()}`).toBeTruthy();
  return response;
}

async function makeFriends(request: APIRequestContext, requester: Account, addressee: Account) {
  await social(request, requester, 'post', '/friends', { userId: addressee.id });
  const friends = (await (await social(request, addressee, 'get', '/friends')).json()) as {
    incomingRequests: { id: string }[];
  };
  const incoming = friends.incomingRequests[0];
  expect(incoming).toBeTruthy();
  await social(request, addressee, 'post', `/friends/${incoming.id}/accept`);
}

async function signedInPage(browser: Browser, baseURL: string, account: Account, contexts: BrowserContext[]) {
  const context = await browser.newContext();
  contexts.push(context);
  const origin = new URL(baseURL);
  await context.addCookies([
    { name: 'accessToken', value: account.accessToken, domain: origin.hostname, path: '/' },
    { name: 'refreshToken', value: account.refreshToken, domain: origin.hostname, path: '/' },
  ]);
  return context.newPage();
}
