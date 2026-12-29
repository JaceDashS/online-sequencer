/** Centered 오토스크롤로 재생하면서 타임라인을 끌면, 화면은 멈추고 놓은 자리에 반영됩니다. */
import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import { wavBytes } from '../scripts/unit-tests/song-wav';
import { importQaProject, qaProject, test } from './fixtures/sequencer';

const PPS = 100;
/** 120 BPM, PPQN 480에서 1초는 960틱이고 100px입니다. */
const TICKS_PER_PX = 960 / PPS;

const scrollLeft = (page: Page) => page.locator('#timeline-scrollbar').evaluate(element => element.scrollLeft);
const box = async (locator: Locator) => (await locator.boundingBox())!;
const view = (page: Page) => box(page.locator('[data-timeline-view]'));

const stored = (page: Page) => page.evaluate(async () => {
  const path = '/src/store/projectState.ts';
  const state = await import(/* @vite-ignore */ path);
  return structuredClone(state.getProject()) as {
    midiParts: Array<{ id: string; trackId: string; startTick: number; durationTicks: number }>;
    audioClips?: Array<{ id: string; trackId: string; startTick: number; offsetSeconds: number; durationSeconds: number }>;
    timing: { tempoMap: Array<{ tick: number }> };
    exportRangeMeasureStart: number | null;
    exportRangeMeasureEnd: number | null;
  };
});
const part = async (page: Page, id: string) => (await stored(page)).midiParts.find(item => item.id === id)!;

/** 80초 길이의 곡을 만들고, 반 화면 넘게 재생해 화면이 흐르고 있는 상태로 둡니다. */
async function playCentered(page: Page, extra: object = {}): Promise<void> {
  await importQaProject(page);
  const project = JSON.parse(await readFile(qaProject, 'utf8'));
  project.tracks.push({
    id: 'audio', kind: 'audio', name: 'Audio', instrument: 'piano', volume: 0.8, pan: 0,
    effects: [], solo: false, mute: false, mutedBySolo: false,
  });
  // 끄는 대상은 8초에서 12초 사이에 둡니다.
  project.midiParts = [
    { id: 'long', trackId: 'qa-track-2', startTick: 480 * 150, durationTicks: 480 * 10, notes: [] },
    { id: 'target', trackId: 'qa-track-1', startTick: 960 * 10, durationTicks: 960, notes: [] },
  ];
  Object.assign(project, extra);
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'drag.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.locator('[data-part-id="target"]')).toBeVisible();
  await page.locator('input[type=range][min="10"][max="200"]').fill(String(PPS));
  // 오디오 조각은 소리를 떨어뜨려 만듭니다. 8초 자리입니다.
  await page.evaluate(([offset, bytes]) => {
    const lane = document.querySelector('[data-lane-track-id="audio"]')!;
    const rect = lane.getBoundingClientRect();
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'take.wav', { type: 'audio/wav' }));
    const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: rect.left + offset, clientY: rect.top + 20 };
    lane.dispatchEvent(new DragEvent('dragover', at));
    lane.dispatchEvent(new DragEvent('drop', at));
  }, [8 * PPS, [...wavBytes(16000)]] as const);
  await expect(page.locator('[data-clip-id]')).toHaveCount(1);
  await page.keyboard.press('f');
  await page.keyboard.press('f');
  await expect(page.locator('[data-auto-scroll="centered"]')).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => scrollLeft(page), { timeout: 30_000 }).toBeGreaterThan(150);
}

/**
 * `from`에서 누르고 `dx`, `dy`만큼 끕니다. 누르고 있는 1초 동안 화면은 그대로이고,
 * 놓거나 취소하면 다시 흐릅니다. 놓기 전의 스크롤 위치를 돌려줍니다.
 */
async function heldDrag(
  page: Page, from: () => Promise<{ x: number; y: number }>, dx: number, dy = 0, release = () => page.mouse.up(),
  keys: { ctrlKey?: boolean; altKey?: boolean } = {},
): Promise<number> {
  // 화면 밖을 누르면 타임라인을 끄는 것이 아니므로, 대상이 흘러 들어올 때까지 기다립니다.
  const area = await view(page);
  await expect.poll(async () => (await from()).x).toBeLessThan(area.x + area.width - 20);
  const first = await from();
  expect(first.x).toBeGreaterThan(area.x);
  // 위치를 읽고 누르는 사이에 화면이 흘러 좁은 손잡이를 빗나갑니다. 그래서 첫 누름은 화면을 멈추는 데만 쓰고
  // 편집기에는 전하지 않습니다. 멈춘 화면에서 자리를 다시 읽어 누름을 전하고, 나머지는 실제 마우스로 끕니다.
  await page.evaluate(() => window.addEventListener('mousedown', event => event.stopImmediatePropagation(), { capture: true, once: true }));
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const at = await from();
  await page.mouse.move(at.x, at.y);
  await page.evaluate(({ x, y, keys }) => {
    document.elementFromPoint(x, y)!.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0, buttons: 1, detail: 1, ...keys,
    }));
  }, { ...at, keys });
  const held = await scrollLeft(page);
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 8 });
  await page.waitForTimeout(1000);
  expect(await scrollLeft(page)).toBe(held);
  await release();
  await expect.poll(() => scrollLeft(page)).toBeGreaterThan(held + 50);
  return held;
}

