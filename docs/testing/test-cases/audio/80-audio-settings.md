# Settings

- [Spec](../../../specs/audio/80-audio-settings.md)
- [Design](../../../design/audio/80-audio-settings.md)

## Default Buffer Size

- Input: 새 곡, `settings`가 없는 옛 파일
- Steps: 곡을 연다.
- Result: 2048이며 `latencyHint`는 2048/24000초다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "a new song and a song without the field use 2048"
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "uses 2048 by default and keeps a new size in the saved project"

## Invalid Stored Value

- Input: `audioBufferSize`가 숫자가 아니거나 목록에 없음, `settings`가 객체가 아님
- Steps: 곡을 연다.
- Result: 로드는 성공하고 2048로 읽는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "an invalid stored value reads as the default without failing the load"

## Saved With The Song

- Input: 모르는 필드가 있는 `settings`
- Steps: 크기를 바꾸고 저장하거나 복구 사본을 읽는다.
- Result: 새 값과 모르는 필드가 남고 실행 취소 기록은 늘지 않는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "a change is stored in the song, keeps unknown fields and survives the recovery copy"

## Room Keeps Own Size

- Input: 호스트와 참가자의 크기가 다름
- Steps: 참가자가 초기 상태를 받고, 호스트가 크기를 바꾼다.
- Result: 참가자의 값은 그대로이며 크기는 전송되지 않는다.
- Test: [sync tests](../../../../scripts/sync-tests/index.ts) → "SyncManager: the buffer size stays with each participant"

## Change While Playing

- Input: 재생 중
- Steps: 1024를 고르고 일시정지한다.
- Result: 적용이 미뤄진다는 문장이 보이고, 멈춘 뒤에 새 힌트로 컨텍스트를 만든다.
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "says that a size chosen while playing applies when playback stops"

## Keyboard And Menus

- Input: File 메뉴, MIDI 메뉴
- Steps: 키보드로 창을 열고 Tab, Escape를 누른다. MIDI 메뉴와 창 사이를 오간다.
- Result: 포커스는 창 안에 머물고 닫으면 연 버튼으로 돌아온다. MIDI 장치 선택은 MIDI 메뉴에만 있다.
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "works with the keyboard and is reachable from the MIDI menu"

## Microphone On Demand

- Input: 가짜 마이크
- Steps: 창을 열고 Use microphone, Stop microphone, 다시 Use microphone, Escape를 누른다.
- Result: 누르기 전에는 마이크를 열지 않고, 레벨이 움직이며, 멈추거나 닫으면 트랙이 끝난다.
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "asks for the microphone only on the button, shows the level and releases it"

## Microphone Refused

- Input: 권한을 거절하는 브라우저
- Steps: Use microphone을 누른다.
- Result: 거절됐다는 문장과 할 일을 보여 주고 레벨 표시는 없다.
- Test: [audio-settings-refused.spec.ts](../../../../e2e/audio-settings-refused.spec.ts) → "explains a refused microphone and shows no level"

## Missing Device And Invalid Local Values

- Input: 저장값이 깨졌거나 저장한 장치가 없음
- Steps: 앱을 켜고 창을 연다.
- Result: 값마다 기본값을 쓰고, 없는 장치는 시스템 장치로 바꾸며 알린다. 범위를 넘는 보정은 잘린다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "device settings fall back to the default for each invalid value"
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "a missing device falls back to the system device"
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "restores the local values and falls back when a saved device is gone"

## Recording Offset

- Input: 출력 지연, 입력 지연, 수동 보정
- Steps: 보정값을 계산한다.
- Result: 자동값에 수동 보정을 더한다. `outputLatency`가 없으면 `baseLatency`를 쓴다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the recording offset adds the manual correction to the reported latencies"

## Heard Playhead

- Input: 출력 지연이 있는 시계 보고
- Steps: 기준점이 들리기까지의 시간을 구한다.
- Result: 그 시간만큼 재생 헤드가 기다린다. 믿을 수 없는 값은 쓰지 않는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the playhead waits until the anchor is heard"

## Buffer Hint Once

- Input: 크기 2048, MIDI 건반이 연결됨
- Steps: 음을 두 번 치거나 녹음을 두 번 켠다.
- Result: 알림은 한 번이고 Open settings가 창을 연다. 512 이하에서는 뜨지 않는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the buffer hint shows once, only for 1024 or more, and opens the settings"
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "shows the buffer hint once on a MIDI note"
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "shows the buffer hint once on arming the recording"

## Desktop Permissions

- Input: 앱의 페이지, 다른 주소, 카메라 요청
- Steps: 권한을 판정한다.
- Result: 앱의 페이지의 마이크와 출력 장치만 허용한다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "media permissions are limited to the app page"
- Test: [electron-tests.ts](../../../../scripts/sync-tests/electron-tests.ts) → "the microphone is allowed for the app page only"

## Reopening The Input Meter

- Input: 입력 크기 표시를 켜고 끄기 두 번
- Steps: `monitorStream`을 부르고 `stop`한다.
- Result: `AudioContext`는 하나만 만들고, 끌 때마다 트랙을 멈추고 입력을 끊고 컨텍스트를 `suspend`한다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the input meter reuses one audio context and releases the stream"

## Invalid Playback Values

- Input: 재생 필드가 없거나 형식이나 범위가 틀림
- Steps: 곡을 연다.
- Result: 0.75초, 자동 증가 켜기, 간격 0ms로 읽는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "playback values are optional and read as the default when missing or invalid"

## Schedule Ahead Lower Limit

