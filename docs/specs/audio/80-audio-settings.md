# Settings

모든 사용자가 쓰는 설정 창과, 곡과 컴퓨터에 나누어 저장하는 설정 값을 다룬다.

- [Design](../../design/audio/80-audio-settings.md)
- [Test Cases](../../testing/test-cases/audio/80-audio-settings.md)

## Window

- 툴바 오른쪽 위의 톱니바퀴 버튼(테마 버튼 옆, 이름 `Settings`)을 한 번 누르거나 File 메뉴와 MIDI 메뉴의 **Settings**로 연다. 로그인이나 관리자 권한이 필요 없다.
- 톱니바퀴 버튼으로 연 창을 닫으면 그 버튼으로 포커스가 돌아온다. 창에서 Feedback을 연 뒤 의견 창을 닫아도 같다. 키보드로 옮겨 온 버튼에서는 Enter와 Space가 창을 열고, 마우스로 연 뒤 돌아온 포커스에서는 Space가 그대로 재생을 토글한다.
- 기존 대화상자와 같은 모양이며 두 테마를 따른다. Tab은 창 안을 돌고 Escape와 닫기 버튼으로 닫는다. 열려 있는 동안 화면 뒤의 단축키는 듣지 않는다.
- 항목은 Buffer size, Output device, Input device, MIDI input, Recording offset correction이고, 아래에 [Advanced](#advanced)와 [Administrator](#administrator)가 있다. 맨 아래에는 [Footer](#footer)가 있다.

## Footer

- 본문을 스크롤해도 창 아래에 항상 보인다. Advanced를 열어도 같다.
- 버전, **About Developer**(메인 사이트의 소개 페이지를 새 탭으로), **Feedback**이 있다. 링크와 버튼은 창의 Tab 순서에 든다.
- **Feedback**은 설정 창을 닫고 [의견 창](../app/98-feedback-dialogs.md)을 연다. 두 창은 함께 열리지 않는다. 의견 창을 닫으면 설정 창을 열기 전의 자리로 포커스가 돌아가고 편집 단축키가 다시 듣는다.

## Buffer Size

- 64부터 2048까지의 2의 거듭제곱 중에서 고른다. 기본값은 2048이다. 빠른 반응보다 끊기지 않는 소리를 우선한다.
- 브라우저가 보고한 지연(ms)과, 작을수록 빨리 반응하고 클수록 소리 끊김을 줄인다는 한 문장을 보여 준다.
- 컨텍스트를 새로 만들어 적용한다. 재생 중에 바꾸면 다음에 멈출 때 적용하고 창에 그렇게 알린다.
- 곡(project JSON의 `settings.audioBufferSize`)에 저장하고 곡을 열면 적용한다. 필드가 없거나 잘못되면 기본값이며, 새 곡과 옛 파일도 같다. `settings`의 모르는 필드는 그대로 둔다.
- 바꾼 값은 다음 Save에 저장되고 복구 사본에도 남는다. 실행 취소 단계가 아니다.
- 협업 방에서는 각자의 값을 쓴다. 호스트는 보내지 않고 참가자는 받지 않는다.

## Advanced

처음에는 닫혀 있다. 모두가 쓰며 로그인이나 권한 요청이 없다. 창은 묶음마다 어디에 저장하는지 알린다.

### Playback

곡에 저장한다.

| 항목 | 범위 | 기본값 | 설명 |
|---|---|---|---|
| Schedule ahead (s) | 0.25 ~ 5 | 0.75 | 소리를 미리 예약하는 시간 |
| Add time when playback runs low | 켜기, 끄기 | 켜기 | 예약 잔량이 부족하면 위 시간을 늘린다 |
| Piano note spread (ms) | 0 ~ 20의 정수 | 0 | 같은 음이름이 울리는 동안의 피아노 음을 늦춘다 |

- 지금 적용 중인 시간, 재생이 모자랐던 횟수와 바닥난 횟수를 보여 주고 **Clear counts**로 지운다. 지우면 자동으로 더한 시간도 없어진다.
- 필드(`settings.scheduleAheadSeconds`, `autoScheduleAhead`, `pianoNoteSpreadMs`)는 선택 사항이다. 없거나 잘못되면 기본값이고, 모르는 필드는 그대로 둔다. 바꿔도 실행 취소 단계가 생기지 않는다.
- 곡을 열거나 바꾸거나 복구할 때와 값을 바꿀 때 적용한다. 창을 열지 않아도 적용한다.
- 협업 방에서는 각자의 값을 쓴다. 호스트는 보내지 않고 참가자는 옛 호스트의 값도 받지 않는다.
- WAV 내보내기는 곡의 Piano note spread를 쓴다.

### Display

이 컴퓨터에 저장한다.

| 항목 | 범위 | 기본값 |
|---|---|---|
| Level meters | 켜기, 끄기 | 켜기 |
| Timeline drawn off screen (× width) | 0 ~ 2 | 0.5 |
| Playhead correction threshold (ms) | 0 ~ 500 | 10 |

### Log to the Browser Console

이 컴퓨터에 저장한다. Playhead drift, Sound scheduling, Freezes during playback을 따로 켠다. 모두 기본은 끄기다.

### Defaults

**Reset advanced to defaults**는 Advanced의 모든 값을 기본값으로 되돌린다. 곡의 재생 필드는 지운다. 버퍼 크기와 장치 설정은 그대로다.

### Input Values

입력을 마치면(Enter 또는 포커스 이동) 범위 안의 값으로 맞춰 적용하고, 비었으면 현재 값으로 되돌린다.

## Administrator

`monitor` read 이상의 관리자에게만 보인다. 로그인할 수 없는 로컬 개발 서버에서는 로그인 없이 보인다. 모든 변경은 적용 직전에 서버에서 권한을 다시 확인한다([Developer Settings Permission](../app/40-service-notices-and-login.md#6-developer-settings-permission)).

- **Timeline follows song changes**: 기본 켜기. 끄면 타임라인이 곡의 변경을 따라 다시 그리지 않는다.
- **Debug log buffer**: 디버그 로그가 코드에서 꺼져 있어(`DISABLE_DEBUG_LOG`) 지금은 효과가 없다. 창에 그렇게 적는다.

둘 다 저장하지 않으며 새로고침하면 기본값이다.

## Devices

이 컴퓨터에만 저장하고 시작할 때 되살린다. 곡에는 넣지 않는다. 잘못된 값은 기본값이 된다.

- Output device: 브라우저가 `AudioContext.setSinkId`를 지원할 때 고를 수 있다. 지원하지 않으면 시스템 출력을 쓴다고 알린다.
- Input device: 녹음에 쓸 마이크다. **Use microphone**을 누를 때만 권한을 묻는다. 그 전에는 장치 이름이 보이지 않는다. 소리가 들어오면 입력 레벨이 움직이고, 창을 닫거나 Stop microphone을 누르면 마이크를 놓는다. 거절하면 이유와 할 일을 알린다.
- 저장한 장치가 없으면 시스템 장치를 쓰고 알린다. 저장한 선택은 지우지 않으므로 다시 꽂으면 돌아온다.
- MIDI input: 장치 선택은 [MIDI 메뉴](70-midi-keyboard-recording.md) 한 곳에만 있다. 창은 상태를 보여 주고 그 메뉴를 연다.

## Recording Offset

- 녹음한 소리가 늦거나 이르게 들어갈 때를 위한 ms 값이다. 자동값(보고된 출력·입력 지연)에 수동 보정(-500 ~ 500ms)을 더한다. 기본은 보정 0이다.
- [마이크 녹음](90-audio-tracks.md#microphone-recording)이 이 값만큼 소리를 앞당긴다. MIDI 녹음은 자체의 출력 지연 보정을 쓰며 이 값을 더하지 않는다.

## Buffer Hint

버퍼가 1024 이상일 때 MIDI 건반을 치거나 녹음을 켜면, 작은 버퍼가 지연을 줄인다는 알림과 **Open settings** 버튼을 한 번 보여 준다. 이 컴퓨터에서 한 번이다.

녹음할 때 스피커 소리가 마이크에 들어갈 것 같으면 헤드폰 알림을 이 컴퓨터에서 한 번 보여 준다.

## Playhead

- 재생 헤드는 버퍼 크기와 상관없이 같은 간격으로 움직인다.
- 재생 헤드는 들리는 위치를 보여 준다. 출력 지연이 커도 소리보다 앞서지 않는다.

## Desktop App

마이크와 출력 장치 권한은 앱 자신의 페이지에만 허용한다. 카메라는 허용하지 않는다. macOS 빌드는 마이크 사용 설명 문구를 담는다.

## Example

- Input: 버퍼 크기를 저장한 적 없는 곡
- Steps: 창을 열어 512를 고르고 Save한 뒤 다시 연다.
- Result: 처음에는 2048, 다시 열면 512이며 창의 지연 값이 512의 것으로 바뀐다.
