# Settings

- Input: project의 `settings`, 이 컴퓨터의 localStorage, 브라우저의 장치 목록과 지연 보고
- Output: `AudioContext`의 `latencyHint`와 출력 장치, 입력 레벨, 재생 헤드 위치, 녹음 보정값, 스케줄러와 화면의 고급 값
- Code: [projectSettings.ts](../../../src/domain/projectSettings.ts), [settingsActions.ts](../../../src/store/actions/settingsActions.ts), [audioDeviceSettings.ts](../../../src/utils/audioDeviceSettings.ts), [recordingOffset.ts](../../../src/utils/recordingOffset.ts), [outputDevice.ts](../../../src/core/audio/outputDevice.ts), [micMonitor.ts](../../../src/core/audio/micMonitor.ts), [bufferSizeHint.ts](../../../src/core/audio/bufferSizeHint.ts), [AudioSettingsDialog.tsx](../../../src/components/AudioSettings/AudioSettingsDialog.tsx), [playbackTimeline.ts](../../../src/core/audio/playbackTimeline.ts), [mediaPermissions.ts](../../../electron/mediaPermissions.ts), [computerSettings.ts](../../../src/utils/computerSettings.ts), [AdvancedSettings.tsx](../../../src/components/AudioSettings/AdvancedSettings.tsx), [AdministratorSettings.tsx](../../../src/components/AudioSettings/AdministratorSettings.tsx), [SettingsFooter.tsx](../../../src/components/AudioSettings/SettingsFooter.tsx), [SettingsButton.tsx](../../../src/components/Toolbar/SettingsButton.tsx), [AudioSettingsHost.tsx](../../../src/components/AudioSettings/AudioSettingsHost.tsx), [audioSettingsWindow.ts](../../../src/utils/audioSettingsWindow.ts), [PlaybackController.ts](../../../src/core/audio/PlaybackController.ts)
- Spec: [Settings](../../specs/audio/80-audio-settings.md)
- Architecture: [Overview](../../architecture/10-overview.md)
- Test cases: [Settings](../../testing/test-cases/audio/80-audio-settings.md)

## Toolbar Button

`SettingsButton`은 `setAudioSettingsOpen(true)`만 부르고 테마 버튼의 스타일을 함께 쓴다. 누를 때 버튼에 포커스를 두어, 창과 의견 창이 닫히며 돌려놓는 자리가 된다. 앱 단축키는 버튼의 Enter와 Space를 가로채므로 `data-own-keyboard`를 붙인다. 마우스로 연 뒤에는 그 속성을 떼어 Space가 재생을 토글하게 하고, 창이 닫힌 상태에서 버튼을 떠나면 다시 붙인다. 툴바는 좌우 여백 10px과 오른쪽 묶음 간격 4px로 버튼의 폭만큼을 벌어, 줄이 바뀌는 화면 폭이 전과 같다.

## Footer

`SettingsFooter`는 스크롤하는 본문 밖, 창의 마지막 줄이다. 창의 Tab 대상에 `a[href]`가 들어 있다.

설정 창은 `keydown`을 가로채므로 의견 창은 그 밖에 있다. `AudioSettingsHost`가 두 창을 그리고, **Feedback**은 `openFeedbackFromSettings`로 설정 창을 닫은 뒤 의견 창을 연다. 같은 렌더에서 설정 창의 정리가 먼저 돌아 포커스를 돌려놓고, 의견 창은 그 자리를 기억했다가 닫힐 때 돌려놓는다.

## Storage

| 값 | 저장 위치 | 읽을 때 |
|---|---|---|
| 버퍼 크기 | project `settings.audioBufferSize` | `readAudioBufferSize`가 목록에 없는 값을 2048로 읽는다. 원본은 고치지 않는다 |
| 재생 값 | project `settings.scheduleAheadSeconds`, `autoScheduleAhead`, `pianoNoteSpreadMs` | `readScheduleAheadSeconds`, `readAutoScheduleAhead`, `readPianoNoteSpreadMs`가 없거나 범위 밖인 값을 기본값으로 읽는다 |
| 화면과 로그 값 | localStorage `online-sequencer:advanced` | `parseComputerSettings`가 값마다 검사한다 |
| 장치, 보정, 안내를 봤는지 | localStorage `online-sequencer:audio-devices` | 값마다 검사해 기본값으로 바꾼다 |
| MIDI 입력 | [MIDI Keyboard and Recording](70-midi-keyboard-recording.md)의 저장값 | 그 문서를 따른다 |

