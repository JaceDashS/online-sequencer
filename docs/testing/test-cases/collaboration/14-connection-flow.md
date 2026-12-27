# Connection Lifetime

- Input: 즉시 열리는 소켓과 생성이 지연되는 모의 소켓
- Steps: 열림 이벤트를 중복 전달하고, 열리기 전 종료, 시간 초과, 명시적 종료와 일반 연결 끊김을 각각 재현한다.
- Result: 방 복원은 한 번만 실행된다. 이전 콜백은 새 연결에 영향을 주지 않고, 사용자가 종료하면 자동 재연결하지 않는다. 일반적인 연결 끊김 후에는 재시도한다.
- Test: [electron-transport-tests.ts](../../../../scripts/unit-tests/electron-transport-tests.ts) — signaling settles once, rejects early close and pending platform timeout, and ignores disconnected sockets

[Design](../../../design/collaboration/14-connection-flow.md)

### Shared Pending Connect
- Input — 연결 중이거나 연결된 클라이언트
- Steps — `connect`를 다시 부른다.
- Result — 진행 중인 시도의 결과를 함께 받고 새 소켓을 만들지 않는다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a second connect shares the pending attempt and a connected client does nothing

### Half Closed Socket
- Input — 닫히는 중이고 `onclose`를 알리지 않은 소켓
- Steps — `connect`를 부른다.
- Result — 새 시도 전에 이전 소켓을 닫고, 이전 시도는 재연결을 예약하지 않는다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a half closed socket is dropped before the next attempt starts

### Leave And Forget
- Input — 방을 연 연결
- Steps — `disconnect`를 부른다.
- Result — 닫기 전에 `leave`를 보내고 룸 코드·토큰·만료 시각·보관 정보를 지운다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — disconnect sends leave before closing and forgets the room

### Verbose Logs
- Input — `LOG_VERBOSE=true`인 방 등록
- Steps — 방을 두 번 등록하고 퇴장한다.
- Result — 로그에 hostToken이 남지 않는다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — verbose logs never carry the host token

## Failed Join

