# Audio Tracks

[Specification](../../../specs/audio/90-audio-tracks.md) · [Design](../../../design/audio/90-audio-tracks.md)

## Read And Repair

- Input: 형식이 어긋난 조각, 악기 트랙의 조각, 겹치는 ID가 섞인 파일
- Steps: 곡을 연다.
- Result: 읽을 수 없는 항목만 버리고 수를 알린 뒤 곡이 열린다. 선택 값은 기본값이 된다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a clip entry is read, filled with defaults and refused when unreadable", "repair keeps clips of audio tracks and counts the rest", "a damaged song opens with the unreadable audio left out"

## Trim And Split

- Input: 3초 조각
- Steps: 왼쪽과 오른쪽을 다듬고 가운데서 나눈 뒤 다시 늘린다.
- Result: 남은 부분의 소리는 제자리에 있고 원본 길이까지 되돌아온다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "trimming and splitting keep the sound where it was"

## Fades And Gain

- Input: 음량 0.5, 페이드 인과 아웃이 있는 조각
- Steps: 음량 곡선을 구한다.
- Result: 음량과 페이드를 곱하고 자른 자리에 3ms 페이드가 있다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "the envelope applies gain, fades and short fades at cuts"

## Read Slices

- Input: 끝이 잘린 WAV와 블록 경계에 걸친 범위
- Steps: 범위로 읽는다.
- Result: 있는 프레임만 읽고 블록 수는 한도를 넘지 않으며 없는 소리를 되풀이해 읽지 않는다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "WAV frames are read by range and a truncated file keeps what it has", "sound blocks cross block edges, stay bounded and do not spin on a missing sound"

## Joined Slices

