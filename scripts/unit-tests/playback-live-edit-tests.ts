import assert from 'node:assert/strict';
import { AudioClipPlayer } from '../../src/core/audio/audioClipPlayer';
import { createSoundBlocks } from '../../src/core/audio/soundBlocks';
import { wavBytes } from './song-wav';
import '../../src/core/audio/playbackAudioEngine';
import { playbackController as controller } from '../../src/core/audio/PlaybackController';
import { addMidiPart, addNoteToMidiPart, addTrack, getProject, removeNoteFromMidiPart, removeTrack, setProject, updateBpm, updateTrack } from '../../src/store/projectStore';
import type { Project } from '../../src/types/project';

// Exercise the public transport methods without a real-time clock or a browser.
Object.assign(globalThis, { window: { setInterval: () => 1, clearInterval() {} } });
const engine = controller.getEngine();
const submitted = new Set<number>([1.5]);
const metronome = {
  setTiming() {},
  clearScheduledTicks() { submitted.clear(); },
  scheduleTicks(start: number, end: number) {
    for (let beat = Math.ceil(start * 2) / 2; beat < end; beat += 0.5) submitted.add(beat);
  },
};
Object.assign(controller, { metronome, isPlaying: true });
let resume!: () => void;
Object.assign(engine, {
  stopAll() {}, dispose: async () => {}, getCurrentTime: () => 0,
  ensureRunning: () => new Promise<void>(resolve => { resume = resolve; }),
});
controller.setMetronomeEnabled(true);
const seek = controller.seek(1, getProject());
assert.equal(submitted.size, 0, 'seek clears pre-seek beats before resuming');
resume();
await seek;
assert.deepEqual([...submitted], [1, 1.5], 'revisited beats are submitted again');
const nextSeek = controller.seek(0, getProject());
assert.equal(submitted.size, 0);
resume();
await nextSeek;
await controller.dispose();
assert.equal(submitted.size, 0, 'dispose clears future beats');
console.log('PASS metronome seek and disposal lifecycle');

