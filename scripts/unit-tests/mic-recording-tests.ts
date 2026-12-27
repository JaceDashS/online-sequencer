/**
 * 마이크 녹음. 워크릿은 가짜 전역으로 돌리고, 녹음기는 가짜 마이크와 가짜 트랜스포트를 씁니다.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { TakeBuffer, PIECE_FRAMES, type TakeChunk } from '../../src/core/recording/takeBuffer';
import { completedPasses, planTake } from '../../src/core/recording/takePlan';
import { AudioRecorder, type AudioRecorderEnvironment, type Capture, type CaptureEndReason } from '../../src/core/recording/audioRecorder';
import { RecordingSession } from '../../src/core/recording/recordingSession';
import { speakersLikely } from '../../src/core/recording/speakerHint';
import { audioRecorder, recordingSession } from '../../src/core/midi-input/midiSession';
import { placeRecording, type Recording } from '../../src/core/sounds/placeSounds';
import { clipSegments } from '../../src/core/audio/audioClipPlayer';
import type { LoopSpan, PlaybackAnchor } from '../../src/core/audio/playbackTimeline';
import { coverClips } from '../../src/domain/audio/audioClips';
import { decodePcm, readWavFormat, wavHeader } from '../../src/domain/audio/wav';
import { removeTrack } from '../../src/store/actions/trackActions';
import { getAudioClips } from '../../src/store/actions/audioClipActions';
import { getProject, setProject, undoMidiPartLevel, redoMidiPartLevel } from '../../src/store/projectStore';
import { getPartLevelHistory } from '../../src/store/history/partHistory';
import { setCollaborationManager, notifyRoomChange } from '../../src/core/sync/collaborationSession';
import type { CollaborationManager } from '../../src/core/sync/CollaborationManager';
import type { AudioClip, Project, Track } from '../../src/types/project';
import { toastStore } from '../../src/utils/toastStore';

const RATE = 48000;
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

// ---------------------------------------------------------------------------
// ワークレット
// ---------------------------------------------------------------------------

interface Processor {
  port: { onmessage: ((event: { data: string }) => void) | null; postMessage(value: unknown): void };
  process(inputs: Float32Array[][]): boolean;
}

function loadWorklet() {
  const messages: Array<Partial<TakeChunk> & { flushed?: boolean }> = [];
  const scope = { frame: 0 };
  let created: (new () => Processor) | null = null;
  class Base {
    port = { onmessage: null, postMessage: (value: (typeof messages)[number]) => { messages.push(value); } };
  }
  const code = readFileSync(new URL('../../src/core/recording/recorderWorklet.js', import.meta.url), 'utf8');
  new Function('AudioWorkletProcessor', 'registerProcessor', 'scope',
    `with (new Proxy(scope, { has: (_, key) => key === 'currentFrame', get: () => scope.frame })) { ${code} }`)(
    Base, (_: string, processor: new () => Processor) => { created = processor; }, scope);
  const processor = new created!();
  /** `frame`에서 시작하는 128프레임 블록 하나 */
  const run = (frame: number, ...channels: number[]) => {
    scope.frame = frame;
    processor.process([channels.map(value => new Float32Array(128).fill(value))]);
  };
  const flush = () => processor.port.onmessage!({ data: 'flush' });
  return { run, flush, messages, chunks: () => messages.filter(message => message.channels) as TakeChunk[] };
}

test('the worklet labels chunks with the context frame and limits loud samples', () => {
  const { run, flush, chunks } = loadWorklet();
  run(0);
  assert.equal(chunks().length, 0, 'nothing is sent before the input arrives');
  for (let block = 1; block <= 20; block++) run(block * 128, 0.5, 2);
  flush();
  assert.deepEqual(chunks().map(chunk => [chunk.frame, chunk.channels[0].length]), [[128, 2048], [2176, 512]]);
  assert.equal(chunks()[0].channels[0][0], 16384);
  assert.equal(chunks()[0].channels[1][0], 32767);
});

test('the worklet starts a new chunk after a skipped block and keeps silence for a dropped input', () => {
  const { run, flush, chunks } = loadWorklet();
  run(0, 0.5);
  run(128);
  run(512, 0.5);
  flush();
  assert.deepEqual(chunks().map(chunk => [chunk.frame, chunk.channels[0].length]), [[0, 256], [512, 128]]);
  assert.equal(chunks()[0].channels[0][200], 0);
});