- Input: 스케줄러 간격, 지연 배수, 가장 큰 버퍼, 부족 기준
- Steps: 합을 계산한다.
- Result: 하한은 합보다 작지 않고 10ms 넘게 크지 않다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the lower limit covers one late scheduler tick, the largest buffer and the low margin"

## Values Applied Without The Window

- Input: 재생 값이 있는 곡
- Steps: 열고, 다른 곡으로 바꾸고, 값을 바꾸고, 복구한다.
- Result: 스케줄러와 엔진이 그때의 곡 값을 쓴다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the scheduler and the piano spread follow the song without the window"

## Visitor Changes Advanced Values

- Input: 로그인하지 않은 방문자
- Steps: 값을 바꿔 저장하고 값이 없는 곡을 연 뒤 저장한 곡을 다시 연다.
- Result: 없는 곡은 기본값이고 저장한 곡은 바꾼 값이다. Administrator는 보이지 않는다.
- Test: [settings.spec.ts](../../../../e2e/settings.spec.ts) → "a visitor changes playback values, saves the song and finds them again"

## Reset Advanced

- Input: 바꾼 곡 값과 컴퓨터 값
- Steps: 새로고침한 뒤 Reset advanced to defaults를 누른다.
- Result: 컴퓨터 값은 새로고침에도 남고, 누르면 모두 기본값이다.
- Test: [settings.spec.ts](../../../../e2e/settings.spec.ts) → "computer values survive a reload and the reset button restores every advanced value"
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "computer values fall back to the default for each invalid value and can be reset"

## No Undo Step

- Input: `later` 같은 모르는 필드가 있는 곡
- Steps: 재생 값을 바꾸고 초기화한다.
- Result: 다른 필드는 남고 실행 취소 기록은 늘지 않는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "a playback value change keeps other fields, adds no undo step and can be reset"

## Playback Values In A Room

- Input: 호스트와 참가자의 재생 값이 다르고 옛 호스트가 값을 보냄
- Steps: 초기 상태를 주고받는다.
- Result: 보내지 않고 받지 않으며 각자의 값이 남는다.
- Test: [sync-tests](../../../../scripts/sync-tests/index.ts) → "SyncManager: playback settings stay with each participant"

## Piano Spread In WAV

- Input: 같은 음이름이 겹치는 곡의 간격 0ms와 20ms
- Steps: WAV로 내보낸다.
- Result: 두 번째 음부터 달라진다.
- Test: [wav-export.spec.ts](../../../../e2e/wav-export.spec.ts) → "the song's piano note spread is used"

## Administrator Part

- Input: `monitor` 권한이 없는 관리자와 있는 관리자
- Steps: 창을 열고 값을 바꾼 뒤 새로고침하고 권한을 회수한다.
- Result: 없으면 보이지 않는다. 있으면 변경마다 서버를 확인하고, 새로고침하면 기본값이며, 회수 뒤에는 적용하지 않는다.
- Test: [settings.spec.ts](../../../../e2e/settings.spec.ts) → "an administrator without the permission sees no administrator part"
- Test: [settings.spec.ts](../../../../e2e/settings.spec.ts) → "the administrator part asks the server before each change and is not saved"

## Keyboard In The Longer Window

- Input: 1121x700, 관리자
- Steps: Advanced를 열고 Tab으로 끝까지 간다.
- Result: 포커스는 창 안에서 보이는 순서대로 움직이고 화면 밖 항목은 스크롤된다.
- Test: [settings.spec.ts](../../../../e2e/settings.spec.ts) → "the longer window is usable with the keyboard at 1121x700"

## Theme Switching Does Not Change The App

- Input: 테마 버튼 10번
- Steps: 다른 곡을 연다.
- Result: 타임라인은 새 곡을 보여 준다.
- Test: [sequencer.spec.ts](../../../../e2e/sequencer.spec.ts) → "keeps the timeline following the song after many theme switches"

## Footer Stays Visible

- Input: 1121x700
- Steps: 창을 열고 Advanced를 연 뒤 Tab으로 바닥 줄까지 간다. 메인 화면도 본다.
- Result: 스크롤 없이 버전, About Developer(`/about`, 새 탭), Feedback이 보이고 Tab 순서에 든다. 메인 화면에는 셋 다 없다.
- Test: [settings.spec.ts](../../../../e2e/settings.spec.ts) → "the Settings footer shows the version and About Developer, and the main screen does not"

## Feedback From Settings

- Input: 열린 설정 창
- Steps: Feedback을 눌러 글을 쓰고 Tab, Shift+Tab, Escape를 누른다.
- Result: 설정 창은 닫히고 의견 창이 키 입력을 받는다. 닫으면 편집 단축키가 다시 듣고, 보내지 않은 글은 남지 않는다.
- Test: [settings.spec.ts](../../../../e2e/settings.spec.ts) → "Feedback closes Settings, takes the keyboard and gives it back to the editor"

## Toolbar Button

- Input: 1440x1000의 QA 프로젝트
- Steps: 톱니바퀴를 눌러 닫고 Space를 누른다. Tab으로 버튼에 와서 Enter와 Space로 열고 Escape로 닫는다. 창에서 Feedback을 열었다가 닫는다.
- Result: 창이 열리고 닫을 때마다 버튼으로 포커스가 돌아온다. 마우스로 연 뒤의 Space는 재생하고, 키보드로 온 버튼에서는 창을 연다.
- Test: [settings.spec.ts](../../../../e2e/settings.spec.ts) → "the toolbar gear opens Settings and takes the focus back, also after Feedback"
