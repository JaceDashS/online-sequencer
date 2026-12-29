# Part Cloning

단일 및 다중 복제에서 음표의 채널과 릴리스 벨로시티를 포함한 모든 속성을 유지해야 한다. 실행 취소와 다시 실행으로 복사본을 복원해도 원본과 독립적으로 편집할 수 있어야 한다.

- Input: 채널 9, 릴리스 벨로시티 37인 음표가 있는 파트
- Steps: 파트를 복제하고 실행 취소 후 다시 실행한다.
- Result: 복사본의 채널은 9, 릴리스 벨로시티는 37이다.

[Design](../../design/editor/10-eventdisplay.md) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md)

## Part History

트랙을 삭제한 뒤 실행 취소나 다시 실행을 해도 해당 트랙의 파트가 고아 상태로 복원되지 않아야 한다. 여러 파트를 함께 편집한 경우 일부만 적용할 수 없으며 다음 유효한 기록을 처리한다.

- Input — 트랙 1의 파트 이동 후 트랙 2의 파트를 지우고 트랙 2를 삭제한다.
- Steps — 한 번 실행 취소한다.
- Result — 트랙 1의 이동만 취소된다. 저장한 프로젝트를 다시 열 수 있다.

[Design](../../design/editor/10-eventdisplay.md#part-history) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#part-history)

## Group Drag

여러 파트를 이동하거나 복제할 때 선택한 파트 전체가 0틱 이후에 있어야 한다. 스냅을 켜도 파트 사이의 간격이 유지되어야 한다.

- Input — 120틱과 960틱에서 시작하는 두 파트
- Steps — 뒤쪽 파트를 잡고 왼쪽으로 480틱 이동한다.
- Result — 두 시작 위치는 0틱과 840틱이다.

[Design](../../design/editor/10-eventdisplay.md#group-drag) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#group-drag)

## Modifier Chords

한 글자 단축키(Q, N, F, M, S, L, 1, 3, 4, V)는 Ctrl, Meta, Alt가 눌리지 않았을 때만 동작한다. 조합키는 저장, 찾기 같은 브라우저와 앱의 다른 단축키에 남긴다.

- Input: 트랙이 선택된 상태
- Steps: Ctrl+S를 눌러 저장한다.
- Result: 저장 창만 열리고 트랙의 솔로 상태는 바뀌지 않는다.

[Test cases](../../testing/test-cases/editor/10-eventdisplay.md#modifier-chords)

## Time Signature Change

박자를 바꾸면 모든 파트의 위치와 길이, 노트, 페달 값이 같은 마디 위치를 유지하며 새 tick으로 옮겨진다. 파트 길이를 한 마디로 늘리지 않는다. 늘리면 한 마디보다 짧은 인접 파트가 겹치기 때문이다. 파트 실행 취소 한 번으로 이전 값이 그대로 돌아오고 다시 실행하면 같은 결과가 나온다. 협업 상대의 파트도 같아진다.

- Input: 4/4 프로젝트의 1920틱에서 시작하는 960틱 파트
- Steps: 박자를 3/4로 바꾼 뒤 실행 취소한다.
- Result: 파트는 1440틱의 720틱 길이가 되고, 실행 취소하면 1920틱의 960틱 길이가 된다.

[Design](../../design/editor/10-eventdisplay.md#time-signature-change) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md#time-signature-change)

## Split Edges and Held Pedal

분할 위치가 tick으로 반올림되어 파트 시작이나 끝이 되면 분할하지 않는다. 분할 지점에서 눌려 있는 서스테인 페달은 채널마다 원래 값으로 뒤 파트에 이어지고 앞 파트에서는 해제된다.

- Input: 채널 0의 페달 값이 80, 채널 1의 값이 100인 채 눌려 있는 파트
- Steps: 파트 중간에서 분할한다.
- Result: 뒤 파트 0틱에 80과 100이 각 채널로 들어간다.

[Design](../../design/editor/10-eventdisplay.md#split-edges-and-held-pedal) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md#split-edges-and-held-pedal)

## Arrangement Grid

룰러의 마디 번호, 박 눈금, 로케이터, 파트의 스냅과 분할 위치는 템포 변화를 따라 음표 재생 시각과 일치해야 한다. 타임라인은 마지막 파트 끝 뒤에 16마디의 여유를 두고, 곡이 짧아도 첫 템포 기준 150마디보다 좁아지지 않는다.

- Input — 3840틱에서 120 BPM이 60 BPM으로 바뀌고 7680틱에서 시작하는 파트
- Steps — 프로젝트를 연다.
- Result — 파트의 왼쪽 끝과 5마디 눈금이 같은 위치에 있다.

[Design](../../design/editor/10-eventdisplay.md#arrangement-grid) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#arrangement-grid)

## Stale Selection

실행 취소나 협업 편집으로 선택한 트랙이나 파트가 사라지면 그 선택은 해제되어야 한다.

- Input — 선택한 파트가 속한 트랙
- Steps — 다른 참여자가 트랙을 삭제한다.
- Result — Inspector는 선택 없음 상태가 되고 Duplicate는 비활성화된다.

[Design](../../design/editor/10-eventdisplay.md#stale-selection) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#stale-selection)

## Auto Scroll

오토스크롤은 꺼짐, Page, Centered 중 하나다. 방식은 새로 열면 Page이며 마지막으로 쓴 방식을 켜짐 상태와 같이 메모리에만 둔다.

- Page: 재생 헤드가 화면을 벗어나면 화면을 옮긴다.
- Centered: 재생과 녹음 중에는 재생 헤드가 타임라인 가운데에 있고 트랙과 룰러가 움직인다. 첫 반 화면과 스크롤 끝에서는 빈 공간을 만들지 않고 재생 헤드가 움직인다. 반복 재생의 되돌아감, 재생 중 위치 이동, 줌, 템포 변화, 창 크기 변경, 곡 중간에서 시작한 재생 뒤에도 가운데를 지키며 손으로 스크롤하면 되돌린다. 타임라인이나 룰러를 누르고 있는 동안(파트와 오디오 조각의 이동, 길이 조절, 복제, 긋기, 선택 상자, 재생 헤드, 범위, 템포 표시 끌기)에는 화면을 옮기지 않으며, 놓거나 취소하면 다음 프레임부터 다시 따라간다. 녹음의 예비 박 동안에는 아직 녹음 전이므로 옮기지 않고, 녹음이 시작되면 가운데로 온다.
- 멈춰 있으면 화면을 움직이지 않는다. 자유롭게 스크롤할 수 있고 위치를 옮겨도 가운데로 맞추지 않는다. 재생을 시작하면 가운데로 온다.

`F` 키와 툴바 버튼은 같은 규칙을 따른다. 다른 조작 없이 이어 누른 횟수가 규칙을 정하며 시간은 상관없다. 홀수 번째는 켜고 끄며(마지막 방식으로 켠다), 짝수 번째는 방식을 바꾸고 켠 채로 둔다. 다른 키, 포인터 누름, 휠은 이어 누름을 끝낸다. 포인터 이동, 반복 입력, 보조 키만 누른 것, 재생, 다른 참여자의 편집, 시간 경과는 끝내지 않는다. 입력 칸, 조합 키, 대화상자에서는 `F`가 듣지 않는다.

버튼은 세 상태가 색 없이도 구별되고, 제목과 접근성 이름이 현재 방식과 `F`를 다시 누르면 방식이 바뀐다는 것을 알리며, `aria-pressed`로 켜짐을 나타낸다.

- Input: 꺼짐, 마지막 방식 Page
- Steps: `F`를 세 번 이어 누른다.
- Result: Page, Centered, 꺼짐 순서가 된다.

[Design](../../design/editor/10-eventdisplay.md#auto-scroll) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md#auto-scroll)