test('a stale currentFrame neither drops the block nor leaves silence in the take', () => {
  const { run, flush, chunks } = loadWorklet();
  // 실제 블록은 128씩 늘지만 읽은 값은 잠시 멈췄다가 따라잡습니다.
  [128, 256, 256, 256, 640].forEach(read => run(read, 0.5));
  flush();
  const buffer = new TakeBuffer(48000);
  chunks().forEach(item => buffer.push(item));
  assert.deepEqual(chunks().map(item => [item.frame, item.channels[0].length]), [[128, 640]]);
  assert.equal(buffer.gapFrames, 0);
  assert.equal(buffer.endFrame, 768);
});

// ---------------------------------------------------------------------------
// 受け取ったフレーム
// ---------------------------------------------------------------------------

const chunk = (frame: number, length: number, value = 1000, right?: number): TakeChunk => ({
  frame,
  channels: [new Int16Array(length).fill(value), ...(right === undefined ? [] : [new Int16Array(length).fill(right)])],
});

async function samples(wav: Blob) {
  const format = (await readWavFormat(wav))!;
  return { channels: format.channels, data: decodePcm(await wav.slice(format.dataOffset).arrayBuffer(), format)
    .map(channel => Array.from(channel, value => Math.round(value * 32768))) };
}

test('gaps become silence and overlapping frames are used once', async () => {
  const buffer = new TakeBuffer(RATE);
  buffer.push(chunk(100, 4, 1));
  buffer.push(chunk(108, 4, 2));
  buffer.push(chunk(110, 4, 3));
  assert.equal(buffer.gapFrames, 4);
  assert.equal(buffer.endFrame, 114);
  const { data } = await samples(await buffer.wav(98, 116));
  assert.deepEqual(data[0], [0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 2, 2, 2, 2, 3, 3, 0, 0]);
});

test('identical channels are written as mono, and a difference keeps stereo from then on', async () => {
  const same = new TakeBuffer(RATE);
  same.push(chunk(0, 8, 5, 5));
  assert.equal((await samples(await same.wav(0, 8))).channels, 1);
  const different = new TakeBuffer(RATE);
  different.push(chunk(0, 4, 5, 5));
  different.push(chunk(4, 4, 6, 7));
  const { channels, data } = await samples(await different.wav(2, 8));
  assert.equal(channels, 2);
  assert.deepEqual(data, [[5, 5, 6, 6, 6, 6], [5, 5, 7, 7, 7, 7]]);
});

test('long input is moved into blobs and earlier passes can be dropped', async () => {
  const buffer = new TakeBuffer(RATE);
  for (let i = 0; i < 100; i++) buffer.push(chunk(i * 2048, 2048, i));
  assert.equal(buffer.heldFrames, 204800);
  buffer.discardBefore(150000);
  assert.ok(buffer.heldFrames < 204800 - 150000 + PIECE_FRAMES + 2048);
  const { data } = await samples(await buffer.wav(150000, 150004));
  assert.deepEqual(data[0], [73, 73, 73, 73]);
});

// ---------------------------------------------------------------------------
// ループの周回
// ---------------------------------------------------------------------------

test('a loop keeps the last pass that reached the end, or the only pass', () => {
  const loop = { firstEnd: 1000, length: 600.5 };
  assert.deepEqual(planTake({ start: 700, end: 900, loop }), { clipFrom: 700, clipTo: 900, pass: 0, completed: 0 });
  assert.deepEqual(planTake({ start: 700, end: 1599, loop }), { clipFrom: 700, clipTo: 1000, pass: 0, completed: 1 });
  assert.deepEqual(planTake({ start: 700, end: 1601, loop }), { clipFrom: 1000, clipTo: 1601, pass: 1, completed: 2 });
  assert.deepEqual(planTake({ start: 700, end: 4000, loop }), { clipFrom: 2802, clipTo: 3402, pass: 4, completed: 5 });
  assert.equal(completedPasses({ end: 1000, loop }), 1);
  assert.deepEqual(planTake({ start: 700, end: 5000, loop: null }), { clipFrom: 700, clipTo: 5000, pass: 0, completed: 0 });
});

// ---------------------------------------------------------------------------
// 重なるクリップ
// ---------------------------------------------------------------------------

