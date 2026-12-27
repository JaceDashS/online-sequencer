# WAV Export

- Input: 프로젝트 스냅샷, 범위(없으면 전체), 샘플레이트, 비트 깊이, 소리 저장소의 WAV
- Output: 스테레오 PCM WAV `Blob`, 길이, 풀 스케일을 넘은 dB, 꼬리를 잘랐는지
- Code: [wavExport.ts](../../../src/core/export/wavExport.ts) → `exportWav`, [wavExportRun.ts](../../../src/core/export/wavExportRun.ts) → `runWavExport`, [exportPlan.ts](../../../src/domain/audio/exportPlan.ts), [wav.ts](../../../src/domain/audio/wav.ts), [AudioEngine.ts](../../../src/core/audio/AudioEngine.ts), [audioClipPlayer.ts](../../../src/core/audio/audioClipPlayer.ts) → `renderClipSlice`, [ExportWavDialog.tsx](../../../src/components/Toolbar/ExportWavDialog.tsx), [downloadBlob.ts](../../../src/utils/downloadBlob.ts)

## Engine

`new AudioEngine({ createContext, samplesFrom })`는 주어진 컨텍스트에 재생과 같은 그래프를 만든다. 이때는 출력 장치, `resume`, 화면을 가리는 로딩 표시를 건너뛴다. 샘플은 먼저 만든 로더 엔진이 읽고 블록의 엔진이 함께 쓴다. `window.AudioContext`는 바꾸지 않는다.

노트는 `buildPlaybackEvents`, 조각은 `clipSegments`와 `renderClipSlice`, 음원과 믹서와 이펙트는 `scheduleNote`, `clipOutput`, `prepareTrack`을 그대로 쓴다. `PlaybackController`는 거치지 않으므로 UI 시간, 타이머, 메트로놈이 없다. 오디오 그래프에 AudioWorklet, 압축기, 출력 지연 보정은 없어 오프라인에서 따로 처리할 것이 없다. 미터의 분석 노드는 소리를 바꾸지 않는다.

파일은 앵커 `audioTime` 0에서 시작한다. 재생의 시작 여유(75ms)는 파일에 없다.

## Blocks

`OfflineAudioContext`는 길이만큼의 float 버퍼를 한 번에 잡는다. 한 시간 48kHz 스테레오는 약 1.4GB이므로 블록(120초)마다 새 컨텍스트를 만들고 블록 결과를 바로 PCM `Blob`으로 바꾼다.

| 방법 | 메모리 | 이음매 | 선택 |
| --- | --- | --- | --- |
| 한 번에 렌더링하며 `suspend` | 곡 길이에 비례 | 없음 | 짧은 구간 안에서만 사용 |
| 블록마다 노드 상태 이어 받기 | 블록 | 불가. Web Audio 노드의 지연선과 필터 상태를 꺼낼 수 없다 | 사용하지 않음 |
| 블록마다 앞에서부터 다시 렌더링(warm-up) | 블록 + warm-up | 아래 조건에서 한 번에 렌더링한 것과 같음 | 사용 |

`planBlocks`의 조건:

- warm-up은 트랙 체인과 마스터 체인의 꼬리(-120 dB) 합에 0.5초를 더한 값이다. 딜레이는 `지연 × (1 + 메아리 수)`, 리버브(되먹임 없음)는 가장 긴 지연선, EQ는 0.5초다.
- warm-up 구간에 걸쳐 울리는 음이 있으면 그 음의 시작부터 렌더링해 발진기 위상과 envelope를 맞춘다.
- 시작 프레임은 128의 배수다. 블록 시작 전의 결과는 버린다.
- 블록은 warm-up보다 짧지 않다. warm-up이 300초를 넘으면(끝나지 않는 딜레이 포함) 한 번에 렌더링하고, 렌더링 하나가 20분을 넘으면 시작하기 전에 거절한다.

## Scheduling During Render

아직 울리지 않는 노드도 렌더 단위마다 계산되어, 음을 한꺼번에 예약하면 비용이 길이의 제곱으로 는다. 1초마다 `context.suspend`로 멈추고 다음 1.1초에 시작하는 음만 예약한다. 같은 지점에서 끝난 음을 끊고(`onended`), 진행률을 알리고, 취소를 확인한다. 양보는 `MessageChannel`로 하므로 숨은 탭에서 타이머처럼 늦어지지 않는다.

## Tail And Encoding

전체 곡의 끝은 마지막 음(릴리스 포함)과 조각의 끝이다. 그 뒤 `min(warm-up, 30초)`를 float로 모아 -80 dBFS 이상인 마지막 프레임에서 자른다. 피크는 양자화 전의 값으로 잰다. 16 bit는 씨앗이 고정된 TPDF 디더를 파일 전체에 이어 쓰고, 24 bit는 반올림한다. 머리말은 PCM(format 1)이다.

## Run State

`runWavExport`는 `createProjectSnapshot`으로 곡을 복사하고 `holdSounds`로 끝날 때까지 소리를 지우지 않는다. 진행 상태는 하나뿐이며 두 번째 요청은 거절한다. 파일은 MIDI 내보내기와 같이 `a[download]`로 건넨다(브라우저와 데스크톱 앱 공통). 취소하면 결과를 버리고 남은 렌더링은 마스터 출력을 끊어 빨리 끝낸다.

## Differences From Playback

- 재생은 기준점에 75ms를 더해 예약하므로, 부동소수점 오차로 정수 프레임을 살짝 넘는 음은 재생에서 한 샘플 늦게 시작한다. 파일에는 그 오차가 없다.
- 끝난 음의 노드를 끊는 시각은 브라우저가 정한다. 잔향이 지나가는 몇 ms가 아주 조금 다를 수 있다.
- 범위 내보내기는 반복 재생과 달리 범위 끝의 꼬리를 남기지 않는다.

## Scenario

- Input: 오르간 음 하나, 1/4 딜레이(피드백 50%, 믹스 50%), 120 BPM
- Steps: 전체 곡을 내보낸다.
- Result: warm-up은 11초이고, 파일은 마지막 음 뒤에 0.5초 간격의 메아리가 -80 dBFS 아래가 될 때까지 이어진다.

[Specification](../../specs/audio/95-wav-export.md) · [Architecture](../playback/15-playback-architecture.md) · [Overview](../../architecture/10-overview.md) · [Test cases](../../testing/test-cases/audio/95-wav-export.md) · [Benchmark](../../benchmarks/80-wav-export.md)
