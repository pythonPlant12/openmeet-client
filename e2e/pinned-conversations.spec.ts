import { type APIRequestContext, type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';
import process from 'node:process';

// The SFU/API the dev stack exposes; the e2e run points PLAYWRIGHT_BASE_URL at the matching frontend.
const apiBaseUrl = process.env.PLAYWRIGHT_API_URL ?? 'http://localhost:8081';

interface Account {
  id: string;
  accessToken: string;
  refreshToken: string;
  name: string;
}

test.describe('pinned conversations', () => {
  test('pins sort first in every view, sync to other devices, stop at 5, and survive a reload', async ({
    browser,
    request,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `pin_alice_${unique}`, 'Alice Pin');
    const bob = await registerAccount(request, `pin_bob_${unique}`, 'Bob Pin');
    await makeFriends(request, alice, bob);
    // Six groups with Bob, so Alice can leave one. They are created one after another, so the last is the most
    // recently active.
    const createPinGroup = (index: number) => createGroup(request, alice, [bob.id], `Pin ${index} ${unique}`);
    const g1 = await createPinGroup(1);
    const g2 = await createPinGroup(2);
    const g3 = await createPinGroup(3);
    const g4 = await createPinGroup(4);
    const g5 = await createPinGroup(5);
    const g6 = await createPinGroup(6);
    // A direct chat is listed once it has a message; it is the most recently active chat.
    const opened = (await (await social(request, alice, 'post', `/conversations/direct/${bob.id}`)).json()) as {
      conversation: { id: string };
    };
    await social(request, alice, 'post', `/conversations/${opened.conversation.id}/messages`, { content: 'hi' });
    const segmentTitle = `Seg ${unique.slice(-6)}`;
    await social(request, alice, 'post', '/segments', { title: segmentTitle, conversationIds: [g1.id, g3.id] });

    const contexts: BrowserContext[] = [];
    try {
      const page = await openDashboardAs(browser, baseURL!, alice, contexts);
      const otherDevice = await openDashboardAs(browser, baseURL!, alice, contexts);
      await expect(rowNames(page).first()).toHaveText(/Bob Pin/);
      await expect(page.locator('[data-conversation-pinned]')).toHaveCount(0);

      // Pin from the right-click menu: the chat moves to the top with a pin icon, here and on the other device.
      await pin(page, g1.title);
      await expect(rowNames(page).first()).toHaveText(new RegExp(g1.title));
      await expect(row(page, g1.title).locator('[data-conversation-pinned]')).toBeVisible();
      await expect(rowNames(otherDevice).first()).toHaveText(new RegExp(g1.title), { timeout: 10_000 });
      await expect(row(otherDevice, g1.title).locator('[data-conversation-pinned]')).toBeVisible();

      // The newest pin comes first.
      await pin(page, g2.title);
      await expect(rowNames(page).nth(0)).toHaveText(new RegExp(g2.title));
      await expect(rowNames(page).nth(1)).toHaveText(new RegExp(g1.title));

      // Group chats keep the pinned chats on top; Friends chats has none of them.
      await page.getByRole('button', { name: 'Show group chats' }).click();
      await expect(rowNames(page).nth(0)).toHaveText(new RegExp(g2.title));
      await expect(rowNames(page).nth(1)).toHaveText(new RegExp(g1.title));
      await expect(rowNames(page).nth(2)).toHaveText(new RegExp(g6.title));
      await page.getByRole('button', { name: 'Show friends chats' }).click();
      await expect(rowNames(page).first()).toHaveText(/Bob Pin/);
      await page.getByRole('button', { name: 'Show all chats' }).click();

      // A segment keeps its pinned chat above a more recently active one.
      await page.getByRole('group', { name: 'Chat segments' }).getByRole('button', { name: segmentTitle }).click();
      await expect(rowNames(page)).toHaveCount(2);
      await expect(rowNames(page).nth(0)).toHaveText(new RegExp(g1.title));
      await expect(rowNames(page).nth(1)).toHaveText(new RegExp(g3.title));
      await page.getByRole('group', { name: 'Chat segments' }).getByRole('button', { name: 'All chats' }).click();

      // Unpin from the long-press menu: the chat returns to its place without the icon.
      await longPress(page, g2.title);
      await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click();
      await expect(row(page, g2.title).locator('[data-conversation-pinned]')).toHaveCount(0);
      await expect(rowNames(page).nth(0)).toHaveText(new RegExp(g1.title));
      await expect(rowNames(page).nth(1)).toHaveText(/Bob Pin/);

      // With 5 pins, Pin is disabled with the hint.
      for (const group of [g2, g3, g4, g5]) await pin(page, group.title);
      await expect(page.locator('[data-conversation-pinned]')).toHaveCount(5);
      await openMenu(page, g6.title);
      const disabledPin = page.getByRole('menuitem', { name: /^Pin/ });
      await expect(disabledPin).toBeDisabled();
      await expect(disabledPin).toContainText('You can pin up to 5 chats');
      await page.keyboard.press('Escape');

      // The server rejects a sixth pin too.
      const sixth = await request.post(`${apiBaseUrl}/social/conversations/${g6.id}/pin`, {
        headers: { Authorization: `Bearer ${alice.accessToken}` },
      });
      expect(sixth.status()).toBe(409);
      expect(await sixth.text()).toBe('You can pin up to 5 chats');

      // The pins and their order survive a reload.
      await page.reload();
      for (const [index, group] of [g5, g4, g3, g2, g1].entries()) {
        await expect(rowNames(page).nth(index)).toHaveText(new RegExp(group.title));
      }
      await expect(page.locator('[data-conversation-pinned]')).toHaveCount(5);

      // Leaving a group removes its pin, so Pin is available again.
      await social(request, alice, 'post', `/conversations/groups/${g5.id}/leave`);
      await expect(row(page, g5.title)).toHaveCount(0, { timeout: 10_000 });
      await expect(page.locator('[data-conversation-pinned]')).toHaveCount(4);
      await openMenu(page, g6.title);
      await expect(page.getByRole('menuitem', { name: /^Pin/ })).toBeEnabled();
      await expect(page.getByText('You can pin up to 5 chats')).toHaveCount(0);
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });
});

function rowNames(page: Page) {
  return page.getByRole('navigation', { name: 'Persistent conversations' }).locator('[data-conversation-row]');
}

function row(page: Page, title: string) {
  return rowNames(page).filter({ hasText: title });
}

async function openMenu(page: Page, title: string) {
  await row(page, title).click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
}

async function pin(page: Page, title: string) {
  await openMenu(page, title);
  await page.getByRole('menuitem', { name: /^Pin/ }).click();
  await expect(row(page, title).locator('[data-conversation-pinned]')).toBeVisible();
}

async function longPress(page: Page, title: string) {
  const target = row(page, title);
  await target.dispatchEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'touch' });
  await target.evaluate(() => new Promise((resolve) => window.setTimeout(resolve, 800)));
  await target.dispatchEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'touch' });
  await expect(page.getByRole('menu')).toBeVisible();
}

