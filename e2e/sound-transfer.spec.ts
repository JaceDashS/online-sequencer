import { createHash } from 'node:crypto';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { wavBytes } from '../scripts/unit-tests/song-wav';
import { appOrigin } from './fixtures/origins';
import { createSignalingFixture } from './fixtures/signaling';

const joinTimeout = 30_000;
test.describe.configure({ timeout: 90_000 });

type TestWindow = Window & {
  /** `sounds` 채널의 메시지 하나를 보내는 간격(ms). 0이면 바로 보냅니다. */
  soundDelay: number;
  soundControl: Array<{ type: string; offset?: number }>;
  peers: RTCPeerConnection[];
  clipStarts: number;
};

/** 채널을 느리게 하고, 주고받은 요청과 연결, 조각 재생을 기록합니다. */
async function instrument(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const target = window as unknown as TestWindow;
    Object.assign(target, { soundDelay: 0, soundControl: [], peers: [], clipStarts: 0 });
    const Native = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Native {
      constructor(configuration?: RTCConfiguration) {
        super(configuration);
        target.peers.push(this);
      }
    };
    const send = RTCDataChannel.prototype.send as (this: RTCDataChannel, data: unknown) => void;
    const queues = new WeakMap<RTCDataChannel, unknown[]>();
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
      if (this.label !== 'sounds') return send.call(this, data);
      if (typeof data === 'string') target.soundControl.push(JSON.parse(data));
      let queue = queues.get(this);
      if (!queue?.length && !target.soundDelay) return send.call(this, data);
      if (!queue) queues.set(this, queue = []);
      queue.push(data);
      if (queue.length > 1) return;
      const drain = () => {
        if (this.readyState !== 'open') { queue.length = 0; return; }
        send.call(this, queue.shift());
        if (queue.length) setTimeout(drain, target.soundDelay);
      };
      setTimeout(drain, target.soundDelay);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.getChannelData(0).some(value => value !== 0)) target.clipStarts++;
      return start.apply(this, args);
    };
  });
}

async function room(browser: Browser, pages: number) {
  const signaling = createSignalingFixture();
  const contexts: BrowserContext[] = [];
  const members: Page[] = [];
  for (let i = 0; i < pages; i++) {
    const context = await browser.newContext({
      baseURL: appOrigin, viewport: { width: 1440, height: 900 }, serviceWorkers: 'block',
    });
    await signaling.install(context);
    await instrument(context);
    contexts.push(context);
    members.push(await context.newPage());
  }
  const close = () => Promise.all(contexts.map(context => context.close()));
  return { signaling, members, close };
}

async function host(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await page.getByTitle('File operations').hover();
  await page.locator('[data-new-project="empty"]').click();
  const confirm = page.getByRole('button', { name: 'Start new' });
  if (await confirm.isVisible()) await confirm.click();
  await expect(page.locator('[data-part-id]')).toHaveCount(0);
  await page.getByTitle('Collaboration', { exact: true }).hover();
  await page.getByTitle('Start hosting a new session', { exact: true }).click();
  await page.getByTitle('Allow participants to join for 1 minute', { exact: true }).click();
}

async function join(page: Page, code: string): Promise<void> {
  if (page.url() === 'about:blank') await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await page.getByTitle('Collaboration', { exact: true }).hover();
  await page.getByTitle('Join an existing session', { exact: true }).click();
  await page.getByPlaceholder('0000').fill(code);
  await page.getByTitle('Join', { exact: true }).click();
  // 빈 곡을 받으면 데모의 파트가 사라집니다.
  await expect(page.locator('[data-part-id]')).toHaveCount(0, { timeout: joinTimeout });
}

async function importSound(page: Page, name: string, frames: number): Promise<Buffer> {
  const buffer = Buffer.from(wavBytes(frames));
  const chooser = page.waitForEvent('filechooser');
  await page.getByTitle('File operations').hover();
  await page.getByRole('button', { name: 'Import Audio', exact: true }).click();
  await (await chooser).setFiles([{ name, mimeType: 'audio/wav', buffer }]);
  await page.mouse.move(900, 600);
  return buffer;
}

/** 곡이 가진 소리들의 이름과 SHA-256. 데이터가 없으면 null */
const sounds = (page: Page) => page.evaluate(async () => {
  const [statePath, storePath] = ['/src/store/projectState.ts', '/src/core/sounds/soundStore.ts'];
  const state = await import(/* @vite-ignore */ statePath);
  const store = await import(/* @vite-ignore */ storePath);
  const result: Record<string, string | null> = {};
  for (const entry of state.getProject().audioFiles ?? []) {
    const data: Blob | null = await store.getSound(entry.id);
    result[entry.originalName] = data && Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', await data.arrayBuffer())),
      byte => byte.toString(16).padStart(2, '0'),
    ).join('');
  }
  return result;
});
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');

