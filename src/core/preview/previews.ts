/**
 * 링크로 여는 화면 미리보기
 *
 * ID마다 필요한 관리 메뉴 권한을 서버에서 확인한 뒤 화면 상태만 바꿉니다.
 * 권한 확인 말고는 서버에 아무것도 보내지 않고, 실제 방·세션·곡은 바꾸지 않습니다.
 * ID 목록은 메인 사이트와의 약속이므로 한쪽에서만 바꾸지 않습니다.
 */
import { describeApprovalFailure, hasAdminAccess, requestAdminApproval, subscribeJaceSession } from '../auth/jaceSession';
import { createRoomApiError } from '../sync/roomApiErrors';
import { roomExpiredMessage, roomExpiringMessage } from '../sync/roomExpiry';
import { PREVIEW_PERMISSIONS } from '../../utils/adminPreviewPermissions';
import { showError, showWarning, toastStore } from '../../utils/toastStore';
import { previewServiceNotices, setAccountPreview, setHostingPreview } from '../../utils/uiPreview';

export interface Preview {
  area: keyof typeof PREVIEW_PERMISSIONS;
  show: () => void;
}

export const SIGN_IN_FOR_PREVIEW_MESSAGE =
  'Sign in to see this preview. It opens once you are signed in with an account that has permission.';

const SAMPLE_NOTICES = [
  { id: 'preview-n1', title: 'Maintenance tonight from 11 PM for 30 minutes' },
  { id: 'preview-n2', title: '<b>HTML is shown as text</b>' },
];

const notices = (connected: boolean, count: number): Preview => ({
  area: 'notices',
  show: () => previewServiceNotices({ connected, announcements: SAMPLE_NOTICES.slice(0, count) }),
});

const account = (status: Parameters<typeof setAccountPreview>[0]): Preview => ({
  area: 'account',
  show: () => setAccountPreview(status),
});

const room = (show: () => void): Preview => ({ area: 'rooms', show });

const hostRoom = (minutesLeft: number, sessionStatus: 'signed-in' | 'signed-out', guests = ['Guest A', 'Guest B']): Preview =>
  room(() => setHostingPreview({ expiresAt: Date.now() + minutesLeft * 60_000, sessionStatus, guests, allowing: false }));

const roomError = (code: string, status: number): Preview =>
  room(() => showError(createRoomApiError(status, { error: code }, 'Request failed').message));

const PREVIEWS: Record<string, Preview> = {
  'notice-online': notices(true, 1),
  'notice-offline': notices(false, 2),
  'notice-outage': notices(false, 0),
  'account-signed-out': account('signed-out'),
  'account-checking': account('checking'),
  'account-signed-in': account('signed-in'),
  'room-guest': hostRoom(60, 'signed-out'),
  'room-member': hostRoom(360, 'signed-in'),
  'room-expiring': hostRoom(2, 'signed-out', ['Guest A']),
  'room-expired': hostRoom(-1, 'signed-in', []),
  'toast-expiring-host': room(() => showWarning(roomExpiringMessage(5, true), 10000)),
  'toast-expiring-guest': room(() => showWarning(roomExpiringMessage(1, false), 10000)),
  'toast-expired': room(() => showError(roomExpiredMessage(true))),
  'error-active-room-limit': roomError('ACTIVE_ROOM_LIMIT', 409),
  'error-rate-limited': roomError('RATE_LIMITED', 429),
  'error-csrf-validation-failed': roomError('CSRF_VALIDATION_FAILED', 403),
  'error-no-available-room-codes': roomError('NO_AVAILABLE_ROOM_CODES', 409),
  'error-room-not-found': roomError('ROOM_NOT_FOUND', 404),
  'error-kicked': roomError('KICKED', 403),
  'error-unauthorized': roomError('UNAUTHORIZED', 401),
};

export const PREVIEW_IDS = Object.keys(PREVIEWS);

export const findPreview = (id: string): Preview | null => (Object.hasOwn(PREVIEWS, id) ? PREVIEWS[id] : null);

/** 모르는 ID는 무시합니다. 로그아웃 상태이면 로그인할 때까지 요청을 기억합니다. */
export async function openPreview(id: string): Promise<void> {
  const preview = findPreview(id);
  if (!preview) return;
  const { menu, level } = PREVIEW_PERMISSIONS[preview.area];
  const result = await requestAdminApproval(menu, level);
  if (result.approved) {
    preview.show();
    return;
  }
  if (result.reason !== 'signed-out') {
    showError(describeApprovalFailure(result.reason));
    return;
  }
  const notice = showWarning(SIGN_IN_FOR_PREVIEW_MESSAGE, 0);
  // 로그인 상태가 되는 알림은 서버의 세션 응답에서 오므로 그 권한으로 판정합니다.
  const stop = subscribeJaceSession(session => {
    if (session.status !== 'signed-in') return;
    stop();
    toastStore.removeToast(notice);
    if (hasAdminAccess(session, menu, level)) preview.show();
    else showError(describeApprovalFailure('forbidden'));
  });
}
