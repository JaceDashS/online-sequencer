/**
 * 브라우저에서 실행하는 모듈입니다. 실제 내보내기로 WAV를 만들어 기준값과 비교합니다.
 * `wav-export.spec.ts`가 Vite를 거쳐 불러옵니다.
 */
// The app loads the engine singleton first; importing AudioEngine directly hits an import cycle.
import '../../src/core/audio/playbackAudioEngine';
import { wavBytes } from '../../scripts/unit-tests/song-wav';
import { playbackController } from '../../src/core/audio/PlaybackController';
import { exportWav, type WavExportDeps, type WavExportOptions } from '../../src/core/export/wavExport';
import { restoreSound } from '../../src/core/sounds/soundStore';
import { readWavFormat, readWavFrames } from '../../src/domain/audio/wav';
import { setProject } from '../../src/store/projectState';
import type { AudioClip, Effect, MidiNote, Project, Track } from '../../src/types/project';

const RATE = 48000;
/** 120 BPM에서 1초 */
const SECOND = 960;
const CENTER = Math.SQRT1_2;

/** `wavBytes`가 쓰는 사인파의 n번째 샘플 */
const sine = (frame: number) => Math.round(Math.sin(frame / 8) * 12000) / 32768;
const soundFile = (rate: number, seconds: number) => new Blob([wavBytes(rate * seconds, rate)]);
const sounds = new Map<string, Blob>([['sine', soundFile(RATE, 4)], ['resampled', soundFile(44100, 4)]]);
const getSound = async (id: string) => sounds.get(id) ?? null;

const track = (id: string, patch: Partial<Track> = {}): Track => ({
  id, name: id, instrument: 'audio', kind: 'audio', volume: 1, pan: 0, effects: [],
  solo: false, mute: false, mutedBySolo: false, ...patch,
});
const instrumentTrack = (id: string, instrument: string, patch: Partial<Track> = {}) =>
  track(id, { instrument, kind: undefined, ...patch });
const clip = (trackId: string, patch: Partial<AudioClip> = {}): AudioClip => ({
  id: `clip-${trackId}`, trackId, soundId: 'sine', startTick: 0, offsetSeconds: 0, durationSeconds: 1,
  gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0, ...patch,
});
const note = (startTick: number, durationTicks: number, pitch: number, patch: Partial<MidiNote> = {}) =>
  ({ startTick, durationTicks, note: pitch, velocity: 100, ...patch });
const part = (trackId: string, notes: MidiNote[]) =>
  ({ id: `part-${trackId}`, trackId, startTick: 0, durationTicks: SECOND * 60, notes });
const project = (patch: Partial<Project>): Project => ({
  timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500_000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
  tracks: [], midiParts: [], ...patch,
});
const delay = (feedback: number): Effect =>
  ({ id: 'delay', type: 'delay', enabled: true, params: { delayDivision: 1, feedback, mix: 50 } });

async function render(song: Project, options: Partial<WavExportOptions> = {}, deps: Partial<WavExportDeps> = {}) {
  const result = await exportWav(song, { range: null, sampleRate: RATE, bitDepth: 24, ...options }, { getSound, ...deps });
  const format = (await readWavFormat(result.file))!;
  const [left, right] = await readWavFrames(result.file, format, 0, format.frames);
  return { ...result, format, left, right, bytes: result.file.size };
}

/** `[from, to)`에서 기대값과 가장 크게 벌어진 크기 */
function worst(data: Float32Array, from: number, to: number, expected: (frame: number) => number): number {
  let max = 0;
  for (let frame = from; frame < to; frame++) max = Math.max(max, Math.abs(data[frame] - expected(frame)));
  return max;
}
const peak = (data: Float32Array, from = 0, to = data.length) => worst(data, from, to, () => 0);
/** 마지막 3ms는 조각 끝의 페이드입니다. */
const EDGE = Math.round(0.003 * RATE);

export async function clipAtTimeAndGain() {
  const { left, right, seconds, format } = await render(project({
    tracks: [track('a', { volume: 0.8 })], audioClips: [clip('a', { startTick: SECOND, gain: 0.5 })],
  }));
  const expected = (frame: number) => sine(frame - RATE) * 0.5 * 0.8 * CENTER;
  return {
    seconds, encoding: format.encoding, before: peak(left, 0, RATE),
    left: worst(left, RATE, 2 * RATE - EDGE, expected), right: worst(right, RATE, 2 * RATE - EDGE, expected),
  };
}

export async function mixer() {
  const tracks = (patch: Partial<Track>[]) => [track('a', patch[0]), track('b', patch[1])];
  const clips = [clip('a', { gain: 0.5 }), clip('b', { gain: 0.25 })];
  const level = async (patch: Partial<Track>[]) => {
    const { left, right } = await render(project({ tracks: tracks(patch), audioClips: clips }));
    return [peak(left, 0, RATE / 2), peak(right, 0, RATE / 2)];
  };
  return {
    full: 12000 / 32768,
    muted: await level([{ mute: true }, {}]),
    soloed: await level([{}, { solo: true }]),
    panned: await level([{ pan: -1 }, { mute: true }]),
  };
}