const middleOf = (locator: Locator, inset = 30) => async () => {
  const rect = await box(locator);
  return { x: rect.x + inset, y: rect.y + rect.height / 2 };
};
/** 타임라인 좌표(px)를 지금 화면의 좌표로 바꿉니다. */
const atContent = (page: Page, x: number, y: () => Promise<number>) => async () => {
  const content = await box(page.locator('[data-timeline-content]'));
  return { x: content.x + x, y: await y() };
};
const laneY = (page: Page, trackId: string) => async () => (await box(page.locator(`[data-lane-track-id="${trackId}"]`))).y + 40;
const near = (actual: number, expected: number, pixels = 6) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(pixels * TICKS_PER_PX);

test.describe.configure({ timeout: 60_000 });

test('a moved part lands where it is released', async ({ page }) => {
  await playCentered(page);
  await heldDrag(page, middleOf(page.locator('[data-part-id="target"]')), 150);
  near((await part(page, 'target')).startTick, 960 * 10 + 150 * TICKS_PER_PX);
});

test('a duplicated part lands where it is released', async ({ page }) => {
  await playCentered(page);
  await page.keyboard.down('Control');
  await heldDrag(page, middleOf(page.locator('[data-part-id="target"]')), 200, 0, undefined, { ctrlKey: true });
  await page.keyboard.up('Control');
  const copies = (await stored(page)).midiParts.filter(item => item.trackId === 'qa-track-1');
  expect(copies).toHaveLength(2);
  near(copies.find(item => item.id === 'target')!.startTick, 960 * 10, 0);
  near(copies.find(item => item.id !== 'target')!.startTick, 960 * 10 + 200 * TICKS_PER_PX);
});

test('a resized part ends where it is released', async ({ page }) => {
  await playCentered(page);
  const edge = async () => {
    const rect = await box(page.locator('[data-part-id="target"]'));
    return { x: rect.x + rect.width - 3, y: rect.y + rect.height / 2 };
  };
  await heldDrag(page, edge, 120);
  near((await part(page, 'target')).durationTicks, 960 + 120 * TICKS_PER_PX, 10);
});

test('a moved and a trimmed audio clip land where they are released', async ({ page }) => {
  await playCentered(page);
  const clip = page.locator('[data-clip-id]');
  const before = (await stored(page)).audioClips![0];
  await heldDrag(page, middleOf(clip), 100);
  const moved = (await stored(page)).audioClips![0];
  near(moved.startTick, before.startTick + 100 * TICKS_PER_PX);
  await heldDrag(page, middleOf(clip.locator('[data-clip-handle="right"]'), 2), -80);
  const trimmed = (await stored(page)).audioClips![0];
  expect(Math.abs(trimmed.durationSeconds - (before.durationSeconds - 0.8))).toBeLessThan(0.08);
});

test('Escape cancels an audio clip drag and the view follows again while the button is down', async ({ page }) => {
  await playCentered(page);
  const before = (await stored(page)).audioClips![0];
  await heldDrag(page, middleOf(page.locator('[data-clip-id]')), 100, 0, () => page.keyboard.press('Escape'));
  await page.mouse.up();
  expect((await stored(page)).audioClips![0]).toEqual(before);
});

test('a drawn part covers the bars under the pointer', async ({ page }) => {
  await playCentered(page);
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  // 6.2초에서 1.5초를 긋습니다. 마디 경계에 맞춰 4번째 마디 하나가 됩니다.
  await heldDrag(page, atContent(page, 6 * PPS + 20, laneY(page, 'qa-track-3')), 150);
  const [drawn] = (await stored(page)).midiParts.filter(item => item.trackId === 'qa-track-3');
  expect([drawn.startTick, drawn.durationTicks]).toEqual([480 * 12, 480 * 4]);
});

test('the selection box selects what it covers on screen', async ({ page }) => {
  await playCentered(page);
  const target = page.locator('[data-part-id="target"]');
  const from = async () => {
    const rect = await box(target);
    return { x: rect.x - 20, y: rect.y + 10 };
  };
  await heldDrag(page, from, 60, 20);
  await expect(target).toHaveClass(/clipSelected/);
});

test('a range drawn on the ruler starts and ends at the pointer', async ({ page }) => {
  await playCentered(page);
  const rulerY = async () => (await view(page)).y - 20;
  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await heldDrag(page, atContent(page, 6 * PPS + 5, rulerY), 3 * PPS, 0, undefined, { ctrlKey: true, altKey: true });
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  const range = page.locator('[data-song-range]');
  const [start, end] = (await range.getAttribute('data-song-range'))!.split('-').map(Number);
  near(start, 960 * 6, 60);
  near(end, 960 * 9, 60);
  // 끝 손잡이를 끕니다.
  await heldDrag(page, middleOf(page.locator('[data-range-handle="end"]'), 3), 2 * PPS);
  near(Number((await range.getAttribute('data-song-range'))!.split('-')[1]), end + 960 * 2, 60);
});

test('a dragged tempo marker lands at the pointer and Escape lets the view follow again', async ({ page }) => {
  await playCentered(page, {
    timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }, { tick: 960 * 10, mpqn: 490000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
  });
  const marker = page.locator(`button[data-tempo-tick="${960 * 10}"]`);
  await heldDrag(page, middleOf(marker, 4), 0, 0, () => page.keyboard.press('Escape'));
  await page.mouse.up();
  expect((await stored(page)).timing.tempoMap[1].tick).toBe(960 * 10);
  // 4초 뒤는 두 마디 뒤이며 마디에 맞춰집니다.
  await heldDrag(page, middleOf(marker, 4), 4 * PPS);
  near((await stored(page)).timing.tempoMap[1].tick, 960 * 14, 100);
});

test('the view stays while the playhead is dragged', async ({ page }) => {
  await playCentered(page);
  const playhead = page.locator('[data-playhead]');
  const at = async () => ({ x: (await box(playhead)).x, y: (await view(page)).y - 20 });
  await heldDrag(page, at, 100);
});
