import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { wavBytes } from '../scripts/unit-tests/song-wav';
import { test, trackHeader } from './fixtures/sequencer';
import { clickRuler, playButton, seconds as shownSeconds, stopButton } from './fixtures/clock';

// 가짜 마이크는 이 WAV를 되풀이해 들려줍니다.
const fakeInput = join(tmpdir(), `online-sequencer-mic-${process.pid}.wav`);
writeFileSync(fakeInput, wavBytes(48000 * 2, 48000));

test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${fakeInput}`, '--autoplay-policy=no-user-gesture-required',
    ],
  },
});

const clips = (page: Page) => page.locator('[data-clip-id]');
const recordButton = (page: Page) => page.locator('[data-recording-state]');
const liveClip = (page: Page) => page.locator('[data-recording-clip]');
/** 곡은 첫 재생에 샘플을 읽은 뒤에 시작하므로, 녹음이 시작되기를 넉넉히 기다린다. */
const expectState = (page: Page, state: string) =>
  expect(recordButton(page)).toHaveAttribute('data-recording-state', state, { timeout: 20_000 });

interface Stored {
  id: string; trackId: string; soundId: string; startTick: number; offsetSeconds: number; durationSeconds: number;
}
const stored = (page: Page) => page.evaluate(async () => {
  const path = '/src/store/projectState.ts';
  const state = await import(/* @vite-ignore */ path);
  return structuredClone(state.getProject().audioClips ?? []) as Stored[];
});

/** 열린 마이크 트랙의 상태. 브라우저의 마이크 표시가 켜져 있는지와 같습니다. */
const spyOnMicrophone = (page: Page) => page.addInitScript(() => {
  const tracks: MediaStreamTrack[] = [];
  const constraints: unknown[] = [];
  Object.assign(window, { __micTracks: tracks, __constraints: constraints });
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async options => {
    constraints.push(options?.audio);
    const stream = await original(options);
    tracks.push(...stream.getAudioTracks());
    return stream;
  };
});
const micStates = (page: Page) =>
  page.evaluate(() => (window as unknown as { __micTracks: MediaStreamTrack[] }).__micTracks.map(track => track.readyState));

async function emptyProject(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await page.getByTitle('File operations').hover();
  await page.locator('[data-new-project="empty"]').click();
  const confirm = page.getByRole('button', { name: 'Start new' });
  if (await confirm.isVisible()) await confirm.click();
  await expect(page.locator('[data-part-id]')).toHaveCount(0);
  await page.mouse.move(900, 600);
}

async function addAudioTrack(page: Page): Promise<void> {
  await page.getByTitle('Add Track').click();
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await trackHeader(page, 'Audio 1').click();
}

test('records the microphone onto the selected audio track and closes it afterwards', async ({ page }) => {
  await spyOnMicrophone(page);
  await emptyProject(page);
  await expect(recordButton(page)).toHaveAttribute('title', 'Record MIDI (R)');
  await addAudioTrack(page);
  await expect(recordButton(page)).toHaveAttribute('title', 'Record microphone (R)');

  await recordButton(page).click();
  await expectState(page, 'recording');
  await expect(page.getByText('Use headphones while recording.', { exact: false })).toBeVisible();
  await expect(liveClip(page).locator('[data-waveform]')).toBeVisible();
  const narrow = (await liveClip(page).boundingBox())!.width;
  await expect.poll(async () => (await liveClip(page).boundingBox())!.width).toBeGreaterThan(narrow + 40);
  await page.keyboard.press('r');
  await expectState(page, 'idle');

  await expect(clips(page)).toHaveCount(1);
  await expect(liveClip(page)).toHaveCount(0);
  await expect(clips(page).locator('[data-waveform]')).toBeVisible();
  const [clip] = await stored(page);
  expect(clip.startTick).toBe(0);
  // 곡이 시작하기 전의 소리는 숨겨 둡니다.
  expect(clip.offsetSeconds).toBeGreaterThan(0.05);
  expect(clip.durationSeconds).toBeGreaterThan(0.3);
  await expect.poll(() => micStates(page)).toEqual(['ended']);
  expect(await page.evaluate(() => (window as unknown as { __constraints: unknown[] }).__constraints[0]))
    .toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  expect(await page.evaluate(async () => {
    const path = '/src/core/sounds/soundStore.ts';
    return (await import(/* @vite-ignore */ path)).hasUnsavedSounds() as boolean;
  })).toBe(true);
  // 재생은 이어집니다.
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await stopButton(page).click();

  await page.keyboard.press('Control+z');
  await expect(clips(page)).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(clips(page)).toHaveCount(1);
});

test('a new take replaces what it covers in one undo step, and Stop keeps it', async ({ page }) => {
  await emptyProject(page);
  await addAudioTrack(page);
  await page.evaluate(async bytes => {
    const paths = ['/src/core/sounds/placeSounds.ts', '/src/store/projectState.ts'];
    const [place, state] = await Promise.all(paths.map(path => import(/* @vite-ignore */ path)));
    await place.placeRecording({
      wav: new Blob([new Uint8Array(bytes)]), startTick: 0, trackId: state.getProject().tracks[1].id, name: 'Old.wav',
    });
  }, [...wavBytes(8000 * 20)]);
  const before = await stored(page);
  await recordButton(page).click();
  await expectState(page, 'recording');
  await page.waitForTimeout(1500);
  await stopButton(page).click();
  await expectState(page, 'idle');
  await expect(clips(page)).toHaveCount(2);
  const after = (await stored(page)).sort((a, b) => a.startTick - b.startTick);
  expect(after[0].startTick).toBe(0);
  const rest = after[1];
  expect(rest.soundId).toBe(before[0].soundId);
  expect(rest.startTick / 960).toBeCloseTo(after[0].durationSeconds, 2);
  expect(rest.offsetSeconds).toBeCloseTo(after[0].durationSeconds, 2);
  await page.keyboard.press('Control+z');
  await expect.poll(() => stored(page)).toEqual(before);
});

test('a refused or missing microphone gives a reason and starts nothing', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  await emptyProject(page);
  await addAudioTrack(page);
  await recordButton(page).click();
  await expect(page.getByText('Microphone access was blocked.', { exact: false })).toBeVisible();
  await expectState(page, 'idle');
  await expect(playButton(page)).toBeVisible();

  await page.evaluate(() => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined }));
  await recordButton(page).click();
  await expect(page.getByText('This browser cannot record from a microphone.')).toBeVisible();
  await expectState(page, 'idle');
});

for (const cancel of ['Stop', 'Record'] as const) {
  test(`pressing ${cancel} while the microphone opens cancels and closes a late one`, async ({ page }) => {
    await spyOnMicrophone(page);
    await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = async options => {
        await new Promise<void>(resolve => Object.assign(window, { __allow: resolve }));
        return original(options);
      };
    });
    await emptyProject(page);
    await addAudioTrack(page);
    await recordButton(page).click();
    await expectState(page, 'preparing');
    await expect(playButton(page)).toBeVisible();
    if (cancel === 'Stop') await stopButton(page).click();
    else await recordButton(page).click();
    await expectState(page, 'idle');
    await page.evaluate(() => (window as unknown as { __allow: () => void }).__allow());
    await expect.poll(() => micStates(page)).toEqual(['ended']);
    await expect(playButton(page)).toBeVisible();
    await expect(clips(page)).toHaveCount(0);
  });
}

test('a lost microphone and a changed input device end the take and keep it', async ({ page }) => {
  await spyOnMicrophone(page);
  await emptyProject(page);
  await addAudioTrack(page);
  await recordButton(page).click();
  await expectState(page, 'recording');
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const tracks = (window as unknown as { __micTracks: MediaStreamTrack[] }).__micTracks;
    tracks.at(-1)!.dispatchEvent(new Event('ended'));
  });
  await expectState(page, 'idle');
  await expect(page.getByText('Recording stopped. The microphone was disconnected.')).toBeVisible();
  await expect(clips(page)).toHaveCount(1);
  await stopButton(page).click();

  await recordButton(page).click();
  await expectState(page, 'recording');
  await page.waitForTimeout(800);
  await page.evaluate(async () => {
    const path = '/src/utils/audioDeviceSettings.ts';
    (await import(/* @vite-ignore */ path)).updateAudioDeviceSettings({ inputDeviceId: 'another' });
  });
  await expectState(page, 'idle');
  await expect(page.getByText('Recording stopped. The audio device was changed.')).toBeVisible();
  await expect.poll(() => micStates(page)).toEqual(['ended', 'ended']);
});

// ---------------------------------------------------------------------------
// 位置合わせ
// ---------------------------------------------------------------------------

const RATE = 48000;
/** 마이크가 알려 주는 지연과 출력 지연 (초). 보정값은 둘의 합입니다. */
const OUTPUT_LATENCY = 0.1;
const INPUT_LATENCY = 0.02;

/** 곡의 0.25초부터 1초마다 클릭이 있는 소리 */
function clickWav(length: number): number[] {
  const bytes = wavBytes(RATE * length, RATE);
  const view = new DataView(bytes.buffer);
  for (let frame = 0; frame < RATE * length; frame++) {
    const inClick = (frame + RATE * 0.75) % RATE < 48;
    view.setInt16(44 + frame * 2, inClick ? 29000 : 0, true);
  }
  return [...bytes];
}

/**
 * 마이크 대신 재생 컨텍스트의 MediaStreamDestination을 줍니다. 곡의 출력이 보정값만큼 늦게 들어오므로,
 * 바르게 보정하면 녹음한 클릭이 원래 클릭의 곡 위치에 놓입니다.
 *
 * 스트림을 거치며 생기는 지연은 스트림마다 다를 수 있습니다. 그래서 앱이 녹음하는 바로 그 소스 노드에
 * 시험의 워크릿을 함께 달아, 작은 표시 클릭이 실제로 얼마나 늦게 들어오는지 앱의 코드와 따로 잽니다.
 */
const loopbackMicrophone = (page: Page, latency: { output: number; input: number }) => page.addInitScript(({ output, input }) => {
  Object.defineProperty(AudioContext.prototype, 'outputLatency', { configurable: true, get: () => output });
  /** Chromium에서 흔한 스트림 지연. 다르면 잰 값과의 차이를 결과에서 뺍니다. */
  const nominal = 992 / 48000;
  Object.assign(window, { __nominal: nominal });
  navigator.mediaDevices.getUserMedia = async () => {
    const paths = ['/src/core/audio/PlaybackController.ts'];
    const [controller] = await Promise.all(paths.map(path => import(/* @vite-ignore */ path)));
    const engine = controller.playbackController.getEngine();
    await engine.ensureRunning();
    const context = engine.getContext() as AudioContext;
    const code = `registerProcessor('probe', class extends AudioWorkletProcessor { process(i) {
      const d = i[0][0]; if (d) for (let k = 0; k < d.length; k++) if (d[k] > .04 && d[k] < .15) { this.port.postMessage(currentFrame + k); return false; }
      return true; } })`;
    await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    // 실제 마이크는 조용해도 계속 보내지만, 넣는 소리가 없는 MediaStreamDestination은 흐름을 멈춥니다.
    const floor = context.createConstantSource();
    floor.offset.value = 0.001;
    floor.start();
    const destination = context.createMediaStreamDestination();
    const delay = context.createDelay(1);
    delay.delayTime.value = output + input - nominal;
    engine.getMasterGain()!.connect(delay);
    floor.connect(destination);
    delay.connect(destination);
    const createSource = context.createMediaStreamSource.bind(context);
    context.createMediaStreamSource = stream => {
      const source = createSource(stream);
      if (stream !== destination.stream) return source;
      const node = new AudioWorkletNode(context, 'probe');
      source.connect(node);
      node.connect(context.destination);
      // 곡의 첫 클릭보다 먼저 도착하며, 녹음에서 클릭으로 세는 크기보다 작습니다.
      const sentAt = Math.round((context.currentTime + 0.15) * context.sampleRate);
      const click = context.createBuffer(1, 48, context.sampleRate);
      click.getChannelData(0).fill(0.08);
      const marker = context.createBufferSource();
      marker.buffer = click;
      marker.connect(destination);
      marker.start(sentAt / context.sampleRate);
      node.port.onmessage = event => { Object.assign(window, { __pipeline: (event.data - sentAt) / context.sampleRate }); };
      return source;
    };
    const [track] = destination.stream.getAudioTracks();
    const settings = track.getSettings.bind(track);
    track.getSettings = () => ({ ...settings(), latency: input });
    return destination.stream;
  };
}, latency);

/** 녹음한 조각에서 클릭이 시작하는 곡 위치(초)를 모두 찾습니다. */
const clickPositions = (page: Page, trackName: string) => page.evaluate(async name => {
  const paths = ['/src/store/projectState.ts', '/src/core/sounds/soundStore.ts', '/src/domain/audio/wav.ts',
    '/src/domain/audio/audioClips.ts'];
  const [state, sounds, wav, domain] = await Promise.all(paths.map(path => import(/* @vite-ignore */ path)));
  const project = state.getProject();
  const trackId = project.tracks.find((track: { name: string }) => track.name === name).id;
  const clip = project.audioClips.find((item: Stored) => item.trackId === trackId);
  const file = await sounds.getSound(clip.soundId);
  const format = await wav.readWavFormat(file);
  const data: Float32Array = (await wav.readWavFrames(file, format, 0, format.frames))[0];
  const start = domain.clipStartSeconds(project, clip);
  const found: number[] = [];
  const from = Math.round(clip.offsetSeconds * format.sampleRate);
  const to = from + Math.round(clip.durationSeconds * format.sampleRate);
  for (let frame = from; frame < to; frame++) {
    if (Math.abs(data[frame]) < 0.15) continue;
    found.push(start + (frame - from) / format.sampleRate);
    frame += format.sampleRate / 2;
  }
  return { found, start, duration: clip.durationSeconds as number, offset: clip.offsetSeconds as number };
}, trackName);

for (const bufferSize of [128, 2048]) {
  for (const loop of [false, true]) {
    for (const middle of [false, true]) {
      const name = `buffer ${bufferSize}, ${loop ? 'loop' : 'no loop'}, from ${middle ? 'the middle' : 'the start'}`;
      test(`a recorded click lands on the original within 5 ms: ${name}`, async ({ page }, info) => {
        test.setTimeout(90_000);
        await loopbackMicrophone(page, { output: OUTPUT_LATENCY, input: INPUT_LATENCY });
        await emptyProject(page);
        await addAudioTrack(page);
        await page.evaluate(async ({ bytes, size, looped }) => {
          const paths = ['/src/core/sounds/placeSounds.ts', '/src/store/actions/settingsActions.ts', '/src/store/projectActions.ts'];
          const [place, settings, actions] = await Promise.all(paths.map(path => import(/* @vite-ignore */ path)));
          await place.placeRecording({ wav: new Blob([new Uint8Array(bytes)]), startTick: 0, name: 'Click.wav' });
          settings.setAudioBufferSize(size);
          // 2초에서 6초까지입니다.
          if (looped) actions.setSongRange({ startTick: 1920, endTick: 5760 });
        }, { bytes: clickWav(12), size: bufferSize, looped: loop });
        await trackHeader(page, 'Audio 1').click();
        if (loop) await page.keyboard.press('l');
        let from = 0;
        if (middle) {
          await clickRuler(page, 180);
          await expect.poll(() => shownSeconds(page)).toBeGreaterThan(1);
          from = await shownSeconds(page);
          expect(from).toBeLessThan(5);
        }
        await recordButton(page).click();
        await expectState(page, 'recording');
        // 반복은 온전한 둘째 회차까지, 그 밖에는 클릭 몇 개를 담을 만큼 녹음합니다.
        const passes = loop ? (6 - from) + 4 + 0.7 : 3.5;
        await page.waitForTimeout(passes * 1000);
        await stopButton(page).click();
        await expectState(page, 'idle');
        await expect.poll(async () => (await stored(page)).length).toBeGreaterThan(1);
        await expect.poll(() => page.evaluate(async () => {
          const path = '/src/core/midi-input/midiSession.ts';
          return (await import(/* @vite-ignore */ path)).audioRecorder.isBusy() as boolean;
        })).toBe(false);

        const take = await clickPositions(page, 'Audio 1');
        if (loop) {
          expect(take.start).toBeCloseTo(2, 2);
          expect(take.duration).toBeCloseTo(4, 2);
          await expect(page.getByText('The last complete loop pass was kept.')).toBeVisible();
        } else expect(take.start).toBeCloseTo(from, 1);
        const { pipeline, nominal } = await page.evaluate(() => {
          const values = window as unknown as { __pipeline: number; __nominal: number };
          return { pipeline: values.__pipeline, nominal: values.__nominal };
        });
        // 스트림이 더 늦춘 만큼은 마이크 쪽의 알려지지 않은 지연이므로 뺍니다.
        const errors = take.found.map(position =>
          (position - 0.25 - Math.round(position - 0.25) - (pipeline - nominal)) * 1000);
        info.annotations.push({ type: 'alignment', description: `${name}: ${errors.map(error => error.toFixed(2)).join(', ')} ms` });
        console.log(`[alignment] ${name}: clicks at ${take.found.map(position => position.toFixed(4)).join(', ')} s, errors ${
          errors.map(error => error.toFixed(2)).join(', ')} ms, pipeline ${(pipeline * 1000).toFixed(3)} ms`);
        expect(take.found.length).toBeGreaterThan(loop ? 3 : 2);
        for (const error of errors) expect(Math.abs(error)).toBeLessThan(5);
      });
    }
  }
}
