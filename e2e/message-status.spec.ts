import { type APIRequestContext, type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';
import process from 'node:process';

// The SFU/API the dev stack exposes; the e2e run points PLAYWRIGHT_BASE_URL at the matching frontend.
const apiBaseUrl = process.env.PLAYWRIGHT_API_URL ?? 'http://localhost:8081';
// Live updates reach the other browsers through the social events socket, then a refetch.
const LIVE = { timeout: 15_000 };

interface Account {
  id: string;
  accessToken: string;
  refreshToken: string;
  name: string;
}

test.describe('message status', () => {
  test('a direct chat shows the clock, one tick, grey ticks once delivered, and teal ticks once read', async ({
    browser,
    request,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `status_alice_${unique}`, 'Alice Status');
    const bob = await registerAccount(request, `status_bob_${unique}`, 'Bob Status');
    await makeFriends(request, alice, bob);
    const opened = (await (await social(request, bob, 'post', `/conversations/direct/${alice.id}`)).json()) as {
      conversation: { id: string };
    };
    const conversationId = opened.conversation.id;
    await social(request, bob, 'post', `/conversations/${conversationId}/messages`, { content: 'Hi Alice' });

    const contexts: BrowserContext[] = [];
    try {
      // Bob is offline: no browser of his is open.
      const page = await openAs(browser, baseURL!, alice, `/dashboard?conversation=${conversationId}`, contexts);
      await expect(messageRow(page, 'Hi Alice')).toBeVisible();
      // Other people's messages never show a status.
      await expect(messageRow(page, 'Hi Alice').locator('[data-message-status]')).toHaveCount(0);

      // A clock while the message sends, then one tick once the server stored it.
      await page.route(`**/social/conversations/${conversationId}/messages`, async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        await route.fallback();
      });
      await sendText(page, 'Are you there?');
      await expect(status(page, 'Are you there?')).toHaveAttribute('data-status', 'sending');
      await expect(status(page, 'Are you there?')).toHaveAttribute('data-status', 'sent');
      await page.unroute(`**/social/conversations/${conversationId}/messages`);

      // Bob comes online somewhere else in the app without opening the chat: grey ticks.
      const bobPage = await openAs(browser, baseURL!, bob, '/account/me', contexts);
      await expect(status(page, 'Are you there?')).toHaveAttribute('data-status', 'delivered', LIVE);

      // Bob opens the chat: teal ticks.
      await bobPage.goto(`/dashboard?conversation=${conversationId}`);
      await expect(messageRow(bobPage, 'Are you there?')).toBeVisible();
      await expect(status(page, 'Are you there?')).toHaveAttribute('data-status', 'read', LIVE);

      // An attachment goes through the same ticks while Bob is online but not in the chat.
      await bobPage.goto('/dashboard');
      await expect(bobPage.locator('[data-conversation-row]').first()).toBeVisible();
      await sendFile(page, 'direct-notes.txt');
      await expect(status(page, 'direct-notes.txt')).toHaveAttribute('data-status', 'delivered', LIVE);
      await bobPage.goto(`/dashboard?conversation=${conversationId}`);
      await expect(messageRow(bobPage, 'direct-notes.txt')).toBeVisible();
      await expect(status(page, 'direct-notes.txt')).toHaveAttribute('data-status', 'read', LIVE);

      // A failed send keeps the message with a red "!" and Retry, and Retry sends it.
      let failNextSend = true;
      await page.route(`**/social/conversations/${conversationId}/messages`, async (route) => {
        if (route.request().method() !== 'POST' || !failNextSend) return route.fallback();
        failNextSend = false;
        await route.abort();
      });
      await sendText(page, 'Second try');
      await expect(status(page, 'Second try')).toHaveAttribute('data-status', 'failed');
      await messageRow(page, 'Second try').getByRole('button', { name: 'Retry' }).click();
      await expect(messageRow(page, 'Second try').getByRole('button', { name: 'Retry' })).toHaveCount(0);
      await expect(messageRow(page, 'Second try')).toHaveCount(1);
      // Bob has the chat open, so the message is read as soon as it arrives.
      await expect(messageRow(bobPage, 'Second try')).toBeVisible(LIVE);
      await expect(status(page, 'Second try')).toHaveAttribute('data-status', 'read', LIVE);
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });

  test('a group shows grey ticks only once every member received a message, and teal only once all read it', async ({
    browser,
    request,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `gstatus_alice_${unique}`, 'Alice Group');
    const bob = await registerAccount(request, `gstatus_bob_${unique}`, 'Bob Group');
    const carol = await registerAccount(request, `gstatus_carol_${unique}`, 'Carol Group');
    await makeFriends(request, alice, bob);
    await makeFriends(request, alice, carol);
    const group = await createGroup(request, alice, [bob.id, carol.id], `Status ${unique}`);

    const contexts: BrowserContext[] = [];
    try {
      // Bob and Carol are offline.
      const page = await openAs(browser, baseURL!, alice, `/dashboard?conversation=${group.id}`, contexts);
      await sendText(page, 'Hello team');
      await expect(status(page, 'Hello team')).toHaveAttribute('data-status', 'sent');

      // One member online is not enough for grey ticks.
      const bobPage = await openAs(browser, baseURL!, bob, '/account/me', contexts, DELIVERED_REPORT);
      await expect(status(page, 'Hello team')).toHaveAttribute('data-status', 'sent');
      const carolPage = await openAs(browser, baseURL!, carol, '/account/me', contexts);
      await expect(status(page, 'Hello team')).toHaveAttribute('data-status', 'delivered', LIVE);

      // One member reading is not enough for teal ticks.
      await openChat(bobPage, group.id);
      await expect(messageRow(bobPage, 'Hello team')).toBeVisible();
      await expect(status(page, 'Hello team')).toHaveAttribute('data-status', 'delivered');
      await carolPage.goto(`/dashboard?conversation=${group.id}`);
      await expect(messageRow(carolPage, 'Hello team')).toBeVisible();
      await expect(status(page, 'Hello team')).toHaveAttribute('data-status', 'read', LIVE);

      // An attachment: both members online outside the chat, then each opens it.
      await bobPage.goto('/dashboard');
      await carolPage.goto('/dashboard');
      await expect(bobPage.locator('[data-conversation-row]').first()).toBeVisible();
      await expect(carolPage.locator('[data-conversation-row]').first()).toBeVisible();
      await sendFile(page, 'group-notes.txt');
      await expect(status(page, 'group-notes.txt')).toHaveAttribute('data-status', 'delivered', LIVE);
      await openChat(bobPage, group.id);
      await expect(messageRow(bobPage, 'group-notes.txt')).toBeVisible();
      await expect(status(page, 'group-notes.txt')).toHaveAttribute('data-status', 'delivered');
      await carolPage.goto(`/dashboard?conversation=${group.id}`);
      await expect(messageRow(carolPage, 'group-notes.txt')).toBeVisible();
      await expect(status(page, 'group-notes.txt')).toHaveAttribute('data-status', 'read', LIVE);
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });
});

// The response to a member's report that every message reached their device.
const DELIVERED_REPORT = '/social/conversations/delivered';

/** Opens the conversation and waits until loading its latest messages marked it read. */
async function openChat(page: Page, conversationId: string) {
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/social/conversations/${conversationId}/messages`,
    ),
    page.goto(`/dashboard?conversation=${conversationId}`),
  ]);
}

function messageRow(page: Page, text: string) {
  return page.locator('li[data-message-sequence]').filter({ hasText: text });
}

function status(page: Page, text: string) {
  return messageRow(page, text).locator('[data-message-status]');
}

async function sendText(page: Page, text: string) {
  const composer = page.locator('[data-composer-bar] [data-message-editor]');
  await composer.fill(text);
  await composer.press('ControlOrMeta+Enter');
}

async function sendFile(page: Page, fileName: string) {
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: fileName, mimeType: 'text/plain', buffer: Buffer.from(`Notes for ${fileName}`) });
  await page.locator('[data-composer-bar] [data-message-editor]').press('ControlOrMeta+Enter');
}

async function registerAccount(request: APIRequestContext, nickname: string, name: string): Promise<Account> {
  const response = await request.post(`${apiBaseUrl}/auth/register`, {
    data: { email: `${nickname}@example.com`, name, nickname, password: 'message-status-password' },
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

async function openAs(
  browser: Browser,
  baseURL: string,
  account: Account,
  path: string,
  contexts: BrowserContext[],
  /** An API path whose response the page load waits for. */
  waitForPath?: string,
) {
  const context = await browser.newContext();
  contexts.push(context);
  const origin = new URL(baseURL);
  await context.addCookies([
    { name: 'accessToken', value: account.accessToken, domain: origin.hostname, path: '/' },
    { name: 'refreshToken', value: account.refreshToken, domain: origin.hostname, path: '/' },
  ]);
  const page = await context.newPage();
  const response = waitForPath
    ? page.waitForResponse((candidate) => new URL(candidate.url()).pathname === waitForPath)
    : Promise.resolve(null);
  await Promise.all([response, page.goto(path)]);
  return page;
}
