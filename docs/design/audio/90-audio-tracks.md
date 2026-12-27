# Audio Tracks

- Input: 프로젝트의 오디오 트랙과 `audioClips`, 소리 저장소의 WAV 파일, 가져온 파일, 재생 기준점과 반복 구간
- Output: 샘플 프레임에 맞춘 재생 예약, 파형을 가진 조각 화면, 저장할 WAV
- Code: [audioClips.ts](../../../src/domain/audio/audioClips.ts), [wav.ts](../../../src/domain/audio/wav.ts), [peaks.ts](../../../src/domain/audio/peaks.ts), [audioClipPlayer.ts](../../../src/core/audio/audioClipPlayer.ts), [clipRender.ts](../../../src/core/audio/clipRender.ts), [soundBlocks.ts](../../../src/core/audio/soundBlocks.ts), [AudioEngine.ts](../../../src/core/audio/AudioEngine.ts)의 `clipOutput`, [PlaybackController.ts](../../../src/core/audio/PlaybackController.ts), [importAudio.ts](../../../src/core/sounds/importAudio.ts), [placeSounds.ts](../../../src/core/sounds/placeSounds.ts), [audioImportRun.ts](../../../src/core/sounds/audioImportRun.ts), [peakCache.ts](../../../src/core/sounds/peakCache.ts), [audioClipActions.ts](../../../src/store/actions/audioClipActions.ts), [AudioLaneClips.tsx](../../../src/components/EventDisplay/AudioLaneClips.tsx), [audioClipEdit.ts](../../../src/components/EventDisplay/audioClipEdit.ts), [audioClipDrag.ts](../../../src/components/EventDisplay/audioClipDrag.ts), [blockStrayFileDrops.ts](../../../src/utils/blockStrayFileDrops.ts)

## Data