const audioTrack: Track = {
  id: 'a', name: 'Voice', kind: 'audio', instrument: 'audio', mute: false, solo: false, mutedBySolo: false,
  pan: 0, volume: 1, effects: [],
};
const keys: Track = { ...audioTrack, id: 'k', name: 'Keys', kind: undefined, instrument: 'pad' };
// 120 BPM: 1초 = 960 tick
const clip = (id: string, startTick: number, durationSeconds: number, extra: Partial<AudioClip> = {}): AudioClip => ({
  id, trackId: 'a', soundId: 's', startTick, offsetSeconds: 0, durationSeconds, gain: 1, fadeInSeconds: 0.1, fadeOutSeconds: 0.1,
  ...extra,
});
const song = (clips: AudioClip[] = []): Project => ({
  version: 2, tracks: [structuredClone(audioTrack), structuredClone(keys)], midiParts: [], audioClips: clips,
  audioFiles: [{ id: 's', file: 's.wav', originalName: 's.wav', sampleRate: RATE, channels: 1, frames: RATE * 20, byteLength: 1 }],
  timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500_000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
} as unknown as Project);

test('a new clip trims, splits or removes what it covers on that track only', () => {
  const clips = [
    clip('left', 0, 3), clip('inside', 2880, 0.5), clip('right', 3840, 3), clip('far', 9600, 1),
    clip('other', 1920, 2, { trackId: 'b' }),
  ];
  const changes = coverClips(song(), clips, clip('new', 1920, 3), () => 'split');
  assert.deepEqual(changes.map(change => [change.before?.id, change.after?.id, change.after?.startTick, change.after?.durationSeconds]), [
    ['left', 'left', 0, 2],
    ['inside', undefined, undefined, undefined],
    ['right', 'right', 4800, 2],
  ]);
  const right = changes[2].after!;
  assert.equal(right.offsetSeconds, 1);
  assert.equal(right.fadeInSeconds, 0);
  const whole = coverClips(song(), [clip('long', 0, 10)], clip('new', 1920, 1), () => 'split');
  assert.deepEqual(whole.map(change => [change.before?.id ?? null, change.after!.id, change.after!.startTick, change.after!.offsetSeconds]),
    [['long', 'long', 0, 0], [null, 'split', 2880, 3]]);
});

function wav(frames: number): Blob {
  return new Blob([wavHeader(frames, RATE, 1), new Uint8Array(frames * 2)]);
}

test('placing a recording replaces covered clips in one undo step', async () => {
  setProject(song([clip('long', 0, 10)]));
  const steps = getPartLevelHistory().undoStack.length;
  await placeRecording({ wav: wav(RATE * 2), trackId: 'a', startTick: 1920, offsetSeconds: 0.5, durationSeconds: 1, replace: true });
  assert.equal(getPartLevelHistory().undoStack.length, steps + 1);
  const placed = getAudioClips().find(item => item.startTick === 1920)!;
  assert.equal(placed.offsetSeconds, 0.5);
  assert.equal(placed.durationSeconds, 1);
  assert.equal(getAudioClips().length, 3);
  undoMidiPartLevel();
  assert.deepEqual(getAudioClips(), [clip('long', 0, 10)]);
  redoMidiPartLevel();
  assert.equal(getAudioClips().length, 3);
});

test('a recording never creates a new track when its track is gone', async () => {
  setProject(song());
  await assert.rejects(placeRecording({ wav: wav(100), trackId: 'missing', startTick: 0, replace: true }), /no longer in the project/);
  assert.equal(getProject().tracks.length, 2);
});

test('the recorded track is silent from the start, and from the loop start on later passes', () => {
  const project = song([clip('c', 0, 10)]);
  const anchor: PlaybackAnchor = { timelineTime: 0, audioTime: 1 };
  const silence = { trackId: 'a', from: 3 };
  const cut = clipSegments({ project, anchor, loop: null, lookaheadSeconds: 1, silence }, RATE, 0, 20);
  assert.deepEqual(cut.map(segment => [segment.from, segment.to]), [[RATE, 4 * RATE]]);
  const looped = clipSegments({ project, anchor, loop: { start: 2, end: 4 }, lookaheadSeconds: 1, silence }, RATE, 0, 7);
  assert.deepEqual(looped.map(segment => [segment.from, segment.to]), [[RATE, 4 * RATE]]);
});

// ---------------------------------------------------------------------------
// 録音機
// ---------------------------------------------------------------------------

