import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  expect,
  test,
} from '@playwright/test';
import process from 'node:process';

// The SFU/API the dev stack exposes; the e2e run points PLAYWRIGHT_BASE_URL at the matching frontend.
const apiBaseUrl = process.env.PLAYWRIGHT_API_URL ?? 'http://localhost:8081';

// The smallest valid zip: an empty archive (end of central directory record only).
const EMPTY_ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...Array.from({ length: 18 }, () => 0)]);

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
      await panel.locator('[data-message-editor]').fill('Kept for later');
      await panel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Kept for later' })).toBeVisible();
      const chatId = await meetingChatId(request, alice, roomId);

      // The meeting chat is never in the conversations list.
      const listed = (await (await social(request, alice, 'get', '/conversations')).json()) as { id: string }[];
      expect(listed.map((conversation) => conversation.id)).not.toContain(chatId);

      // Alice leaves, so the meeting ends. Outside the room she can still read the meeting chat, but not write.
      await leaveRoom(alicePage);
      await expectReadOnly(request, alice, roomId, chatId);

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
      await bobPanel.locator('[data-message-editor]').fill('Hello from Bob');
      await bobPanel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Hello from Bob' })).toBeVisible({
        timeout: 15_000,
      });
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });

  test('reopened from meeting history, the meeting chat is read-only', async ({ browser, request, baseURL }) => {
    test.setTimeout(180_000);
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `alice_mh_${unique}`, 'Alice History');
    const carol = await registerAccount(request, `carol_mh_${unique}`, 'Carol History');
    const roomPath = `/room/meeting-history-${unique.replace('_', '-')}`;
    const roomId = roomPath.slice('/room/'.length);

    const contexts: BrowserContext[] = [];
    try {
      const alicePage = await signIn(browser, baseURL!, alice, contexts);

      // Alice writes in the meeting chat and shares a file there.
      await enterRoom(alicePage, roomPath, 1);
      const panel = await openChat(alicePage);
      await panel.locator('[data-message-editor]').fill('Notes from the meeting');
      await panel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Notes from the meeting' })).toBeVisible();
      const chatId = await meetingChatId(request, alice, roomId);
      const upload = await request.post(`${apiBaseUrl}/social/conversations/${chatId}/messages/attachments`, {
        headers: { Authorization: `Bearer ${alice.accessToken}` },
        multipart: {
          content: 'Shared file',
          file: { name: 'notes.zip', mimeType: 'application/zip', buffer: EMPTY_ZIP },
        },
      });
      expect(upload.ok(), await upload.text()).toBeTruthy();

      await leaveRoom(alicePage);
      await expectReadOnly(request, alice, roomId, chatId);

      // Someone who never joined the meeting cannot open its chat.
      expect((await socialRaw(request, carol, 'post', `/meeting-rooms/${roomId}/chat`)).status()).toBe(403);
      expect((await socialRaw(request, carol, 'get', `/conversations/${chatId}/messages`)).status()).toBe(403);

      // From meeting history Alice opens the meeting chat: she reads it and opens its file, with no composer.
      await alicePage.goto('/dashboard?panel=calls');
      await alicePage.locator('[data-call-item]').first().click();
      await alicePage.locator('[data-call-meeting-chat]').click();
      const chat = alicePage.locator('[data-meeting-chat]');
      await expect(chat.locator('[data-message-bubble]', { hasText: 'Notes from the meeting' })).toBeVisible({
        timeout: 10_000,
      });
      await expect(chat.locator('[data-chat-read-only]')).toBeVisible();
      await expect(chat.locator('[data-message-editor]')).toHaveCount(0);
      const download = alicePage.waitForEvent('download');
      await chat.getByRole('button', { name: 'Download notes.zip' }).click();
      expect((await download).suggestedFilename()).toBe('notes.zip');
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
      // A guest with no account joins first, alone, under a name. Guests never create a meeting chat, so the pass
      // from the join opens none yet.
      const guestContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
      contexts.push(guestContext);
      await guestContext.addInitScript(() => sessionStorage.setItem('participantName', 'Gail Guest'));
      const guestPage = await guestContext.newPage();
      const guestOpen = guestPage.waitForResponse(
        (response) =>
          response.url().endsWith(`/meeting-rooms/${roomId}/chat`) &&
          (response.request().headers().authorization ?? '').startsWith('Guest '),
      );
      await enterRoom(guestPage, roomPath, 1);
      const firstOpen = await guestOpen;
      expect(firstOpen.status()).toBe(404);
      const guestAuthorization = firstOpen.request().headers().authorization!;
      const openAsGuest = () =>
        request.post(`${apiBaseUrl}/social/meeting-rooms/${roomId}/chat`, {
          headers: { Authorization: guestAuthorization },
        });
      expect((await openAsGuest()).status()).toBe(404);

      // A signed-in person who is not in the room cannot create it either.
      expect((await socialRaw(request, alice, 'post', `/meeting-rooms/${roomId}/chat`)).status()).toBe(403);

      // Alice joins, which creates the meeting chat, and writes in it.
      const alicePage = await signIn(browser, baseURL!, alice, contexts);
      await enterRoom(alicePage, roomPath, 2);
      const alicePanel = await openChat(alicePage);
      await alicePanel.locator('[data-message-editor]').fill('Before the guest');
      await alicePanel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
      await expect(alicePanel.locator('[data-message-bubble]', { hasText: 'Before the guest' })).toBeVisible();
      const chatId = await meetingChatId(request, alice, roomId);
      expect((await openAsGuest()).status()).toBe(200);

      // The guest's chat opens once it exists.
      const guestPanel = await openChat(guestPage);

      // The guest reads Alice's message and sends one, which reaches Alice under the guest's name.
      await expect(guestPanel.locator('[data-message-bubble]', { hasText: 'Before the guest' })).toBeVisible({
        timeout: 10_000,
      });
      await guestPanel.locator('[data-message-editor]').fill('Hello from a guest');
      await guestPanel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
      await expect(guestPanel.locator('[data-message-bubble]', { hasText: 'Hello from a guest' })).toBeVisible();
      const guestBubble = alicePanel.locator('[data-message-bubble]', { hasText: 'Hello from a guest' });
      await expect(guestBubble).toBeVisible({ timeout: 15_000 });
      await expect(guestBubble).toContainText('Gail Guest');
      await expect(guestBubble.locator('[data-sender-guest]')).toHaveText('Guest');

      // Alice's reply reaches the guest live.
      await alicePanel.locator('[data-message-editor]').fill('Welcome, Gail');
      await alicePanel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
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

  test('message status in a meeting chat counts everyone else who was in the room, guests included', async ({
    browser,
    request,
    baseURL,
  }) => {
    test.setTimeout(240_000);
    const live = { timeout: 15_000 };
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `alice_ms_${unique}`, 'Alice Status');
    const bob = await registerAccount(request, `bob_ms_${unique}`, 'Bob Status');
    const carol = await registerAccount(request, `carol_ms_${unique}`, 'Carol Status');
    const roomPath = `/room/meeting-status-${unique.replace('_', '-')}`;

    const contexts: BrowserContext[] = [];
    try {
      // Alice is alone: her message goes to nobody, so it stays at one tick whoever joins later.
      const alicePage = await signIn(browser, baseURL!, alice, contexts);
      await enterRoom(alicePage, roomPath, 1);
      const alicePanel = await openChat(alicePage);
      await sendInPanel(alicePanel, 'Before anyone');
      await expect(panelStatus(alicePanel, 'Before anyone')).toHaveAttribute('data-status', 'sent');

      // Bob and a guest join with their chats closed. The guest's delivery report is slow to arrive.
      const bobPage = await signIn(browser, baseURL!, bob, contexts);
      await enterRoom(bobPage, roomPath, 2);
      const guestContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
      contexts.push(guestContext);
      await guestContext.addInitScript(() => sessionStorage.setItem('participantName', 'Gail Status'));
      const guestPage = await guestContext.newPage();
      await guestPage.route('**/social/conversations/delivered', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        await route.fallback();
      });
      await enterRoom(guestPage, roomPath, 3);

      // One tick until both have received it, then grey ticks.
      await sendInPanel(alicePanel, 'Hello room');
      await expect(panelStatus(alicePanel, 'Hello room')).toHaveAttribute('data-status', 'sent');
      await expect(panelStatus(alicePanel, 'Hello room')).toHaveAttribute('data-status', 'delivered', live);

      // Bob reading is not enough for teal ticks; the guest reading too is.
      const bobPanel = await openChat(bobPage);
      await expect(panelRow(bobPanel, 'Hello room')).toBeVisible(live);
      await expect(panelStatus(alicePanel, 'Hello room')).toHaveAttribute('data-status', 'delivered');
      const guestPanel = await openChat(guestPage);
      await expect(panelRow(guestPanel, 'Hello room')).toBeVisible(live);
      await expect(panelStatus(alicePanel, 'Hello room')).toHaveAttribute('data-status', 'read', live);

      // An attachment reaches teal ticks once both, who have the chat open, read it.
      await alicePanel
        .locator('input[type="file"]')
        .first()
        .setInputFiles({ name: 'room-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Room notes') });
      await alicePanel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
      await expect(panelRow(bobPanel, 'room-notes.txt')).toBeVisible(live);
      await expect(panelRow(guestPanel, 'room-notes.txt')).toBeVisible(live);
      await expect(panelStatus(alicePanel, 'room-notes.txt')).toHaveAttribute('data-status', 'read', live);

      // The guest leaves and Carol joins later. Neither changes the ticks of earlier messages.
      await guestPage.keyboard.press('Escape');
      await guestPage.mouse.move(40, 40);
      await guestPage.getByRole('button', { name: 'End call' }).first().click();
      const carolPage = await signIn(browser, baseURL!, carol, contexts);
      await enterRoom(carolPage, roomPath, 3);
      await sendInPanel(bobPanel, 'After the guest left');
      await expect(panelRow(alicePanel, 'After the guest left')).toBeVisible(live);
      await expect(panelStatus(alicePanel, 'Hello room')).toHaveAttribute('data-status', 'read');
      await expect(panelStatus(alicePanel, 'room-notes.txt')).toHaveAttribute('data-status', 'read');
      await expect(panelStatus(alicePanel, 'Before anyone')).toHaveAttribute('data-status', 'sent');
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });
});

