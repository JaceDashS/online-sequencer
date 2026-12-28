# Preview Links

- Input: 앱 주소의 `preview` 파라미터, jace-s 세션
- Output: 화면 전용 미리보기 상태(`uiPreview`)와 토스트
- Code: [previewLink.ts](../../../src/utils/previewLink.ts), [previews.ts](../../../src/core/preview/previews.ts), [uiPreview.ts](../../../src/utils/uiPreview.ts), [adminPreviewPermissions.ts](../../../src/utils/adminPreviewPermissions.ts), [main.tsx](../../../src/main.tsx)
- Spec: [Service Notices And Login](../../specs/app/40-service-notices-and-login.md#5-preview-links)
- Architecture: [Overview](../../architecture/10-overview.md)
- Test cases: [Preview Links](../../testing/test-cases/app/40-service-notices-and-login.md)

## Flow

1. `main.tsx`가 라우터보다 먼저 `capturePreviewLink`를 부른다. 파라미터가 있으면 주소에서 지우고, 값이 있을 때만 `core/preview/previews`를 동적 import한다.
2. `openPreview`는 모르는 ID를 버리고, ID의 묶음 권한으로 `requestAdminApproval`을 부른다.
3. 승인되면 `uiPreview`의 함수나 토스트로 보여 준다. 로그아웃이면 닫히지 않는 안내를 띄우고 `subscribeJaceSession`으로 기다린다. 로그인 상태 알림은 서버의 세션 응답에서 오므로 그 `adminAccess`로 판정한다.

```mermaid
flowchart TD
    A[preview 파라미터] --> B{알려진 ID?}
    B -- 아니오 --> Z[무시]
    B -- 예 --> C{서버 승인}
    C -- 승인 --> S[미리보기 표시]
    C -- 로그아웃 --> W[안내를 띄우고 로그인 대기]
    W -- 권한 있는 로그인 --> S
    W -- 권한 없는 로그인 --> F[권한 없음 메시지]
    C -- 권한 없음 또는 확인 실패 --> F
```

알려진 ID는 승인을 확인하고, 로그아웃이면 로그인을 기다리며, 그 밖의 거절은 메시지로 끝난다.

## Notice Preview Timing

링크는 화면이 그려지기 전에 열릴 수 있다. `uiPreview`는 마지막 공지 미리보기를 두고 나중에 구독한 화면에도 전하며, 늦게 도착한 실제 `/health`·`/notices` 결과는 미리보기를 덮지 않는다.

## Representative Scenario

- Input: 로그아웃한 관리자가 `?preview=room-member`를 연다.
- Steps: 안내를 보고 `Log in`으로 로그인한다.
- Result: 주소의 `preview`는 이미 지워져 있고, 로그인하면 툴바에 방 `0000`이 나타난다.
