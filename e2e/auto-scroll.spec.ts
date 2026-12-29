/** 오토스크롤의 Page와 Centered 방식, 그리고 F 키와 버튼의 규칙입니다. */
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { expectCentered, frames } from './fixtures/autoScroll';
import { importQaProject, qaProject, test, trackHeader } from './fixtures/sequencer';

const toggle = (page: Page) => page.locator('[data-auto-scroll]');
const expectState = (page: Page, state: 'off' | 'page' | 'centered') =>
  expect(toggle(page)).toHaveAttribute('data-auto-scroll', state);
const playButton = (page: Page) => page.getByRole('button', { name: 'Play', exact: true });
const pauseButton = (page: Page) => page.getByRole('button', { name: 'Pause', exact: true });
const scrollLeft = (page: Page) => page.locator('#timeline-scrollbar').evaluate(element => element.scrollLeft);

/** 80초 길이의 파트를 더한 QA 프로젝트를 배율 200px/s로 엽니다. 반 화면은 2~3초입니다. */
async function openLongSong(page: Page, range?: [number, number], tempoMap?: object[]): Promise<void> {
  await importQaProject(page);
  const project = JSON.parse(await readFile(qaProject, 'utf8'));
  project.midiParts.push({
    id: 'long-song', trackId: 'qa-track-3', startTick: 0, durationTicks: 480 * 160,
    notes: Array.from({ length: 160 }, (_, beat) => ({ note: 38, velocity: 40, startTick: beat * 480, durationTicks: 120 })),
  });
  if (tempoMap) project.timing.tempoMap = tempoMap;
  project.exportRangeMeasureStart = range?.[0] ?? null;
  project.exportRangeMeasureEnd = range?.[1] ?? null;
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'long.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.locator('[data-part-id="long-song"]')).toBeVisible();
  await page.locator('input[type=range][min="10"][max="200"]').fill('200');
}

test('F toggles auto scroll, F again switches the mode, and any other action ends the run', async ({ page }) => {
  await importQaProject(page);
  const press = async (...states: Array<'off' | 'page' | 'centered'>) => {
    for (const state of states) {
      await page.keyboard.press('f');
      await expectState(page, state);
    }
  };
  await expectState(page, 'off');
  await press('page', 'centered', 'off');
  // 마지막 방식으로 다시 켜진다.
  await trackHeader(page, 'QA Piano').click();
  await press('centered');
  await trackHeader(page, 'QA Piano').click();
  await press('off');
  await trackHeader(page, 'QA Piano').click();
  await press('centered', 'page');
  // 켜진 Page에서: F는 끄고, F F는 Centered를 켠다.
  await trackHeader(page, 'QA Piano').click();
  await press('off', 'centered');

  for (const end of [
    () => page.keyboard.press('q'),
    () => page.mouse.wheel(0, 10),
    () => page.mouse.click(600, 600),
  ]) {
    await end();
    await press('off');
    await end();
    await press('centered');
  }
  // 포인터 이동, 보조 키, 반복 입력은 끊지도 세지도 않는다.
  await trackHeader(page, 'QA Piano').click();
  await press('off');
  await page.mouse.move(300, 300);
  await page.keyboard.press('Shift');
  await page.keyboard.press('Control');
  await press('page');
  await trackHeader(page, 'QA Piano').click();
  await page.keyboard.down('f');
  await page.keyboard.down('f');
  await page.keyboard.down('f');
  await page.keyboard.up('f');
  await expectState(page, 'off');
  await press('centered');

  // 입력 칸, 조합 키, 대화상자 앞에서는 F가 듣지 않는다.
  const bpm = page.locator('input[inputmode="numeric"]').first();
  await bpm.click();
  await page.keyboard.press('f');
  await page.keyboard.press('Escape');
  await bpm.blur();
  await page.keyboard.press('Control+f');
  await page.getByTitle('Keyboard shortcuts and mouse gestures (?)').click();
  await page.keyboard.press('f');
  await page.keyboard.press('Escape');
  await expectState(page, 'centered');
});

test('the toolbar button follows the same rule, shares the run with the key and works from the keyboard', async ({ page }) => {
  await importQaProject(page);
  const button = toggle(page);
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(button).toHaveAccessibleName('Auto scroll: off. F turns it on, F again changes the mode');
  const size = await button.boundingBox();
  for (const [state, name] of [['page', 'Page'], ['centered', 'Centered']] as const) {
    await button.click();
    await expectState(page, state);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).toHaveAccessibleName(`Auto scroll: ${name}. F again changes the mode`);
    await expect(button).toHaveAttribute('title', `Auto scroll: ${name}. F again changes the mode`);
    expect(await button.boundingBox()).toEqual(size);
  }
  await page.keyboard.press('f');
  await expectState(page, 'off');
  await button.click();
  await expectState(page, 'page');

  // 마우스로 누른 뒤의 Space는 재생이다.
  await page.keyboard.press('Space');
  await expect(pauseButton(page)).toBeVisible();
  await page.keyboard.press('Space');
  await expect(playButton(page)).toBeVisible();

  await trackHeader(page, 'QA Piano').click();
  await button.focus();
  await page.keyboard.press('Enter');
  await expectState(page, 'off');
  await page.keyboard.press('Space');
  await expectState(page, 'centered');
  await page.keyboard.press('f');
  await expectState(page, 'off');
  await expect(playButton(page)).toBeVisible();
});

