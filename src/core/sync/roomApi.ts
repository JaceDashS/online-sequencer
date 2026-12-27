/**
 * Online Sequencer 방 REST 요청
 * 방 상태를 갖지 않습니다. 호스트 토큰은 인자로 받고, 응답의 보관은 호출한 쪽이 합니다.
 */

import type { ITransport } from '../../transport';
import { buildApiUrl } from '../../utils/apiConfig';
import { refreshJaceSession, withJaceAuth } from '../auth/jaceSession';
import { readRoomApiError, RoomApiError } from './roomApiErrors';
import type { RoomInfo } from './signalingMessages';

/**
 * 호스트 토큰으로 기존 방 재등록이 거절됨 (새 방 생성으로 대체)
 */
export class RoomRegistrationRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoomRegistrationRejectedError';
  }
}

/** 방 생성 응답. roomCode가 있는 것만 확인한 값입니다. */
export interface RoomRegistration {
  roomCode: string;
  hostToken?: string | null;
  expiresAt?: number;
}

/**
 * 호스트 전용 요청의 Authorization 헤더
 */
const hostAuthHeaders = (hostToken: string | null): Record<string, string> =>
  hostToken ? { Authorization: `Bearer ${hostToken}` } : {};

/**
 * 방 등록 요청. 403 CSRF_VALIDATION_FAILED이면 세션을 다시 확인하고 한 번만 재시도한다.
 *
 * 계약상 이 경우 방이 만들어지지 않으므로 재시도로 방이 중복 생성되지 않는다.
 * 세션이 만료됐으면 재시도는 비로그인 요청(쿠키·CSRF 없음)으로 나간다.
 */
export async function registerRoomRequest(
  transport: ITransport,
  hostId: string,
  hostToken: string | null,
  logFailure: (...details: unknown[]) => void,
): Promise<RoomRegistration> {
  try {
    return await postRoom(transport, hostId, hostToken, logFailure);
  } catch (err) {
    if (!(err instanceof RoomApiError) || err.code !== 'CSRF_VALIDATION_FAILED') {
      throw err;
    }
    await refreshJaceSession();
    return await postRoom(transport, hostId, hostToken, logFailure);
  }
}

/**
 * POST /online-sequencer/rooms
 */
async function postRoom(
  transport: ITransport,
  hostId: string,
  hostToken: string | null,
  logFailure: (...details: unknown[]) => void,
): Promise<RoomRegistration> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000); // 10초 타임아웃

  try {
    const response = await transport.request(withJaceAuth({
      url: buildApiUrl('/rooms'),
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...hostAuthHeaders(hostToken) },
      body: JSON.stringify({ hostId }),
      signal: controller.signal
    }));

    clearTimeout(timeoutId);

    if (!response.ok) {
      const error = await readRoomApiError(response, 'Failed to create room');
      logFailure('[SignalingClient] Room creation failed:', response.status, error.code ?? '');
      if (hostToken && [401, 403, 404].includes(response.status) && error.code !== 'CSRF_VALIDATION_FAILED') {
        throw new RoomRegistrationRejectedError(error.message);
      }
      throw error;
    }

    const data = (await response.json()) as Partial<RoomRegistration>;
    if (!data.roomCode) {
      throw new Error('Room creation failed: roomCode not returned');
    }
    return data as RoomRegistration;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Server did not respond. Please check your connection and try again.');
    }
    throw err;
  }
}

/**
 * 룸 정보 조회
 */
export async function getRoomRequest(transport: ITransport, roomCode: string, clientId: string): Promise<RoomInfo> {
  const response = await transport.request(withJaceAuth({
    url: buildApiUrl(`/rooms/${roomCode}`),
    method: 'GET',
    headers: {
      'x-client-id': clientId
    }
  }));

  if (!response.ok) {
    throw await readRoomApiError(response, 'Failed to get room');
  }

  return (await response.json()) as RoomInfo;
}

/**
 * 조인 허용 활성화 (호스트)
 */
export async function allowJoinRequest(
  transport: ITransport,
  roomCode: string,
  hostToken: string | null,
  duration: number,
): Promise<void> {
  const safeDuration = Math.min(3600, Math.max(1, Math.round(Number.isFinite(duration) ? duration : 60)));
  const response = await transport.request(withJaceAuth({
    url: buildApiUrl(`/rooms/${roomCode}/allow-join`),
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...hostAuthHeaders(hostToken)
    },
    body: JSON.stringify({ duration: safeDuration })
  }));

  if (!response.ok) {
    throw await readRoomApiError(response, 'Failed to allow join');
  }
}

/**
 * 참가자 강퇴 (호스트)
 */
export async function kickParticipantRequest(
  transport: ITransport,
  roomCode: string,
  hostToken: string | null,
  participantId: string,
): Promise<void> {
  const response = await transport.request(withJaceAuth({
    url: buildApiUrl(`/rooms/${roomCode}/kick`),
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...hostAuthHeaders(hostToken)
    },
    body: JSON.stringify({ participantId })
  }));

  if (!response.ok) {
    throw await readRoomApiError(response, 'Failed to kick participant');
  }
}

/**
 * 룸 삭제 (호스트)
 */
export async function deleteRoomRequest(transport: ITransport, roomCode: string, hostToken: string | null): Promise<void> {
  const response = await transport.request(withJaceAuth({
    url: buildApiUrl(`/rooms/${roomCode}`),
    method: 'DELETE',
    headers: hostAuthHeaders(hostToken)
  }));

  if (!response.ok) {
    const error = await readRoomApiError(response, 'Failed to delete room');
    console.error('[SignalingClient] Room deletion failed:', response.status, error.code ?? '');
    throw error;
  }
}