function panelRow(panel: Locator, text: string) {
  return panel.locator('li[data-message-sequence]').filter({ hasText: text });
}

function panelStatus(panel: Locator, text: string) {
  return panelRow(panel, text).locator('[data-message-status]');
}

async function sendInPanel(panel: Locator, text: string) {
  await panel.locator('[data-message-editor]').fill(text);
  await panel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
  await expect(panelRow(panel, text)).toBeVisible();
}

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

async function leaveRoom(page: Page) {
  await page.keyboard.press('Escape');
  await page.mouse.move(40, 40);
  await page.getByRole('button', { name: 'End call' }).first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 });
}

/** Outside a live session a person who joined reads the meeting chat, and the server rejects their sends. */
async function expectReadOnly(request: APIRequestContext, account: Account, roomId: string, chatId: string) {
  // The leave reaches meeting history a moment after it happens.
  await expect
    .poll(
      async () =>
        (
          (await (await social(request, account, 'get', `/meeting-sessions/rooms/${roomId}/summary`)).json()) as {
            status: string;
          }
        ).status,
      { timeout: 10_000 },
    )
    .toBe('ended');
  const send = await request.post(`${apiBaseUrl}/social/conversations/${chatId}/messages`, {
    headers: { Authorization: `Bearer ${account.accessToken}` },
    data: { content: 'Written after the meeting' },
  });
  expect(send.status()).toBe(403);
  expect((await socialRaw(request, account, 'get', `/conversations/${chatId}/messages`)).status()).toBe(200);
}
