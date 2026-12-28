/** File, Export WAV의 결과를 브라우저에서 렌더링해 기준값과 비교합니다. */
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { pauseButton, playButton } from './fixtures/clock';
import { qaProject, test } from './fixtures/sequencer';

type Renderer = typeof import('./fixtures/wavExportRender');

async function call<K extends keyof Renderer>(page: Page, name: K, ...args: unknown[]) {
  await page.goto('/');
  // 시작할 때 여는 데모 곡이 뒤늦게 시험의 곡을 덮지 않게 기다립니다.
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  return page.evaluate(async ([fn, values]) => {
    const path = '/e2e/fixtures/wavExportRender.ts';
    const renderer = await import(/* @vite-ignore */ path);
    return renderer[fn](...values);
  }, [name, args] as const) as Promise<Awaited<ReturnType<Renderer[K]>>>;
}

const LSB = 2 / 32768;

test('a sine clip is written at its time and gain', async ({ page }) => {
  const result = await call(page, 'clipAtTimeAndGain');
  expect(result.encoding).toBe('pcm24');
  expect(result.seconds).toBeCloseTo(2, 3);
  expect(result.before).toBe(0);
  expect(result.left).toBeLessThan(LSB);
  expect(result.right).toBeLessThan(LSB);
});

test('mute, solo and pan are applied', async ({ page }) => {
  const { full, muted, soloed, panned } = await call(page, 'mixer');
  const center = Math.SQRT1_2;
  expect(muted[0]).toBeCloseTo(full * 0.25 * center, 3);
  expect(soloed[0]).toBeCloseTo(full * 0.25 * center, 3);
  expect(panned[0]).toBeCloseTo(full * 0.5, 3);
  expect(panned[1]).toBeLessThan(1e-5);
});

test('a range starts with what sounds there and ends without a step', async ({ page }) => {
  const result = await call(page, 'rangeInTheMiddle');
  expect(result.frames).toBe(2 * 48000);
  expect(result.clip).toBeLessThan(LSB);
  expect(result.held).toBeGreaterThan(0.2);
  expect(result.first).toBeLessThan(0.001);
  expect(result.last).toBeLessThan(0.001);
});

test('a tempo change moves what follows it', async ({ page }) => {
  const result = await call(page, 'tempoChange');
  expect(result.before).toBe(0);
  expect(result.at).toBeLessThan(LSB);
});

test('the tail follows the effects and is limited', async ({ page }) => {
  const result = await call(page, 'tails');
  expect(result.dry).toBeCloseTo(1, 3);
  // 0.5초 간격으로 절반씩 줄어드는 메아리가 -80 dB 아래가 될 때까지입니다.
  expect(result.echoed).toBeGreaterThan(5);
  expect(result.echoed).toBeLessThan(8);
  expect(result.echoCut).toBe(false);
  expect(result.endless).toBeCloseTo(31, 0);
  expect(result.endlessCut).toBe(true);
  expect(result.endlessLast).toBeLessThan(1e-4);
});

test("the song's piano note spread is used", async ({ page }) => {
  const { first } = await call(page, 'pianoSpread');
  expect(first).toBeGreaterThanOrEqual(0.5);
  expect(first).toBeLessThan(0.53);
});

test('16 and 24 bit files, the peak report and dither', async ({ page }) => {
  const result = await call(page, 'formats');
  expect(result.clippedDb).toBeCloseTo(result.expectedDb, 2);
  expect(result.peak).toBeGreaterThan(0.999);
  expect(result.loud).toEqual(['pcm24', 48000, 44 + 48000 * 6]);
  expect(result.cd).toEqual(['pcm16', 44100, 44100, 44 + 44100 * 4]);
  expect(result.dither).toBeLessThanOrEqual(1);
  expect(result.dithered).toBe(true);
  expect(result.unclipped).toBeNull();
});

test('a file rendered in blocks equals one render', async ({ page }) => {
  const result = await call(page, 'seams');
  expect(result.level).toBeGreaterThan(0.1);
  for (const diff of [result.dry, result.echo]) {
    expect(diff.frames).toBe(0);
    expect(diff.max).toBeLessThan(LSB);
  }
});

test('the file matches what the playback engine schedules', async ({ page }) => {
  const result = await call(page, 'matchesPlayback');
  expect(result.level).toBeGreaterThan(0.1);
  // 음이 끝난 뒤 노드를 끊는 시각은 브라우저가 정하므로, 잔향이 지나가는 몇 ms는 조금 다를 수 있습니다.
  expect(result.max).toBeLessThan(0.01);
  expect(result.relative).toBeLessThan(0.002);
});