`setAudioBufferSize`는 `settings`의 다른 필드를 보존하고 `settings` 이벤트를 알린다. 편집 기록을 만들지 않으며, 음표를 다루는 구독자는 이 이벤트를 무시한다. `SyncManager`는 이 이벤트를 보내지 않고, 초기 상태에서 `LOCAL_SETTING_KEYS`의 필드를 빼며, 받은 쪽은 자기 값을 유지한다.

## Applying The Advanced Values

- 재생 값: `PlaybackController`가 만들어질 때와 `settings`, `replace` 이벤트마다 곡에서 읽어 lookahead, 자동 증가, 엔진의 피아노 간격을 맞춘다. 설정 창은 이 경로에 관여하지 않으므로 창을 열지 않아도 적용된다. 파일 열기, 새 곡, 복구, 방의 초기 상태는 모두 `setProject`의 `replace`를 지난다.
- WAV 내보내기: `exportWav`가 받은 곡의 `pianoNoteSpreadMs`를 오프라인 엔진에 넣는다.
- 화면과 로그 값: `computerSettings.ts`가 불릴 때와 바뀔 때 레벨 저장소, 재생 시간 저장소, 로그 스위치에 적용한다. 레벨 미터와 타임라인은 `useComputerSettings`로 다시 그린다.
- 관리자 값: `uiStore`의 `timelineProjectSubscriptionEnabled`와 `debugLogBufferSize`이며 저장하지 않는다.

## Smallest Schedule Ahead Time

하한 0.25초는 [PlaybackController.ts](../../../src/core/audio/PlaybackController.ts)의 상수에서 구했다. 스케줄러는 `지금 + 값`까지 예약하고, 다음 틱에서 남은 예약이 50ms(`AUTO_LOOKAHEAD.LOW_REMAINING_SECONDS`) 미만이면 부족으로 센다. 두 틱 사이에 오디오 시계가 나아가는 길이는 다음과 같이 잡는다.

| 항목 | 값 | 근거 |
|---|---|---|
| 지연 로그를 남기지 않는 가장 늦은 틱 | 110ms | `SCHEDULE_INTERVAL_MS` 50 × `SCHEDULE_LAG_FACTOR` 2.2 |
| 시계가 한 번에 나아가는 가장 긴 길이 | 약 85ms | 가장 큰 버퍼 2048의 `latencyHint` |
| 부족으로 세지 않는 잔량 | 50ms | `LOW_REMAINING_SECONDS` |

합 245ms를 올림해 250ms다. 단위 테스트가 이 상수들로 하한을 다시 계산한다. 시계가 나아가는 길이는 브라우저가 정하므로 2048에서 `baseLatency` 90ms처럼 조금 더 클 수 있고, 그 차이는 잔량 50ms 안이다.

확인: Windows의 headless Chromium에서 자동 증가를 끄고 0.25초로 데모 곡을 30초씩 재생했을 때, 버퍼 64, 512, 2048 모두 부족과 고갈이 0회였고 최소 잔량은 각각 181, 189, 159ms였다. 청취, 실제 장치, 숨은 탭, 다른 브라우저는 확인하지 않았다. 110ms보다 오래 멈추는 화면에서는 0.25초가 모자랄 수 있으며, 기본값 0.75초와 자동 증가가 그 여유다.

## Applying The Buffer Size

`latencyHint = bufferSize / 48000 * 2`초다. 트랜스포트가 값의 변화를 보고 [오디오 버퍼 크기](../playback/90-audio-buffer-size.md)대로 컨텍스트를 다시 만든다. 그때 누르고 있던 MIDI 건반을 놓고, 새 컨텍스트에 선택한 트랙의 샘플을 다시 준비한다.

## Devices