const set = (page: Page, delay: number) => page.evaluate(value => { (window as unknown as TestWindow).soundDelay = value; }, delay);

test('a guest import reaches the host and the other guests, also one that joins later, and plays', async ({ browser }) => {
  const { signaling, members: [owner, first, second], close } = await room(browser, 3);
  try {
    await host(owner);
    await join(first, signaling.roomCode);
    const early = await importSound(first, 'early.wav', 200_000);
    await expect.poll(() => sounds(owner)).toEqual({ 'early.wav': hash(early) });
    await expect(owner.locator('[data-waveform]')).toBeVisible();

    await join(second, signaling.roomCode);
    await expect.poll(() => sounds(second)).toEqual({ 'early.wav': hash(early) });

    const later = await importSound(first, 'later.wav', 150_000);
    const both = { 'early.wav': hash(early), 'later.wav': hash(later) };
    for (const page of [owner, second]) {
      await expect.poll(() => sounds(page)).toEqual(both);
      await expect(page.locator('[data-waveform]')).toHaveCount(2);
    }
    // 받은 소리는 저장하지 않은 소리이고, 방의 재생에서 그대로 울립니다.
    expect(await second.evaluate(async () => {
      const path = '/src/core/sounds/soundStore.ts';
      return (await import(/* @vite-ignore */ path)).hasUnsavedSounds();
    })).toBe(true);
    await owner.getByRole('button', { name: 'Play', exact: true }).click();
    for (const page of [owner, second]) {
      await expect.poll(() => page.evaluate(() => (window as unknown as TestWindow).clipStarts)).toBeGreaterThan(0);
    }
    await owner.getByRole('button', { name: 'Stop', exact: true }).click();
    signaling.assertExpectedMessages();
  } finally { await close(); }
});

test('a transfer keeps edits quick, warns before leaving and resumes after a peer retry', async ({ browser }) => {
  const { signaling, members: [owner, guest], close } = await room(browser, 2);
  try {
    await host(owner);
    await join(guest, signaling.roomCode);
    // 약 2MB를 16KB마다 30ms씩 보내면 4초쯤 걸립니다.
    await set(guest, 30);
    const take = await importSound(guest, 'take.wav', 1_000_000);
    const receiving = owner.locator('[data-audio-clip][data-receiving]');
    await expect(receiving).toContainText(/Receiving \d+%: take\.wav/);

    await guest.getByTitle('Room participants', { exact: true }).click();
    await expect(guest.locator('[data-sound-transfer]')).toHaveText('Sending 1 sound');
    await guest.getByTitle('Leave session', { exact: true }).click();
    const question = guest.getByRole('alertdialog', { name: 'Sound is still being sent' });
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Cancel' }).click();

    // 전송 중의 편집은 곧바로 전달됩니다.
    await owner.evaluate(async () => {
      const [statePath, actionsPath] = ['/src/store/projectState.ts', '/src/store/actions/trackActions.ts'];
      const state = await import(/* @vite-ignore */ statePath);
      const actions = await import(/* @vite-ignore */ actionsPath);
      actions.updateTrack(state.getProject().tracks[0].id, { name: 'Edited during transfer' });
    });
    await expect(guest.getByText('Edited during transfer').first()).toBeVisible({ timeout: 2000 });
    await expect(receiving).toHaveCount(1);

    await expect.poll(async () => Number(await receiving.getAttribute('data-receiving'))).toBeGreaterThan(30);
    await owner.evaluate(() => (window as unknown as TestWindow).peers.at(-1)!.close());
    await expect.poll(() => sounds(owner), { timeout: joinTimeout }).toEqual({ 'take.wav': hash(take) });
    const wants = await owner.evaluate(() => (window as unknown as TestWindow).soundControl.filter(m => m.type === 'want'));
    expect(wants.length).toBeGreaterThan(1);
    expect(wants.at(-1)!.offset).toBeGreaterThan(0);
    await expect(owner.locator('[data-waveform]')).toBeVisible();
    await expect.poll(() => sounds(guest)).toEqual({ 'take.wav': hash(take) });
    await expect(guest.locator('[data-sound-transfer]')).toHaveCount(0);
    signaling.assertExpectedMessages();
  } finally { await close(); }
});