test('Centered keeps the playhead in the middle through playback, scrolling, zoom and resize', async ({ page }) => {
  test.setTimeout(90_000);
  await openLongSong(page);
  await page.keyboard.press('f');
  await page.keyboard.press('f');
  await expectState(page, 'centered');
  await playButton(page).click();
  // 첫 반 화면에서는 화면 대신 재생 헤드가 움직인다.
  await expect.poll(async () => (await frames(page, 1))[0].x, { timeout: 30_000 }).toBeGreaterThan(20);
  const early = (await frames(page, 1))[0];
  expect(early.scroll).toBe(0);
  expect(early.offCenter).toBeLessThan(0);
  await expect.poll(() => scrollLeft(page), { timeout: 15_000 }).toBeGreaterThan(50);
  for (let i = 0; i < 3; i++) {
    await expectCentered(page);
    await page.waitForTimeout(700);
  }
  // 그려 둔 범위를 넘어가도 눈금과 파트가 남아 있다.
  await expect(page.locator('[data-part-id="long-song"]')).toBeVisible();

  // 손으로 스크롤해도 바로 돌아온다.
  await page.locator('#timeline-scrollbar').evaluate(element => { element.scrollLeft += 700; });
  await page.waitForTimeout(100);
  await expectCentered(page);
  await page.locator('#timeline-scrollbar').evaluate(element => { element.scrollLeft = 0; });
  await page.waitForTimeout(100);
  await expectCentered(page);

  await page.locator('input[type=range][min="10"][max="200"]').fill('120');
  await page.waitForTimeout(200);
  await expectCentered(page);
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForTimeout(200);
  await expectCentered(page);

  // 재생 중에 룰러를 눌러 옮겨도 가운데로 온다.
  const view = (await page.locator('[data-timeline-view]').boundingBox())!;
  await page.mouse.click(view.x + view.width * 0.8, view.y - 15);
  await page.waitForTimeout(300);
  await expectCentered(page);

  // 멈추면 화면은 움직이지 않고, 자유롭게 스크롤하고 옮길 수 있다.
  await pauseButton(page).click();
  const stopped = await scrollLeft(page);
  await page.mouse.click(view.x + view.width * 0.25, view.y - 15);
  await page.waitForTimeout(300);
  expect(await scrollLeft(page)).toBe(stopped);
  await page.locator('#timeline-scrollbar').evaluate(element => { element.scrollLeft += 900; });
  await page.waitForTimeout(500);
  expect(await scrollLeft(page)).toBe(stopped + 900);
  const free = (await frames(page, 3)).at(-1)!;
  expect(Math.abs(free.skew)).toBeLessThanOrEqual(0.5);

  // 다시 재생하면 가운데로 돌아온다.
  await playButton(page).click();
  await page.waitForTimeout(500);
  await expectCentered(page);
  const playing = await scrollLeft(page);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForTimeout(300);
  expect(Math.abs(await scrollLeft(page) - playing)).toBeLessThan(150);
});

test('Centered stays centered when the loop wraps', async ({ page }) => {
  test.setTimeout(90_000);
  await openLongSong(page, [2, 4]);
  await page.getByRole('button', { name: 'Loop', exact: true }).click();
  await page.keyboard.press('f');
  await page.keyboard.press('f');
  await playButton(page).click();
  // 범위는 4초에서 8초이며 200px/s에서 800px에서 1600px이다.
  await expect.poll(() => scrollLeft(page), { timeout: 30_000 }).toBeGreaterThan(900);
  let previous = await scrollLeft(page);
  await expect.poll(async () => {
    const now = await scrollLeft(page);
    const wrapped = now < previous - 300;
    previous = now;
    return wrapped;
  }, { timeout: 15_000, intervals: [100] }).toBe(true);
  await expectCentered(page);
});