/** 컨텍스트 시각 `audio`와 곡의 0초가 10초인 트랜스포트 */
function rig({ loop = null as LoopSpan | null, inputLatency = 0.01, output = 0.04, maxBytes = undefined as number | undefined,
  timelineTime = 0, audioTime = 10, now = 9.9 } = {}) {
  let audio = now;
  let anchor: PlaybackAnchor | null = { timelineTime, audioTime };
  let activeLoop = loop;
  let ended: (reason: CaptureEndReason) => void = () => {};
  let push: (chunk: TakeChunk) => void = () => {};
  const events = {
    placed: [] as Recording[], warnings: [] as string[], notices: [] as string[], stops: [] as string[],
    silences: [] as Array<number | null>, closed: 0,
  };
  const transportListeners = new Set<() => void>();
  let sent = Math.round(audio * RATE);
  const capture: Capture = {
    sampleRate: RATE,
    now: () => Math.round(audio * RATE),
    inputLatency: () => inputLatency,
    listen: (onChunk, onEnded) => { push = onChunk; ended = onEnded; },
    flush: async () => {},
    close: () => { events.closed++; },
  };

  const env: AudioRecorderEnvironment = {
    supported: () => true,
    open: async () => capture,
    transport: {
      getPlaybackAnchor: () => anchor,
      getActiveLoop: () => activeLoop,
      subscribeTransport: listener => { transportListeners.add(listener); return () => transportListeners.delete(listener); },
      setRecordingSilence: value => events.silences.push(value?.from ?? null),
    },
    outputLatencies: () => ({ outputLatency: output }),
    position: seconds => ({ tick: Math.round(seconds * 960), seconds: Math.round(seconds * 960) / 960 }),
    place: async recording => { events.placed.push(recording); },
    stop: message => { events.stops.push(message); session.stop(); },
    warn: message => events.warnings.push(message),
    notify: message => events.notices.push(message),
    maxBytes,
  };
  const recorder = new AudioRecorder(env);
  const session: RecordingSession = new RecordingSession(recorder);
  /** 컨텍스트 시각을 `to`까지 보내며 그때까지의 소리를 넘깁니다. 표본 값은 프레임의 초입니다. */
  const run = (to: number) => {
    const end = Math.round(to * RATE);
    while (sent < end) {
      const length = Math.min(2048, end - sent);
      const data = Int16Array.from({ length }, (_, i) => Math.floor((sent + i) / RATE));
      audio = (sent + length) / RATE;
      sent += length;
      push({ frame: sent - length, channels: [data] });
    }
    audio = to;
  };
  return {
    recorder, session, events, capture, run,
    end: (reason: CaptureEndReason) => ended(reason),
    moveTransport(next: PlaybackAnchor, nextLoop: LoopSpan | null) {
      anchor = next; activeLoop = nextLoop;
      transportListeners.forEach(listener => listener());
    },
    async start(from = timelineTime, countIn = 0) {
      await session.arm('a');
      session.begin(from, countIn);
    },
    /** 들리는 곡 위치가 `seconds`일 때 끝냅니다. 남은 소리도 흘려보냅니다. */
    async stopAt(seconds: number) {
      run(audioTime + seconds - timelineTime + output);
      session.stop();
      run(audio + 0.2);
      await settle();
    },
  };
}

const frames = async (recording: Recording) => (await readWavFormat(recording.wav))!.frames;

test('the clip starts at the start position, compensated by the latencies, with the earlier sound hidden', async () => {
  const take = rig();
  await take.start();
  await take.stopAt(2);
  const [recording] = take.events.placed;
  // 지연 보정 50ms 뒤의 프레임이 곡의 0초입니다. 예비 박이 없어도 그 앞 소리는 숨겨 남깁니다.
  assert.equal(recording.startTick, 0);
  assert.equal(Math.round(recording.offsetSeconds! * 1000), 150);
  assert.ok(Math.abs(recording.durationSeconds! - 2) < 1 / RATE);
  assert.equal(await frames(recording), Math.round((recording.offsetSeconds! + 2) * RATE));
  assert.equal(take.events.closed, 1);
  assert.deepEqual(take.events.silences, [0, null]);
});

test('a count-in is kept before the clip and stopping during it records nothing', async () => {
  const take = rig({ audioTime: 12, now: 9.9 });
  await take.start(0, 2.1);
  await take.stopAt(1);
  assert.ok(take.events.placed[0].offsetSeconds! > 2);
  const early = rig({ audioTime: 12 });
  await early.start(0, 2.1);
  early.run(11);
  early.session.stop();
  await settle();
  assert.deepEqual(early.events.placed, []);
  assert.deepEqual(early.events.warnings, []);
});