const project: Project = {
  ...getProject(),
  timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
  tracks: [{ id: 't', name: 'Test', instrument: 'pad', mute: false, solo: false, mutedBySolo: false, pan: 0, volume: 1, effects: [] }],
  midiParts: [{ id: 'p', trackId: 't', startTick: 0, durationTicks: 9600, notes: [] }],
};
const pitches: number[] = [];
const scheduledNotes: Array<{ midi: number; startTime: number; duration: number; playbackTime: number; audioStartTime: number }> = [];
const cancelled: number[] = [];
let currentTime = 0;
let stopCount = 0;
let tick!: () => void;
let finishPrefetch!: () => void;
const masterVolumes: number[] = [];
const trackVolumes: number[] = [];
Object.assign(window, { setInterval: (fn: () => void) => { tick = fn; return 1; } });
Object.assign(engine, {
  ensureRunning: async () => {}, getCurrentTime: () => currentTime,
  stopAll: () => { stopCount++; },
  prefetchSamplesForEvents: () => new Promise<void>(resolve => { finishPrefetch = resolve; }),
  updateMasterVolume: (value: number) => masterVolumes.push(value),
  updateTrackVolume: (_trackId: string, volume: number) => trackVolumes.push(volume),
  updateTrackPan() {}, updateTrackEffects() {},
  scheduleNote: (note: typeof scheduledNotes[number]) => {
    pitches.push(note.midi);
    scheduledNotes.push(note);
    return () => cancelled.push(note.midi);
  },
});
setProject(project, true);
const start = controller.start(0, project);
await Promise.resolve();
const replacement = structuredClone(project);
replacement.masterVolume = 0.3;
replacement.midiParts[0].notes = [{ note: 65, startTick: 0, durationTicks: 120, velocity: 100 }];
setProject(replacement, true);
finishPrefetch();
await start;
assert.deepEqual(pitches, [65]);
assert.equal(masterVolumes.at(-1), 0.3);
const note = { note: 70, startTick: 720, durationTicks: 120, velocity: 100 };
updateTrack('t', { volume: 0.4 });
assert.equal(trackVolumes.at(-1), 0.4);
const mixUpdatesBeforeNote = trackVolumes.length;
addNoteToMidiPart('p', note, true); // Exactly on the exclusive window end.
addNoteToMidiPart('p', { ...note, note: 71, startTick: 960 }, true);
removeNoteFromMidiPart('p', 2, true);
await Promise.resolve();
currentTime = 0.575;
tick();
assert.deepEqual(pitches, [65, 70]);
assert.equal(trackVolumes.length, mixUpdatesBeforeNote, 'dispatching later notes does not reapply old fader values');
addNoteToMidiPart('p', { ...note, note: 72, startTick: 1920 }, true);
updateBpm(60);
await Promise.resolve();
// 0.5초(2박 앞)는 60 BPM에서 1초가 되므로, 곡의 같은 위치를 0.5초 일찍 지납니다.
currentTime = 1.6;
tick();
assert.ok(!pitches.includes(72));
currentTime = 3.1;
tick();
assert.ok(pitches.includes(72));
const unison = { ...note, note: 74, startTick: 1920 };
addNoteToMidiPart('p', unison, true);
addNoteToMidiPart('p', { ...unison }, true);
await Promise.resolve();
assert.equal(pitches.filter(p => p === 74).length, 2);
removeNoteFromMidiPart('p', 4, true);
await Promise.resolve();
assert.deepEqual(cancelled.filter(p => p === 74), [74]);
assert.ok(!cancelled.includes(65), 'editing future notes never cancels a past onset');
addNoteToMidiPart('p', { ...note, note: 76, startTick: 2880 }, true); // Old project has an onset at 6 seconds.
await Promise.resolve();
const stopsBeforeReplacement = stopCount;
const scheduledBeforeReplacement = pitches.length;
setProject({ ...replacement, tracks: [], midiParts: [] }, true);
assert.equal(stopCount, stopsBeforeReplacement + 1, 'replacement immediately stops the old voices');
await Promise.resolve();
currentTime = 5.8;
tick();
assert.equal(pitches.length, scheduledBeforeReplacement, 'empty project does not submit the old 6-second onset');
assert.equal(stopCount, stopsBeforeReplacement + 1, 'replacement stops the engine just once');
controller.stop();
console.log('PASS live tail edits, tempo change and project replacement during prefetch');

const band = structuredClone(project);
band.tracks.push({ ...band.tracks[0], id: 'other', mute: true });
band.midiParts = band.tracks.map((track, i) => ({
  id: `part-${i}`, trackId: track.id, startTick: 0, durationTicks: 4800,
  notes: [0, 480].map((startTick, j) => ({ note: 40 + i * 10 + j, velocity: 80, startTick, durationTicks: 1920 })),
}));
const gates = new Map<string, boolean>();
Object.assign(engine, { setTrackGate: (id: string, open: boolean) => gates.set(id, open) });
setProject(band, true);
pitches.length = 0;
cancelled.length = 0;
currentTime = 0;
const begin = controller.start(0, band);
await Promise.resolve();
finishPrefetch();
await begin;
assert.equal(gates.get('other'), false);
assert.deepEqual(pitches, [40, 41]);
const priorStops = stopCount;
const timer = tick;
currentTime = 0.2; // 40 is ringing; the two .5-second onsets are inside the lookahead.
updateTrack('other', { mute: false, solo: true });
await Promise.resolve();
assert.deepEqual([...gates.values()], [false, true]);
assert.deepEqual(cancelled, [41]);
assert.deepEqual(pitches, [40, 41, 51]);
updateTrack('other', { solo: false, mute: true });
await Promise.resolve();
assert.deepEqual([...gates.values()], [true, false]);
assert.deepEqual(cancelled, [41, 51]);
assert.deepEqual(pitches, [40, 41, 51, 41]); // No retrigger of ringing 40 or past 50.
assert.equal(stopCount, priorStops);
assert.equal(tick, timer);
controller.stop();
console.log('PASS track gates preserve ringing voices and reconcile future solo/mute onsets');

