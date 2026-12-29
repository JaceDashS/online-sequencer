/** 설정 창의 Advanced와 Administrator 항목입니다. */
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { APP_VERSION } from '../src/constants/app';
import { routeSession } from './fixtures/session';
import { importQaProject, test, fileMenuSettings } from './fixtures/sequencer';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const advanced = (page: Page) => dialog(page).getByRole('button', { name: 'Advanced', exact: true });
const administrator = (page: Page) => dialog(page).getByRole('region', { name: 'Administrator' });
const number = (page: Page, name: string) => dialog(page).getByRole('spinbutton', { name });
const checkbox = (page: Page, name: string) => dialog(page).getByRole('checkbox', { name });
const follows = (page: Page) => checkbox(page, 'Timeline follows song changes');

async function openSettings(page: Page): Promise<void> {
  await page.getByTitle('File operations').click();
  await fileMenuSettings(page).click();
  await expect(dialog(page)).toBeVisible();
}

async function commit(page: Page, name: string, value: string): Promise<void> {
  await number(page, name).fill(value);
  await number(page, name).press('Enter');
}

const openSong = (page: Page, content: string) => page.locator('input[type=file][accept=".json,.zip"]')
  .setInputFiles({ name: 'song.json', mimeType: 'application/json', buffer: Buffer.from(content) });

async function saveSong(page: Page): Promise<string> {
  await page.getByTitle('File operations').click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Project Name:' });
  await name.fill('advanced');
  const download = page.waitForEvent('download', item => item.suggestedFilename().endsWith('.json'));
  await name.press('Enter');
  return readFile((await (await download).path())!, 'utf8');
}