test('a loop keeps only the last complete pass and says so', async () => {
  const take = rig({ loop: { start: 0, end: 2 } });
  await take.start();
  // 셋째 회차 중간에서 끝냅니다.
  await take.stopAt(5);
  const [recording] = take.events.placed;
  assert.equal(recording.offsetSeconds, 0);
  assert.equal(recording.durationSeconds, 2);
  assert.equal(await frames(recording), 2 * RATE);
  const { data } = await samples(recording.wav);
  // 둘째 회차는 컨텍스트 12.05초부터 14.05초까지입니다.
  assert.equal(data[0][0], 12);
  assert.equal(data[0][data[0].length - 1], 14);
  assert.deepEqual(take.events.notices, ['The last complete loop pass was kept.']);
});

test('a loop stopped in its first pass keeps that pass without a message', async () => {
  const take = rig({ loop: { start: 0, end: 2 } });
  await take.start();
  await take.stopAt(1);
  assert.ok(Math.abs(take.events.placed[0].durationSeconds! - 1) < 1 / RATE);
  assert.deepEqual(take.events.notices, []);
});

test('recording switched on during playback starts at the heard position of the current loop pass', async () => {
  for (const [loop, heard] of [[null, 2.96], [{ start: 0, end: 2 }, 0.96]] as const) {
    const take = rig({ loop, now: 13 });
    await take.start(heard);
    take.run(13.5);
    take.session.stop();
    take.run(13.7);
    await settle();
    const [recording] = take.events.placed;
    assert.equal(recording.startTick, Math.round(heard * 960));
    // 13초에 들리던 위치의 연주는 입력 지연(10ms) 뒤에 들어오므로, 그 앞의 마이크 소리는 조각에 없습니다.
    assert.ok(Math.abs(recording.durationSeconds! - 0.5) < 0.01);
    const { data } = await samples(recording.wav);
    assert.equal(data[0][Math.round(recording.offsetSeconds! * RATE)], 13);
    assert.equal(data[0].at(-1), 13);
  }
});

test('a disconnected microphone keeps what arrived', async () => {
  const take = rig();
  await take.start();
  take.run(11.05);
  take.end('device');
  await settle();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.deepEqual(take.events.stops, ['Recording stopped. The microphone was disconnected.']);
  assert.ok(Math.abs(take.events.placed[0].durationSeconds! - 1) < 0.02);
  assert.equal(take.session.getState(), 'idle');
});

test('an audio device change and a restarted output end the take and keep it', async () => {
  for (const [reason, text] of [['settings', 'The audio device was changed.'], ['context', 'The audio output was restarted.']] as const) {
    const take = rig();
    await take.start();
    take.run(11);
    take.end(reason);
    take.run(11.2);
    await settle();
    assert.deepEqual(take.events.stops, [`Recording stopped. ${text}`]);
    assert.equal(take.events.placed.length, 1);
  }
});

test('the length limit stops the take and keeps it', async () => {
  const take = rig({ maxBytes: 1024 * 1024 + RATE * 2 * 3 });
  await take.start();
  take.run(20);
  await settle();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.deepEqual(take.events.stops, ['The recording reached its length limit and was stopped.']);
  assert.equal(take.events.placed.length, 1);
});

test('a removed track discards the take and says so', async () => {
  const take = rig();
  await take.start();
  take.run(11);
  take.session.discard();
  await settle();
  assert.equal(take.events.placed.length, 0);
  assert.equal(take.events.closed, 1);
  assert.match(take.events.warnings[0], /discarded/);
  assert.equal(take.events.silences.at(-1), null);
});

test('a take that cannot be added says so', async () => {
  const take = rig();
  (take.recorder as unknown as { env: AudioRecorderEnvironment }).env.place = () => Promise.reject(new Error('disk'));
  await take.start();
  await take.stopAt(1);
  assert.deepEqual(take.events.warnings, ['The recording could not be saved.']);
  assert.equal(take.recorder.isBusy(), false);
});

test('a microphone that sends nothing is reported', async () => {
  const take = rig();
  await take.start();
  take.session.stop();
  await new Promise(resolve => setTimeout(resolve, 900));
  assert.deepEqual(take.events.warnings, ['Nothing was recorded. The microphone sent no sound.']);
});

