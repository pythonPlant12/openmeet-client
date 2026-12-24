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

// The smallest valid zip: an empty archive (end of central directory record only).
const EMPTY_ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...Array.from({ length: 18 }, () => 0)]);

test.describe('chat attachments', () => {
  test('a zip sends from the file picker and by drag and drop, and the recipient downloads it', async ({
    browser,
    request,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const alice = await registerAccount(request, `zip_alice_${unique}`, 'Alice Zip');
    const bob = await registerAccount(request, `zip_bob_${unique}`, 'Bob Zip');
    await makeFriends(request, alice, bob);
    // A direct chat is listed once it has a message.
    const opened = (await (await social(request, bob, 'post', `/conversations/direct/${alice.id}`)).json()) as {
      conversation: { id: string };
    };
    const conversationId = opened.conversation.id;
    await social(request, bob, 'post', `/conversations/${conversationId}/messages`, { content: 'hi' });

    const contexts: BrowserContext[] = [];
    try {
      const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
      await openConversation(alicePage, bob.name);
      const history = alicePage.getByLabel('Message history');

      // Windows browsers report a zip as `application/x-zip-compressed`.
      await alicePage.getByRole('button', { name: 'Add an attachment' }).click();
      const chooser = alicePage.waitForEvent('filechooser');
      await alicePage.getByRole('menuitem', { name: 'Attach file' }).click();
      await (
        await chooser
      ).setFiles({ name: 'picked.zip', mimeType: 'application/x-zip-compressed', buffer: EMPTY_ZIP });
      await expect(alicePage.getByRole('button', { name: 'Remove picked.zip' })).toBeVisible();
      await alicePage.getByRole('textbox', { name: 'Message' }).press('ControlOrMeta+Enter');
      await expect(history.getByText('picked.zip')).toBeVisible({ timeout: 10_000 });

      // Dropping a file from the desktop onto the chat attaches it instead of letting the browser open it.
      const dataTransfer = await alicePage.evaluateHandle(
        (bytes) => {
          const transfer = new DataTransfer();
          transfer.items.add(new File([new Uint8Array(bytes)], 'dropped.zip', { type: 'application/zip' }));
          return transfer;
        },
        [...EMPTY_ZIP],
      );
      await history.dispatchEvent('dragenter', { dataTransfer });
      await history.dispatchEvent('dragover', { dataTransfer });
      await expect(alicePage.getByText('Drop files to attach')).toBeVisible();
      await history.dispatchEvent('drop', { dataTransfer });
      await expect(alicePage.getByText('Drop files to attach')).toHaveCount(0);
      await expect(alicePage.getByRole('button', { name: 'Remove dropped.zip' })).toBeVisible();
      await alicePage.getByRole('textbox', { name: 'Message' }).press('ControlOrMeta+Enter');
      await expect(history.getByText('dropped.zip')).toBeVisible({ timeout: 10_000 });

      // A file over the attachment size limit is refused with a clear error and never reaches the composer.
      await alicePage.getByRole('button', { name: 'Add an attachment' }).click();
      const oversizedChooser = alicePage.waitForEvent('filechooser');
      await alicePage.getByRole('menuitem', { name: 'Attach file' }).click();
      await (
        await oversizedChooser
      ).setFiles({ name: 'huge.zip', mimeType: 'application/zip', buffer: Buffer.alloc(25 * 1024 * 1024 + 1) });
      await expect(alicePage.getByText('Each attachment must be between 1 byte and 25 MB.')).toBeVisible();
      await expect(alicePage.getByRole('button', { name: 'Remove huge.zip' })).toHaveCount(0);

      // The recipient sees each zip as a file card and downloads it under its original name.
      const bobPage = await openDashboardAs(browser, baseURL!, bob, contexts);
      await openConversation(bobPage, alice.name);
      const bobHistory = bobPage.getByLabel('Message history');
      await expect(bobHistory.getByText('dropped.zip')).toBeVisible({ timeout: 10_000 });
      const download = bobPage.waitForEvent('download');
      await bobHistory.getByRole('button', { name: 'Download picked.zip' }).click();
      expect((await download).suggestedFilename()).toBe('picked.zip');

      // The server always serves a zip as a download, never inline.
      const { messages } = (await (
        await social(request, bob, 'get', `/conversations/${conversationId}/messages`)
      ).json()) as { messages: { attachments?: { fileName: string; url: string }[] }[] };
      const zips = messages.flatMap((message) => message.attachments ?? []);
      expect(zips.map((attachment) => attachment.fileName).sort()).toEqual(['dropped.zip', 'picked.zip']);
      for (const attachment of zips) {
        const response = await request.get(`${apiBaseUrl}${attachment.url}`, {
          headers: { Authorization: `Bearer ${bob.accessToken}` },
        });
        expect(response.ok()).toBeTruthy();
        expect(response.headers()['content-disposition']).toBe(`attachment; filename="${attachment.fileName}"`);
        expect(Buffer.from(await response.body()).equals(EMPTY_ZIP)).toBeTruthy();
      }
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  });
});

async function registerAccount(request: APIRequestContext, nickname: string, name: string): Promise<Account> {
  const response = await request.post(`${apiBaseUrl}/auth/register`, {
    data: { email: `${nickname}@example.com`, name, nickname, password: 'zip-attachment-password' },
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