test('a visitor changes playback values, saves the song and finds them again', async ({ page }) => {
  await importQaProject(page);
  await openSettings(page);
  await expect(advanced(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(number(page, 'Schedule ahead (s)')).toHaveCount(0);
  await advanced(page).click();
  await expect(administrator(page)).toHaveCount(0);
  await expect(number(page, 'Schedule ahead (s)')).toHaveValue('0.75');
  await expect(checkbox(page, 'Add time when playback runs low')).toBeChecked();
  await expect(number(page, 'Piano note spread (ms)')).toHaveValue('0');

  await commit(page, 'Schedule ahead (s)', '1.5');
  await checkbox(page, 'Add time when playback runs low').uncheck();
  await commit(page, 'Piano note spread (ms)', '8');
  const health = dialog(page).getByTestId('playback-health');
  await expect(health).toContainText('In use now: 1.50 s');
  await expect(health).toContainText(/ran low \d+ times? and ran empty \d+ times?\./);
  await dialog(page).getByRole('button', { name: 'Clear counts' }).click();
  await expect(health).toContainText('ran low 0 times and ran empty 0 times.');
  await page.keyboard.press('Escape');

  const saved = await saveSong(page);
  expect(JSON.parse(saved).settings).toEqual({ scheduleAheadSeconds: 1.5, autoScheduleAhead: false, pianoNoteSpreadMs: 8 });

  const { settings, ...plain } = JSON.parse(saved);
  expect(settings).toBeDefined();
  await openSong(page, JSON.stringify(plain));
  await openSettings(page);
  await advanced(page).click();
  await expect(number(page, 'Schedule ahead (s)')).toHaveValue('0.75');
  await page.keyboard.press('Escape');

  await openSong(page, saved);
  await openSettings(page);
  await advanced(page).click();
  await expect(number(page, 'Schedule ahead (s)')).toHaveValue('1.5');
  await expect(checkbox(page, 'Add time when playback runs low')).not.toBeChecked();
  await expect(number(page, 'Piano note spread (ms)')).toHaveValue('8');
});

test('computer values survive a reload and the reset button restores every advanced value', async ({ page }) => {
  await page.goto('/');
  await openSettings(page);
  await advanced(page).click();
  await checkbox(page, 'Level meters').uncheck();
  await commit(page, 'Timeline drawn off screen (× width)', '1.25');
  await commit(page, 'Playhead correction threshold (ms)', '40');
  for (const name of ['Playhead drift', 'Sound scheduling', 'Freezes during playback']) await checkbox(page, name).check();

  await page.reload();
  await expect(page.locator('[data-level-meter]')).toHaveCount(0);
  await openSettings(page);
  await advanced(page).click();
  await expect(checkbox(page, 'Level meters')).not.toBeChecked();
  await expect(number(page, 'Timeline drawn off screen (× width)')).toHaveValue('1.25');
  await expect(number(page, 'Playhead correction threshold (ms)')).toHaveValue('40');
  for (const name of ['Playhead drift', 'Sound scheduling', 'Freezes during playback']) await expect(checkbox(page, name)).toBeChecked();

  await commit(page, 'Schedule ahead (s)', '2');
  await dialog(page).getByRole('button', { name: 'Reset advanced to defaults' }).click();
  await expect(number(page, 'Schedule ahead (s)')).toHaveValue('0.75');
  await expect(number(page, 'Timeline drawn off screen (× width)')).toHaveValue('0.5');
  await expect(number(page, 'Playhead correction threshold (ms)')).toHaveValue('10');
  await expect(checkbox(page, 'Level meters')).toBeChecked();
  await expect(checkbox(page, 'Playhead drift')).not.toBeChecked();
});

test('an administrator without the permission sees no administrator part', async ({ context, page }) => {
  const session = await routeSession(context, { users: 'write' });
  await page.goto('/');
  await expect.poll(() => session.checks).toBeGreaterThan(0);
  await openSettings(page);
  await advanced(page).click();
  await expect(administrator(page)).toHaveCount(0);
});

test('the administrator part asks the server before each change and is not saved', async ({ context, page }) => {
  const session = await routeSession(context, { monitor: 'read' });
  await importQaProject(page);
  await openSettings(page);
  await expect(administrator(page)).toBeVisible();
  await expect(follows(page)).toBeChecked();
  const checks = session.checks;
  await follows(page).click();
  await expect(follows(page)).not.toBeChecked();
  expect(session.checks).toBeGreaterThan(checks);
  await dialog(page).getByRole('combobox', { name: 'Debug log buffer' }).selectOption('120');
  await expect(dialog(page).getByRole('combobox', { name: 'Debug log buffer' })).toHaveValue('120');

  await page.reload();
  await openSettings(page);
  await expect(follows(page)).toBeChecked();
  await expect(dialog(page).getByRole('combobox', { name: 'Debug log buffer' })).toHaveValue('0');

  // 권한이 회수되면 다음 조작은 적용되지 않고 항목이 사라진다.
  session.account = { users: 'read' };
  await follows(page).click();
  await expect(page.getByText('Your account does not have permission for this action.')).toBeVisible();
  await expect(administrator(page)).toHaveCount(0);
});

test('the longer window is usable with the keyboard at 1121x700', async ({ context, page }) => {
  await routeSession(context, { monitor: 'read' });
  await page.setViewportSize({ width: 1121, height: 700 });
  await importQaProject(page);
  await openSettings(page);
  await expect(administrator(page)).toBeVisible();

  const focused = () => page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const box = element.getBoundingClientRect();
    return {
      inside: element.closest('[role=dialog]') !== null,
      visible: box.top >= 0 && box.bottom <= window.innerHeight,
      name: element.getAttribute('aria-label') ?? element.closest('label')?.textContent ?? element.textContent ?? '',
    };
  });
  await advanced(page).focus();
  await page.keyboard.press('Enter');
  await expect(advanced(page)).toHaveAttribute('aria-expanded', 'true');
  const names: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const now = await focused();
    expect(now.inside && now.visible, now.name).toBe(true);
    names.push(now.name);
    if (now.name === 'Close settings') break;
  }
  const order = ['Schedule ahead (s)', 'Add time when playback runs low', 'Clear counts', 'Piano note spread (ms)',
    'Level meters', 'Playhead drift', 'Reset advanced to defaults', 'Timeline follows song changes', 'Close settings'];
  const positions = order.map(label => names.findIndex(name => name.startsWith(label)));
  expect(positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1])), names.join(' | ')).toBe(true);
});