- Input — 참여를 허용한 방과 시그널링 또는 피어 연결 오류
- Steps — 게스트가 방 참여를 시도하고 각 단계에서 오류를 발생시킨다.
- Result — 연결 자원을 정리하고 방 코드를 해제한다. 로컬 프로젝트 열기가 다시 허용된다.
- Test — [Sync tests](../../../../scripts/sync-tests/index.ts) · [Load rules](../../../specs/app/30-project-save-load-specification.md#collaboration)

## Guest Rejoin

- Input — 별도 Chromium 창의 호스트와 게스트, 최초 한 번만 실패하는 WebRTC 연결 제안
- Steps — 실패 후 같은 화면에서 다시 참여한다. MIDI를 추가하고 퇴장한 뒤 로컬 곡을 열고 다시 참여한다. 호스트가 추가된 트랙의 이름을 바꾸고 재생한 뒤 정지한다.
- Result — 각 재참여 시 게스트는 현재 호스트의 프로젝트를 받고 트랙 이름 변경과 재생 및 정지 상태가 게스트 화면에 반영된다.
- Test — [WebRTC workflow](../../../../e2e/collaboration.spec.ts)

[Specification](../../../specs/collaboration/14-connection-flow.md#guest-rejoin) · [Design](../../../design/collaboration/14-connection-flow.md#guest-rejoin)

## Abandoned Join

### Room Closed While Gathering
- Input — ICE 후보 수집에서 멈춘 참가
- Steps — 관리자의 `room-closed`를 전달하고 시간을 진행한다.
- Result — 종료 안내 하나만 있고 offer와 방 코드가 남지 않는다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a room closed by an administrator while the offer is gathering leaves only that notice

### New Join Right After
- Input — 같은 상태의 참가
- Steps — 퇴장한 뒤 바로 다른 방에 참가한다.
- Result — 이전 참가는 조용히 끝나고 새 연결은 유지되며 offer는 하나다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — an abandoned join does not touch the join started right after it

### Left During Room Lookup
- Input — 방 조회를 기다리는 참가
- Steps — 연결을 끊는다.
- Result — `join`을 보내지 않고 방 코드가 남지 않는다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a join abandoned while the room is looked up sends nothing

[Specification](../../../specs/collaboration/14-connection-flow.md#abandoned-join) · [Design](../../../design/collaboration/14-connection-flow.md#abandoned-join)

## Peer Reconnection

- Input — 전송 대기 중인 편집과 기존 데이터 채널
- Steps — 같은 방에서 피어 연결을 재설정하고 이전 채널과 새 채널에 각각 메시지를 전달한 뒤 퇴장한다.
- Result — 재연결 중인 게스트의 대기열은 유지된다. 새 채널의 메시지만 한 번 처리하며 퇴장 시 대기열을 비운다.
- Test — [Sync tests](../../../../scripts/sync-tests/index.ts) · [Design](../../../design/collaboration/14-connection-flow.md#guest-rejoin)

## Guest Connection Replacement

- Input — 연결된 게스트와 같은 ID의 새 offer
- Steps — 새 offer를 처리한 뒤 이전 연결에서 `failed`를 발생시킨다.
- Result — 이전 연결만 닫히고 새 연결과 게스트 항목은 남는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a replaced guest connection cannot remove the reconnected one

[Specification](../../../specs/collaboration/14-connection-flow.md#guest-connection-replacement) · [Design](../../../design/collaboration/14-connection-flow.md#guest-connection-replacement)

## Signaling Message Failures

- Input — 잘못된 SDP의 offer, 이전 시도의 answer
- Steps — offer를 처리하고, 연결을 다시 만든 뒤 이전 answer를 전달한다.
- Result — 처리되지 않은 거절과 남은 연결이 없고, 새 연결은 자기 answer만 적용한다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a failed guest offer leaves no peer behind · an answer for an abandoned offer is not applied to the next connection · an answer from an older peer without an attempt tag is still accepted · a rejected signaling handler does not leak an unhandled rejection

[Specification](../../../specs/collaboration/14-connection-flow.md#signaling-message-failures) · [Design](../../../design/collaboration/14-connection-flow.md#signaling-message-failures)

## Peer Reconnect Attempts

- Input — 끊긴 P2P 연결과 끊긴 WebSocket, 응답 없는 offer
- Steps — 재연결 타이머를 진행한다.
- Result — WebSocket이 돌아오면 다음 시도가 offer를 보내고, 응답이 없으면 최초 포함 네 번 뒤 멈춘다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — P2P reconnect keeps its three attempts while signaling is down · an unanswered offer is retried at most three times · disconnect during a reconnect attempt schedules nothing more

[Specification](../../../specs/collaboration/14-connection-flow.md#peer-reconnect-attempts) · [Design](../../../design/collaboration/14-connection-flow.md#peer-reconnect-attempts)

## Room Registration Errors

- Input — `register`·`join`에 `error`로 답하거나 답하지 않는 서버
- Steps — 방을 등록하거나 참가한다.
- Result — 서버 문구로 바로 실패하고 남은 수신 함수가 없다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — register and join surface server errors instead of timing out

### Failed Register
- Input — `register`에 `error`로 답하는 서버
- Steps — 첫 등록이 실패한 뒤, 성공한 방에서 다시 실패한다.
- Result — 처음에는 룸 코드가 없고, 이미 연 방의 코드는 남는다. 토큰과 만료 시각은 `register` 전송 전에 보관한다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a failed register keeps a room code only when a room was already open

### Creation Timeout
- Input — 응답하지 않는 방 생성 요청
- Steps — 10초를 진행한다.
- Result — 요청을 중단하고 서버가 응답하지 않는다는 오류를 낸다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a room creation without an answer is aborted after ten seconds

[Specification](../../../specs/collaboration/14-connection-flow.md#room-registration-errors) · [Design](../../../design/collaboration/14-connection-flow.md#room-registration-errors)

## Late Room Deletion

- Input — 응답이 지연되는 `DELETE` 요청
- Steps — 호스팅을 끝내고 새 방을 만든 뒤 이전 삭제 응답을 전달한다.
- Result — 새 룸 코드와 hostToken이 남는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a late room deletion does not clear the next hosting session

### Another Room
- Input — 룸 `1234`를 연 호스트
- Steps — 다른 룸 코드를 삭제한다.
- Result — 현재 룸 코드와 토큰이 남는다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — deleting another room leaves the current session alone

[Specification](../../../specs/collaboration/14-connection-flow.md#late-room-deletion) · [Design](../../../design/collaboration/14-connection-flow.md#late-room-deletion)

## Snapshot Failure

- Input — `tracks`가 배열이 아닌 `initial-state`
- Steps — 같은 잘못된 응답을 여섯 번 전달한다.
- Result — 게스트는 계속 차단되고 요청은 최초 포함 네 번만 보낸다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a guest stays blocked after a broken snapshot and gives up after three retries

[Specification](../../../specs/collaboration/14-connection-flow.md#snapshot-failure) · [Design](../../../design/collaboration/14-connection-flow.md#snapshot-failure)

## Host Room Restore

- Input — 서버 재시작 뒤 `Room not found` 또는 다른 룸 코드
- Steps — 호스트의 방 복원을 실행한다.
- Result — 동기화·피어·시그널링이 함께 정리되고 화면이 바뀌거나, 새 룸 코드가 전달된다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a host whose room cannot be restored ends the whole session and tells the UI · a host restored into a new room reports the new code

### Refused With Guests
- Input — 게스트가 연결된 호스트, 429 또는 409로 거절되는 복원
- Steps — 복원을 두 번 실행하고 조인 허용과 강퇴를 시도한다.
- Result — 세션과 동기화가 유지되고 알림은 한 번이다. 조인 허용은 실패하고 강퇴는 P2P 연결만 끊는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a refused restore keeps the session of connected guests and warns once · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps connected guests when the lost room cannot be recreated

### Refused Without Guests
- Input — 게스트가 없는 호스트, 429 또는 409로 거절되는 복원
- Steps — 복원을 실행한다.
- Result — 세션이 끝나고 서버가 알려 준 이유가 표시된다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a refused restore without guests ends the session with the server reason

### Temporary Failure
- Input — 네트워크 오류, 503, 시간 초과
- Steps — 복원을 실행한다.
- Result — 게스트 유무와 관계없이 세션과 룸 코드가 유지된다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — network errors, server errors and timeouts keep the session as before

### Later Restore Succeeds
- Input — 룸 코드를 쓸 수 없는 호스트
- Steps — 다음 재연결의 복원이 같은 코드 또는 새 코드로 성공한다.
- Result — 코드를 다시 쓸 수 있고, 새 코드면 화면에 전달된다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a later successful restore brings back or replaces the room code

### Stop Hosting Without Room
- Input — 룸 코드를 쓸 수 없고 게스트가 연결된 호스트
- Steps — Stop Hosting을 누른다.
- Result — 게스트에게 "The host has ended the session"이 표시되고 서버 삭제 요청은 보내지 않는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — stopping a host with an unusable room tells guests over P2P and skips the server deletion · a guest ends the session when the host says it is over · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps connected guests when the lost room cannot be recreated

[Specification](../../../specs/collaboration/14-connection-flow.md#host-room-restore) · [Design](../../../design/collaboration/14-connection-flow.md#host-room-restore)

## Guest Signaling Restore

- Input — 조인이 닫힌 방 또는 사라진 방
- Steps — 게스트의 방 복원을 실행한다.
- Result — 룸 코드와 P2P 자원이 유지되고 오류 로그가 없다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a guest that cannot rejoin signaling keeps its P2P session

[Specification](../../../specs/collaboration/14-connection-flow.md#guest-signaling-restore) · [Design](../../../design/collaboration/14-connection-flow.md#guest-signaling-restore)

## Desktop Socket Ownership

- Input — 열렸거나 연결 중인 소켓
- Steps — 렌더러 새로고침 또는 파괴 이벤트를 발생시킨다.
- Result — 서버 연결이 닫히고 파괴된 렌더러에 메시지를 보내지 않는다.
- Test: [electron-tests.ts](../../../../scripts/sync-tests/electron-tests.ts) — sockets of a reloaded renderer are closed, including ones still connecting · a destroyed renderer closes its sockets and receives no more events

[Specification](../../../specs/collaboration/14-connection-flow.md#desktop-socket-ownership) · [Design](../../../design/collaboration/14-connection-flow.md#desktop-socket-ownership)

## Desktop Socket Events

- Input — 등록 전에 도착한 메시지·종료, 거절되는 전송
- Steps — 연결한 뒤 수신 함수를 지정하고 메시지를 보낸다.
- Result — 메시지가 순서대로 전달되고 종료·전송 실패가 상태와 오류로 나타난다.
- Test: [electron-tests.ts](../../../../scripts/sync-tests/electron-tests.ts) — events that arrive before listeners are delivered, and a failed send is reported · a socket that closes before the listeners are set is not reported as open

[Specification](../../../specs/collaboration/14-connection-flow.md#desktop-socket-events) · [Design](../../../design/collaboration/14-connection-flow.md#desktop-socket-events)

## Shared Broadcast Frames

- Input — 분할이 필요한 메시지와 게스트 세 명
- Steps — `broadcastToAll`을 호출한다.
- Result — 세 채널이 같은 프레임을 받고 원본 메시지가 복원된다.
- Test: [index.ts](../../../../scripts/sync-tests/index.ts) — WebRTCManager: a broadcast is encoded once and shared by every guest

[Design](../../../design/collaboration/14-connection-flow.md#shared-broadcast-frames)

## Recovered Participant

- Input — P2P로 연결된 게스트 한 명
- Steps — 호스트 연결에 `disconnected` 뒤 `connected`를 발생시킨다.
- Result — 참가자 수가 2로 유지된다.
- Test: [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps the toolbars consistent after a link drop and after the host ends the room

[Specification](../../../specs/collaboration/14-connection-flow.md#recovered-participant) · [Design](../../../design/collaboration/14-connection-flow.md#recovered-participant)

## Host Ends Room

- Input — 참가 중인 게스트
- Steps — 호스트가 Stop Hosting을 누른 뒤 게스트가 로컬 JSON을 연다.
- Result — 종료 안내가 표시되고 파일이 열린다.
- Test: [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps the toolbars consistent after a link drop and after the host ends the room

[Specification](../../../specs/collaboration/14-connection-flow.md#host-ends-room) · [Design](../../../design/collaboration/14-connection-flow.md#host-ends-room)

## Host Link Recovery

### Retry Succeeds
- Input — 연결된 게스트의 호스트 연결
- Steps — 연결을 `failed`로 만들고 첫 재시도가 성공하게 한다.
- Result — 세션이 유지되고 새 기준을 요청하며 이후 호스트 편집이 보인다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a successful retry keeps the session and asks for a new baseline · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps a guest session through a peer retry and ends it when retries are used up

### Short Disconnect
- Input — 3초 뒤 회복하는 `disconnected`
- Steps — 끊김과 회복을 차례로 발생시킨다.
- Result — 새 offer와 세션 종료가 없다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a short disconnect that recovers by itself keeps the connection

### Retries Used Up
- Input — 모든 재시도가 실패하는 게스트
- Steps — 세 번의 재시도를 진행한 뒤 로컬 파일을 열고 다시 참가한다.
- Result — "Host disconnected"가 한 번 표시되고 파일 열기와 참가가 가능하다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — used up retries end the session once · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps a guest session through a peer retry and ends it when retries are used up

### Leave During Retry
- Input — 재시도를 기다리는 게스트
- Steps — Leave를 누르고 시간을 진행한다.
- Result — 추가 offer와 세션 상태 변화가 없다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — leaving during a retry cancels every timer · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps a guest session through a peer retry and ends it when retries are used up

### Queued Edit and Kicked Guest
- Input — 재연결 중 쌓인 큰 편집, 강퇴한 참가자의 새 offer
- Steps — 새 채널을 열고, 호스트에 offer를 전달한다.
- Result — 편집은 분할 전송되고 offer에는 답하지 않는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a queued large edit survives a peer reconnect · a kicked guest cannot reconnect with a new offer

[Specification](../../../specs/collaboration/14-connection-flow.md#host-link-recovery) · [Design](../../../design/collaboration/14-connection-flow.md#host-link-recovery)

## Administrator Room Closure

- Input — 게스트 한 명이 있는 방과 `reason`이 `admin`인 `room-closed`
- Steps — 서버가 방의 모든 연결에 신호를 보낸다.
- Result — 호스트와 게스트의 세션이 끝나고 "An administrator closed the room."이 표시된다. 곡은 남고 `leave`와 `DELETE`를 보내지 않으며 호스트 토큰을 지운다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — an administrator closing the room ends the session without leaving or deleting · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — tells both sides that an administrator closed the room

### Without Reason
- Input — `reason` 없는 `room-closed`
- Steps — 신호를 처리한다.
- Result — 기존 화면 처리를 따른다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a room-closed without a reason is left to the screen

### Token Cleared Before Listeners
- Input — `room-closed` 또는 `room-session-expired`
- Steps — 수신 함수에서 상태를 읽고 조인 허용을 부른다.
- Result — 토큰과 만료 시각이 이미 지워져 있고, 관리자 삭제면 룸 코드도 없다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a closed or expired room loses its token before the listeners run

[Specification](../../../specs/collaboration/14-connection-flow.md#administrator-room-closure) · [Design](../../../design/collaboration/14-connection-flow.md#administrator-room-closure)

## Signaling Silence

- Input — `heartbeatSeconds:30`을 알리고 `onclose` 없이 조용해진 연결
- Steps — 75초를 넘긴다. 이어 이전 연결의 늦은 이벤트를 전달한다.
- Result — 새 연결을 만들고 늦은 이벤트는 영향이 없다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — more than two and a half silent intervals lose the connection without waiting for onclose · any message counts as life

### Old Server
- Input — `heartbeatSeconds`가 없거나 0인 `connected`
- Steps — 10분 동안 메시지를 보내지 않는다.
- Result — 연결을 유지한다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a server without heartbeats is not watched

### Late Check
- Input — 잠자기에서 깨어나 늦게 실행된 검사
- Steps — 대기 시간 안에 메시지가 오는 경우와 오지 않는 경우를 재현한다.
- Result — 메시지가 오면 유지하고 오지 않으면 다시 연결한다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a check that ran late waits for queued messages before deciding

### Disconnect Clears Timers
- Input — 감시 중인 연결
- Steps — `disconnect` 뒤 `online` 이벤트를 보내고 시간을 진행한다.
- Result — 새 연결 시도가 없다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — disconnect leaves no timer and no online listener behind

### Watch Starts Once
- Input — `heartbeatSeconds`를 두 번 알리고 해석할 수 없는 메시지를 보내는 서버
- Steps — 시간을 진행한다.
- Result — 처음 간격을 유지하고, 해석할 수 없는 메시지도 살아 있음으로 본다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — the silence watch starts once per socket and any payload counts as life

[Specification](../../../specs/collaboration/14-connection-flow.md#signaling-silence) · [Design](../../../design/collaboration/14-connection-flow.md#signaling-silence)

## Signaling Reconnect

- Input — 방을 연 호스트와 10분 동안 멈춘 서버
- Steps — 연결을 끊고 서버를 되살린다.
- Result — 간격은 30초를 넘지 않고 오류 로그는 다섯 줄 이하이며 방을 재등록한다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — an open room keeps reconnecting with a capped delay and quiet logs

### No Room
- Input — 방이 없는 연결과 멈춘 서버
- Steps — 연결을 끊는다.
- Result — 다섯 번 뒤 멈춘다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — without a room reconnecting stops after five attempts

### Online Event
- Input — 다음 시도를 기다리는 호스트
- Steps — `online` 이벤트를 보낸다.
- Result — 바로 연결한다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — the online event tries at once

### Temporary Registration Failure
- Input — 소켓은 열리지만 방 등록이 503인 서버
- Steps — 시간을 진행한 뒤 서버를 복구한다.
- Result — 간격을 늘리며 재시도해 같은 방을 되찾는다. 그동안 방 패널에 안내가 보인다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a re-registration that fails for a while is retried until it succeeds · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — tells both sides that an administrator closed the room

### Refused Registration
- Input — 409 또는 429로 거절하는 서버와 게스트 없는 호스트
- Steps — 재연결 후 10분을 진행한다.
- Result — 복원 요청은 한 번이며 반복하지 않는다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — a refused re-registration does not loop

### Restore Order
- Input — 끝나지 않은 방 복원 중의 연결 종료
- Steps — 다시 연결한 뒤 복원을 차례로 끝낸다.
- Result — 복원은 겹치지 않고, 끝나기 전에는 간격이 계속 늘며 away 상태가 유지된다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — restores never overlap and the backoff resets only after the room is restored

### Away State Order
- Input — 방을 연 연결의 종료
- Steps — away 수신 함수에서 상태를 읽는다.
- Result — 연결 해제와 소켓 닫기가 끝난 뒤에 알린다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — away listeners see a connection that is already torn down

### Online During Attempt
- Input — 응답을 기다리는 재연결 시도
- Steps — `online` 이벤트를 보내고 시도를 시간 초과시킨다.
- Result — 다음 시도는 1초 뒤에 한다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — the online event restarts the backoff while an attempt is still running

### Quiet Logs
- Input — 다섯 번 넘게 실패한 방 복원
- Steps — 시간을 진행하고 서버 `error`를 전달한다.
- Result — 복원·방 생성·서버 오류를 `console.error`로 남기지 않는다.
- Test: [signaling-lifetime-tests.ts](../../../../scripts/sync-tests/signaling-lifetime-tests.ts) — restore, room creation and server errors stop being logged after five attempts

[Specification](../../../specs/collaboration/14-connection-flow.md#signaling-reconnect) · [Design](../../../design/collaboration/14-connection-flow.md#signaling-reconnect)
