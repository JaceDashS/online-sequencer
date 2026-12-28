# Preview Links

- [Spec](../../../specs/app/40-service-notices-and-login.md#5-preview-links)
- [Design](../../../design/app/40-service-notices-and-login.md)

## Address Handling

- Input: `?room=1234&preview=notice-online&a=1#/h`, 빈 `preview`, 파라미터 없음
- Steps: 시작할 때 읽는다.
- Result: `preview`만 지우고 값이 있을 때만 연다.
- Test: [preview-link-tests.ts](../../../../scripts/unit-tests/preview-link-tests.ts)

## Agreed IDs

- Input: 메인 사이트와 약속한 ID와 알 수 없는 ID(`toString` 포함)
- Steps: ID를 찾는다.
- Result: 약속한 ID만 있고 각각 `notices`, `users`, `rooms` read를 요구한다.
- Test: [preview-link-tests.ts](../../../../scripts/unit-tests/preview-link-tests.ts)

## With Permission

- Input: 묶음의 read 권한이 있는 계정과 `?preview=<id>&keep=1#part`
- Steps: 열고 새로고침한다.
- Result: 미리보기가 보이고 주소에는 `keep=1#part`만 남는다. 권한 확인 말고는 요청이 없고 새로고침하면 사라진다.
- Test: [preview-link.spec.ts](../../../../e2e/preview-link.spec.ts) → "shows the ... preview with the permission and drops it on reload"

## Signed Out

- Input: 로그아웃 상태
- Steps: 링크를 열고 로그인한다.
- Result: 로그인 안내가 보이고, 로그인 뒤 미리보기가 나타난다.
- Test: [preview-link.spec.ts](../../../../e2e/preview-link.spec.ts) → "keeps the ... preview until the visitor signs in"

## Without Permission

- Input: 다른 메뉴의 권한만 있는 계정
- Steps: 링크를 연다.
- Result: 권한 없음 메시지만 보인다.
- Test: [preview-link.spec.ts](../../../../e2e/preview-link.spec.ts) → "refuses the ... preview without its permission"

## Unknown ID

- Input: `?preview=nothing`, 파라미터 없음
- Steps: 앱을 연다.
- Result: 아무것도 보이지 않고 주소가 정리된다. 파라미터가 없으면 미리보기 코드를 받지 않는다.
- Test: [preview-link.spec.ts](../../../../e2e/preview-link.spec.ts) → "ignores an unknown ID and loads the preview code only for the parameter"
