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
    await menu.getByRole('option', { name: 'To-do list' }).click();
    await expect(composer.locator('ul[data-type="taskList"] strong')).toHaveText('make this bold');
    await alicePage.keyboard.press('End');
    await alicePage.keyboard.press('Enter');
    await alicePage.keyboard.type('second `code` item');
    await shot(alicePage, 'desktop-composer-list');
    await alicePage.keyboard.press('ControlOrMeta+Enter');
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
      'text/plain': 'total = total + 1\n'.repeat(2001),
      'vscode-editor-data': '{"mode":"python"}',
    });
    const bar = alicePage.locator('[data-composer-bar]');
    await expect(bar.locator('article')).toHaveCount(2);
    await expect(bar).toContainText('code.py');
    await shot(alicePage, 'desktop-pasted-files');
    await alicePage.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(alicePage.locator('[data-message-bubble]', { hasText: 'code.py' }).locator('img')).toBeVisible();
  });

  test('2000 lines of code arrive whole in a message, and one more becomes a file', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    const bobPage = await openDashboardAs(browser, baseURL!, bob, contexts);
    await openConversation(alicePage, 'Bob Chat');
    await openConversation(bobPage, 'Alice Chat');
    const marks = { 'vscode-editor-data': '{"mode":"python"}' };
    const code = ['# the_start', ...Array.from({ length: 1999 }, (_, index) => `rate_${index} = first * second`)].join(
      '\n',
    );
    await paste(alicePage, { ...marks, 'text/plain': code });
    await expect(alicePage.locator('[data-composer-bar] article')).toHaveCount(0);
    await shot(alicePage, 'desktop-composer-long-code');
    await alicePage.getByRole('button', { name: 'Send', exact: true }).click();
    const received = bubble(bobPage, 'the_start');
    await expect(received).toBeVisible();
    await shot(bobPage, 'desktop-received-long-code');
    await received.getByRole('button', { name: 'Show all 2000 lines' }).click();
    const viewer = bobPage.locator('[data-expanded-code]');
    expect(await viewer.locator('pre').evaluate((pane) => pane.textContent)).toBe(code);
    await shot(bobPage, 'code-viewer');
    await viewer.getByRole('button', { name: 'Collapse code' }).click();
    await expect(viewer).toHaveCount(0);

    await paste(alicePage, { ...marks, 'text/plain': `${code}\nx = 1` });
    await expect(alicePage.locator('[data-composer-bar]')).toContainText('code.py');
    await alicePage.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(bobPage.locator('[data-message-bubble]', { hasText: 'code.py' })).toBeVisible();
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
    await alicePage.keyboard.press('ControlOrMeta+Enter');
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
    await alicePage.keyboard.press('ControlOrMeta+Enter');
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
    await alicePage.keyboard.press('ControlOrMeta+Enter');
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

  test('the formatting menu keeps its place while its commands change the selection', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    await openConversation(alicePage, 'Bob Chat');
    const composer = composerOf(alicePage);
    await composer.click();
    await alicePage.keyboard.type('a first line that is rather long, so its middle is far from the start');
    for (let line = 0; line < 12; line += 1) {
      await alicePage.keyboard.press('Shift+Enter');
      await alicePage.keyboard.type(`line ${line}`);
    }
    await composer
      .locator('p')
      .last()
      .click({ button: 'right', position: { x: 4, y: 8 } });
    const menu = alicePage.locator('[data-format-menu]');
    await expect(menu).toBeVisible();
    // The menu follows a change of the selection after 250 ms.
    const settledBox = async () => {
      await alicePage.waitForTimeout(400);
      return (await menu.boundingBox())!;
    };
    const opened = await settledBox();
    await menu.getByRole('button', { name: 'Select all' }).click();
    expect(await settledBox()).toEqual(opened);
    // A taller view grows upwards, so it never covers the text.
    await menu.getByRole('button', { name: 'Change the type of text' }).click();
    const blocks = await settledBox();
    expect(blocks.x).toBe(opened.x);
    expect(blocks.y + blocks.height).toBeCloseTo(opened.y + opened.height, 0);
    await menu.getByRole('option', { name: 'Code block' }).click();
    await expect(composer.locator('.harbor-code')).toHaveCount(1);
    if (await menu.count()) expect(await settledBox()).toEqual(opened);
  });

  test('a mouse drag over a message selects its text and never swipes it', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    await openConversation(alicePage, 'Bob Chat');
    const text = bubble(alicePage, 'Hi **Alice**').locator('p').last();
    const box = (await text.boundingBox())!;
    const y = box.y + box.height / 2;
    await alicePage.mouse.move(box.x + 1, y);
    await alicePage.mouse.down();
    await alicePage.mouse.move(box.x + box.width + 100, y, { steps: 12 });
    const row = alicePage.locator('[data-swipeable-row]', { has: bubble(alicePage, 'Hi **Alice**') });
    await expect(row.locator('[data-swipe-content]')).toHaveCSS('transform', /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    await alicePage.mouse.up();
    expect(await alicePage.evaluate(() => getSelection()?.toString())).toContain('Hi **Alice**');
    await alicePage.mouse.wheel(-80, 0);
    await expect(alicePage.locator('[data-reply-preview]')).toHaveCount(0);
  });

  test('a message being edited opens in the window-sized editor, and saves or cancels from there', async ({
    browser,
    baseURL,
  }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    await openConversation(alicePage, 'Bob Chat');
    await composerOf(alicePage).click({ position: { x: 20, y: 10 } });
    await alicePage.keyboard.type('Edit me');
    await alicePage.keyboard.press('ControlOrMeta+Enter');
    await expect(bubble(alicePage, 'Edit me')).toBeVisible();
    const form = alicePage.locator('[data-message-edit]');
    const dialog = alicePage.locator('[data-expanded-composer]');
    const editor = dialog.locator('[data-message-editor]');

    // Only a message the server has can be edited.
    await expect(alicePage.locator('[data-message-status]').last()).toHaveAttribute('data-status', /delivered|sent/);
    await composerOf(alicePage).click({ position: { x: 20, y: 10 } });
    await alicePage.keyboard.press('ArrowUp');
    await expect(form.locator('[data-message-editor]')).toBeFocused();
    await shot(alicePage, 'desktop-edit-form');
    await form.getByRole('button', { name: 'Expand the message field' }).click();
    await expect(editor).toBeFocused();
    await alicePage.keyboard.type(' now');
    await alicePage.waitForTimeout(400);
    await shot(alicePage, 'desktop-edit-expanded');
    // Collapsing, also with Escape, goes back to the bubble with the text so far.
    await alicePage.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(form.locator('[data-message-editor]')).toHaveText('Edit me now');
    await form.getByRole('button', { name: 'Expand the message field' }).click();
    await dialog.getByRole('button', { name: 'Collapse the message field' }).click();
    await expect(dialog).toHaveCount(0);
    await form.getByRole('button', { name: 'Expand the message field' }).click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(form).toHaveCount(0);
    await expect(bubble(alicePage, 'Edit me now')).toContainText('Edited');

    await composerOf(alicePage).click({ position: { x: 20, y: 10 } });
    await alicePage.keyboard.press('ArrowUp');
    await form.getByRole('button', { name: 'Expand the message field' }).click();
    await expect(editor).toBeFocused();
    await alicePage.keyboard.type(' dropped');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(form).toHaveCount(0);
    await expect(bubble(alicePage, 'Edit me now')).not.toContainText('dropped');
  });

  for (const device of ['desktop', 'phone'] as const) {
    test(`text of two lines opens in a window-sized editor on a ${device}`, async ({ browser, baseURL }) => {
      const alicePage = await openDashboardAs(
        browser,
        baseURL!,
        alice,
        contexts,
        device === 'phone' ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {},
      );
      await openConversation(alicePage, 'Bob Chat');
      const composer = composerOf(alicePage);
      const expand = alicePage.getByRole('button', { name: 'Expand the message field' });
      // The dev server's own button sits over the middle of the field.
      await composer.click({ position: { x: 20, y: 10 } });
      await alicePage.keyboard.type('one line');
      await expect(expand).toHaveCount(0);
      await alicePage.keyboard.press('Enter');
      await alicePage.keyboard.type('second line');
      await expect(expand).toBeVisible();
      const emojiBox = (await alicePage.getByRole('button', { name: 'Choose emoji' }).boundingBox())!;
      const expandBox = (await expand.boundingBox())!;
      expect(expandBox.width).toBeCloseTo(expandBox.height, 0);
      expect(expandBox.y + expandBox.height / 2).toBeLessThan(emojiBox.y);
      if (device === 'desktop') await expand.hover();
      await shot(alicePage, `${device}-two-lines`);

      await expand.click();
      const dialog = alicePage.locator('[data-expanded-composer]');
      const editor = dialog.locator('[data-message-editor]');
      await expect(editor).toBeFocused();
      await alicePage.waitForTimeout(400);
      const box = (await dialog.boundingBox())!;
      const viewport = alicePage.viewportSize()!;
      expect(box.x).toBeGreaterThan(0);
      expect(box.width).toBeGreaterThan(viewport.width - 60);
      expect(box.height).toBeGreaterThan(viewport.height - 60);
      await alicePage.keyboard.press('Enter');
      await alicePage.keyboard.type('third line');
      await shot(alicePage, `${device}-expanded`);

      await editor.evaluate((field) => {
        const clipboardData = new DataTransfer();
        const lines = Array.from({ length: 60 }, (_, index) => `let v${index} = ${index};`);
        clipboardData.setData('text/plain', [`let wide = "${'wide '.repeat(60)}";`, ...lines].join('\n'));
        clipboardData.setData('vscode-editor-data', '{"mode":"rust"}');
        field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      });
      const code = dialog.locator('.harbor-code pre');
      await expect(code).toBeVisible();
      await shot(alicePage, `${device}-expanded-code`);
      const scrolls = await code.evaluate((pane) => [
        pane.scrollWidth > pane.clientWidth,
        pane.scrollHeight > pane.clientHeight,
      ]);
      expect(scrolls).toEqual([true, true]);

      // The composer's attachments are out of sight here, so their number shows.
      await editor.evaluate((field) => {
        const clipboardData = new DataTransfer();
        clipboardData.items.add(new File(['notes'], 'notes.txt', { type: 'text/plain' }));
        field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      });
      await expect(dialog.locator('[data-attachment-count]')).toHaveText('1 attachment');

      // Closing keeps the draft, and sending works from the window-sized editor.
      await dialog.getByRole('button', { name: 'Collapse the message field' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(composer).toContainText('third line');
      await shot(alicePage, `${device}-collapsed-code`);
      await expand.click();
      await expect(editor).toContainText('third line');
      await alicePage.keyboard.press('ControlOrMeta+Enter');
      await expect(dialog).toHaveCount(0);
      await expect(composer).toHaveText('');
      const sent = bubble(alicePage, 'third line');
      await expect(sent).toBeVisible();

      // The code of a sent message opens alone, and scrolls both ways.
      const expandCode = sent.getByRole('button', { name: 'Expand code' });
      await expandCode.scrollIntoViewIfNeeded();
      await alicePage.waitForTimeout(400);
      await shot(alicePage, `${device}-sent-code`);
      await expandCode.click();
      const viewer = alicePage.locator('[data-expanded-code]');
      await expect(viewer).toBeVisible();
      await expect(viewer).not.toContainText('third line');
      await alicePage.waitForTimeout(400);
      await shot(alicePage, `${device}-sent-code-expanded`);
      const viewerBox = (await viewer.boundingBox())!;
      expect(viewerBox.x).toBeGreaterThan(0);
      expect(viewerBox.width).toBeGreaterThan(viewport.width - 60);
      expect(viewerBox.height).toBeGreaterThan(viewport.height - 60);
      expect(
        await viewer.locator('pre').evaluate((pane) => {
          pane.scrollTo(50, 50);
          return [pane.scrollLeft, pane.scrollTop];
        }),
      ).toEqual([50, 50]);
      await alicePage.keyboard.press('Escape');
      await expect(viewer).toHaveCount(0);

      // So does the whole message, with the code inside it still able to open alone above it.
      const expandMessage = sent.getByRole('button', { name: 'Expand message' });
      await expandMessage.scrollIntoViewIfNeeded();
      await alicePage.waitForTimeout(400);
      await shot(alicePage, `${device}-sent-message`);
      await expandMessage.click();
      const whole = alicePage.locator('[data-expanded-message]');
      await expect(whole).toContainText('third line');
      await expect(whole).toContainText('let v59 = 59;');
      await alicePage.waitForTimeout(400);
      await shot(alicePage, `${device}-sent-message-expanded`);
      await whole.getByRole('button', { name: 'Expand code' }).click();
      await expect(viewer).toBeVisible();
      await alicePage.keyboard.press('Escape');
      await expect(viewer).toHaveCount(0);
      await expect(whole).toBeVisible();
      await alicePage.keyboard.press('Escape');
      await expect(whole).toHaveCount(0);

      // A short message has it in its menu.
      if (device === 'desktop') {
        await bubble(alicePage, 'Hi **Alice**').click({ button: 'right' });
        await alicePage.getByRole('menuitem', { name: 'Expand' }).click();
        await expect(whole).toContainText('Hi **Alice**');
        await whole.getByRole('button', { name: 'Collapse message' }).click();
        await expect(whole).toHaveCount(0);
        await composer.click({ position: { x: 20, y: 10 } });
        await expect(composer).toBeFocused();
      }
    });
  }

  test('a slash offers every command, in the composer, the window-sized editor, and an edit', async ({
    browser,
    baseURL,
  }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    const bobPage = await openDashboardAs(browser, baseURL!, bob, contexts);
    await openConversation(alicePage, 'Bob Chat');
    await openConversation(bobPage, 'Alice Chat');
    const composer = composerOf(alicePage);
    const slash = alicePage.locator('[data-slash-menu]');
    const { keyboard } = alicePage;

    await composer.click({ position: { x: 20, y: 10 } });
    await keyboard.type('/');
    await expect(slash).toBeVisible();
    await expect(slash.getByRole('option')).toHaveCount(19);
    const box = (await slash.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual((await composer.boundingBox())!.y + 10);
    await shot(alicePage, 'slash-menu');
    // The search field and the text after the slash are the same.
    await slash.getByRole('searchbox').fill('head');
    await expect(composer).toHaveText('/head');
    await expect(slash.getByRole('option')).toHaveCount(3);
    await shot(alicePage, 'slash-search');
    await keyboard.press('Enter');
    await expect(composer).toBeFocused();
    await keyboard.type('Plan');
    await expect(composer.locator('h1')).toHaveText('Plan');
    // The name and a space are enough, on any line, and a style applies to what is typed next.
    await keyboard.press('Shift+Enter');
    await keyboard.type('/h2 Today');
    await keyboard.press('Shift+Enter');
    await keyboard.type('/bold important');
    await keyboard.press('Shift+Enter');
    await keyboard.type('/todo milk');
    await expect(composer.locator('h2')).toHaveText('Today');
    await expect(composer.locator('p strong')).toHaveText('important');
    await shot(alicePage, 'slash-composer');
    await keyboard.press('ControlOrMeta+Enter');
    const received = bubble(bobPage, 'Plan');
    await expect(received.locator('h1')).toHaveText('Plan');
    await expect(received.locator('h2')).toHaveText('Today');
    await expect(received.locator('li')).toHaveText('milk');
    await shot(bobPage, 'slash-received');

    // A path is text.
    await keyboard.type('/usr/bin');
    await expect(slash).toHaveCount(0);
    await keyboard.press('ControlOrMeta+Enter');
    await expect(bubble(bobPage, '/usr/bin')).toBeVisible();

    // Files open the picker, and a GIF search keeps the text around it.
    await keyboard.type('/file');
    const chooser = alicePage.waitForEvent('filechooser');
    await keyboard.press('Enter');
    await chooser;
    await expect(composer).toHaveText('');
    await keyboard.type('hello');
    await keyboard.press('Shift+Enter');
    await keyboard.type('/gi');
    await keyboard.press('Enter');
    await keyboard.type('cat');
    await expect(composer.locator('p')).toHaveText(['hello', '/giphy cat']);
    await expect(alicePage.locator('[data-gif-picker]')).toBeVisible();

    // The window-sized editor: Escape closes only the menu.
    await alicePage.getByRole('button', { name: 'Expand the message field' }).click();
    const dialog = alicePage.locator('[data-expanded-composer]');
    const large = dialog.locator('[data-message-editor]');
    await expect(large).toBeFocused();
    await keyboard.press('ControlOrMeta+A');
    await keyboard.press('Backspace');
    await keyboard.type('/');
    await expect(slash).toBeVisible();
    await shot(alicePage, 'slash-expanded');
    await keyboard.press('Escape');
    await expect(slash).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await keyboard.press('Backspace');
    await keyboard.type('/link');
    await keyboard.press('Enter');
    await slash.getByLabel('Link address').fill('openmeets.eu');
    await keyboard.press('Enter');
    await expect(large.locator('a')).toHaveAttribute('href', 'https://openmeets.eu');
    await expect(slash).toHaveCount(0);
    await keyboard.press('Shift+Enter');
    await keyboard.type('/giphy');
    await keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(composer).toBeFocused();
    await keyboard.type('dog');
    await expect(composer.locator('p').last()).toHaveText('/giphy dog');
    await keyboard.press('ControlOrMeta+A');
    await keyboard.press('Backspace');

    // An edit has the formats only.
    await expect(alicePage.locator('[data-message-status]').last()).toHaveAttribute(
      'data-status',
      /sent|delivered|read/,
    );
    await keyboard.press('ArrowUp');
    const form = alicePage.locator('[data-message-edit]');
    await expect(form.locator('[data-message-editor]')).toBeFocused();
    await keyboard.press('ControlOrMeta+A');
    await keyboard.press('Backspace');
    await keyboard.type('/');
    await expect(slash.getByRole('option')).toHaveCount(16);
    await keyboard.type('code');
    await keyboard.press('Enter');
    await keyboard.type('ls');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(bobPage.locator('[data-code-block]')).toContainText('ls');
  });

  test('the context menu searches the types of text and lists all commands', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    await openConversation(alicePage, 'Bob Chat');
    const composer = composerOf(alicePage);
    await composer.click({ position: { x: 20, y: 10 } });
    await alicePage.keyboard.type('title');
    await composer.click({ button: 'right', position: { x: 20, y: 10 } });
    const menu = alicePage.locator('[data-format-menu]');
    await menu.getByRole('button', { name: 'Change the type of text' }).click();
    await expect(menu.getByRole('searchbox')).toBeFocused();
    await shot(alicePage, 'context-types');
    await alicePage.keyboard.type('h2');
    await alicePage.keyboard.press('Enter');
    await expect(composer.locator('h2')).toHaveText('title');
    await composer.click({ button: 'right', position: { x: 20, y: 10 } });
    await menu.getByRole('button', { name: 'All commands' }).click();
    await expect(menu.getByRole('option')).toHaveCount(19);
    await shot(alicePage, 'context-commands');
    await alicePage.keyboard.type('gif');
    await alicePage.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await alicePage.keyboard.type('cat');
    await expect(composer.locator('p')).toHaveText('/giphy cat');
    await expect(composer.locator('h2')).toHaveText('title');
  });

  test('inside a code block no command, selection, or right-click opens our menus', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts);
    await openConversation(alicePage, 'Bob Chat');
    const composer = composerOf(alicePage);
    const { keyboard } = alicePage;
    const slash = alicePage.locator('[data-slash-menu]');
    const menu = alicePage.locator('[data-format-menu]');
    await composer.click({ position: { x: 20, y: 10 } });
    await keyboard.type('/code ');
    const code = composer.locator('.harbor-code pre');
    await expect(code).toBeVisible();
    await keyboard.type('/h1');
    await keyboard.press('Enter');
    await keyboard.type('/giphy cat');
    await expect(code).toHaveText('/h1\n/giphy cat');
    await keyboard.press('Shift+Home');
    // The menu follows a change of the selection after 250 ms.
    await alicePage.waitForTimeout(500);
    await expect(slash).toHaveCount(0);
    await expect(menu).toHaveCount(0);
    await expect(alicePage.locator('[data-gif-picker]')).toHaveCount(0);
    await code.click({ button: 'right' });
    await alicePage.waitForTimeout(500);
    await expect(menu).toHaveCount(0);
    await shot(alicePage, 'code-without-menus');

    // Outside the code they are back.
    await composer.locator('p').last().click();
    await keyboard.type('/');
    await expect(slash).toBeVisible();
  });

  test('on a phone the messages scroll on under the composer, and the newest stays above it', async ({
    browser,
    baseURL,
    request,
  }) => {
    for (let index = 0; index < 24; index += 1) {
      await social(request, index % 3 ? alice : bob, 'post', `/conversations/${conversationId}/messages`, {
        content: `Message ${index} with enough words in it to fill a line or two of the bubble`,
      });
    }
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await openConversation(alicePage, 'Bob Chat');
    const composer = composerOf(alicePage);
    const history = alicePage.getByLabel('Message history');
    const last = bubble(alicePage, 'Message 23 ');
    const gapAboveComposer = async () => {
      const footer = (await alicePage.locator('[data-chat-footer]').boundingBox())!;
      const message = (await last.boundingBox())!;
      return footer.y - (message.y + message.height);
    };
    await expect(last).toBeVisible();
    await history.evaluate((pane) => pane.scrollTo(0, pane.scrollHeight));
    expect(await history.evaluate((pane) => pane.getBoundingClientRect().bottom)).toBe(844);
    await expect.poll(gapAboveComposer).toBeGreaterThanOrEqual(0);
    await shot(alicePage, 'phone-under-composer-end');

    // A taller composer moves the messages up with it.
    await composer.click({ position: { x: 20, y: 10 } });
    for (let line = 0; line < 5; line += 1) {
      await alicePage.keyboard.type(`line ${line}`);
      await alicePage.keyboard.press('Enter');
    }
    await expect.poll(gapAboveComposer).toBeGreaterThanOrEqual(0);
    await expect.poll(gapAboveComposer).toBeLessThan(40);
    await shot(alicePage, 'phone-under-composer-tall');
    await alicePage.keyboard.press('ControlOrMeta+A');
    await alicePage.keyboard.press('Backspace');
    await expect
      .poll(async () => (await alicePage.locator('[data-chat-footer]').boundingBox())!.height)
      .toBeLessThan(80);
    await alicePage.waitForTimeout(300);
    // Further up, a message lies behind the composer.
    await history.evaluate((pane) => pane.scrollBy(0, -65));
    await expect.poll(gapAboveComposer).toBeLessThan(0);
    await shot(alicePage, 'phone-under-composer-middle');
    await alicePage.evaluate(() => document.documentElement.classList.add('dark'));
    await shot(alicePage, 'phone-under-composer-dark');
  });

  test('on a phone a slash opens the commands inside the screen, and a tap chooses', async ({ browser, baseURL }) => {
    const alicePage = await openDashboardAs(browser, baseURL!, alice, contexts, {
      viewport: { width: 360, height: 640 },
      hasTouch: true,
      isMobile: true,
    });
    await openConversation(alicePage, 'Bob Chat');
    const composer = composerOf(alicePage);
    await composer.tap({ position: { x: 20, y: 20 } });
    await alicePage.keyboard.type('/');
    const slash = alicePage.locator('[data-slash-menu]');
    await expect(slash).toBeVisible();
    await shot(alicePage, 'phone-slash');
    const box = (await slash.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y).toBeGreaterThanOrEqual(0);
    await slash.getByRole('option', { name: 'Heading 1' }).tap();
    await expect(composer).toBeFocused();
    await alicePage.keyboard.type('Big');
    await expect(composer.locator('h1')).toHaveText('Big');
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
