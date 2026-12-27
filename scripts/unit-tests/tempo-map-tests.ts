import assert from 'node:assert/strict';
import {
  applyTempoChanges, matchesTempo, MAX_TEMPO_EVENTS, normalizeTempoMap, parseBpm, readTempoMap,
} from '../../src/domain/timing/tempoMap';
import {
  layoutTempoMarkers, nextFreeTempoTick, snapTempoTick, tempoPosition,
} from '../../src/components/EventDisplay/tempoMarkerLayout';
import { createArrangementGrid } from '../../src/components/EventDisplay/arrangementGrid';
import { keepPlayheadPosition } from '../../src/core/audio/keepPlayheadPosition';
import { exportProjectToMidiFile } from '../../src/core/midi/MidiExporter';
import { importMidiFileToProject } from '../../src/core/midi/MidiParser';
import { detectProjectChanges } from '../../src/core/recovery/recoveryChangeDetector';
import { addTempoChange, editBpm, moveTempoChange, removeTempoChanges, setEditPointer } from '../../src/store/actions/userEdits';
import { getProject, redoMidiPartLevel, setProject, undoMidiPartLevel, updateBpm, updateTimeSignature } from '../../src/store/projectStore';
import { resetAllHistoriesForTests } from '../../src/store/history/history';
import { getPlaybackTime, setPlaybackTime } from '../../src/utils/playbackTimeStore';
import type { Project, TempoEvent } from '../../src/types/project';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const at = (tick: number, bpm: number): TempoEvent => ({ tick, mpqn: 60_000_000 / bpm });
const tempos = () => getProject().timing!.tempoMap.map(event => [event.tick, Math.round(600_000_000 / event.mpqn) / 10]);