export async function rangeInTheMiddle() {
  const song = project({
    tracks: [track('a'), instrumentTrack('b', 'organ', { pan: 1 })],
    audioClips: [clip('a', { durationSeconds: 3.5, gain: 0.5 })],
    midiParts: [part('b', [note(SECOND, 3 * SECOND, 60)])],
    exportRangeMeasureStart: 1, exportRangeMeasureEnd: 2,
  });
  // 두 번째 마디는 2초에서 4초입니다. 왼쪽에는 조각만, 오른쪽에는 조각과 누르고 있는 음이 있습니다.
  const { left, right, format } = await render(song, { range: { startTick: 2 * SECOND, endTick: 4 * SECOND } });
  const expected = (frame: number) => sine(frame + 2 * RATE) * 0.5 * CENTER;
  return {
    frames: format.frames,
    clip: worst(left, EDGE, 1.5 * RATE - EDGE, expected),
    held: peak(right, RATE * 0.1, RATE),
    first: Math.max(Math.abs(left[0]), Math.abs(right[0])),
    last: Math.max(Math.abs(left[left.length - 1]), Math.abs(right[right.length - 1])),
  };
}

export async function tempoChange() {
  const song = project({
    timing: {
      ppqn: 480, timeSigMap: [{ tick: 0, num: 4, den: 4 }],
      tempoMap: [{ tick: 0, mpqn: 500_000 }, { tick: 960, mpqn: 1_000_000 }],
    },
    tracks: [track('a')], audioClips: [clip('a', { startTick: 1440 })],
  });
  // 처음 두 박은 1초, 그 뒤 한 박은 1초입니다.
  const { left } = await render(song);
  return { before: peak(left, 0, 2 * RATE), at: worst(left, 2 * RATE, 3 * RATE - EDGE, frame => sine(frame - 2 * RATE) * CENTER) };
}

export async function tails() {
  const song = (effects: Effect[]) => project({ tracks: [track('a', { effects })], audioClips: [clip('a')] });
  const dry = await render(song([]));
  const echoed = await render(song([delay(50)]));
  const endless = await render(song([delay(100)]));
  return {
    dry: dry.seconds, echoed: echoed.seconds, echoCut: echoed.tailCut,
    endless: endless.seconds, endlessCut: endless.tailCut, endlessLast: Math.abs(endless.left[endless.left.length - 1]),
  };
}

export async function formats() {
  const song = project({ tracks: [track('a')], audioClips: [clip('a', { gain: 4 })] });
  const loud = await render(song);
  const cd = await render(song, { sampleRate: 44100, bitDepth: 16 });
  const quiet = await render(project({ tracks: [track('a')], audioClips: [clip('a', { startTick: SECOND })] }), { bitDepth: 16 });
  return {
    clippedDb: loud.clippedDb, expectedDb: 20 * Math.log10(12000 / 32768 * 4 * CENTER), peak: peak(loud.left),
    loud: [loud.format.encoding, loud.format.frames, loud.bytes],
    cd: [cd.format.encoding, cd.format.sampleRate, cd.format.frames, cd.bytes],
    dither: peak(quiet.left, 0, RATE) * 32768,
    dithered: quiet.left.slice(0, RATE).some(value => value !== 0),
    unclipped: quiet.clippedDb,
  };
}

/** 악기, 샘플레이트가 다른 조각, 페달, 벤드, 이펙터를 모두 가진 곡 */
function busySong(): Project {
  const eq: Effect = { id: 'eq', type: 'eq', enabled: true, params: { lowGain: 4, midGain: -3, highGain: 2, q: 2 } };
  const reverb: Effect = { id: 'reverb', type: 'reverb', enabled: true, params: { roomSize: 80, wetLevel: 30 } };
  const tracks = [
    instrumentTrack('piano', 'piano', { volume: 0.6, pan: -0.3, effects: [reverb] }),
    instrumentTrack('drum', 'drum', { volume: 0.5 }),
    instrumentTrack('strings', 'strings', { volume: 0.7, pan: 0.4, effects: [eq, delay(30)] }),
    track('clip', { volume: 0.5 }),
  ];
  const piano = part('piano', [note(0, 480, 60), note(960, 480, 64), note(2 * SECOND, 480, 67)]);
  return project({
    tracks, masterVolume: 0.8, masterPan: 0.1, masterEffects: [eq],
    midiParts: [
      { ...piano, controlChanges: [{ tick: 0, controller: 64, value: 127 }, { tick: 1800, controller: 64, value: 0 }] },
      part('drum', Array.from({ length: 8 }, (_, i) => note(i * 480, 240, i % 2 ? 38 : 36))),
      {
        ...part('strings', [note(240, 4 * SECOND, 55), note(2 * SECOND, SECOND, 62)]),
        pitchBends: [{ tick: 2000, value: 4000, channel: 0 }, { tick: 2600, value: 0, channel: 0 }],
      },
    ],
    audioClips: [clip('clip', { soundId: 'resampled', startTick: 700, durationSeconds: 3.2, fadeInSeconds: 0.2, fadeOutSeconds: 0.4 })],
  });
}

