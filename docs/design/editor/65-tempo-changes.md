# Tempo Changes Design

- Input: `project.timing.tempoMap`(`tick`, `mpqn`), 줌, 퀀타이즈, 플레이 헤드, 사용자 조작
- Output: 룰러 마커, 새 템포맵, `bpm` 프로젝트 이벤트, 실행 취소 항목, 협업 메시지
- Code: [tempoMap.ts](../../../src/domain/timing/tempoMap.ts), [TempoMarkers.tsx](../../../src/components/EventDisplay/TempoMarkers.tsx), [TempoPopup.tsx](../../../src/components/EventDisplay/TempoPopup.tsx), [tempoMarkerLayout.ts](../../../src/components/EventDisplay/tempoMarkerLayout.ts), [MeasureRuler.tsx](../../../src/components/EventDisplay/MeasureRuler.tsx), [userEdits.ts](../../../src/store/actions/userEdits.ts), [projectActions.ts](../../../src/store/projectActions.ts), [usePlayheadTempo.ts](../../../src/hooks/usePlayheadTempo.ts), [BpmControl.tsx](../../../src/components/Toolbar/BpmControl.tsx), [keepPlayheadPosition.ts](../../../src/core/audio/keepPlayheadPosition.ts), [PlaybackController.ts](../../../src/core/audio/PlaybackController.ts), [SyncManager.ts](../../../src/core/sync/SyncManager.ts)
- Spec: [Tempo Changes](../../specs/editor/65-tempo-changes.md)
- Architecture: [Data Flow](../../architecture/20-data-flow.md), [Playback Architecture](../playback/15-playback-architecture.md)
- Scenarios: [Tempo Changes](../../testing/test-cases/editor/65-tempo-changes.md)

```mermaid
flowchart LR
    U[Ruler or toolbar] --> E[userEdits]
    E --> S[setTempoMap]
    R[Remote tempo-map] --> S
    S --> V[bpm event]
    V --> M[Markers and BPM field]
    V --> P[Playback keeps position]
    V --> N[Sync sends the whole map]
```

템포맵은 `setTempoMap`이 배열을 통째로 바꾸고 `bpm` 이벤트 하나를 발행한다. 템포가 하나뿐이던 곡이 그대로 하나이면 이벤트에 `map`이 없어 이전과 같은 메시지만 나간다.

## Undo Steps

`userEdits`는 `{ tick, from, to }` 목록으로 항목을 만든다(`null`은 변화 없음). 되돌릴 때 현재 값이 자신이 만든 값과 같을 때만 적용하므로 다른 사람의 변화는 남는다. 같은 tick의 값 수정은 다른 제스처처럼 합치고, 끌기는 놓을 때 한 번만 쓴다.

## Markers

`layoutTempoMarkers`는 글자 수로 정한 폭이 겹치면 하나로 합친다. 마커 수는 타임라인 폭과 줌에 묶이므로 가까운 항목이 수천 개여도 DOM이 그만큼 늘지 않는다. 룰러 위의 키와 메뉴는 `data-own-keyboard`와 전파 중단으로 전역 단축키와 섞이지 않는다. 화면 밖 마커에 초점이 가면 브라우저가 감춰진 패널을 옆으로 민 것을 되돌리고 타임라인 스크롤바를 옮긴다.

## Playback Position

재생 중에는 `PlaybackController`가 타이밍 변경을 이전 마디 위치에서 새 초로 옮긴다. `LoopConfig.tempoKey`가 달라지면 반복이 꺼져 있어도 같다. 멈춘 상태에서는 `keepPlayheadPosition`이 `TransportControls`에서 같은 일을 한다. 이 이동은 방에 seek를 보내지 않는다.

## Loading And Meter

`setProject`는 검사 뒤에 `normalizeTempoMap`을 적용한다. `applyTimeSignatureChange`는 템포 변화의 tick을 노트와 같은 마디 위치로 옮기고 반올림으로 겹치면 한 tick씩 민다.

## Known Limits

- 딜레이 이펙트의 박 길이는 첫 템포를 쓴다.
- 방의 템포맵은 통째로 뒤의 것이 이긴다. 거의 동시에 서로 다른 변화를 고치면 한쪽이 사라질 수 있다.

## Scenario

- Input: 120 BPM 곡의 2마디와 3마디에 변화가 있다.
- Steps: 3마디 마커를 2마디 마커 위로 끈다.
- Result: 2마디 항목이 끈 템포가 되고 3마디 항목은 없어진다. 한 번 되돌리면 둘 다 돌아온다.