function song(tempoMap = [at(0, 120)]): Project {
  return {
    version: 2,
    timing: { ppqn: 480, tempoMap, timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
    tracks: [{ id: 't', name: 'Test', instrument: 'piano', mute: false, solo: false, mutedBySolo: false, pan: 0, volume: 1, effects: [] }],
    midiParts: [{ id: 'p', trackId: 't', startTick: 3840, durationTicks: 1920, notes: [{ note: 60, startTick: 0, durationTicks: 480, velocity: 90 }] }],
  };
}

function open(tempoMap?: TempoEvent[]) {
  setProject(song(tempoMap));
  resetAllHistoriesForTests();
}

test('a loaded tempo map is sorted, has one entry per tick and starts at tick 0', () => {
  assert.deepEqual(normalizeTempoMap([at(960, 90), at(480, 100), at(960, 80)]), [at(0, 120), at(480, 100), at(960, 80)]);
  assert.deepEqual(normalizeTempoMap([]), [at(0, 120)]);
  setProject(song([at(1920, 60)]));
  assert.deepEqual(tempos(), [[0, 120], [1920, 60]]);
});

test('a received tempo map is refused when any part of it is damaged', () => {
  assert.deepEqual(readTempoMap([at(0, 120), at(480, 90)]), [at(0, 120), at(480, 90)]);
  const damaged: unknown[] = [
    null, {}, [], [at(480, 120)], [at(0, 120), at(0, 90)], [at(0, 120), at(960, 90), at(480, 90)],
    [{ tick: 0, mpqn: 0 }], [{ tick: 0, mpqn: NaN }], [{ tick: 0, mpqn: Infinity }], [{ tick: 0, mpqn: 0x1000000 }],
    [{ tick: -1, mpqn: 500000 }], [{ tick: '0', mpqn: 500000 }], [null], [at(0, 120), { tick: NaN, mpqn: 500000 }],
    Array.from({ length: MAX_TEMPO_EVENTS + 1 }, (_, i) => at(i, 120)),
  ];
  for (const value of damaged) assert.equal(readTempoMap(value), null, JSON.stringify(value)?.slice(0, 80));
});

test('the BPM field takes 30 to 400 with one decimal', () => {
  assert.equal(parseBpm('120.55'), 120.6);
  assert.equal(parseBpm('90,5'), 90.5);
  assert.equal(parseBpm('10'), 30);
  assert.equal(parseBpm('999'), 400);
  assert.equal(parseBpm(''), null);
  assert.equal(parseBpm('1.2.3'), null);
});

test('a change only applies over the values it was made from', () => {
  const map = [at(0, 120), at(1920, 90)];
  const changes = [{ tick: 1920, from: at(0, 90).mpqn, to: null }];
  assert.ok(matchesTempo(map, changes, false));
  assert.ok(!matchesTempo(map, changes, true));
  assert.deepEqual(applyTempoChanges(map, changes), [at(0, 120)]);
});

test('each edit is one undo step, and dropping on another change replaces it', () => {
  open();
  assert.ok(addTempoChange(3840));
  assert.deepEqual(tempos(), [[0, 120], [3840, 120]]);
  editBpm(90.5, 3840);
  addTempoChange(7680);
  setEditPointer(false);
  editBpm(60, 7680);
  moveTempoChange(7680, 3840);
  assert.deepEqual(tempos(), [[0, 120], [3840, 60]]);
  undoMidiPartLevel();
  assert.deepEqual(tempos(), [[0, 120], [3840, 90.5], [7680, 60]]);
  redoMidiPartLevel();
  assert.deepEqual(tempos(), [[0, 120], [3840, 60]]);
  removeTempoChanges([0, 3840]);
  assert.deepEqual(tempos(), [[0, 120]], 'the change at tick 0 stays');
  undoMidiPartLevel();
  assert.deepEqual(tempos(), [[0, 120], [3840, 60]]);
  moveTempoChange(0, 960);
  moveTempoChange(3840, 0);
  assert.deepEqual(tempos(), [[0, 120], [3840, 60]], 'the change at tick 0 does not move and is not replaced');
});

test('removing many changes is one undo step', () => {
  open([at(0, 120), at(480, 100), at(960, 90), at(1440, 80)]);
  removeTempoChanges([480, 960, 1440]);
  assert.deepEqual(tempos(), [[0, 120]]);
  undoMidiPartLevel();
  assert.equal(tempos().length, 4);
});

test('undo leaves a change that someone else edited afterwards, and keeps their other changes', () => {
  open();
  addTempoChange(3840);
  editBpm(90, 3840);
  getProject().timing!.tempoMap = [at(0, 120), at(1920, 70), at(3840, 90)];
  undoMidiPartLevel();
  assert.deepEqual(tempos(), [[0, 120], [1920, 70], [3840, 120]], 'the change made elsewhere is kept');
  getProject().timing!.tempoMap = [at(0, 120), at(3840, 200)];
  undoMidiPartLevel();
  assert.deepEqual(tempos(), [[0, 120], [3840, 200]], 'a value changed elsewhere is not removed');
});

test('the toolbar tempo of a song with one tempo behaves as before', () => {
  open();
  editBpm(100);
  updateBpm(80);
  undoMidiPartLevel();
  assert.deepEqual(tempos(), [[0, 80]], 'undo does not overwrite a later value');
});

test('changing the meter keeps tempo changes in their bars, and undo restores the ticks', () => {
  open([at(0, 120), at(1920, 90), at(3840, 60)]);
  updateTimeSignature([3, 4]);
  assert.deepEqual(tempos(), [[0, 120], [1440, 90], [2880, 60]]);
  assert.equal(getProject().midiParts[0].startTick, 2880);
  undoMidiPartLevel();
  assert.deepEqual(tempos(), [[0, 120], [1920, 90], [3840, 60]]);
});

test('a stopped playhead keeps its bar when the tempo changes', () => {
  open();
  const moves: number[] = [];
  let playing = false;
  const stop = keepPlayheadPosition(() => playing, seconds => moves.push(seconds));
  try {
    setPlaybackTime(4);
    addTempoChange(7680);
    editBpm(60, 7680);
    assert.deepEqual(moves, [], 'a later change does not move it');
    editBpm(60);
    assert.equal(getPlaybackTime(), 8);
    editBpm(240);
    assert.equal(getPlaybackTime(), 2);
    playing = true;
    editBpm(120);
    assert.equal(getPlaybackTime(), 2, 'during playback the controller moves it');
    playing = false;
    setProject(song([at(0, 60)]));
    assert.equal(getPlaybackTime(), 2, 'opening another song is not a tempo edit');
  } finally {
    stop();
    setPlaybackTime(0);
  }
});

test('a later tempo change counts as an edit to recover', () => {
  open();
  let edits = 0;
  const detector = detectProjectChanges({ onEdit: () => { edits++; }, onReplace: () => {}, isGuest: () => false, isMixerAnimating: () => false });
  try {
    addTempoChange(3840);
    editBpm(90, 3840);
    updateBpm(120);
    assert.equal(edits, 2);
  } finally {
    detector.dispose();
  }
});

test('MIDI export and import keep a tempo ramp of hundreds of entries', () => {
  const ramp = [at(0, 120), ...Array.from({ length: 800 }, (_, i) => at((i + 1) * 120, 60 + (i % 200)))];
  const bytes = exportProjectToMidiFile(song(ramp));
  const imported = importMidiFileToProject(bytes);
  assert.equal(imported.timing!.tempoMap.length, ramp.length);
  imported.timing!.tempoMap.forEach((event, i) => {
    assert.equal(event.tick, ramp[i].tick);
    assert.ok(Math.abs(event.mpqn - ramp[i].mpqn) < 1);
  });
  assert.deepEqual(JSON.parse(JSON.stringify(imported)).timing.tempoMap, imported.timing!.tempoMap);
});

test('markers that are too close are merged with a count and never overlap', () => {
  const grid = createArrangementGrid([at(0, 120)], [4, 4], 480);
  for (const pixelsPerSecond of [10, 50, 200]) {
    const map = [at(0, 120), ...Array.from({ length: 500 }, (_, i) => at((i + 1) * 120, 120.5))];
    const groups = layoutTempoMarkers(map, tick => grid.tickTime(tick) * pixelsPerSecond);
    assert.equal(groups.reduce((sum, group) => sum + group.events.length, 0), 500);
    groups.slice(1).forEach((group, i) => assert.ok(group.x >= groups[i].x + groups[i].width, `${pixelsPerSecond}`));
    assert.ok(groups.some(group => /^120\.5 \+\d+$/.test(group.label)));
  }
  assert.deepEqual(layoutTempoMarkers([at(0, 120), at(1920, 90)], tick => tick / 10).map(group => group.label), ['90']);
});

test('a marker snaps to bars, or to beats when quantize is on and beats are wide enough', () => {
  const grid = createArrangementGrid([at(0, 120)], [4, 4], 480);
  assert.equal(snapTempoTick(grid, 2.6, 50, false), 1920);
  assert.equal(snapTempoTick(grid, 2.6, 50, true), 2400);
  assert.equal(snapTempoTick(grid, 2.6, 10, true), 1920);
  assert.equal(nextFreeTempoTick([at(0, 120), at(1920, 90)], 3840, 1920, -1), null);
  assert.equal(nextFreeTempoTick([at(0, 120), at(1920, 90)], 0, 1920, 1), 3840);
  assert.equal(nextFreeTempoTick([at(0, 120)], 2000, 480, -1), 1920);
  assert.equal(tempoPosition(grid, 2400), 'bar 2 beat 2');
  assert.equal(tempoPosition(grid, 2520), 'bar 2 beat 2 +120 ticks');
});

console.log(`tempo map tests: ${passed} passed`);
