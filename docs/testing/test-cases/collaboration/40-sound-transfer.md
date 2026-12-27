# Sound Transfer In A Room

[Specification](../../../specs/collaboration/40-sound-transfer.md) · [Design](../../../design/collaboration/40-sound-transfer.md)

단위 검증은 [sound-transfer-tests.ts](../../../../scripts/sync-tests/sound-transfer-tests.ts)(모의 채널), 브라우저 검증은 [sound-transfer.spec.ts](../../../../e2e/sound-transfer.spec.ts)(실제 WebRTC)이다.

## Request And Answer

- Input: 게스트만 가진 소리
- Steps: 호스트가 요청해 받는다.
- Result: 바이트가 같고, 진행률이 늘며, `done` 뒤에 보내는 표시가 사라지고 대기열은 한도를 넘지 않는다.
- Test: "a missing sound is asked for, sent in small chunks under flow control and confirmed"

## Relay While Receiving

- Input: 게스트 A가 가진 소리, 먼저 요청한 게스트 B와 C
- Steps: A가 이어진다.
- Result: 호스트가 다 받기 전에 B와 C로 가기 시작하고 둘 다 같은 바이트를 받는다. 호스트의 곡이 쓰지 않아도 넘긴다.
- Test: "the host relays a sound while it is still receiving it, to two guests that ask at once", "a host whose song does not use the sound still passes it on"

## Late Guest

- Input: 호스트가 가진 소리, 나중에 들어온 게스트
- Steps: 연결한다.
- Result: 게스트가 받는다.
- Test: "a guest that joins later gets the sound from the host"

## Order

- Input: 크기가 다른 소리 셋
- Steps: 연결한다.
- Result: 작은 둘을 먼저 동시에, 큰 것은 그 뒤에 요청한다.
- Test: "smaller sounds are asked for first, two at a time"

## Resume

- Input: 받는 중에 끊긴 연결
- Steps: 다시 연결한다.
- Result: 부분은 저장되지 않고, 마지막 블록 뒤부터 받아 같은 바이트가 된다.
- Test: "after a lost connection the transfer goes on at the last whole block"

## Source Lost

- Input: 중계 중에 원본 게스트가 나감
- Steps: 원본이 다시 들어온다.
- Result: 기다리던 게스트는 `none`을 받고, 돌아오면 이어 받는다.
- Test: "a relay that loses its source tells the waiting guest and resumes when the source returns"

## Different Content

- Input: 받은 부분과 해시가 다른 소리를 가진 다른 상대
- Steps: 연결이 끊긴 뒤 그 상대에게서 받는다.
- Result: 부분을 버리고 처음부터 받는다.
- Test: "a partial with another hash is dropped and the sound starts again"

## Nobody Has It

- Input: 아무도 갖지 않은 소리
- Steps: 요청하고, 나중에 가진 사람이 들어온다.
- Result: 반복 요청 없이 남아 있다가 받는다.
- Test: "a sound nobody has stays missing and is asked for again when somebody joins"

## Clip Removed During Transfer

- Input: 받는 중에 조각이 곡에서 빠짐
- Steps: 다시 넣는다. 또는 곡 목록에서 소리가 빠진다.
- Result: 멈추고 다시 넣으면 이어 받는다. 목록에서 빠지면 부분을 버린다.
- Test: "removing the clip cancels, and putting it back resumes", "a project without the sound ends its transfer and drops the part"

## Storage Full

- Input: 남은 공간보다 큰 소리
- Steps: 연결한다.
- Result: 요청하지 않고 알린다.
- Test: "a sound that does not fit in the storage is not asked for"

## Bad Data

- Input: 요청하지 않은 데이터나 답, 틀린 크기와 해시, 넘치는 데이터, 큰 조각과 긴 메시지, 모르는 메시지, JSON이 아닌 글, 틀린 offset과 ID, 다섯 번째 요청
- Steps: 상대가 보낸다.
- Result: 아무것도 저장하지 않고 그 상대를 막으며 알린다. 같은 상대의 새 채널도 닫는다.
- Test: "a peer that sends ... is stopped and nothing is stored", "too many open requests stop the peer"

## Harmless Messages

- Input: 모르는 소리의 요청, 목록에 없는 소리의 요청, 취소한 요청의 늦은 답, 데이터가 오지 않는 요청, 목록과 다른 파일
- Steps: 처리한다.
- Result: `none`이나 무시, 60초 뒤 취소이며 연결은 유지한다.
- Test: "an unknown sound is answered with none", "a sound that is not in the list is not given away", "a late answer to a cancelled request is ignored", "a request that brings no data is given up", "a file that differs from the project list is not offered"

## Request Answered While Reading

- Input: 첫 소리의 블록을 읽는 중에 그 요청이 취소되고 둘째 소리의 요청이 답해짐
- Steps: 읽기가 끝난다.
- Result: 다른 이벤트 없이 둘째 소리의 데이터가 간다.
- Test: "a request answered while another read is pending is sent too"

## Retry After A Stall

- Input: 답이 두 번 거듭 끊기고, 세 번째에는 `none`을 답하는 상대
- Steps: 60초와 대기 시간이 지난다.
- Result: 5초 뒤, 그다음은 10초 뒤 다시 요청하고 알림은 없다. `none` 뒤에는 `have`가 올 때까지 묻지 않는다.
- Test: "a request that brought no data is made again after a growing pause"

## One Unreadable Sound

- Input: 게스트의 소리 둘 중 하나가 블록을 한 번 읽지 못함
- Steps: 호스트가 둘 다 요청하고 5초가 지난다.
- Result: 다른 소리는 바로 오고, 읽지 못했던 소리는 다시 요청해 받는다. 알림은 없다.
- Test: "one unreadable sound does not stop the others and is asked for again"

## Failed Hash Read

- Input: 해시를 구하는 읽기가 한 번 실패하는 파일
- Steps: 같은 소리를 두 번 요청한다.
- Result: 두 번째 요청에는 `offer`로 답한다.
- Test: "a failed read is not remembered as the hash of the sound"

## Older Clients

- Input: `sounds`를 알리지 않는 이전 호스트, 채널을 만들지 않는 이전 게스트
- Steps: 방을 연결한다.
- Result: 게스트는 채널을 만들지 않고, 새 호스트는 `sounds` 채널을 편집 채널 대신 쓰지 않는다.
- Test: "a guest opens the sound channel only when the host says it can", "the host keeps the sync channel when a guest adds the sound channel"

## Three People In A Browser

- Input: 호스트와 게스트 2명(한 명은 나중에 참가)
- Steps: 게스트가 두 파일을 가져오고 호스트가 재생한다.
- Result: 모두 같은 바이트를 갖고 파형이 보이며, 받은 소리는 저장하지 않은 소리이고 재생에서 울린다.
- Test: [sound-transfer.spec.ts](../../../../e2e/sound-transfer.spec.ts) → "a guest import reaches the host and the other guests, also one that joins later, and plays"

## Edits Leaving And Retry

- Input: 느리게 보내는 게스트
- Steps: 전송 중에 Leave를 누르고 취소한 뒤, 호스트가 트랙 이름을 바꾸고, 피어 연결을 끊는다.
- Result: 창이 묻고, 이름은 2초 안에 전달되며, 다시 연결해 이어 받는다.
- Test: [sound-transfer.spec.ts](../../../../e2e/sound-transfer.spec.ts) → "a transfer keeps edits quick, warns before leaving and resumes after a peer retry"
