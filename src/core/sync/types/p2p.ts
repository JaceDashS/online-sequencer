/**
 * P2P 메시지 타입 정의
 * WebRTC DataChannel을 통해 전송되는 메시지 타입들
 */

import type { Track } from '../../../types/project';

/**
 * P2P 메시지 기본 타입
 */
export interface P2PMessage {
  protocolVersion?: number;
  id: string; // 메시지 고유 ID
  type: 'change' | 'initial-state' | 'state-request' | 'transport' | 'ping' | 'pong' | 'error' | 'part-repair-request' | 'part-repair' | 'session-end' | 'presence' | 'presence-roster';
  from: string; // 발신자 ID
  to?: string; // 수신자 ID (없으면 브로드캐스트)
  timestamp: number;
  data?: unknown;
  /** `initial-state`에만. 호스트가 `sounds` 데이터 채널을 받을 수 있습니다. */
  sounds?: number;
}

/**
 * 프로젝트 변경사항 메시지
 */
export interface ChangeMessage extends P2PMessage {
  type: 'change';
  data: {
    change: RemoteChange;
    trackOrder?: string[];
  };
}

/**
 * 초기 상태 동기화 메시지
 */
export interface InitialStateMessage extends P2PMessage {
  type: 'initial-state';
  data: {
    projectState: unknown; // 프로젝트 전체 상태
    isInitial: boolean; // 초기 동기화 플래그
  };
}

/**
 * 원격 변경사항 타입
 */
export interface RemoteChange {
  type: 'track-add' | 'track-remove' | 'channel-name' | 'channel-instrument' | 'channel-volume' | 'channel-pan' | 'channel-effect' | 'master-pan' | 'master-effect' | 'midi-part' | 'midi-note' | 'time-signature' | 'bpm' | 'tempo-map' | 'audio-clip';
  /** `channel-instrument`와 함께, 불러온 음색을 되살릴 때만 보냅니다. */
  midiProgram?: Track['midiProgram'];
  /** `bpm`과 함께. 같은 편집이 `tempo-map`으로도 왔으므로 템포맵을 아는 쪽은 건너뜁니다. */
  inTempoMap?: boolean;
  trackId?: string;
  clipId?: string;
  partId?: string;
  noteId?: string;
  value: unknown;
  timestamp: number;
  clientId: string;
}

export interface TransportMessage extends P2PMessage {
  type: 'transport';
  data: {
    action: 'play' | 'pause' | 'stop' | 'seek';
    time: number;
  };
}

/**
 * 연결 상태 타입
 */
export type ConnectionState = 'new' | 'connecting' | 'connected' | 'disconnected' | 'failed' | 'closed';

/**
 * Peer 정보
 */
export interface PeerInfo {
  id: string;
  state: ConnectionState;
  connection?: RTCPeerConnection;
  dataChannel?: RTCDataChannel;
}