test('cancel stops the export and failures name their reason', async ({ page }) => {
  const cancelled = await call(page, 'cancel');
  expect(cancelled.name).toBe('AbortError');
  expect(Math.max(...cancelled.seen)).toBeLessThan(0.2);
  expect(await call(page, 'failure', 'sound')).toContain('take 3.wav');
  expect(await call(page, 'failure', 'empty')).toContain('nothing to export');
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export WAV' });
const progress = (page: Page) => page.getByRole('status', { name: 'WAV export' });
const menuItem = (page: Page) => page.getByTitle('Export the song as a WAV audio file');

async function openDialog(page: Page): Promise<void> {
  await page.getByTitle('File operations', { exact: true }).hover();
  await menuItem(page).click();
  await expect(dialog(page)).toBeVisible();
}

/** 한 음과 고른 범위를 가진 곡을 엽니다. */
async function openSong(page: Page, ticks: number, range: [number, number] | null = null): Promise<void> {
  const project = JSON.parse(await readFile(qaProject, 'utf8'));
  project.tracks = [{ ...project.tracks[0], instrument: 'organ' }];
  project.midiParts = [{
    id: 'long', trackId: project.tracks[0].id, startTick: 0, durationTicks: ticks,
    notes: [{ note: 60, velocity: 100, channel: 0, startTick: 0, durationTicks: ticks }],
  }];
  project.exportRangeMeasureStart = range?.[0] ?? null;
  project.exportRangeMeasureEnd = range?.[1] ?? null;
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'song.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.locator('[data-part-id="long"]')).toBeVisible();
}

async function download(page: Page, action: () => Promise<unknown>) {
  const waiting = page.waitForEvent('download');
  await action();
  const file = await waiting;
  return { name: file.suggestedFilename(), bytes: await readFile((await file.path())!) };
}

test('the keyboard exports the whole song with the default format', async ({ page }) => {
  await openSong(page, 960);
  await openDialog(page);
  await expect(dialog(page).getByRole('textbox')).toBeFocused();
  await expect(dialog(page).getByLabel('Sample rate')).toHaveValue('48000');
  await expect(dialog(page).getByLabel('Bit depth')).toHaveValue('24');
  await expect(dialog(page).getByRole('radio')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();

  await openDialog(page);
  await page.keyboard.type('take one');
  const { name, bytes } = await download(page, () => page.keyboard.press('Enter'));
  expect(name).toBe('take one.wav');
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect([bytes.readUInt32LE(24), bytes.readUInt16LE(34)]).toEqual([48000, 24]);
  expect(bytes.length).toBe(44 + bytes.readUInt32LE(40));
  await expect(page.getByText(/Exported take one\.wav/)).toBeVisible();
});

test('a range, the sample rate and the bit depth are chosen in the dialog', async ({ page }) => {
  await openSong(page, 7680, [1, 2]);
  await openDialog(page);
  await expect(dialog(page).getByRole('radio', { name: 'Whole song' })).toBeChecked();
  await dialog(page).getByRole('radio', { name: 'Range, bars 2 to 2' }).check();
  await dialog(page).getByLabel('Sample rate').selectOption('44100');
  await dialog(page).getByLabel('Bit depth').selectOption('16');
  const { bytes } = await download(page, () => dialog(page).getByRole('button', { name: 'Export' }).click());
  // 120 BPM의 한 마디는 2초입니다.
  expect(bytes.length).toBe(44 + 2 * 44100 * 4);
});

test('playback works during an export, a second one cannot start and Cancel stops it', async ({ page }) => {
  // 15분짜리 음은 내보내는 데 시간이 걸립니다.
  await openSong(page, 960 * 900);
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  await openDialog(page);
  await dialog(page).getByRole('button', { name: 'Export' }).click();
  await expect(progress(page)).toBeVisible();
  await playButton(page).click();
  await expect(pauseButton(page)).toBeVisible();
  await pauseButton(page).click();
  await page.getByTitle('File operations', { exact: true }).hover();
  await expect(page.getByRole('button', { name: 'Export WAV' })).toBeDisabled();
  await progress(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(progress(page)).toBeHidden();
  await page.getByTitle('File operations', { exact: true }).hover();
  await expect(menuItem(page)).toBeEnabled();
  expect(downloads).toBe(0);
});

test('a sample that does not load is named and no file is written', async ({ page }) => {
  await openSong(page, 960);
  await page.getByTitle('File operations', { exact: true }).hover();
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  // 데모 곡처럼 샘플 악기를 쓰는 곡으로 바꾼 뒤 샘플 요청만 막습니다.
  await page.locator('[data-new-project="demo"]').click();
  await page.getByRole('button', { name: 'Start new' }).click();
  await expect(page.locator('[data-part-id="long"]')).toHaveCount(0);
  await page.route(/\/samples\/.*\.(flac|ogg)$/, route => route.abort());
  await openDialog(page);
  await dialog(page).getByRole('button', { name: 'Export' }).click();
  await expect(page.getByText(/No file was written\. Instrument samples that could not be loaded: /)).toBeVisible();
  expect(downloads).toBe(0);
});
