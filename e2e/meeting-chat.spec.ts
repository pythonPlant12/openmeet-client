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

test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  },
});

test.describe('meeting chat', () => {
  test('a meeting chat survives leaving and rejoining the same link', async ({ browser, request, baseURL }) => {
    test.setTimeout(180_000);
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `alice_mc_${unique}`, 'Alice Meeting');
    const bob = await registerAccount(request, `bob_mc_${unique}`, 'Bob Meeting');
    const roomPath = `/room/meeting-chat-${unique.replace('_', '-')}`;
    const roomId = roomPath.slice('/room/'.length);

    const contexts: BrowserContext[] = [];
    try {
      const alicePage = await signIn(browser, baseURL!, alice, contexts);

      // Alice opens the meeting and writes in its chat.
      await enterRoom(alicePage, roomPath, 1);
      let panel = await openChat(alicePage);
      await panel.locator('textarea').fill('Kept for later');
      await panel.locator('textarea').press('Enter');
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Kept for later' })).toBeVisible();
      const chatId = await meetingChatId(request, alice, roomId);

      // The meeting chat is never in the conversations list.
      const listed = (await (await social(request, alice, 'get', '/conversations')).json()) as { id: string }[];
      expect(listed.map((conversation) => conversation.id)).not.toContain(chatId);

      // Alice leaves, so the meeting ends. Outside the room the meeting chat is closed to her.
      await alicePage.keyboard.press('Escape');
      await alicePage.mouse.move(40, 40);
      await alicePage.getByRole('button', { name: 'End call' }).first().click();
      await expect(alicePage).toHaveURL(/\/dashboard/, { timeout: 15_000 });
      await expect
        .poll(async () => (await socialRaw(request, alice, 'get', `/conversations/${chatId}/messages`)).status(), {
          timeout: 10_000,
        })
        .toBe(403);

      // She rejoins the same link: the same meeting chat continues with its earlier messages.
      await enterRoom(alicePage, roomPath, 1);
      panel = await openChat(alicePage);
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Kept for later' })).toBeVisible({
        timeout: 10_000,
      });
      expect(await meetingChatId(request, alice, roomId)).toBe(chatId);

      // Bob joins later, sees the earlier messages, and his reply reaches Alice live.
      const bobPage = await signIn(browser, baseURL!, bob, contexts);
      await enterRoom(bobPage, roomPath, 2);
      const bobPanel = await openChat(bobPage);
      await expect(bobPanel.locator('[data-message-bubble]', { hasText: 'Kept for later' })).toBeVisible({
        timeout: 10_000,
      });
      await bobPanel.locator('textarea').fill('Hello from Bob');
      await bobPanel.locator('textarea').press('Enter');
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Hello from Bob' })).toBeVisible({
        timeout: 15_000,
      });
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });

  test('a guest reads and sends in the meeting chat and loses access after leaving', async ({
    browser,
    request,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `alice_mg_${unique}`, 'Alice Host');
    const roomPath = `/room/meeting-guest-${unique.replace('_', '-')}`;
    const roomId = roomPath.slice('/room/'.length);

    const contexts: BrowserContext[] = [];
    try {
      const alicePage = await signIn(browser, baseURL!, alice, contexts);
      await enterRoom(alicePage, roomPath, 1);
      const alicePanel = await openChat(alicePage);
      await alicePanel.locator('textarea').fill('Before the guest');
      await alicePanel.locator('textarea').press('Enter');
      await expect(alicePanel.locator('[data-message-bubble]', { hasText: 'Before the guest' })).toBeVisible();
      const chatId = await meetingChatId(request, alice, roomId);

      // A guest with no account joins under a name and opens the meeting chat with the pass from the join.
      const guestContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
      contexts.push(guestContext);
      await guestContext.addInitScript(() => sessionStorage.setItem('participantName', 'Gail Guest'));
      const guestPage = await guestContext.newPage();
      await enterRoom(guestPage, roomPath, 2);
      const guestRequest = guestPage.waitForRequest((sent) =>
        (sent.headers().authorization ?? '').startsWith('Guest '),
      );
      const guestPanel = await openChat(guestPage);
      const guestAuthorization = (await guestRequest).headers().authorization!;

      // The guest reads earlier messages and sends one, which reaches Alice under the guest's name.
      await expect(guestPanel.locator('[data-message-bubble]', { hasText: 'Before the guest' })).toBeVisible({
        timeout: 10_000,
      });
      await guestPanel.locator('textarea').fill('Hello from a guest');
      await guestPanel.locator('textarea').press('Enter');
      await expect(guestPanel.locator('[data-message-bubble]', { hasText: 'Hello from a guest' })).toBeVisible();
      const guestBubble = alicePanel.locator('[data-message-bubble]', { hasText: 'Hello from a guest' });
      await expect(guestBubble).toBeVisible({ timeout: 15_000 });
      await expect(guestBubble).toContainText('Gail Guest');
      await expect(guestBubble.locator('[data-sender-guest]')).toHaveText('Guest');

      // Alice's reply reaches the guest live.
      await alicePanel.locator('textarea').fill('Welcome, Gail');
      await alicePanel.locator('textarea').press('Enter');
      await expect(guestPanel.locator('[data-message-bubble]', { hasText: 'Welcome, Gail' })).toBeVisible({
        timeout: 15_000,
      });

      // The pass opens this meeting chat only: no other route, and not as an access token.
      const withPass = (path: string, authorization = guestAuthorization) =>
        request.get(`${apiBaseUrl}/social${path}`, { headers: { Authorization: authorization } });
      expect((await withPass(`/conversations/${chatId}/messages`)).status()).toBe(200);
      expect((await withPass('/conversations')).status()).toBe(401);
      expect((await withPass('/friends')).status()).toBe(401);
      expect((await withPass(`/conversations/${chatId}/shared/counts`)).status()).toBe(401);
      expect(
        (await request.get(`${apiBaseUrl}/auth/me`, { headers: { Authorization: guestAuthorization } })).status(),
      ).toBe(401);
      const asBearer = guestAuthorization.replace(/^Guest /, 'Bearer ');
      expect((await withPass(`/conversations/${chatId}/messages`, asBearer)).status()).toBe(401);

      // Once the guest leaves the room, the pass opens nothing.
      await guestPage.keyboard.press('Escape');
      await guestPage.mouse.move(40, 40);
      await guestPage.getByRole('button', { name: 'End call' }).first().click();
      await expect
        .poll(async () => (await withPass(`/conversations/${chatId}/messages`)).status(), { timeout: 10_000 })
        .toBe(401);
      expect((await withPass(`/conversations/${chatId}`)).status()).toBe(401);
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });
});