- Input: 44.1kHz 소리와 48kHz 출력
- Steps: 0.5초씩 만들어 이어 붙인다.
- Result: 한 번에 만든 결과와 샘플이 같고 끊김이 없다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "slices join into the same samples as one render, also across sample rates"; [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "slices of a 44100 Hz file at a 48000 Hz context render like one piece"

## Scheduled Frames

- Input: 가짜 시계와 조각
- Steps: 처음부터 재생하고 중간으로 옮겨 재생한다.
- Result: 기준점에서 샘플 단위로 시작하고, 중간에서는 그 샘플부터 짧게 키워 들어간다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "playback is exact to the sample from the anchor and across slices", "seeking into the middle starts at that sample with a short fade"

## Bursty Audio Clock

- Input: 90ms씩 한꺼번에 나아가는 컨텍스트 시계, 오디오 조각과 노트가 있는 곡
- Steps: 다음 덩어리 직전에 재생, 조각 중간으로 이동, 일시정지 후 재개를 한다.
- Result: 조각과 노트의 예약이 모두 시작 시각 전에 닿는다.
- Test: [playback-live-edit-tests.ts](../../../../scripts/unit-tests/playback-live-edit-tests.ts) → "clips and notes start together at the anchor when the audio clock advances in bursts"

## Late Slice Joins At Its Place

- Input: 시작한 뒤에야 읽힌 소리, 재생 중에 바꾼 조각, 90ms 덩어리의 시계
- Steps: 읽기를 끝내거나 조각을 바꾼다.
- Result: 다음 덩어리 뒤의 프레임에서, 그 시각의 곡 위치의 소리로 들어간다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a slice decoded late joins at its place, far enough ahead of a clock that advances in bursts", "a clip changed during playback switches beyond the next burst"

## Loop

- Input: 반복 범위를 넘는 조각
- Steps: 여러 회차를 재생한다.
- Result: 범위 끝에서 잘리고 회차 사이에 빈틈이 없다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a loop cuts at its end and repeats without gap over many passes"; [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "clips keep playing through a loop"

## Change While Playing

- Input: 재생 중인 조각
- Steps: 지우거나 바꾼다.
- Result: 예약한 소리가 풀리고 새 모양이 이어진다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "removing or changing a clip while playing releases what was scheduled"

## Mixer

- Input: 재생 중인 오디오 트랙
- Steps: 뮤트와 솔로를 바꾼다.
- Result: 미터와 소리가 악기 트랙처럼 따른다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "clips go through the track meter and follow mute and solo while playing"

## Undo Order

- Input: 파트와 조각 편집
- Steps: 더하기, 이동, 나누기, 삭제, 값 끌기를 하고 되돌린다.
- Result: 한 동작이 한 단계이며 파트와 순서를 같이 쓴다. 트랙을 지우고 되돌리면 조각도 돌아온다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "adding, moving, splitting and deleting clips share the part undo order", "drag values of one gesture are one step", "removing an audio track takes its clips and undo brings both back", "new tracks with clips are one step"

## Track Kinds

- Input: 악기 트랙과 오디오 트랙
- Steps: 서로의 트랙에 놓으려 한다.
- Result: 조각과 파트는 다른 종류의 트랙에 놓이지 않는다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "clips stay off instrument tracks and parts off audio tracks"

## Clipboard

- Input: 함께 고른 파트와 조각
- Steps: 복사, 잘라내기, 붙여넣기, 복제한다.
- Result: 간격을 지키며 함께 처리하고 실행 취소 한 번이다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "copy, cut, paste and duplicate handle parts and clips together"; [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "copy, paste, duplicate, box selection with MIDI parts and moving to another audio track"

## Sound Usage

- Input: 지운 조각과 잘라낸 조각
- Steps: 저장할 소리를 구한다.
- Result: 실행 취소, 다시 실행, 붙여넣기로 되살아날 수 있는 소리가 남는다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "sounds stay in use while undo or the clipboard can bring them back"

## Meter Change

- Input: 2마디의 조각
- Steps: 박자를 바꾼다.
- Result: 시작은 마디를 따르고 길이는 그대로다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a meter change moves clip starts by measure and keeps their length"

## Midi Export

- Input: 오디오 트랙이 있는 곡
- Steps: MIDI로 내보낸다.
- Result: 오디오 트랙은 빠진다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "MIDI export leaves audio tracks out"

## Add Audio Track

- Input: 빈 곡
- Steps: 추가 버튼에서 Audio를 고르고 레인을 두 번 누른다.
- Result: 오디오 트랙이 생기고 악기 선택 대신 Import가 있으며 파트는 생기지 않는다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "the plus button offers both kinds and an audio track replaces the instrument choice"

## Edit In The Arrangement

- Input: 가져온 WAV
- Steps: 이동, 다듬기, 나누기, 페이드, 음량, 삭제를 하고 되돌린다.
- Result: 각 동작이 실행 취소 한 번이다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "import, move, trim, split, fade, gain and delete are each one undo step"

## Drop

- Input: 끌어 놓은 WAV
- Steps: 오디오 트랙 위와 그 밖에 놓는다.
- Result: 오디오 트랙에는 놓은 위치에, 그 밖에는 새 트랙에 놓인다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "dropping onto an audio track places the clip there and elsewhere makes a track"

## Undecodable File

- Input: 깨진 MP3
- Steps: 가져온다.
- Result: 이유를 알리고 아무것도 더하지 않는다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "a file that cannot be decoded is reported and nothing is added"

## Save And Missing Sound

- Input: 조각이 있는 곡
- Steps: 폴더에 저장해 다시 열고, 소리 파일을 지운 폴더도 연다.
- Result: 조각이 돌아오고, 없는 소리는 표시한다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "a clip survives saving to a folder and opening it again, and a lost sound is marked"

## Room Sync

- Input: 두 동기화 관리자
- Steps: 트랙과 조각을 더하고 바꾸고, 초기 상태를 보낸다. 조각이 트랙보다 먼저 오기도 한다.
- Result: 양쪽이 같아지고 소리 정보가 함께 가며 지운 조각은 되살아나지 않는다.
- Test: [sync-tests](../../../../scripts/sync-tests/index.ts) → "audio tracks and clip edits reach the other side in both directions", "a clip that arrives before its track waits for it, and a late update does not revive a removed clip", "the initial snapshot carries audio tracks, clips and sound information"

소리 데이터의 전송 사례는 [Sound Transfer](../collaboration/40-sound-transfer.md)에 있다.

## Inaudible Split

- Input: 이어지는 사인파 조각, 출력과 같거나 다른 파일 샘플레이트
- Steps: 처음부터 또는 재생 중에 나눈 뒤 렌더한다. 그 뒤 한쪽을 옮기거나 다듬거나 음량을 바꾼다.
- Result: 나누기만 하면 샘플이 같고, 바꾸면 자른 자리의 페이드가 돌아온다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a split sounds exactly like the unsplit clip until one half changes"

## Pending History

- Input: 기록이 아직 남지 않은 파트 끌기
- Steps: 곧바로 조각과 파트를 함께 지우고 두 번 되돌린다.
- Result: 삭제와 끌기가 각각 한 단계로 돌아온다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a group does not swallow an edit whose history is still pending"

## Stray File Drop

- Input: 툴바, 트랙 목록, 화면 빈 곳에 놓은 파일
- Steps: 파일을 끌어 놓는다.
- Result: 앱을 떠나지 않고 아무것도 더하지 않는다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "a file dropped outside the arrangement does not make the browser leave the app"

## Count In

- Input: 시작 위치에 걸친 조각, 메트로놈이 켜진 녹음
- Steps: 녹음을 시작한다.
- Result: 조각은 예비 박이 끝나는 샘플부터 울린다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a count-in plays no clip"; [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "the count-in plays no audio clip"

## Default Buffer Size

- Input: 2048 버퍼, 같은 위치의 노트와 조각
- Steps: 재생한다.
- Result: 같은 샘플에서 시작한다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "clips start on the same sample as notes at the default buffer size"

## Buffer Size Change

- Input: 긴 조각
- Steps: 재생 중에 버퍼 크기를 바꾸고 멈췄다 재생한다. 정지한 상태에서도 바꾸고 재생한다.
- Result: 새 오디오 컨텍스트의 지금 시각에 맞춰 이어서 예약한다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "clips continue after the buffer size changes during playback and while stopped"

## Import While Playing

- Input: 재생 중 Import Audio
- Steps: 메뉴를 누르고 잠시 뒤에 파일을 고른다.
- Result: 누른 순간의 재생 위치에 놓인다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "a file imported during playback lands at the playhead"

## One Hour Sound

- Input: 605 MB WAV (44.1kHz 스테레오 16비트, 1시간)
- Steps: 가져온 뒤 재생하고 가운데로 옮긴다.
- Result: 곧바로 소리가 나고 메모리가 파일 크기만큼 늘지 않는다. 자동 테스트는 없고 측정값은 [One hour playback](../../../benchmarks/50-audio-clip-memory.md)에 있다.

## Recorded Frames

- Input: 블록을 건너뛴 워크릿, 겹치는 묶음, 범위를 넘는 큰 소리
- Steps: 받아서 WAV로 만든다.
- Result: 빈 자리는 무음이고 겹친 프레임은 한 번만 쓰며 큰 소리는 잘라 제한한다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "the worklet labels chunks with the context frame and limits loud samples", "the worklet starts a new chunk after a skipped block and keeps silence for a dropped input", "gaps become silence and overlapping frames are used once"

## Stale Worklet Clock

- Input: `currentFrame`이 몇 블록 동안 같은 값에 머물렀다가 따라잡는 워크릿
- Steps: 이어지는 블록을 받아 모은다.
- Result: 블록을 버리거나 무음을 끼워 넣지 않는다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "a stale currentFrame neither drops the block nor leaves silence in the take"

## Channels And Long Input

- Input: 두 채널이 같은 입력과 다른 입력, 긴 입력
- Steps: WAV를 만든다.
- Result: 같으면 모노, 한 번이라도 다르면 스테레오다. 긴 소리는 Blob으로 옮기고 지난 회차를 버릴 수 있다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "identical channels are written as mono, and a difference keeps stereo from then on", "long input is moved into blobs and earlier passes can be dropped"

## Compensated Start

- Input: 시작 위치와 지연 값
- Steps: 녹음하고 끝낸다.
- Result: 조각이 시작 위치에 놓이고 지연이 보정되며 앞의 소리는 숨겨진다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "the clip starts at the start position, compensated by the latencies, with the earlier sound hidden"
- Test: [mic-recording.spec.ts](../../../../e2e/mic-recording.spec.ts) → "records the microphone onto the selected audio track and closes it afterwards"

## Recording Count In

- Input: 메트로놈이 켜진 녹음
- Steps: 녹음하고, 예비 박 중에도 멈춰 본다.
- Result: 예비 박의 소리는 조각 앞에 남고, 예비 박에서 멈추면 아무것도 놓지 않는다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "a count-in is kept before the clip and stopping during it records nothing"

## Punch In

- Input: 반복이 있거나 없는 재생 중의 녹음
- Steps: 두 번째 회차에서 Record를 누른다.
- Result: 지금 들리는 회차의 들리는 위치에서 시작한다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "recording switched on during playback starts at the heard position of the current loop pass"

## Recording Loop Passes

- Input: 반복 구간
- Steps: 여러 회차를 녹음하거나 첫 회차에서 멈춘다.
- Result: 끝에 닿은 마지막 회차를, 없으면 하나뿐인 회차를 남긴다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "a loop keeps the last pass that reached the end, or the only pass", "a loop keeps only the last complete pass and says so", "a loop stopped in its first pass keeps that pass without a message"

## Covered Clips

- Input: 녹음 범위와 겹치는 조각, 다른 트랙의 조각
- Steps: 녹음을 놓고 되돌린다.
- Result: 겹친 조각만 다듬고 나누고 지우며 실행 취소 한 번에 돌아온다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "a new clip trims, splits or removes what it covers on that track only", "placing a recording replaces covered clips in one undo step"
- Test: [mic-recording.spec.ts](../../../../e2e/mic-recording.spec.ts) → "a new take replaces what it covers in one undo step, and Stop keeps it"

## Silenced Track

- Input: 녹음 중인 트랙의 기존 조각
- Steps: 시작 위치를 지나 재생한다.
- Result: 시작 위치부터, 뒤 회차에서는 반복 시작부터 조용하다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "the recorded track is silent from the start, and from the loop start on later passes"

## Refused Microphone

- Input: 거부된 권한, 없는 마이크
- Steps: Record를 누른다.
- Result: 이유를 알리고 아무것도 시작하지 않는다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "a refused microphone says why and leaves the session idle"
- Test: [mic-recording.spec.ts](../../../../e2e/mic-recording.spec.ts) → "a refused or missing microphone gives a reason and starts nothing"

## Cancel While Opening

- Input: 늦게 열리는 마이크
- Steps: Record 또는 Stop을 다시 누른다.
- Result: 취소하고 늦게 열린 마이크를 닫는다. 곡 시작 전에 끝난 녹음도 마이크를 닫는다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "stopping while the microphone opens cancels it and closes a late one", "a session that ends before the transport starts closes the microphone"
- Test: [mic-recording.spec.ts](../../../../e2e/mic-recording.spec.ts) → "pressing Record while the microphone opens cancels and closes a late one", "pressing Stop while the microphone opens cancels and closes a late one"

## Lost Device

- Input: 녹음 중의 마이크 끊김, 장치 설정 변경, 컨텍스트 닫힘
- Steps: 일어나게 한다.
- Result: 받은 데까지 남기고 이유를 알린다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "a disconnected microphone keeps what arrived", "an audio device change and a restarted output end the take and keep it"
- Test: [mic-recording.spec.ts](../../../../e2e/mic-recording.spec.ts) → "a lost microphone and a changed input device end the take and keep it"

## Length Limit

- Input: 한도에 닿는 녹음
- Steps: 계속 녹음한다.
- Result: 끝내고 남기며 알린다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "the length limit stops the take and keeps it"

## Lost Target Track

- Input: 녹음 중의 트랙 삭제, 프로젝트 열기
- Steps: 일어나게 한다.
- Result: 트랙이 남으면 소리를 남기고 없으면 버리고 알린다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "a removed track discards the take and says so", "removing the recorded track discards with a message", "loading a project keeps the take only while its track exists", "a recording never creates a new track when its track is gone"

## Leaving A Room

- Input: 방에서의 녹음
- Steps: 방에서 나간다.
- Result: 끝내고 남긴다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "leaving a room ends the take and keeps it"

## Transport Change

- Input: 첫 회차의 반복 끄기, 옮겨진 재생 위치
- Steps: 녹음 중에 바꾼다.
- Result: 위치가 그대로면 계속하고 옮겨지면 끝낸다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "turning the loop off in the first pass continues, and a jumped position ends the take"

## Unsaved Take

- Input: 소리를 보내지 않는 마이크, 곡에 놓기 실패
- Steps: 녹음을 끝낸다.
- Result: 조용히 잃지 않고 알린다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "a microphone that sends nothing is reported", "a take that cannot be added says so"

## Speaker Hint

- Input: 장치 이름
- Steps: 스피커를 쓰는지 어림한다.
- Result: 헤드폰 이름이면 알리지 않는다.
- Test: [mic-recording-tests.ts](../../../../scripts/unit-tests/mic-recording-tests.ts) → "headphones named by the device silence the speaker hint"

## Alignment

- Input: 곡의 클릭을 알려진 지연으로 되돌려 주는 스트림, 버퍼 128과 2048, 반복 유무, 처음과 중간
- Steps: 같은 소스 노드에서 스트림 지연을 녹음 내내 따로 재고, 녹음한 클릭의 곡 위치를 읽는다.
- Result: 클릭마다 그때의 스트림 지연을 빼면 원래 클릭과 5ms 안에서 맞는다. 지연이 녹음 도중에 늘어도 같고, 앱의 10ms 오차는 실패한다. 값은 [Microphone Recording](../../../benchmarks/70-microphone-recording.md)에 있다.
- Test: [mic-recording.spec.ts](../../../../e2e/mic-recording.spec.ts) → "a recorded click lands on the original within 5 ms: buffer 128, no loop, from the start", "a recorded click lands on the original within 5 ms: buffer 128, no loop, from the middle", "a recorded click lands on the original within 5 ms: buffer 128, loop, from the start", "a recorded click lands on the original within 5 ms: buffer 128, loop, from the middle", "a recorded click lands on the original within 5 ms: buffer 2048, no loop, from the start", "a recorded click lands on the original within 5 ms: buffer 2048, no loop, from the middle", "a recorded click lands on the original within 5 ms: buffer 2048, loop, from the start", "a recorded click lands on the original within 5 ms: buffer 2048, loop, from the middle"