조각의 위치는 `startTick`(음악 위치), 내용은 `offsetSeconds`와 `durationSeconds`(실제 시간)이다. 초 값은 `clipStartSeconds`가 템포맵으로 구한다. 오디오 트랙의 `instrument`는 `audio`이며 [`resolveInstrument`](50-instruments.md#instrument-table)가 걸러 노트를 내지 않는다. 박자 변경은 `startTick`을 마디 위치에 맞춰 다시 구한다.

`repairAudioClips`는 읽을 때 형식이 어긋난 항목, 오디오 트랙에 없는 항목, 겹치는 ID를 버린다. 소리 목록에 없는 ID는 남긴다. `setSoundUsage`는 프로젝트의 조각, 조각 클립보드, 실행 취소와 다시 실행 스택에서 `soundId`를 모은다.

## Scheduling

```mermaid
flowchart LR
    F[WAV file] --> B[Sound blocks]
    B --> R[Render slice]
    R --> S[AudioBufferSource per slice]
    S --> T[Track chain]
    A[Playback anchor] --> P[Clip player]
    P --> R
```

블록 파일에서 읽은 뒤 조각 단위로 만들어 트랙 체인에 예약한다. 컨트롤러는 노트 스케줄러를 돌 때 기준점, 반복 구간, lookahead를 `AudioClipPlayer.update`에 넘긴다. UI 시간은 읽지 않는다.

- 플레이어는 지금부터 `lookahead + 1초`까지에 걸친 조각 구간을 구한다. 구간의 시작과 끝은 컨텍스트 샘플 프레임의 정수이며, 회차 경계는 한 식으로 구해 앞 회차의 끝과 다음 회차의 시작이 같다.
- 구간을 0.5초 조각으로 잘라 `renderSlice`가 출력 샘플레이트로 만든다. 원본 위치는 조각 시작에서 센 프레임 번호로 구하므로 반올림이 쌓이지 않는다. 샘플레이트가 같으면 원본 샘플 그대로이고, 다르면 windowed sinc로 보간한다.
- 구간을 구하기 전에 `joinContinuousClips`가 이어지는 조각을 하나로 본다. 위치를 한 번만 반올림하고 원본 위치를 같은 곳에서 세므로 나누기 전과 샘플까지 같고, 재생 중에 나눠도 다시 예약하지 않는다. 곡의 조각은 바꾸지 않는다.
- 음량, 페이드, 자른 자리의 3ms 페이드는 조각을 만들 때 샘플에 곱한다.
- 재생 중 조각이 바뀌면 50ms 뒤(출력 버퍼가 크면 [한 덩어리](#render-bursts) 뒤)를 경계로 옛 예약을 줄이고 새 예약을 잇는다. 읽기가 늦어 지나간 부분은 버리고 같은 여유 뒤의 곡 위치에서 짧게 키워 들어간다. 그때까지는 조용하다.
- 재생을 시작하기 전에 `prime`이 첫 부분을 읽는다.
- `createSoundBlocks`는 32768프레임 블록을 최대 64개(스테레오 약 16MB) 가진다. 얻은 것이 없는 읽기는 알리지 않아 없는 소리를 되풀이해 읽지 않는다.

### Render Bursts

출력 버퍼가 크면 렌더 스레드가 버퍼 길이(`baseLatency`)만큼을 한 번에 만들어, `currentTime`이 그만큼 한꺼번에 나아간다. 기본 버퍼 2048에서 90ms로, 시작 여유 75ms보다 길다. 덩어리 직전에 기준점을 정하면 `start()`가 지난 시각이 되어 첫 조각이 통째로 늦게 울렸다.

- 오디오 조각이 있는 곡은 `start`와 `seek`가 `waitForRenderPause`로 덩어리가 끝난 직후를 기다려 기준점을 정한다. 다음 덩어리까지 시계가 멈춰 있어 노트와 조각의 예약이 모두 기준점 전에 닿는다.
- 시작 뒤의 예약(늦게 읽은 조각, 편집)은 `now + baseLatency + 10ms`보다 앞서야 한다. 그보다 가까우면 곡 위치를 지키고 건너뛴다.
- 버퍼 128(`baseLatency` 10ms)은 기다리지 않는다. 2048에서 Play부터 기준점까지의 중앙값은 15ms에서 77ms가 되고 최대 약 120ms이다(Windows, headless Chromium). 조각이 없는 곡은 기다리지 않으므로 노트는 같은 늦음이 남아 있다.

- Input: `baseLatency` 90ms, 다음 덩어리 1ms 전의 Play
- Steps: 덩어리가 지나가기를 기다려 기준점을 정하고 첫 조각과 노트를 예약한다.
- Result: 모두 기준점에서 함께 시작한다.

## Import And Waveform

`prepareSound`는 PCM WAV 헤더를 읽으면 파일을 그대로 쓰고, 아니면 `OfflineAudioContext`로 48kHz로 풀어 16비트 WAV로 나눠 만든다. `placeSounds`는 소리를 저장한 뒤 `groupPartHistory` 안에서 트랙과 조각을 더한다. `placeRecording({ wav, startTick, trackId, name })`은 녹음이 쓰는 입구이다.

파형은 `peakCache`가 파일을 나눠 읽어 256프레임과 그 32배의 최소·최대 피크를 한 번 구하고, 화면은 보이는 구간만 열마다 `peakRange`로 그린다.

## Editing

조각 액션은 `userEdits.editAudioClips`를 거쳐 파트 수준 히스토리에 들어가며 같은 끌기의 값은 한 단계로 합친다. 파트와 조각을 함께 바꾸는 동작은 `groupPartHistory`로 묶으며, 묶기 전에 늦게 남는 파트 끌기 기록을 먼저 남긴다. 끌기 중의 미리보기는 `audioClipDrag`에만 있고 놓을 때 한 번 반영한다.

## Microphone Recording

- Input: 마이크 스트림, 재생 기준점과 반복 구간, 출력·입력 지연과 수동 보정, 녹음 대상 트랙
- Output: 16비트 WAV와 `placeRecording` 호출 하나, 녹음 중의 파형 조각
- Code: [recorderWorklet.js](../../../src/core/recording/recorderWorklet.js), [micCapture.ts](../../../src/core/recording/micCapture.ts), [audioRecorder.ts](../../../src/core/recording/audioRecorder.ts), [takeBuffer.ts](../../../src/core/recording/takeBuffer.ts), [takePlan.ts](../../../src/core/recording/takePlan.ts), [speakerHint.ts](../../../src/core/recording/speakerHint.ts), [midiSession.ts](../../../src/core/midi-input/midiSession.ts), [AudioRecordingClip.tsx](../../../src/components/EventDisplay/AudioRecordingClip.tsx), [audioClips.ts](../../../src/domain/audio/audioClips.ts)의 `coverClips`

```mermaid
flowchart LR
    M[Microphone] --> W[Recorder worklet]
    W --> B[Take buffer]
    B --> D[Live clip]
    B --> P[Take plan]
    P --> R[placeRecording]
```

워크릿이 재생과 같은 컨텍스트에서 2048프레임씩 16비트로 바꿔, 첫 프레임의 `currentFrame`과 함께 넘긴다. 메인 스레드는 이를 모아 자라는 조각을 그리고, 끝나면 남길 범위를 정해 WAV로 놓는다. `MediaRecorder`는 쓰지 않는다. 워크릿은 `?url&no-inline`으로 별도 파일이 되어 `script-src 'self'`와 패키지 앱의 `file:`에서 읽힌다.

### Frames

녹음기와 재생이 한 시계를 쓰므로 프레임 번호만으로 위치를 정한다. 메인 스레드가 오디오 그래프를 바꾸는 동안 Chromium 워크릿의 `currentFrame`은 잠시 같은 값에 머물렀다가 따라잡는데, 그때도 입력은 이어지는 새 소리다. 그래서 워크릿은 다음 블록의 프레임을 스스로 세고 `currentFrame`이 앞설 때만 그 값을 따른다. 워크릿은 블록을 건너뛰거나 채널 수가 바뀌면 새 묶음을 시작하고, `TakeBuffer`가 빈 자리를 무음으로 채우며 겹친 프레임은 버린다. 약 1초가 찰 때마다 `Blob`으로 옮기고 배열을 놓으므로 JavaScript 메모리는 길이에 따라 늘지 않는다. WAV는 `Blob` 조각을 이어 만들며, 64조각마다 묶고 양보해 메인 스레드를 막지 않는다. 화면용 피크는 256프레임과 8192프레임 두 단계를 받는 대로 쌓는다.

### Position

곡 위치 `s`의 연주는 컨텍스트 시각 `base + s + offset`에 들어온다.

- `base`는 재생 기준점의 `audioTime - timelineTime`이다. 재생 중에 켜면 지금 들리는 회차만큼 `loop` 길이를 더한다.
- `offset`은 `getRecordingOffsetSeconds`에 그 순간의 `outputLatency`(또는 `baseLatency`)와 트랙의 `latency`를 넣은 값이다. 출력 지연을 따로 더하지 않는다.
- 끝 프레임은 들리고 있는 위치 `currentTime - outputLatency`에 `offset`을 더한 것이다. 아직 오지 않은 소리를 그만큼 기다린 뒤 워크릿을 비우고 마이크를 닫는다.

`planTake`는 시작·끝·회차 프레임에서 남길 범위를 정한다. 회차 시작은 곱셈으로 구해 오차가 쌓이지 않는다. 회차가 끝날 때마다 `discardBefore`로 더 필요 없는 회차를 버려 반복 녹음의 크기가 두 회차를 넘지 않는다.

### Session And Sources

`midiSession`은 트랙 종류로 `AudioRecorder`와 `MidiRecorder` 중 하나를 고른다. `RecordingSession`은 `prepare`가 있으면 `preparing` 상태로 마이크를 기다리고, 그 사이의 취소는 `cancel`로 알린다. `coverClips`와 새 조각은 `editAudioClips` 한 번이라 실행 취소 한 단계다. 녹음 중에는 `setRecordingSilence`가 대상 트랙의 기존 조각을 시작 위치부터(뒤 회차에서는 반복 시작부터) 빼고 예약한다.

### Desktop

처리한 페이지의 권한 판정은 [Audio Settings](80-audio-settings.md#desktop-permissions)를 따른다. macOS 빌드는 `build/entitlements.mac.plist`의 `com.apple.security.device.audio-input`과 사용 설명 문구를 담는다.

### Recording Scenario

- Input: 48kHz, `base` 10초, 시작 위치 2초, 출력 지연 0.1초, 입력 지연 0.02초
- Steps: 곡 2초의 박에 맞춰 손뼉을 친다. 손뼉은 컨텍스트 12.12초에 들어온다.
- Result: 조각의 시작 프레임이 12.12초 × 48000이므로 손뼉이 곡 2초에 놓인다. 프레임 581760보다 앞의 소리는 오프셋 뒤에 숨는다.

## Scenario

- Input: 120 BPM, 2마디(4초)에 놓은 44.1kHz 조각, 48kHz 출력, 4초에서 6초까지 반복
- Steps: 4초에서 재생한다.
- Result: 조각의 0번 프레임이 기준점에서 정확히 울리고, 2초 뒤 범위 끝에서 잘려 다음 회차의 0번 프레임이 빈틈 없이 이어진다.

[Specification](../../specs/audio/90-audio-tracks.md) · [Architecture](../playback/15-playback-architecture.md) · [Overview](../../architecture/10-overview.md) · [Test cases](../../testing/test-cases/audio/90-audio-tracks.md)