test('Page still moves the view only when the playhead leaves it', async ({ page }) => {
  test.setTimeout(90_000);
  await openLongSong(page);
  await page.keyboard.press('f');
  await expectState(page, 'page');
  await playButton(page).click();
  await expect.poll(async () => (await frames(page, 1))[0].x, { timeout: 30_000 }).toBeGreaterThan(100);
  const moving = await frames(page);
  expect(moving.every(sample => sample.scroll === 0)).toBe(true);
  expect(moving.at(-1)!.x).toBeGreaterThan(moving[0].x);
  const width = await page.locator('[data-timeline-view]').evaluate(element => element.clientWidth);
  await expect.poll(() => scrollLeft(page), { timeout: 15_000 }).toBeGreaterThan(width - 10);
  const jumped = (await frames(page, 1))[0];
  expect(jumped.x).toBeLessThan(width / 4);
  await pauseButton(page).click();
});

test('turning Centered on during playback centers the view at once', async ({ page }) => {
  await openLongSong(page);
  await playButton(page).click();
  await expect.poll(async () => (await frames(page, 1))[0].offCenter, { timeout: 30_000 }).toBeGreaterThan(60);
  expect(await scrollLeft(page)).toBe(0);
  await page.keyboard.press('f');
  await page.keyboard.press('f');
  await page.waitForTimeout(300);
  await expectCentered(page);
});

async function turnCenteredOn(page: Page): Promise<void> {
  await page.keyboard.press('f');
  await page.keyboard.press('f');
  await expectState(page, 'centered');
}

test('Centered stays centered across a tempo change', async ({ page }) => {
  test.setTimeout(90_000);
  // 6초에서 120 BPM이 75 BPM으로 바뀝니다.
  await openLongSong(page, undefined, [{ tick: 0, mpqn: 500000 }, { tick: 480 * 12, mpqn: 800000 }]);
  await turnCenteredOn(page);
  await playButton(page).click();
  await expect.poll(() => scrollLeft(page), { timeout: 30_000 }).toBeGreaterThan(600);
  for (let i = 0; i < 6; i++) {
    await expectCentered(page);
    await page.waitForTimeout(300);
  }
  expect(await scrollLeft(page)).toBeGreaterThan(1200);
});

test('Centered stops at the end of the scroll range and lets the playhead move on', async ({ page }) => {
  test.setTimeout(90_000);
  await openLongSong(page);
  const scrollbar = page.locator('#timeline-scrollbar');
  const end = await scrollbar.evaluate(element => element.scrollWidth - element.clientWidth);
  await scrollbar.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  const view = (await page.locator('[data-timeline-view]').boundingBox())!;
  // 끝에서 한 화면 안쪽, 가운데보다 왼쪽을 눌러 재생 위치를 옮긴다.
  await page.mouse.click(view.x + view.width * 0.3, view.y - 15);
  await turnCenteredOn(page);
  await playButton(page).click();
  await expect.poll(async () => (await frames(page, 1))[0].offCenter, { timeout: 30_000 }).toBeGreaterThan(40);
  const samples = await frames(page, 30);
  const viewport = await page.locator('[data-timeline-view]').evaluate(element => element.clientWidth);
  for (const sample of samples) {
    // 트랙 영역에 세로 스크롤바가 없으면 두 끝은 같다.
    expect(Math.abs(sample.scroll - end)).toBeLessThanOrEqual(1);
    expect(Math.abs(sample.skew)).toBeLessThanOrEqual(0.5);
  }
  expect(samples.at(-1)!.x).toBeGreaterThan(samples[0].x);
  expect(samples.at(-1)!.x).toBeLessThan(viewport);
});

test('a song whose whole timeline is shorter than the view never scrolls', async ({ page }) => {
  test.setTimeout(90_000);
  // 400 BPM의 150마디는 90초이고 10px/s에서 900px로 화면보다 좁다.
  await page.setViewportSize({ width: 1600, height: 900 });
  await openLongSong(page, undefined, [{ tick: 0, mpqn: 150000 }]);
  await page.locator('input[type=range][min="10"][max="200"]').fill('10');
  await turnCenteredOn(page);
  await playButton(page).click();
  await expect.poll(async () => (await frames(page, 1))[0].x, { timeout: 30_000 }).toBeGreaterThan(20);
  const samples = await frames(page, 60);
  for (const sample of samples) {
    expect(sample.scroll).toBe(0);
    expect(Math.abs(sample.skew)).toBeLessThanOrEqual(0.5);
  }
  expect(samples.at(-1)!.x).toBeGreaterThan(samples[0].x);
});

test('a short song keeps the playhead in the middle past its last part', async ({ page }) => {
  test.setTimeout(90_000);
  await importQaProject(page);
  await page.locator('input[type=range][min="10"][max="200"]').fill('200');
  await turnCenteredOn(page);
  await playButton(page).click();
  // 마지막 파트는 8초에서 끝난다. 그 뒤에도 빈 타임라인이 이어진다.
  await expect.poll(() => scrollLeft(page), { timeout: 30_000 }).toBeGreaterThan(1800);
  await expectCentered(page);
});
