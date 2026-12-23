import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
  expect,
  test,
} from '@playwright/test';
import process from 'node:process';

// The SFU/API the dev stack exposes; the e2e run points PLAYWRIGHT_BASE_URL at the matching frontend.
const apiBaseUrl = process.env.PLAYWRIGHT_API_URL ?? 'http://localhost:8081';
// Set it to a folder to keep a picture of every step.
const shotsDir = process.env.PLAYWRIGHT_SHOTS_DIR;

interface Account {
  id: string;
  accessToken: string;
  refreshToken: string;
  name: string;
}

async function shot(page: Page, name: string) {
  if (!shotsDir) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shotsDir}/${name}.png` });
}

const composerOf = (page: Page) => page.locator('[data-composer-bar] [data-message-editor]');
const bubble = (page: Page, text: string) => page.locator('[data-message-bubble]', { hasText: text });

/** Pastes as a browser does, with the given clipboard types. */
async function paste(page: Page, data: Record<string, string>, imageName?: string) {
  await composerOf(page).evaluate(
    (field, { data, imageName }) => {
      const clipboardData = new DataTransfer();
      for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
      if (imageName) {
        const png = Uint8Array.from(
          atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
          (character) => character.charCodeAt(0),
        );
        clipboardData.items.add(new File([png], imageName, { type: 'image/png' }));
      }
      field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    },
    { data, imageName },
  );
}

test.describe('message formatting and editing', () => {
  let alice: Account;
  let bob: Account;
  let conversationId: string;
  let contexts: BrowserContext[];

  test.beforeEach(async ({ request }) => {
    test.setTimeout(90_000);
    contexts = [];
    const unique = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    alice = await registerAccount(request, `alice_${unique}`, 'Alice Chat');
    bob = await registerAccount(request, `bob_${unique}`, 'Bob Chat');
    await makeFriends(request, alice, bob);
    const opened = (await (await social(request, bob, 'post', `/conversations/direct/${alice.id}`)).json()) as {
      conversation: { id: string };
    };
    conversationId = opened.conversation.id;
    await social(request, bob, 'post', `/conversations/${conversationId}/messages`, { content: 'Hi **Alice**' });
  });

  test.afterEach(async () => {
    await Promise.all(contexts.map((context) => context.close()));
  });

  test('a formatted message and code reach the other person as they were written', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    const bobPage = await openDashboardAs(browser, baseURL!, bob, contexts);
    await openConversation(alicePage, 'Bob Chat');
    await openConversation(bobPage, 'Alice Chat');
    // A message from before formatting keeps its characters.
    await expect(bubble(alicePage, 'Hi **Alice**')).toBeVisible();

    const composer = composerOf(alicePage);
    await composer.click();
    await alicePage.keyboard.type('make this bold');
    await alicePage.keyboard.press('Shift+Home');
    const menu = alicePage.locator('[data-format-menu]');
    await expect(menu).toBeVisible();
    await shot(alicePage, 'desktop-format-menu');
    await menu.getByRole('button', { name: 'Bold' }).click();
    await menu.getByRole('button', { name: 'Change the type of text' }).click();
    await shot(alicePage, 'desktop-format-blocks');
    await menu.getByRole('button', { name: 'To-do list' }).click();
    await expect(composer.locator('ul[data-type="taskList"] strong')).toHaveText('make this bold');
    await alicePage.keyboard.press('End');
    await alicePage.keyboard.press('Shift+Enter');
    await alicePage.keyboard.type('second `code` item');
    await shot(alicePage, 'desktop-composer-list');
    await alicePage.keyboard.press('Enter');
    await expect(composer).toHaveText('');
    const received = bubble(bobPage, 'make this bold');
    await expect(received.locator('li')).toHaveCount(2);
    await expect(received.locator('strong')).toHaveText('make this bold');
    await expect(received.locator('li code')).toHaveText('code');

    await paste(alicePage, {
      'text/plain':
        'fn main() {\n    // Greets\n    let name: &str = "Bob";\n    println!("Hello, {name}! This line is long enough to scroll sideways in the bubble, {}", 42);\n}',
      'vscode-editor-data': '{"mode":"rust"}',
    });
    await expect(composer.locator('[data-code-language]')).toHaveText('Rust');
    await shot(alicePage, 'desktop-composer-code');
    await alicePage.getByRole('button', { name: 'Send', exact: true }).click();
    const code = bubble(bobPage, 'fn main()').locator('[data-code-block]');
    await expect(code).toContainText('Rust');
    await expect(code.locator('.hljs-keyword').first()).toBeVisible();
    await shot(bobPage, 'desktop-received');
    await bobPage.evaluate(() => document.documentElement.classList.add('dark'));
    await shot(bobPage, 'desktop-received-dark');
  });

  test('pasted images and long code become attachments', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    await openConversation(alicePage, 'Bob Chat');
    await paste(alicePage, {}, 'image.png');
    await paste(alicePage, {
      'text/plain': 'total = total + 1\n'.repeat(200),
      'vscode-editor-data': '{"mode":"python"}',
    });
    const bar = alicePage.locator('[data-composer-bar]');
    await expect(bar.locator('article')).toHaveCount(2);
    await expect(bar).toContainText('code.py');
    await shot(alicePage, 'desktop-pasted-files');
    await alicePage.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(alicePage.locator('[data-message-bubble]', { hasText: 'code.py' }).locator('img')).toBeVisible();
  });

  test('an edit changes the message for both, and is unread again for who had read it', async ({
    browser,
    baseURL,
  }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    const bobPage = await openDashboardAs(browser, baseURL!, bob, contexts);
    await openConversation(alicePage, 'Bob Chat');
    await openConversation(bobPage, 'Alice Chat');
    await composerOf(alicePage).click();
    await alicePage.keyboard.type('Lunch at 12');
    await alicePage.keyboard.press('Enter');
    await expect(bubble(bobPage, 'Lunch at 12')).toBeVisible();
    const status = alicePage.locator('[data-message-status]').last();
    await expect(status).toHaveAttribute('data-status', 'read', { timeout: 10_000 });

    // Bob leaves the chat, so he does not see the edit happen.
    await bobPage.goto('/dashboard');
    const row = bobPage.locator('[data-conversation-row]', { hasText: 'Alice Chat' });
    await expect(row).toBeVisible();

    await composerOf(alicePage).click();
    await alicePage.keyboard.press('ArrowUp');
    const form = alicePage.locator('[data-message-edit]');
    await expect(form.locator('[data-message-editor]')).toBeFocused();
    await shot(alicePage, 'desktop-editing');
    await alicePage.keyboard.press('Backspace');
    await alicePage.keyboard.type('3');
    await alicePage.keyboard.press('Enter');
    await expect(form).toHaveCount(0);
    await expect(bubble(alicePage, 'Lunch at 13')).toContainText('Edited');
    await expect(status).toHaveAttribute('data-status', 'delivered', { timeout: 10_000 });
    await expect(row).toContainText('Edited: Lunch at 13', { timeout: 10_000 });
    await shot(bobPage, 'desktop-list-edited');

    await openConversation(bobPage, 'Alice Chat');
    await expect(bubble(bobPage, 'Lunch at 13')).toContainText('Edited');
    await expect(status).toHaveAttribute('data-status', 'read', { timeout: 10_000 });
    await expect(bobPage.locator('[data-conversation-edited]')).toHaveCount(0);

    // Someone else's message offers no editing.
    await bubble(bobPage, 'Lunch at 13').click({ button: 'right' });
    await expect(bobPage.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
    await expect(bobPage.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
  });

  test('a button leads to an edited message further up, which then counts as read', async ({
    browser,
    baseURL,
    request,
  }) => {
    const send = async (content: string) =>
      (await (
        await social(request, alice, 'post', `/conversations/${conversationId}/messages`, { content })
      ).json()) as {
        sequence: number;
      };
    const first = await send('The first plan');
    for (let index = 0; index < 60; index += 1) await send(`Filler ${index}`);
    const bobPage = await openDashboardAs(browser, baseURL!, bob, contexts);
    await openConversation(bobPage, 'Alice Chat');
    await expect(bubble(bobPage, 'Filler 59')).toBeVisible();
    await social(request, alice, 'patch', `/conversations/${conversationId}/messages/${first.sequence}`, {
      content: 'The second plan',
      formatted: false,
    });
    const jump = bobPage.locator('[data-jump-to-edit]');
    await expect(jump).toBeVisible({ timeout: 10_000 });
    await shot(bobPage, 'desktop-jump-to-edit');
    await jump.click();
    await expect(bubble(bobPage, 'The second plan')).toBeInViewport({ timeout: 10_000 });
    await expect(jump).toHaveCount(0);
  });

  test("a right-click opens our menu in place of the browser's, and it copies, cuts, and pastes", async ({
    browser,
    baseURL,
  }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts, {
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    await openConversation(alicePage, 'Bob Chat');
    await alicePage.evaluate(() => {
      window.addEventListener('contextmenu', (event) => {
        document.body.dataset.nativeMenu = String(!event.defaultPrevented);
      });
    });
    const composer = composerOf(alicePage);
    const menu = alicePage.locator('[data-format-menu]');
    const openMenu = async () => {
      await composer.click({ button: 'right', position: { x: 20, y: 20 } });
      await expect(menu).toBeVisible();
      await expect(alicePage.locator('body')).toHaveAttribute('data-native-menu', 'false');
    };

    await openMenu();
    await alicePage.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await alicePage.keyboard.type('some `code` here');
    await openMenu();
    await menu.getByRole('button', { name: 'Select all' }).click();
    await shot(alicePage, 'desktop-right-click');
    await menu.getByRole('button', { name: 'Cut' }).click();
    await expect(composer).toHaveText('');
    await expect(menu).toHaveCount(0);
    await openMenu();
    await menu.getByRole('button', { name: 'Paste' }).click();
    await expect(composer).toHaveText('some code here');
    await expect(composer.locator('code')).toHaveText('code');
    await expect(menu).toHaveCount(0);

    // The same inside a message being edited, and a message itself keeps the app's message menu.
    await alicePage.keyboard.press('Enter');
    await expect(bubble(alicePage, 'some code here')).toBeVisible();
    await bubble(alicePage, 'some code here').click({ button: 'right' });
    await expect(alicePage.locator('body')).toHaveAttribute('data-native-menu', 'false');
    await alicePage.getByRole('menuitem', { name: 'Edit' }).click();
    const form = alicePage.locator('[data-message-edit]');
    await form.evaluate((element) =>
      element.addEventListener('contextmenu', (event) => {
        document.body.dataset.editMenu = String(!event.defaultPrevented);
      }),
    );
    await form.locator('[data-message-editor]').click({ button: 'right' });
    await expect(menu).toBeVisible();
    await expect(alicePage.locator('body')).toHaveAttribute('data-edit-menu', 'false');
  });

  test('on a phone a long press opens the formatting menu above the field', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await openConversation(alicePage, 'Bob Chat');
    const composer = composerOf(alicePage);
    // The dev server's own button sits over the middle of the field.
    await composer.tap({ position: { x: 20, y: 20 } });
    await alicePage.keyboard.type('- milk');
    await alicePage.keyboard.press('Enter');
    await alicePage.keyboard.type('eggs');
    // Enter adds an item instead of sending: a phone has no Shift+Enter.
    await expect(composer.locator('li')).toHaveCount(2);

    const box = (await composer.boundingBox())!;
    const session = await alicePage.context().newCDPSession(alicePage);
    const point = { x: box.x + 30, y: box.y + box.height / 2 };
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await alicePage.waitForTimeout(700);
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const menu = alicePage.locator('[data-format-menu]');
    await expect(menu).toBeVisible();
    const menuBox = (await menu.boundingBox())!;
    expect(menuBox.y).toBeGreaterThan(0);
    expect(menuBox.y + menuBox.height).toBeLessThan(box.y);
    await shot(alicePage, 'phone-format-menu');
    await alicePage.keyboard.press('ControlOrMeta+A');
    await menu.getByRole('button', { name: 'Italic' }).tap();
    await expect(composer.locator('em')).toHaveCount(2);
    await alicePage.getByRole('button', { name: 'Send', exact: true }).tap();
    await expect(bubble(alicePage, 'eggs').locator('li em')).toHaveCount(2);
    await expect(menu).toHaveCount(0);
    await shot(alicePage, 'phone-sent');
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
  method: 'get' | 'post' | 'patch',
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

async function openDashboardAs(
  browser: Browser,
  baseURL: string,
  account: Account,
  contexts: BrowserContext[],
  options: BrowserContextOptions = {},
) {
  const context = await browser.newContext({ baseURL, ...options });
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
