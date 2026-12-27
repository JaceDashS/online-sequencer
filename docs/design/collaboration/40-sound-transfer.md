# Sound Transfer In A Room

- Input: 곡의 소리 목록과 소리 저장소, 연결마다의 `sounds` 채널, 프로젝트 변경 이벤트
- Output: 받은 WAV의 저장(`receiveSound`), 받는 비율과 보내는 수
- Related code: [soundTransfer.ts](../../../src/core/sync/soundTransfer.ts), [soundTransferStatus.ts](../../../src/core/sync/soundTransferStatus.ts), [WebRTCManager.ts](../../../src/core/sync/WebRTCManager.ts)의 `onSoundChannel`, [CollaborationManager.ts](../../../src/core/sync/CollaborationManager.ts), [soundStore.ts](../../../src/core/sounds/soundStore.ts), [soundLoss.ts](../../../src/core/sounds/soundLoss.ts), [AudioLaneClips.tsx](../../../src/components/EventDisplay/AudioLaneClips.tsx), [RoomPanel.tsx](../../../src/components/Toolbar/RoomPanel.tsx)

[Specification](../../specs/collaboration/40-sound-transfer.md) · [Test cases](../../testing/test-cases/collaboration/40-sound-transfer.md) · [Architecture](../../architecture/10-overview.md) · [Audio Tracks](../audio/90-audio-tracks.md)

## One Engine For Both Roles

`SoundTransfer`는 방에 들어갈 때 만들고 나갈 때 버린다. 피어 재연결을 넘어 남으므로 받던 블록이 유지된다. 호스트와 게스트가 같은 코드를 쓰며, 게스트의 상대는 호스트 하나다. 중계는 따로 없고 다음 두 규칙에서 나온다.

- `none`이라 답한 소리는 상대별로 기억한다. 데이터가 생기기 시작하면 `have`를 보내고, 상대가 다 받을 때까지 내 곡이 쓰지 않아도 받을 목록에 둔다.
- 받는 중인 소리(`Partial`)도 내줄 수 있다. 다 받은 블록까지만 보내며 블록이 늘 때마다 다시 보낸다.

```mermaid
sequenceDiagram
    participant A as Guest A
    participant H as Host
    participant B as Guest B
    B->>H: want
    H-->>B: none
    H->>A: want
    A-->>H: offer and data
    H->>B: have
    B->>H: want
    H-->>B: offer and data as it arrives
    B->>H: done
    H->>A: done
```

게스트 B가 먼저 요청하면 호스트는 없다고 답하고 A에게서 받기 시작하며, 받으면서 B에게 넘긴다.

## State And Memory

| 상태 | 내용 |
| --- | --- |
| `Partial` | 크기, 해시, 다 받은 블록의 Blob과 digest. 저장하면 지운다 |
| `Download` | 요청 하나. 아직 한 블록이 안 된 256 KiB 버퍼를 가진다 |
| `Upload` | 답하는 요청 하나. 읽어 둔 블록 하나를 가진다 |
| `retries` | 상대와 소리별 연속 실패 횟수와 다시 물을 타이머. 상대가 빠지면 함께 버린다 |

JavaScript 힙에는 요청마다 블록 하나만 있다. 받은 블록은 `Blob`으로 옮기고, 저장은 `Blob`들을 이어 [`restoreSound`](../../../src/core/sounds/soundStore.ts)에 넘겨 비공개 파일에 쓴다. 긴 소리의 `Blob`은 브라우저가 디스크로 내보낼 수 있다. 연결이 끊기면 블록이 안 된 꼬리만 버린다.

## Deciding What To Ask

프로젝트의 `audioClip`, `sounds`, `replace` 이벤트와 채널 변화마다 한 번 `sync`한다. 곡이 쓰는데 없는 소리와 상대가 기다리는 소리를 크기 순으로 놓고, 열린 상대 중 그 소리를 없다고 하지 않았고 받는 요청이 두 개 미만인 쪽에 요청한다. 목록에서 빠진 소리의 `Partial`은 버리고, 원하지 않게 된 요청은 `cancel`한다. 방에서 게스트가 받은 초기 상태는 프로젝트를 바꾸지만 목록에 있는 소리의 `Partial`은 남는다.

## Failures And Retry

상대에게 지금 묻지 않는 소리는 `unavailable`에 둔다. `none`이라 답한 것은 `have`가 올 때까지 남는다. 60초 시간 초과와 `retry: true`인 `none`은 `retries`의 타이머가 다시 빼고 `sync`한다. 대기는 `RETRY_MS`에서 두 배씩 `MAX_RETRY_MS`까지이며, 횟수는 제한하지 않아 오래 걸려도 소리가 영영 빠지지 않는다. 블록 하나를 받거나 `have`나 `retry` 없는 `none`이 오면 지운다. 한 상대가 쉬는 동안에도 다른 상대에게는 요청할 수 있다.

보내는 쪽은 읽기 실패를 요청 하나에 한정해 `retry: true`로 답하고 나머지 요청은 계속 보낸다. 실패한 해시 계산은 `hashes`에 남기지 않아 다음 요청이 다시 읽는다. `pump`는 읽는 사이에 요청 목록이 바뀌면 한 번 더 돈다. 그 사이에 답한 요청의 `pump`는 이미 돌고 있어 바로 돌아가기 때문이다.

## Why The Send Queue Is Shallow

두 채널은 한 SCTP 연결을 나눠 쓴다. 로컬 연결에서 300 MB를 보내며 편집 30개의 지연을 재면, 대기열 한도 256 KiB에서는 세 번 모두 전송 초기에 편집 하나가 3~4초 늦었고, 64 KiB에서는 세 번 중 0.2~2초, 32 KiB에서는 다섯 번 중 네 번이 50ms 이하, 한 번이 1초였다. 중앙값은 1~25ms였고 전송 시간은 같았다. 전송이 없을 때는 최대 5ms였다. 지연이 있는 실제 회선에서는 재지 않았다.

## Integrity

받기를 마치면 블록 digest로 해시를 만들고 WAV 머리글을 목록과 비교한 뒤에만 저장한다. 틀리면 `Partial`을 버리고 그 상대를 막는다. 채널은 [`WebRTCManager`](../../../src/core/sync/WebRTCManager.ts)가 `label`로 구분해, `sounds`가 `sync` 채널을 대신하지 않게 한다.

## Scenario

- Input: 3 MB 소리를 받는 게스트, 블록 5개를 받은 뒤 연결이 끊김
- Steps: 게스트가 다시 연결해 `initial-state`를 받고 채널을 연다. `want`의 `offset`은 5 × 262144이다.
- Result: 남은 부분만 오고, 전체 해시가 맞아 저장된다.

전체 사례는 [테스트 사례](../../testing/test-cases/collaboration/40-sound-transfer.md)에 있다.
