# MIDI Keyboard and Recording

- Input: Web MIDI 메시지와 `timeStamp`, 선택한 트랙, 재생 앵커와 반복 구간, 퀀타이즈·메트로놈 설정
- Output: 누른 만큼 울리는 트랙 음, 녹음한 노트와 CC64를 담은 파트, 실행 취소 한 단계
- Code: [midi-input](../../../src/core/midi-input/midiSession.ts)([midiInput.ts](../../../src/core/midi-input/midiInput.ts), [midiMessages.ts](../../../src/core/midi-input/midiMessages.ts), [livePlayer.ts](../../../src/core/midi-input/livePlayer.ts)), [recordingSession.ts](../../../src/core/recording/recordingSession.ts), [midiRecorder.ts](../../../src/core/recording/midiRecorder.ts), [noteTake.ts](../../../src/core/recording/noteTake.ts), [commitTake.ts](../../../src/core/recording/commitTake.ts), [AudioEngine.ts](../../../src/core/audio/AudioEngine.ts)의 `playLiveNote`, [PlaybackController.ts](../../../src/core/audio/PlaybackController.ts), [TransportControls.tsx](../../../src/components/Toolbar/TransportControls.tsx), [MidiInputControl.tsx](../../../src/components/Toolbar/MidiInputControl.tsx), [midiPermission.ts](../../../electron/midiPermission.ts)

## Message Path

메시지 처리 함수 안에서 바로 소리를 시작하고 그다음 녹음기에 넘긴다. React 렌더나 스케줄러 틱을 거치지 않는다.

```mermaid
flowchart LR
    A[MIDI message] --> B[LivePlayer]
    B --> C[AudioEngine playLiveNote]
    A --> D[MidiRecorder]
    D --> E[NoteTake]
    E --> F[commitTake]
```

`playLiveNote`는 재생과 같은 트랙 노드를 쓰므로 볼륨, 팬, 이펙트가 같다. 신시사이저는 길이가 정해지지 않은 보이스로 시작해 뗄 때 릴리스하고, 샘플은 캐시에 있을 때만 `currentTime`에 시작한다. 이 보이스는 `live`로 표시해 반복 구간의 `releaseAt`이 줄이지 않는다.

## Recording Source