const sustained = structuredClone(project);
sustained.midiParts[0].notes = [
  { note: 60, startTick: 0, durationTicks: 1920, velocity: 100 },
  { note: 61, startTick: 960, durationTicks: 1920, velocity: 100 },
  { note: 62, startTick: 0, durationTicks: 960, velocity: 100 }, // Ends exactly at seek.
];
setProject(sustained, true);
currentTime = 0;
pitches.length = 0;
const transportStart = controller.start(0, sustained);
await Promise.resolve();
finishPrefetch();
await transportStart;
pitches.length = 0;
const seekAnchor = await controller.seek(1, sustained);
assert.deepEqual(pitches, [60, 61], 'seek resumes active prefix and exact onset, excluding exact end');
assert.equal(seekAnchor?.timelineTime, 1);
assert.deepEqual(scheduledNotes.at(-2), {
  midi: 60, velocity: 100, startTime: 0, duration: 2, playbackTime: 1,
  audioStartTime: -0.925, trackId: 't', trackVolume: 1, trackPan: 0, instrument: 'pad',
}, 'recovery preserves original onset, duration and anchor for engine offset calculation');
cancelled.length = 0;
currentTime = 0.02;
addNoteToMidiPart('p', { note: 80, startTick: 4800, durationTicks: 120, velocity: 100 }, true);
await Promise.resolve();
assert.deepEqual(pitches, [60, 61], 'unrelated edit during lead retains both pending voices');
assert.deepEqual(cancelled, []);
removeNoteFromMidiPart('p', 0, true);
await Promise.resolve();
assert.deepEqual(cancelled, [60], 'deletion during lead cancels the resumed voice');
currentTime = 0.2;
tick();
addNoteToMidiPart('p', { note: 63, startTick: 0, durationTicks: 1920, velocity: 100 }, true);
await Promise.resolve();
assert.deepEqual(pitches, [60, 61], 'ordinary edits never recover past onsets');
controller.pause();
pitches.length = 0;
const resumed = controller.start(1, sustained);
await Promise.resolve();
finishPrefetch();
await resumed;
assert.deepEqual(pitches, [63, 61], 'resume through start recovers only still-active notes');
tick();
assert.deepEqual(pitches, [63, 61], 'normal tick never duplicates recovered notes');
controller.stop();
updateTrack('t', { mute: true });
pitches.length = 0;
const mutedStart = controller.start(1, sustained);
await Promise.resolve();
finishPrefetch();
await mutedStart;
assert.deepEqual(pitches, [], 'reset never recovers notes on muted tracks');
controller.stop();
updateTrack('t', { mute: false });
addNoteToMidiPart('p', { note: 63, startTick: 0, durationTicks: 1920, velocity: 100 }, true);
pitches.length = 0;
const unisonStart = controller.start(1, sustained);
await Promise.resolve();
finishPrefetch();
await unisonStart;
assert.equal(pitches.filter(pitch => pitch === 63).length, 2);
cancelled.length = 0;
removeNoteFromMidiPart('p', sustained.midiParts[0].notes.length - 1, true);
await Promise.resolve();
assert.deepEqual(cancelled, [63], 'removing one resumed unison cancels exactly one pending voice');
assert.equal(pitches.filter(pitch => pitch === 63).length, 2, 'surviving resumed unison is retained');
controller.stop();
console.log('PASS start seek and resume recover active notes once and reconcile startup lead edits');