async function registerAccount(request: APIRequestContext, nickname: string, name: string): Promise<Account> {
  const response = await request.post(`${apiBaseUrl}/auth/register`, {
    data: { email: `${nickname}@example.com`, name, nickname, password: 'pinned-chats-password' },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as {
    user: { id: string };
    access_token: string;
    refresh_token: string;
  };
  return { id: body.user.id, accessToken: body.access_token, refreshToken: body.refresh_token, name };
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
  await social(request, addressee, 'post', `/friends/${incoming!.id}/accept`);
}

async function createGroup(request: APIRequestContext, creator: Account, memberIds: string[], title: string) {
  const response = await social(request, creator, 'post', '/conversations/groups', {
    title,
    accessPolicy: 'open',
    memberIds,
  });
  return (await response.json()) as { id: string; title: string };
}

async function openDashboardAs(browser: Browser, baseURL: string, account: Account, contexts: BrowserContext[]) {
  const context = await browser.newContext();
  contexts.push(context);
  const origin = new URL(baseURL);
  await context.addCookies([
    { name: 'accessToken', value: account.accessToken, domain: origin.hostname, path: '/' },
    { name: 'refreshToken', value: account.refreshToken, domain: origin.hostname, path: '/' },
  ]);
  const page = await context.newPage();
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/dashboard/);
  return page;
}