`RecordingSession`은 시작, 예비 박, 끝만 알고 무엇을 녹음하는지는 `RecordingSource`(`unavailableReason`, `prepare`, `cancel`, `begin`, `finish`, `discard`)가 맡는다. `MidiRecorder`와 마이크의 [AudioRecorder](90-audio-tracks.md#microphone-recording)가 구현하며 `midiSession`이 트랙 종류로 고른다. `prepare`가 있으면 `preparing` 상태로 장치를 기다린 뒤 곡을 시작한다.

## Time Conversion

들은 오디오 시각은 `heardAudioTime`이 구한다.

1. 출력 시각이 쓸 만하면 `contextTime + (timeStamp - performanceTime) / 1000`이다. 판정은 화면 클럭과 같은 `getHeardAudioTimeByTimestamp`([Heard Position](80-audio-settings.md#heard-position))다.
2. 아니면 `currentTime - (performance.now() - timeStamp) / 1000 - outputLatency`이다. `outputLatency`가 없으면 `baseLatency`를 쓴다. `currentTime`은 출력 버퍼 단위(기본 설정 약 90ms)로 나아가므로 이 방법은 버퍼 하나까지 어긋난다.

미래의 `timeStamp`는 지금으로 본다. 출력 시각은 읽을 때마다 몇 ms 흔들리고 두 방법의 값은 다를 수 있으므로, `MidiRecorder`는 녹음 한 번 동안 읽은 시각에 바닥을 둔다. 메시지는 앞의 메시지보다, `update`·`releaseKeys`·`finish`가 읽는 지금 위치는 앞의 모든 위치보다 앞으로 가지 않는다. 늦게 처리한 메시지는 그사이의 `update`보다 앞선 자기 시각을 지킨다. 두 방법이 바뀌며 뒤로 가야 할 때는 바닥에 머무르므로 그동안 친 음이 같은 위치에 모일 수 있다.

`PlaybackController.locateAudioTime`이 이 시각을 (회차, 곡의 초)로 바꾸고 템포맵으로 tick을 구한다. 일시정지와 정지는 앵커를 지우기 전에 `subscribeHalt`로 알려 녹음이 마지막 위치를 읽는다.

예비 박은 앵커의 시작 여유를 한 마디만큼 늘리고 그 구간에 메트로놈 클릭만 예약한다. 협업 상대에게 보내는 `play`는 예비 박이 끝난 뒤에 보낸다.

메트로놈이 꺼져 있으면 앵커를 정하자마자 `recording`이 되어, 첫 박이 들리기 전에 '녹음 중'이 보인다. 예비 박이 있으면 화면의 상태는 첫 박이 들릴 때 `countIn`에서 `recording`으로 바뀐다. 첫 박은 기준점보다 출력 지연만큼 뒤에 들리므로, 예비 박의 길이가 아니라 `getAnchorHeardDelaySeconds`로 기다린다. 길이만 기다리면 '녹음 중'이 약 0.2초 먼저 보이고, 그때 친 음은 시작 전의 음이라 버려진다.

## Loop

`NoteTake`는 회차를 따로 세고 회차를 넘긴 음과 페달을 구간 끝에서 끊는다. 지나간 회차의 음은 `setRecordingOverlay`가 재생 이벤트에 더해 다음 회차부터 들린다. 이 임시 파트는 저장하지 않고 상대에게 보내지 않는다.

## Commit

녹음 중의 음은 프로젝트에 넣지 않고 화면 표시([RecordingClip.tsx](../../../src/components/EventDisplay/RecordingClip.tsx), [RecordingNotes.tsx](../../../src/components/MidiEditor/RecordingNotes.tsx))에만 쓴다. 끝날 때 `commitTake`가 `addMidiPart` 또는 `updateMidiPart` 한 번으로 넣어 방에 메시지 하나가 간다. 기존 파트에 더한 녹음은 파트 단위 실행 취소에 기록하며, 그 뒤에 노트를 고치지 않았다면 피아노 롤의 Ctrl+Z도 이 녹음을 먼저 되돌린다. 루프의 음이 파트 시작보다 앞이면 파트를 앞으로 늘이고 기존 노트와 CC를 옮긴다.

## Device Permission

브라우저의 `permissions.query`가 `granted`면 켤 때 조용히 연결한다. Electron은 묻지 않고도 `granted`이므로 한 번 연결한 적이 있을 때만 그렇게 한다.

Electron 39는 `sysex: false`로 요청해도 권한을 `midiSysex`로 묻는다. 그래서 핸들러는 `midi`와 `midiSysex`를 앱의 페이지에만 허용하고, 다른 권한은 핸들러가 없을 때처럼 허용한다. 앱 코드는 SysEx를 요청하지 않는다. 처리기는 마이크·출력 장치 판정([Settings](80-audio-settings.md#desktop-permissions))과 함께 `restrictPermissions`에서 연결한다. 웹 배포의 CSP는 Web MIDI에 영향이 없고 저장소에 Permissions-Policy 설정은 없다.

## Scenario

- Input: 120 BPM, 출력 지연 40ms, 곡의 2.5초가 들릴 때 친 음
- Steps: 메시지 시각에 들리던 오디오 시각을 구해 tick으로 바꾼다.
- Result: 2400 tick에 기록한다. 지연을 빼지 않으면 약 38 tick 늦다.

[Specification](../../specs/audio/70-midi-keyboard-recording.md) · [Architecture](../playback/15-playback-architecture.md) · [Test cases](../../testing/test-cases/audio/70-midi-keyboard-recording.md)
