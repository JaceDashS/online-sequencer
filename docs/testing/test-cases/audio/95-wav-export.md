# WAV Export

[Specification](../../../specs/audio/95-wav-export.md) · [Design](../../../design/audio/95-wav-export.md)

## Clip Time And Gain

- Input: 1초에 놓은 음량 0.5의 사인 조각, 트랙 볼륨 0.8
- Steps: 전체 곡을 48 kHz 24 bit로 내보낸다.
- Result: 1초 전은 무음이고 이후 샘플이 기준값과 2 LSB 안에서 같다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "a sine clip is written at its time and gain"

## Mute Solo And Pan

- Input: 음량이 다른 조각 두 트랙
- Steps: 한 트랙을 뮤트, 솔로, 왼쪽 팬으로 바꿔 내보낸다.
- Result: 들려야 하는 트랙과 채널만 기대 크기로 담긴다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "mute, solo and pan are applied"

## Range In The Middle

- Input: 조각과 누르고 있는 음의 중간에서 시작하는 2마디 범위
- Steps: 범위를 내보낸다.
- Result: 길이가 범위와 같고 처음부터 둘 다 울리며 처음과 끝에 계단이 없다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "a range starts with what sounds there and ends without a step"

## Tempo Change

- Input: 중간에서 120 BPM이 60 BPM으로 바뀌는 곡의 뒤쪽 조각
- Steps: 내보낸다.
- Result: 템포맵이 정한 시각에 조각이 시작한다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "a tempo change moves what follows it"

## Tail Length

- Input: 1초 조각에 이펙트 없음, 딜레이 피드백 50%, 100%
- Steps: 각각 내보낸다.
- Result: 1초, -80 dBFS까지의 메아리, 30초 꼬리에서 줄여 자르고 알림.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "the tail follows the effects and is limited", [wav-export-tests.ts](../../../../scripts/unit-tests/wav-export-tests.ts) → "effect tails follow delay time and feedback"

## Formats Peak And Dither

- Input: 풀 스케일을 넘는 조각과 작은 곡
- Steps: 24 bit 48 kHz와 16 bit 44.1 kHz로 내보낸다.
- Result: 머리말과 크기가 맞고, 넘은 dB를 알리며, 16 bit 무음 구간은 ±1 LSB의 디더다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "16 and 24 bit files, the peak report and dither", [wav-export-tests.ts](../../../../scripts/unit-tests/wav-export-tests.ts) → "16 and 24 bit headers describe the data that follows", "16 bit dither keeps a level below one step and is repeatable"

## Block Seams

- Input: 피아노, 드럼, 신디사이저, 44.1kHz 조각, 페달, 벤드, EQ, 딜레이, 리버브를 가진 곡
- Steps: 작은 블록과 한 번의 렌더링을 비교한다.
- Result: 길이가 같고 차이가 2 LSB보다 작다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "a file rendered in blocks equals one render", [wav-export-tests.ts](../../../../scripts/unit-tests/wav-export-tests.ts) → "blocks start early enough for effects and for notes that are still sounding", "a tail that never fades out is rendered in one piece"

## Same As Playback

- Input: 위와 같은 곡
- Steps: 재생 컨트롤러가 `OfflineAudioContext`에 예약한 결과와 파일을 비교한다.
- Result: 잔향의 몇 ms를 빼고 같다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "the file matches what the playback engine schedules"

## Cancel And Errors

- Input: 긴 곡, 이 컴퓨터에 없는 소리, 빈 곡
- Steps: 취소하거나 내보낸다.
- Result: 취소는 파일 없이 끝나고, 없는 소리의 이름과 빈 곡을 알린다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "cancel stops the export and failures name their reason"

## Dialog With Keyboard

- Input: 범위 없는 곡
- Steps: 창을 열어 Escape로 닫고, 다시 열어 이름을 쓰고 Enter를 누른다.
- Result: 기본값은 48 kHz 24 bit이고 범위 선택이 없으며 `이름.wav`를 받는다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "the keyboard exports the whole song with the default format"

## Dialog Choices

- Input: 범위가 있는 곡
- Steps: 범위, 44.1 kHz, 16 bit를 고른다.
- Result: 고른 길이와 형식의 파일을 받는다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "a range, the sample rate and the bit depth are chosen in the dialog"

## While Exporting

- Input: 15분짜리 음
- Steps: 내보내는 동안 재생하고 메뉴를 연 뒤 Cancel을 누른다.
- Result: 재생이 되고 `Export WAV`는 꺼져 있으며 파일을 받지 않는다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "playback works during an export, a second one cannot start and Cancel stops it"

## Sample That Does Not Load

- Input: 샘플 요청이 실패하는 피아노 곡
- Steps: 내보낸다.
- Result: 읽지 못한 샘플 이름을 알리고 파일을 받지 않는다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "a sample that does not load is named and no file is written"

## Light Theme Dialog

- Input: 라이트 테마
- Steps: 창을 연다.
- Result: 글자 대비가 4.5 이상이다.
- Test: [light-theme.spec.ts](../../../../e2e/light-theme.spec.ts) → "keeps the Export WAV dialog readable in the light theme"

## Edits During Export

- Input: 내보내는 중인 긴 곡
- Steps: 음을 지우거나 곡을 새로 연다.
- Result: 파일은 시작할 때의 곡이다.
