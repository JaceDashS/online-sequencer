/**
 * 시그널링 서버와 주고받는 메시지와 방 REST 응답의 형태입니다.
 */

/**
 * 시그널링 메시지 타입 (WebRTC용)
 */
export interface SignalingMessage {
  type: 'offer' | 'answer' | 'ice-candidate';
  from: string;
  to: string;
  roomCode: string;
  data: {
    sdp?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
  };
  timestamp: number;
}

/**
 * 서버 → 클라이언트 메시지
 */
export interface ServerToClientMessage {
  action: 'connected' | 'registered' | 'joined' | 'signaling' | 'error' | 'room-closed' | 'kicked' | 'allow-join-expired' | 'room-expiring' | 'room-session-expired' | 'participant-joined' | 'participant-left' | 'heartbeat';
  roomCode?: string;
  clientId?: string;
  data?: {
    status?: string;
    hostId?: string;
    participantId?: string;
    participantCount?: number;
    minutesLeft?: number;
    /** room-closed: 'admin'이면 관리자가 방을 삭제함 */
    reason?: string;
    /** connected: 서버가 이 간격(초)으로 heartbeat를 보냄 */
    heartbeatSeconds?: number;
    roomCreatedAt?: number;
    type?: 'offer' | 'answer' | 'ice-candidate';
    from?: string;
    sdp?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
    [key: string]: unknown;
  };
  error?: string;
  timestamp?: number;
}

/**
 * 룸 정보
 */
export interface RoomInfo {
  success: boolean;
  roomCode: string;
  hostId: string;
  status: 'active' | 'expired';
  allowJoin: boolean;
  allowJoinExpiresAt: number | null;
  participantCount: number;
  maxParticipants: number;
  createdAt: number;
  expiresAt: number;
  error?: string;
}

/**
 * 호스트 정보
 */
export interface HostInfo {
  hostId: string;
  roomCode: string;
}
