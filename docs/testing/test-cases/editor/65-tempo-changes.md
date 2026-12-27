# Tempo Changes Test Cases

[Specification](../../../specs/editor/65-tempo-changes.md) · [Design](../../../design/editor/65-tempo-changes.md)

## Ruler Editing

- Input: 4/4, 120 BPM인 곡
- Steps: 룰러 메뉴로 변화를 더하고, 고치고, 툴바와 키보드를 쓰고, 다른 마커 위로 끌고, 지우고, 되돌린다.
- Result: 각 조작이 한 단계로 돌아온다. 마커의 `Delete`는 선택한 파트를 지우지 않는다.
- Test: [tempo-changes.spec.ts](../../../../e2e/tempo-changes.spec.ts) → "tempo changes are added, edited, moved and removed on the ruler, one undo step each"
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "each edit is one undo step, and dropping on another change replaces it"

## Keyboard Add And Ruler Clicks

- Input: 플레이 헤드가 곡 중간에 있다.
- Steps: `T`를 누르고, 룰러를 `Ctrl` 클릭하고, 노트 에디터를 연다.
- Result: 변화가 더해지고 범위 시작이 정해지며 에디터의 마커는 읽기 전용이다.
- Test: [tempo-changes.spec.ts](../../../../e2e/tempo-changes.spec.ts) → "T adds at the playhead, Ctrl click still sets the range, and the piano roll shows markers read only"

## Many Changes

- Input: 템포 변화 500개가 있는 곡
- Steps: 열고, 합친 마커로 지우고, 되돌리고, 저장한다.
- Result: 마커가 겹치지 않고 지우기는 한 단계이며 저장 파일에 맵이 남는다.
- Test: [tempo-changes.spec.ts](../../../../e2e/tempo-changes.spec.ts) → "a saved project keeps its tempo map and hundreds of changes are merged"
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "markers that are too close are merged with a count and never overlap"
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "removing many changes is one undo step"

## Loaded Map

- Input: 정렬되지 않았거나 tick이 겹치거나 tick 0이 없는 맵
- Steps: 프로젝트를 연다.
- Result: 정렬되고 tick마다 하나이며 tick 0에서 시작한다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "a loaded tempo map is sorted, has one entry per tick and starts at tick 0"

## BPM Field Range

- Input: 29, 401, 120.55, 120,5, 글자
- Steps: BPM 칸에 넣는다.
- Result: 30에서 400 사이의 소수 한 자리가 되고 글자는 무시한다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "the BPM field takes 30 to 400 with one decimal"

## Snapping

- Input: 퀀타이즈 켬과 끔, 여러 줌
- Steps: 마커 위치를 고른다.
- Result: 마디에 맞고, 퀀타이즈가 켜져 있고 박이 넓으면 박에 맞는다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "a marker snaps to bars, or to beats when quantize is on and beats are wide enough"

## Undo Next To Other Edits

- Input: 내 변화를 상대가 다시 고쳤다.
- Steps: 되돌린다.
- Result: 상대의 값과 상대가 더한 변화가 남는다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "a change only applies over the values it was made from"
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "undo leaves a change that someone else edited afterwards, and keeps their other changes"

## One Tempo Song

- Input: 템포가 하나인 곡
- Steps: 툴바에서 BPM을 바꾼다.
- Result: 이전과 같이 동작하고 방에는 `bpm`만 간다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "the toolbar tempo of a song with one tempo behaves as before"
- Test: [sync tests](../../../../scripts/sync-tests/index.ts) → "a later tempo change is sent as the whole tempo map, and the first tempo also as bpm"

## Meter Change

- Input: 4/4에 템포 변화가 있다.
- Steps: 박자를 바꾸고 되돌린다.
- Result: 변화가 같은 마디에 남고 되돌리면 tick이 돌아온다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "changing the meter keeps tempo changes in their bars, and undo restores the ticks"

## Stopped Playhead

- Input: 3마디에 멈춘 플레이 헤드
- Steps: 템포를 바꾼다.
- Result: 3마디에 그대로 있다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "a stopped playhead keeps its bar when the tempo changes"

## Playback Without Loop

- Input: 반복 없이 재생 중
- Steps: 템포를 바꾼다.
- Result: 같은 마디 위치에서 새 템포로 이어진다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "changing the tempo without a loop keeps the bar position"

## Recovery

- Input: 첫 템포는 같고 뒤의 변화만 다르다.
- Steps: 변화를 고친다.
- Result: 복구할 편집으로 센다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "a later tempo change counts as an edit to recover"

## MIDI Round Trip

- Input: 템포 램프 수백 개
- Steps: MIDI로 내보내고 다시 가져온다.
- Result: 모든 항목이 남는다.
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "MIDI export and import keep a tempo ramp of hundreds of entries"

## Room Message

- Input: 방에서 온 맵, 그중 일부는 손상
- Steps: 받는다.
- Result: 정상 맵은 한 번 적용하고 손상된 맵은 무시한다.
- Test: [sync tests](../../../../scripts/sync-tests/index.ts) → "a received tempo map replaces the map once, and damaged ones are ignored"
- Test: [tempo-map-tests.ts](../../../../scripts/unit-tests/tempo-map-tests.ts) → "a received tempo map is refused when any part of it is damaged"

## Room Order

- Input: 게스트가 연달아 맵을 고친다.
- Steps: 호스트가 되돌려 보낸다.
- Result: 모두에게 가고, 게스트는 자신의 더 오래된 메아리를 건너뛴다.
- Test: [sync tests](../../../../scripts/sync-tests/index.ts) → "the host returns a guest tempo map to everyone, and a guest skips its own older echo"

## Joining Guest

- Input: 호스트 곡에 변화가 여러 개
- Steps: 게스트가 들어온다.
- Result: 모든 변화를 받는다.
- Test: [sync tests](../../../../scripts/sync-tests/index.ts) → "a joining guest receives every tempo change"