test('turning the loop off in the first pass continues, and a jumped position ends the take', async () => {
  const take = rig({ loop: { start: 0, end: 4 } });
  await take.start();
  take.run(11);
  take.moveTransport({ timelineTime: 1, audioTime: 11 }, null);
  assert.deepEqual(take.events.stops, []);
  take.moveTransport({ timelineTime: 3, audioTime: 11 }, null);
  take.run(11.2);
  await settle();
  assert.deepEqual(take.events.stops, ['Recording stopped because the loop or the tempo changed.']);
  assert.equal(take.events.placed.length, 1);
});

test('stopping while the microphone opens cancels it and closes a late one', async () => {
  let open!: (capture: Capture) => void;
  const take = rig();
  (take.recorder as unknown as { env: AudioRecorderEnvironment }).env.open = () => new Promise(resolve => { open = resolve; });
  const ready = take.session.arm('a');
  assert.equal(take.session.getState(), 'preparing');
  take.session.begin(0);
  assert.equal(take.session.getState(), 'preparing', 'the transport cannot begin before the microphone is open');
  take.session.stop();
  open(take.capture);
  assert.equal(await ready, false);
  assert.equal(take.events.closed, 1);
  assert.equal(take.session.getState(), 'idle');
});

test('a refused microphone says why and leaves the session idle', async () => {
  const take = rig();
  (take.recorder as unknown as { env: AudioRecorderEnvironment }).env.open = () => Promise.reject(new Error('Microphone access was blocked.'));
  assert.equal(await take.session.arm('a'), false);
  assert.equal(take.session.getState(), 'idle');
  assert.deepEqual(take.events.warnings, ['Microphone access was blocked.']);
});

test('a session that ends before the transport starts closes the microphone', async () => {
  const take = rig();
  await take.session.arm('a');
  take.session.stop();
  assert.equal(take.events.closed, 1);
});

// ---------------------------------------------------------------------------
// アプリの配線
// ---------------------------------------------------------------------------

async function wired() {
  const take = rig();
  const env = (take.recorder as unknown as { env: AudioRecorderEnvironment }).env;
  const app = (audioRecorder as unknown as { env: AudioRecorderEnvironment }).env;
  Object.assign(app, { open: env.open, transport: env.transport, outputLatencies: env.outputLatencies, place: env.place });
  let push: (chunk: TakeChunk) => void = () => {};
  take.capture.listen = onChunk => { push = onChunk; };
  setProject(song());
  await recordingSession.arm('a');
  recordingSession.begin(0);
  push(chunk(Math.round(9.9 * RATE), RATE));
  take.capture.now = () => Math.round(10.9 * RATE);
  return take;
}

const lastToast = () => toastStore.getToasts().at(-1)?.message ?? '';

test('removing the recorded track discards with a message', async () => {
  const take = await wired();
  removeTrack('a');
  await settle();
  assert.equal(recordingSession.getState(), 'idle');
  assert.equal(take.events.closed, 1);
  assert.match(lastToast(), /discarded/);
});

test('loading a project keeps the take only while its track exists', async () => {
  const take = await wired();
  setProject(song());
  await new Promise(resolve => setTimeout(resolve, 900));
  assert.equal(take.events.placed.length, 1);
  assert.match(lastToast(), /another project was opened/);
  const other = await wired();
  setProject({ ...song(), tracks: [structuredClone(keys)] });
  await settle();
  assert.equal(other.events.placed.length, 0);
  assert.match(lastToast(), /discarded/);
});

test('leaving a room ends the take and keeps it', async () => {
  let code: string | null = 'ABC';
  setCollaborationManager({ getRoomCode: () => code } as unknown as CollaborationManager);
  const take = await wired();
  code = null;
  notifyRoomChange();
  await new Promise(resolve => setTimeout(resolve, 900));
  assert.equal(recordingSession.getState(), 'idle');
  assert.equal(take.events.placed.length, 1);
  assert.match(lastToast(), /left the room/);
  setCollaborationManager(null);
});

test('headphones named by the device silence the speaker hint', () => {
  const output = (label: string) => [{ kind: 'audiooutput', deviceId: 'default', label }];
  assert.equal(speakersLikely(output('Speakers (Realtek)'), 'Microphone', ''), true);
  assert.equal(speakersLikely(output('Headphones (USB)'), 'Microphone', ''), false);
  assert.equal(speakersLikely(output('Speakers'), 'Headset Microphone', ''), false);
});
