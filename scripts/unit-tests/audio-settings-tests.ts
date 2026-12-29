import assert from 'node:assert/strict';

// 저장 설정, 곡 설정, 장치 선택, 녹음 보정, 재생 헤드의 출력 지연, 권한 판정을 확인합니다.
const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  },
  window: globalThis,
});

type TestFn = () => void | Promise<void>;
const tests: Array<{ name: string; fn: TestFn }> = [];
const test = (name: string, fn: TestFn) => tests.push({ name, fn });

async function run(): Promise<void> {
  // 앱과 같은 순서로 불러야 import 순환에 걸리지 않습니다.
  await import('../../src/core/audio/playbackAudioEngine');
  const { createInitialProject, getProject, setProject } = await import('../../src/store/projectState');
  const { subscribeToProjectChanges } = await import('../../src/store/projectEvents');
  const { readAudioBufferSize, getLatencyHintSeconds } = await import('../../src/domain/projectSettings');
  const settingsActions = await import('../../src/store/actions/settingsActions');
  const { setAudioBufferSize } = settingsActions;
  const song = await import('../../src/domain/projectSettings');
  const { playbackController, SCHEDULE_INTERVAL_MS, SCHEDULE_LAG_FACTOR } = await import('../../src/core/audio/PlaybackController');
  const { AUTO_LOOKAHEAD } = await import('../../src/core/audio/playbackTimeline');
  const { AUDIO_BUFFER_CONSTANTS } = await import('../../src/constants/ui');
  const computer = await import('../../src/utils/computerSettings');
  const toggles = await import('../../src/utils/debugLogToggles');
  const { detectProjectChanges } = await import('../../src/core/recovery/recoveryChangeDetector');
  const { toRecoveryRecords, fromRecoveryRecords } = await import('../../src/core/recovery/recoveryRecords');
  const devices = await import('../../src/utils/audioDeviceSettings');
  const { resolveDevice } = await import('../../src/core/audio/outputDevice');
  const offset = await import('../../src/utils/recordingOffset');
  const { getAnchorHeardDelaySeconds } = await import('../../src/core/audio/playbackTimeline');
  const { showBufferSizeHintOnce } = await import('../../src/core/audio/bufferSizeHint');
  const { toastStore } = await import('../../src/utils/toastStore');
  const { isAudioSettingsOpen } = await import('../../src/utils/audioSettingsWindow');
  const { allowPermission } = await import('../../electron/mediaPermissions');
  const { getPartLevelHistory } = await import('../../src/store/history/partHistory');

  const load = (settings?: unknown) => {
    const project = createInitialProject();
    if (settings !== undefined) (project as { settings?: unknown }).settings = settings;
    setProject(JSON.parse(JSON.stringify(project)));
  };

  test('a new song and a song without the field use 2048', () => {
    assert.equal(createInitialProject().settings, undefined);
    load();
    assert.equal(readAudioBufferSize(getProject()), 2048);
    assert.equal(getLatencyHintSeconds(2048), 2048 / 24000);
  });

  test('an invalid stored value reads as the default without failing the load', () => {
    for (const settings of [null, 'x', [], 7, {}, { audioBufferSize: 300 }, { audioBufferSize: '512' }, { audioBufferSize: null }]) {
      load(settings);
      assert.equal(readAudioBufferSize(getProject()), 2048, JSON.stringify(settings));
    }
  });

  test('a change is stored in the song, keeps unknown fields and survives the recovery copy', () => {
    load({ later: { a: 1 } });
    const events: string[] = [];
    let edits = 0;
    const unsubscribe = subscribeToProjectChanges(event => events.push(event.type));
    const detector = detectProjectChanges({ onEdit: () => edits++, onReplace() {}, isGuest: () => false, isMixerAnimating: () => false });
    setAudioBufferSize(256);
    setAudioBufferSize(256);
    setAudioBufferSize(300);
    detector.dispose();
    unsubscribe();
    assert.deepEqual(getProject().settings, { later: { a: 1 }, audioBufferSize: 256 });
    assert.deepEqual(events, ['settings']);
    assert.equal(edits, 1);
    assert.equal(getPartLevelHistory().undoStack.length, 0, 'a setting is not an undo step');
    const restored = fromRecoveryRecords(structuredClone(toRecoveryRecords(getProject(), 'x', 0))).project;
    assert.equal(readAudioBufferSize(restored), 256);
    assert.equal(readAudioBufferSize(JSON.parse(JSON.stringify(getProject()))), 256);
  });

  test('playback values are optional and read as the default when missing or invalid', () => {
    const read = () => [
      song.readScheduleAheadSeconds(getProject()), song.readAutoScheduleAhead(getProject()), song.readPianoNoteSpreadMs(getProject()),
    ];
    for (const settings of [
      undefined, {}, 'x', { scheduleAheadSeconds: 0.24, pianoNoteSpreadMs: -1 }, { scheduleAheadSeconds: 5.01, pianoNoteSpreadMs: 21 },
      { scheduleAheadSeconds: '1', autoScheduleAhead: 'false', pianoNoteSpreadMs: 1.5 },
    ]) {
      load(settings);
      assert.deepEqual(read(), [0.75, true, 0], JSON.stringify(settings));
    }
    load({ scheduleAheadSeconds: 0.25, autoScheduleAhead: false, pianoNoteSpreadMs: 20 });
    assert.deepEqual(read(), [0.25, false, 20]);
    load({ scheduleAheadSeconds: 5 });
    assert.deepEqual(read(), [5, true, 0]);
  });

  test('the lower limit covers one late scheduler tick, the largest buffer and the low margin', () => {
    const smallest = SCHEDULE_INTERVAL_MS * SCHEDULE_LAG_FACTOR / 1000
      + getLatencyHintSeconds(Math.max(...AUDIO_BUFFER_CONSTANTS.BUFFER_SIZES)) + AUTO_LOOKAHEAD.LOW_REMAINING_SECONDS;
    assert.ok(song.SCHEDULE_AHEAD_SECONDS.min >= smallest, `${smallest}`);
    assert.ok(song.SCHEDULE_AHEAD_SECONDS.min - smallest < 0.01, `${smallest}`);
  });

  test('the scheduler and the piano spread follow the song without the window', () => {
    const inUse = () => {
      const health = playbackController.getScheduleHealth();
      return [health.baseLookaheadSeconds, health.autoEnabled, playbackController.getEngine().getPitchOffsetMaxMs()];
    };
    load({ scheduleAheadSeconds: 1.5, autoScheduleAhead: false, pianoNoteSpreadMs: 7 });
    assert.deepEqual(inUse(), [1.5, false, 7], 'opened');
    load();
    assert.deepEqual(inUse(), [0.75, true, 0], 'replaced by a song without the values');
    settingsActions.setScheduleAheadSeconds(2);
    settingsActions.setAutoScheduleAhead(false);
    settingsActions.setPianoNoteSpreadMs(3);
    assert.deepEqual(inUse(), [2, false, 3], 'changed');
    const restored = fromRecoveryRecords(structuredClone(toRecoveryRecords(getProject(), 'x', 0))).project;
    load();
    setProject(restored);
    assert.deepEqual(inUse(), [2, false, 3], 'recovered');
  });

  test('a playback value change keeps other fields, adds no undo step and can be reset', () => {
    load({ later: 1, audioBufferSize: 256 });
    const events: string[] = [];
    const unsubscribe = subscribeToProjectChanges(event => events.push(event.type));
    settingsActions.setScheduleAheadSeconds(0.75);
    settingsActions.setScheduleAheadSeconds(0.1);
    settingsActions.setPianoNoteSpreadMs(2.5);
    settingsActions.resetPlaybackSettings();
    assert.deepEqual(events, [], 'unchanged, invalid and nothing to reset');
    settingsActions.setPianoNoteSpreadMs(5);
    assert.deepEqual(getProject().settings, { later: 1, audioBufferSize: 256, pianoNoteSpreadMs: 5 });
    settingsActions.resetPlaybackSettings();
    unsubscribe();
    assert.deepEqual(getProject().settings, { later: 1, audioBufferSize: 256 });
    assert.deepEqual(events, ['settings', 'settings']);
    assert.equal(getPartLevelHistory().undoStack.length, 0);
  });

  test('playback does not refresh anything for a settings change', () => {
    load();
    const controller = playbackController as unknown as { queueEventRefresh(): void; syncProjectTracks(): void };
    let work = 0;
    controller.queueEventRefresh = () => { work++; };
    controller.syncProjectTracks = () => { work++; };
    settingsActions.setPianoNoteSpreadMs(4);
    assert.equal(work, 0);
    delete (controller as Partial<typeof controller>).queueEventRefresh;
    delete (controller as Partial<typeof controller>).syncProjectTracks;
  });

  test('computer values fall back to the default for each invalid value and can be reset', () => {
    const defaults = {
      levelMeters: true, timelineOverscan: 0.5, playheadThresholdMs: 10, logDrift: false, logScheduling: false, logLongTasks: false,
    };
    for (const raw of [null, '{', 'null', '{"levelMeters":0,"timelineOverscan":3,"playheadThresholdMs":-1,"logDrift":"yes"}']) {
      assert.deepEqual(computer.parseComputerSettings(raw), defaults, String(raw));
    }
    computer.updateComputerSettings({ levelMeters: false, timelineOverscan: 2, logScheduling: true });
    const stored = () => computer.parseComputerSettings(store.get(computer.COMPUTER_SETTINGS_KEY) ?? null);
    assert.deepEqual(stored(), { ...defaults, levelMeters: false, timelineOverscan: 2, logScheduling: true });
    assert.equal(toggles.getScheduleLogEnabled(), true);
    computer.resetComputerSettings();
    assert.deepEqual(stored(), defaults);
    assert.equal(toggles.getScheduleLogEnabled(), false);
  });

  test('device settings fall back to the default for each invalid value', () => {
    const defaults = { inputDeviceId: '', outputDeviceId: '', recordingOffsetMs: 0, bufferHintShown: false, headphoneHintShown: false };
    for (const raw of [null, '{', 'null', '7', '{"inputDeviceId":3,"outputDeviceId":{},"recordingOffsetMs":"9"}', '{"recordingOffsetMs":99999}']) {
      assert.deepEqual(devices.parseAudioDeviceSettings(raw), defaults, String(raw));
    }
    devices.updateAudioDeviceSettings({ outputDeviceId: 'abc', recordingOffsetMs: -20 });
    assert.deepEqual(devices.parseAudioDeviceSettings(store.get(devices.AUDIO_DEVICE_SETTINGS_KEY) ?? null),
      { ...defaults, outputDeviceId: 'abc', recordingOffsetMs: -20 });
  });

  test('a missing device falls back to the system device', () => {
    const list = [{ kind: 'audiooutput', deviceId: 'a' }, { kind: 'audioinput', deviceId: 'b' }];
    assert.deepEqual(resolveDevice('a', list, 'audiooutput'), { deviceId: 'a', missing: false });
    assert.deepEqual(resolveDevice('gone', list, 'audiooutput'), { deviceId: '', missing: true });
    assert.deepEqual(resolveDevice('b', list, 'audiooutput'), { deviceId: '', missing: true });
    assert.deepEqual(resolveDevice('', list, 'audioinput'), { deviceId: '', missing: false });
    // 권한 전에는 ID가 비어 있어 판단하지 않습니다.
    assert.deepEqual(resolveDevice('a', [{ kind: 'audiooutput', deviceId: '' }], 'audiooutput'), { deviceId: 'a', missing: false });
  });

  test('the recording offset adds the manual correction to the reported latencies', () => {
    assert.equal(offset.getAutomaticRecordingOffsetMs({ outputLatency: 0.144, baseLatency: 0.09, inputLatency: 0.01 }), 154);
    assert.equal(offset.getAutomaticRecordingOffsetMs({ outputLatency: 0, baseLatency: 0.09 }), 90);
    assert.equal(offset.getAutomaticRecordingOffsetMs({ outputLatency: null, baseLatency: Number.NaN }), 0);
    assert.equal(offset.getRecordingOffsetSeconds({ outputLatency: 0.1 }, -30), 0.07);
    devices.updateAudioDeviceSettings({ recordingOffsetMs: 25 });
    assert.equal(offset.getRecordingOffsetSeconds({ outputLatency: 0.1 }), 0.125);
  });

  test('the playhead waits until the anchor is heard', () => {
    const anchor = { timelineTime: 0, audioTime: 10 };
    // 출력 시각: 1초 전 읽은 값이 아니라 지금 9.8초의 소리가 나오고 있다.
    const measured = getAnchorHeardDelaySeconds(anchor, { currentTime: 10, contextTime: 9.7, performanceTime: 900, outputLatency: 0.144 }, 1000);
    assert.equal(measured.measured, true);
    assert.ok(Math.abs(measured.seconds - 0.2) < 1e-9);
    // 쓸 수 없는 출력 시각(0, 오래 멈춘 값)은 보고된 출력 지연으로 대신한다.
    for (const clock of [{ contextTime: 0, performanceTime: 0 }, { contextTime: 1, performanceTime: 500 }, {}]) {
      const fallback = getAnchorHeardDelaySeconds(anchor, { currentTime: 9.9, outputLatency: 0.144, ...clock }, 1000);
      assert.equal(fallback.measured, false);
      assert.ok(Math.abs(fallback.seconds - 0.244) < 1e-9);
    }
    assert.ok(Math.abs(getAnchorHeardDelaySeconds(anchor, { currentTime: 9.9, outputLatency: 5 }, 0).seconds - 0.1) < 1e-9);
  });

  test('the buffer hint shows once, only for 1024 or more, and opens the settings', () => {
    load({ audioBufferSize: 512 });
    showBufferSizeHintOnce();
    assert.equal(toastStore.getToasts().length, 0);
    load();
    showBufferSizeHintOnce();
    showBufferSizeHintOnce();
    const [hint, ...rest] = toastStore.getToasts();
    assert.equal(rest.length, 0);
    assert.equal(hint.action?.label, 'Open settings');
    hint.action?.onClick();
    assert.equal(isAudioSettingsOpen(), true);
    toastStore.removeToast(hint.id);
  });

  test('media permissions are limited to the app page', () => {
    const base = { permission: 'media', isMainWindow: true, isMainFrame: true, mediaTypes: ['audio'] };
    const file = 'file:///app/dist/index.html';
    assert.equal(allowPermission({ ...base, url: `${file}#/x` }, file), true);
    assert.equal(allowPermission({ ...base, url: 'file:///other/index.html' }, file), false);
    assert.equal(allowPermission({ ...base, url: 'https://example.com/' }, file), false);
    assert.equal(allowPermission({ ...base, url: 'http://localhost:5173/' }, 'http://localhost:5173'), true);
    assert.equal(allowPermission({ ...base, url: 'http://localhost:4000/' }, 'http://localhost:5173'), false);
    assert.equal(allowPermission({ ...base, url: file, isMainWindow: false }, file), false);
    assert.equal(allowPermission({ ...base, url: file, isMainFrame: false }, file), false);
    assert.equal(allowPermission({ ...base, url: file, mediaTypes: ['audio', 'video'] }, file), false);
    assert.equal(allowPermission({ ...base, permission: 'speaker-selection', url: 'https://example.com/' }, file), false);
    assert.equal(allowPermission({ ...base, permission: 'clipboard-sanitized-write', url: 'https://example.com/' }, file), true);
  });

  test('the input meter reuses one audio context and releases the stream', async () => {
    const { monitorStream } = await import('../../src/core/audio/micMonitor');
    const log: string[] = [];
    class Context {
      constructor() { log.push('create'); }
      createAnalyser() { return { fftSize: 0 }; }
      createMediaStreamSource() { return { connect() {}, disconnect() { log.push('disconnect'); } }; }
      resume() { log.push('resume'); return Promise.resolve(); }
      suspend() { log.push('suspend'); return Promise.resolve(); }
    }
    Object.assign(globalThis, { AudioContext: Context });
    const stream = () => ({ getTracks: () => [{ stop: () => log.push('stop') }] }) as unknown as MediaStream;
    monitorStream(stream()).stop();
    monitorStream(stream()).stop();
    Reflect.deleteProperty(globalThis, 'AudioContext');
    const cycle = ['resume', 'stop', 'disconnect', 'suspend'];
    assert.deepEqual(log, ['create', ...cycle, ...cycle]);
  });

  let failed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`PASS ${name}`);
    } catch (error) {
      failed++;
      console.error(`FAIL ${name}`, error);
    }
  }
  console.log(`audio-settings-tests: ${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
}

void run();