export async function seams() {
  const whole = await render(busySong(), {}, { blockSeconds: 1000 });
  // 1.3초 블록은 음과 조각의 중간에서 나뉩니다. 딜레이 꼬리 때문에 실제 블록은 꼬리 길이입니다.
  const short = busySong();
  for (const item of short.tracks) item.effects = item.effects.filter(effect => effect.type !== 'delay');
  const wholeDry = await render(short, {}, { blockSeconds: 1000 });
  const blocksDry = await render(short, {}, { blockSeconds: 1.3 });
  const blocks = await render(busySong(), {}, { blockSeconds: 1.3 });
  const diff = (a: typeof whole, b: typeof whole) => ({
    frames: a.format.frames - b.format.frames,
    max: Math.max(worst(a.left, 0, a.left.length, i => b.left[i]), worst(a.right, 0, a.right.length, i => b.right[i])),
  });
  return { dry: diff(wholeDry, blocksDry), echo: diff(whole, blocks), level: peak(whole.left) };
}

/** 곡의 피아노 간격은 같은 음이름이 겹칠 때 두 번째 음을 늦춥니다. 처음 달라지는 샘플을 돌려줍니다. */
export async function pianoSpread() {
  const song = (pianoNoteSpreadMs: number) => project({
    tracks: [instrumentTrack('a', 'piano')], settings: { pianoNoteSpreadMs },
    midiParts: [part('a', [note(0, 2 * SECOND, 60), note(SECOND / 2, SECOND, 72)])],
  });
  const none = await render(song(0));
  const spread = await render(song(20));
  const first = none.left.findIndex((value, frame) => Math.abs(value - spread.left[frame]) > 1e-4);
  return { first: first / RATE };
}

export async function cancel() {
  const controller = new AbortController();
  const seen: number[] = [];
  const song = project({ tracks: [instrumentTrack('a', 'organ')], midiParts: [part('a', [note(0, 50 * SECOND, 60)])] });
  try {
    await render(song, {}, {
      signal: controller.signal, blockSeconds: 2,
      onProgress: fraction => {
        seen.push(fraction);
        if (fraction > 0) controller.abort();
      },
    });
    return { name: 'finished', seen };
  } catch (error) {
    return { name: (error as Error).name, seen };
  }
}

export async function failure(kind: 'sound' | 'empty') {
  const song = kind === 'empty' ? project({ tracks: [track('a')] }) : project({
    tracks: [track('a')], audioClips: [clip('a', { soundId: 'gone' })],
    audioFiles: [{ id: 'gone', file: 'audio/gone.wav', originalName: 'take 3.wav', sampleRate: 48000, channels: 1, frames: 1, byteLength: 1 }],
  });
  try {
    await render(song);
    return 'finished';
  } catch (error) {
    return (error as Error).message;
  }
}

/**
 * 같은 곡을 재생 컨트롤러로 `OfflineAudioContext`에 예약해 내보낸 파일과 비교합니다.
 * 컨텍스트를 바꿔 끼우는 것은 이 시험에서만 합니다.
 */
export async function matchesPlayback() {
  const seconds = 5;
  const song = busySong();
  setProject(structuredClone(song));
  // 곡을 바꾸면 목록에 없는 소리를 버리므로 그 뒤에 넣습니다.
  await restoreSound('resampled', sounds.get('resampled')!);
  const context = new OfflineAudioContext(2, seconds * RATE, RATE);
  context.resume = async () => {};
  const view = window as unknown as { AudioContext: unknown };
  const original = view.AudioContext;
  view.AudioContext = function () { return context; };
  let played: AudioBuffer;
  let lead: number;
  try {
    await playbackController.dispose();
    playbackController.setScheduleLookaheadSeconds(5);
    // 재생의 기준점이 0.075초면 일부 음의 시각이 부동소수점 오차로 정수 프레임을 살짝 넘어 한 샘플 늦게
    // 시작합니다. 예비 박으로 기준점을 0.25초로 만들어 그 오차를 없앱니다. 예비 박의 틱은 그 전에 끝납니다.
    const anchor = await playbackController.start(0, song, { beats: 1, beatSeconds: 0.175 });
    lead = Math.round(anchor!.audioTime * RATE);
    // 조각은 파일을 읽은 뒤에 예약됩니다.
    await new Promise(resolve => setTimeout(resolve, 500));
    played = await context.startRendering();
  } finally {
    playbackController.stop();
    view.AudioContext = original;
  }
  const file = await render(song);
  const length = seconds * RATE - lead;
  const left = played.getChannelData(0);
  const right = played.getChannelData(1);
  let max = 0;
  let level = 0;
  let difference = 0;
  let signal = 0;
  for (let frame = 0; frame < length; frame++) {
    for (const [data, exported] of [[left, file.left], [right, file.right]]) {
      const delta = data[frame + lead] - (exported[frame] ?? 0);
      max = Math.max(max, Math.abs(delta));
      difference += delta * delta;
      signal += data[frame + lead] ** 2;
    }
    level = Math.max(level, Math.abs(file.left[frame] ?? 0));
  }
  return { max, relative: Math.sqrt(difference / signal), level };
}