const feedback = (page: Page) => page.getByRole('dialog', { name: 'Feedback', exact: true });

test('the Settings footer shows the version and About Developer, and the main screen does not', async ({ page }) => {
  await importQaProject(page);
  await expect(page.getByRole('link', { name: 'About Developer' })).toHaveCount(0);
  await expect(page.getByTitle('Send feedback')).toHaveCount(0);
  await expect(page.getByText(`v${APP_VERSION}`, { exact: true })).toHaveCount(0);

  await page.setViewportSize({ width: 1121, height: 700 });
  await openSettings(page);
  const about = dialog(page).getByRole('link', { name: 'About Developer' });
  const send = dialog(page).getByRole('button', { name: 'Feedback', exact: true });
  await expect(dialog(page).getByText(`v${APP_VERSION}`, { exact: true })).toBeInViewport();
  await expect(about).toHaveAttribute('href', /\/about$/);
  await expect(about).toHaveAttribute('target', '_blank');
  await expect(about).toHaveAttribute('rel', 'noopener noreferrer');
  await advanced(page).click();
  await expect(about).toBeInViewport({ ratio: 1 });
  await expect(send).toBeInViewport({ ratio: 1 });

  // Tab은 창 안을 돌며 바닥 줄의 두 항목을 지난다.
  await dialog(page).getByRole('button', { name: 'Close settings' }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(send).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(about).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(dialog(page).getByRole('button', { name: 'Close settings' })).toBeFocused();
});

test('Feedback closes Settings, takes the keyboard and gives it back to the editor', async ({ page }) => {
  await importQaProject(page);
  await openSettings(page);
  await dialog(page).getByRole('button', { name: 'Feedback', exact: true }).press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  const text = feedback(page).getByRole('textbox', { name: /Feedback/ });
  await expect(text).toBeFocused();
  await page.keyboard.type('a b');
  await expect(text).toHaveValue('a b');
  await page.keyboard.press('Shift+Tab');
  await expect(feedback(page).getByLabel(/Password/)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(text).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(feedback(page)).toHaveCount(0);
  await expect(dialog(page)).toHaveCount(0);
  // 단축키 목록을 여는 키가 다시 듣는다.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: /shortcut/i })).toBeVisible();
  await page.keyboard.press('Escape');

  // 보내지 않은 글은 지금처럼 남지 않는다.
  await openSettings(page);
  await dialog(page).getByRole('button', { name: 'Feedback', exact: true }).click();
  await expect(text).toHaveValue('');
});

test('the toolbar gear opens Settings and takes the focus back, also after Feedback', async ({ page }) => {
  await importQaProject(page);
  const gear = page.getByTitle('Settings', { exact: true });
  const playing = page.getByRole('button', { name: 'Pause', exact: true });
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(1);
  await expect(gear).toHaveAccessibleName('Settings');

  await gear.click();
  await expect(dialog(page)).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(gear).toBeFocused();
  // 마우스로 연 뒤의 Space는 창을 다시 열지 않고 재생한다.
  await page.keyboard.press('Space');
  await expect(playing).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(playing).toHaveCount(0);

  await page.getByTitle('Keyboard shortcuts and mouse gestures (?)').focus();
  for (let i = 0; i < 3 && !await gear.evaluate(element => element === document.activeElement); i++) {
    await page.keyboard.press('Tab');
  }
  for (const key of ['Enter', 'Space']) {
    await expect(gear).toBeFocused();
    await page.keyboard.press(key);
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(gear).toBeFocused();
  }
  await expect(playing).toHaveCount(0);

  await gear.click();
  await page.getByTitle('Send feedback', { exact: true }).click();
  const feedback = page.getByRole('dialog').filter({ has: page.locator('textarea') });
  await expect(feedback).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(feedback).toHaveCount(0);
  await expect(gear).toBeFocused();
});