const disposedTracks: string[] = [];
const retainedTracks: string[][] = [];
const disposeTrack = engine.disposeTrack.bind(engine);
const retainTracks = engine.retainTracks.bind(engine);
Object.assign(engine, {
  disposeTrack(id: string) { disposedTracks.push(id); disposeTrack(id); },
  retainTracks(ids: Iterable<string>) { const tracks = [...ids]; retainedTracks.push(tracks); retainTracks(tracks); },
});
const deletionProject = structuredClone(project);
deletionProject.tracks.push({ ...deletionProject.tracks[0], id: 'keep' });
deletionProject.midiParts[0].notes = [{ note: 89, startTick: 480, durationTicks: 960, velocity: 100 }];
const recreatedPart = structuredClone(deletionProject.midiParts[0]);
setProject(deletionProject, true);
currentTime = 0;
pitches.length = 0;
const deleteStart = controller.start(0, deletionProject);
await Promise.resolve();
finishPrefetch();
await deleteStart;
const stopsBeforeDelete = stopCount;
removeTrack('t');
assert.ok(disposedTracks.includes('t'), 'remove disposes track resources synchronously');
assert.equal(stopCount, stopsBeforeDelete, 'deletion leaves unrelated playback running');
addTrack({ ...project.tracks[0] });
addMidiPart(recreatedPart, true);
await Promise.resolve();
assert.equal(pitches.filter(pitch => pitch === 89).length, 2, 'same-ID recreation submits a fresh voice instead of retaining disposed ledger entries');
controller.stop();
setProject({ ...deletionProject, tracks: [], midiParts: [] }, true);
assert.deepEqual(retainedTracks.at(-1), [], 'empty replacement prunes resources even while stopped');
controller.updateProjectSnapshot({ ...deletionProject, tracks: [], midiParts: [] });
assert.deepEqual(retainedTracks.at(-1), [], 'explicit stopped snapshot also prunes resources');
console.log('PASS track deletion and stopped project replacement release stale audio resources');

// ---------------------------------------------------------------------------
// まとまって進む時計
// ---------------------------------------------------------------------------

// 출력 버퍼가 90ms인 컨텍스트입니다. 시계는 벽시계가 90ms를 지날 때마다 한꺼번에 나아갑니다.
let wall = 0;
const burstClock = () => Math.floor(wall / 90) * 0.09;
const realSetTimeout = globalThis.setTimeout;
const starts: Array<{ kind: string; when: number; clock: number }> = [];
/** 예약 하나마다 메인 스레드가 2ms를 쓴 뒤, 렌더 스레드가 그것을 읽습니다. */
const register = (kind: string, when: number) => {
  wall += 2;
  starts.push({ kind, when, clock: burstClock() });
};
const audible: Project = structuredClone(project);
audible.tracks.push({ ...audible.tracks[0], id: 'audio', kind: 'audio', instrument: 'audio' });
audible.midiParts[0].notes = [{ note: 60, startTick: 0, durationTicks: 1920, velocity: 100 }];
audible.audioClips = [{
  id: 'c', trackId: 'audio', soundId: 's', startTick: 0, offsetSeconds: 0, durationSeconds: 4,
  gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0,
}];
const blocks = createSoundBlocks(async () => new Blob([wavBytes(8000 * 5)]));
Object.assign(engine, {
  context: { state: 'running', baseLatency: 0.09, get currentTime() { return burstClock(); } },
  getCurrentTime: burstClock, waitForOutputClock: async () => {}, prefetchSamplesForEvents: async () => {},
  getContext: () => null,
  scheduleNote: (note: { audioStartTime: number; startTime: number; playbackTime: number }) => {
    register('note', note.audioStartTime + Math.max(0, note.playbackTime - note.startTime));
    return () => {};
  },
});
Object.assign(controller, { clips: new AudioClipPlayer(() => ({
  sampleRate: 8000, burstSeconds: 0.09, now: burstClock,
  play: (_track, _channels, when) => { register('clip', when); return { release() {} }; },
}), blocks) });

async function startsOnTime(label: string, run: () => Promise<unknown>): Promise<void> {
  // 다음 덩어리가 1ms 뒤에 오는 가장 나쁜 때에 시작합니다.
  wall += 90 - (wall % 90) - 1;
  starts.length = 0;
  globalThis.setTimeout = ((fn: () => void, ms = 0) => { wall += ms; queueMicrotask(fn); return 0; }) as unknown as typeof setTimeout;
  try {
    await run();
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.ok(starts.some(item => item.kind === 'clip') && starts.some(item => item.kind === 'note'), `${label} schedules both`);
  for (const item of starts) {
    assert.ok(item.when >= item.clock - 1e-9, `${label}: ${item.kind} at ${item.when} was registered at ${item.clock}`);
  }
}

setProject(audible, true);
await startsOnTime('play', () => controller.start(0, audible));
await startsOnTime('seek into the middle of a clip', () => controller.seek(1.25, audible));
controller.pause();
await startsOnTime('resume', () => controller.start(1.25, audible));
controller.stop();
console.log('PASS clips and notes start together at the anchor when the audio clock advances in bursts');