- 출력: `outputDevice`가 살아 있는 모든 컨텍스트(재생, 미리듣기)를 등록받아 `setSinkId`를 부른다. 컨텍스트를 새로 만들어도 같은 장치를 쓴다. `devicechange`마다 다시 맞춘다.
- 입력: 창의 버튼을 눌렀을 때만 `getUserMedia`를 부른다. 저장한 장치를 `exact`로 열고, 없으면 시스템 마이크로 연다. 레벨은 전용 `AudioContext` 하나의 `AnalyserNode`로 읽고 소리는 내보내지 않는다. Chromium은 닫은 컨텍스트를 놓지 않으므로 [미리듣기 엔진](40-playback-lifecycle.md#preview-engine)처럼 다시 쓰고, 끝낼 때는 입력을 끊고 `suspend`한다. 여는 동안 창이 닫히면 받은 트랙을 바로 멈춘다.
- MIDI: 창의 **Open MIDI input**은 창을 닫고 `requestMidiMenu`로 MIDI 메뉴를 연다.

## Heard Position

화면 클럭은 오디오 기준점이 스피커에서 들리는 시각에 맞춰 돈다(`getAnchorHeardDelaySeconds`).

1. `AudioContext.getOutputTimestamp()`의 `contextTime`·`performanceTime`으로 지금 들리는 컨텍스트 시각을 센다. 지연이 0초에서 1초 사이일 때만 믿는다(`getHeardAudioTimeByTimestamp`). [MIDI 녹음](70-midi-keyboard-recording.md#time-conversion)도 이 판정으로 `timeStamp`를 바꾼다.
2. 아니면 `currentTime` 기준의 남은 시간에 `outputLatency`(0초 초과 1초 이하)를 더한다. 둘 다 없으면 지연을 더하지 않는다.

새 컨텍스트의 출력 시각은 처음 약 100ms 동안 0이므로, 재생 시작 전에 최대 500ms까지 기다린다(`waitForOutputClock`). 재생 중에는 500ms마다 다시 재고, 들리는 시각이 50ms 넘게 어긋나면 클럭을 다시 맞춘다. 오디오 예약은 이 값을 읽지 않는다.

확인 방법: Windows의 Chromium 141(headless, headed)과 Chrome 159에서 `outputLatency`와 `getOutputTimestamp()`를 시간에 따라 기록했다. 생성 직후에는 둘 다 0이고 약 100ms 뒤부터 값이 있었다. 안정된 뒤 `performanceTime - contextTime * 1000`은 약 5ms 안에서 유지됐고, 2048의 `outputLatency`는 약 144ms(`baseLatency` 90ms 포함)였다. 마이크로 실제 소리를 재는 검증과 Firefox, Safari, macOS 확인은 하지 않았다.

## Recording Offset

자동값은 `(outputLatency 또는 baseLatency) + 입력 트랙의 latency`다. 실측에서 `outputLatency`가 `baseLatency`를 포함하는 것으로 보여 둘을 더하지 않는다. [마이크 녹음](90-audio-tracks.md#microphone-recording)이 `getRecordingOffsetSeconds`를 쓴다.

## Desktop Permissions

`mediaPermissions.ts`가 `media`와 `speaker-selection`을 앱의 주 창, 주 프레임, 앱의 주소(`file:`은 경로까지)에만 허용하고 `video`는 거부한다. 다른 권한은 바꾸지 않는다. Electron의 처리기는 세션에 하나뿐이라 MIDI의 판정과 함께 `restrictPermissions`에서 연결한다. macOS는 `NSMicrophoneUsageDescription`을 빌드 설정에 담는다. hardened runtime을 켜는 서명 빌드에 필요한 audio-input entitlement는 넣지 않았고 확인하지 않았다.

## Representative Scenario

전체 시나리오는 [Test Cases](../../testing/test-cases/audio/80-audio-settings.md)에 있다.

- Input: 2048인 곡을 재생 중이며 출력 지연이 약 144ms
- Steps: 창에서 1024를 고르고 일시정지한다.
- Result: 재생 중에는 "The new size applies when playback stops."가 보이고 컨텍스트는 그대로다. 일시정지하면 `latencyHint` 1024/24000으로 새 컨텍스트를 만든다. 재생 헤드는 그동안 소리보다 앞서지 않는다.
