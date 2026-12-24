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

test.describe('call chat', () => {
  test("a call's chat is the conversation it started from", async ({ browser, request, baseURL }) => {
    test.setTimeout(180_000);
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `alice_${unique}`, 'Alice Chat');
    const bob = await registerAccount(request, `bob_${unique}`, 'Bob Chat');
    await makeFriends(request, alice, bob);
    // A direct chat is listed once it has a message.
    const opened = (await (await social(request, bob, 'post', `/conversations/direct/${alice.id}`)).json()) as {
      conversation: { id: string };
    };
    const conversationId = opened.conversation.id;
    await social(request, bob, 'post', `/conversations/${conversationId}/messages`, { content: 'Before the call' });

    const contexts: BrowserContext[] = [];
    try {
      const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
      const bobPage = await openDashboardAs(browser, baseURL!, bob, contexts);

      // Alice calls Bob from their direct chat and enters the room.
      await openConversation(alicePage, 'Bob Chat');
      await alicePage.getByRole('button', { name: 'Start a call' }).click();
      await expect(alicePage).toHaveURL(/\/room\//, { timeout: 15_000 });
      await expect(alicePage.getByTestId('participant-tile')).toHaveCount(1, { timeout: 20_000 });

      // The room's chat shows the conversation, with its earlier messages.
      await alicePage.mouse.move(20, 20);
      await alicePage.locator('[data-chat-trigger]').first().click();
      const panel = alicePage.locator('.harbor-chat-panel');
      await expect(panel).toBeVisible();
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Before the call' })).toBeVisible({
        timeout: 10_000,
      });

      // A message sent during the call appears in the conversation in Bob's workspace.
      await panel.locator('[data-message-editor]').fill('Sent during the call');
      await panel.locator('[data-message-editor]').press('ControlOrMeta+Enter');
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Sent during the call' })).toBeVisible();
      await openConversation(bobPage, 'Alice Chat');
      await expect(bobPage.locator('[data-message-bubble]', { hasText: 'Sent during the call' })).toBeVisible({
        timeout: 15_000,
      });

      // And the other way round: Bob's reply from the workspace appears in the room's chat.
      await bobPage.locator('[data-chat-pane] [data-message-editor]').fill('Reply from the workspace');
      await bobPage.locator('[data-chat-pane] [data-message-editor]').press('ControlOrMeta+Enter');
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Reply from the workspace' })).toBeVisible({
        timeout: 15_000,
      });

      // With the chat closed, the chat button counts new messages, and opening the chat clears the count.
      await alicePage.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await social(request, bob, 'post', `/conversations/${conversationId}/messages`, { content: 'Are you there?' });
      await alicePage.mouse.move(40, 40);
      const chatButton = alicePage.getByRole('button', { name: 'Open chat, 1 unread messages' });
      await expect(chatButton).toBeVisible({ timeout: 15_000 });
      await chatButton.click();
      await expect(panel.locator('[data-message-bubble]', { hasText: 'Are you there?' })).toBeVisible({
        timeout: 10_000,
      });
      await expect(alicePage.getByRole('button', { name: /unread messages/ })).toHaveCount(0);
    } finally {
      await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
    }
  });
});

async function registerAccount(request: APIRequestContext, nickname: string, name: string): Promise<Account> {
  const response = await request.post(`${apiBaseUrl}/auth/register`, {
    data: { email: `${nickname}@example.com`, name, nickname, password: 'call-chat-password' },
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
  await social(request, addressee, 'post', `/friends/${incoming.id}/accept`);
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

async function openConversation(page: Page, title: string) {
  const rows = page.getByRole('navigation', { name: 'Persistent conversations' });
  await rows.locator('[data-conversation-row]', { hasText: title }).first().click();
  await expect(page.locator('#conversation-title')).toHaveText(title, { timeout: 10_000 });
}