async function registerAccount(request: APIRequestContext, nickname: string, name: string): Promise<Account> {
  const response = await request.post(`${apiBaseUrl}/auth/register`, {
    data: { email: `${nickname}@example.com`, name, nickname, password: 'meeting-chat-password' },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = (await response.json()) as {
    user: { id: string };
    access_token: string;
    refresh_token: string;
  };
  return { id: body.user.id, accessToken: body.access_token, refreshToken: body.refresh_token, name };
}

function socialRaw(request: APIRequestContext, account: Account, method: 'get' | 'post', path: string) {
  return request[method](`${apiBaseUrl}/social${path}`, {
    headers: { Authorization: `Bearer ${account.accessToken}`, 'Content-Type': 'application/json' },
  });
}

async function social(request: APIRequestContext, account: Account, method: 'get' | 'post', path: string) {
  const response = await socialRaw(request, account, method, path);
  expect(response.ok(), `${method.toUpperCase()} ${path}: ${await response.text()}`).toBeTruthy();
  return response;
}

async function meetingChatId(request: APIRequestContext, account: Account, roomId: string) {
  const chat = (await (await social(request, account, 'post', `/meeting-rooms/${roomId}/chat`)).json()) as {
    id: string;
    kind: string;
  };
  expect(chat.kind).toBe('meeting');
  return chat.id;
}

async function signIn(browser: Browser, baseURL: string, account: Account, contexts: BrowserContext[]) {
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

async function enterRoom(page: Page, roomPath: string, people: number) {
  await page.goto(roomPath);
  await expect(page.getByTestId('participant-tile')).toHaveCount(people, { timeout: 20_000 });
}

async function openChat(page: Page) {
  await page.mouse.move(20, 20);
  await page.locator('[data-chat-trigger]').first().click();
  const panel = page.locator('.harbor-chat-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Kept with this meeting's link")).toBeVisible({ timeout: 10_000 });
  return panel;
}
