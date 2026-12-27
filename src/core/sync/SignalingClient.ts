/**
 * SignalingClient
 * 방 세션(등록, 참가, 퇴장, 호스트 토큰)과 시그널링 메시지의 수신 함수를 담당합니다.
 * 소켓의 수명은 signalingSocket.ts, 방 REST 요청은 roomApi.ts가 맡습니다.
 */

import { getOrCreateClientId } from './utils/uuid';
import { getTransport } from '../../transport';
import type { ITransport } from '../../transport';
import {
  allowJoinRequest, deleteRoomRequest, getRoomRequest, kickParticipantRequest, registerRoomRequest,
  RoomRegistrationRejectedError, type RoomRegistration,
} from './roomApi';
import { JoinAbandonedError, JoinRejectedError } from './joinRefusal';
import type { HostInfo, RoomInfo, ServerToClientMessage, SignalingMessage } from './signalingMessages';
import { SignalingSocket, verboseLog } from './signalingSocket';
import { clearHostRoom, clearHostRoomIfMatches, loadHostRoom, saveHostRoom } from './hostTokenStore';

/**
 * SignalingClient 클래스
 */
export class SignalingClient {
  private transport: ITransport;
  private socket: SignalingSocket;
  private clientId: string;
  private roomCode: string | null = null;
  /**
   * 호스트 토큰: 새 방을 만들 때 한 번만 받는다.
   * 방 재등록·삭제·조인 허용·강퇴에 Authorization: Bearer로 사용한다.
   * 같은 탭의 새로고침에 대비해 sessionStorage에도 보관한다(hostTokenStore). URL이나 로그에 넣지 않는다.
   */
  private hostToken: string | null = null;
  /** 호스트 방 만료 시각 (epoch ms). 서버 응답의 expiresAt을 그대로 쓴다. 알 수 없으면 null */
  private roomExpiresAt: number | null = null;
  private signalingCallbacks: Array<(message: SignalingMessage) => void> = [];
  private messageCallbacks: Map<string, Array<(message: ServerToClientMessage) => void>> = new Map();
  
  // 재연결 시 룸 상태 복원 콜백
  private roomRestoreCallbacks: Array<() => Promise<void>> = [];
  
  /** disconnect할 때마다 늘어, 그 전에 시작한 참가를 가려냅니다. */
  private sessionEpoch = 0;

  constructor(_serverUrl?: string) {
    // Transport 인스턴스 가져오기 (플랫폼 자동 감지)
    this.transport = getTransport();
    
    // 모든 API 요청은 apiConfig의 buildApiUrl() 및 buildWebSocketUrl()로 생성됨
    // ({VITE_API_URL}/online-sequencer/..., wss://.../online-sequencer/signaling)
    
    this.clientId = getOrCreateClientId();
    this.socket = new SignalingSocket(this.transport, this.clientId, {
      code: () => this.roomCode,
      restore: () => this.restoreRoomState(),
      receive: message => this.handleMessage(message),
    });
  }

  /**
   * WebSocket 연결
   */
  connect(): Promise<void> {
    return this.socket.connect();
  }

  isAway(): boolean {
    return this.socket.isAway();
  }

  onAwayChange(callback: (away: boolean) => void): () => void {
    return this.socket.onAwayChange(callback);
  }

  /**
   * 서버 메시지 처리
   */
  private handleMessage(message: ServerToClientMessage): void {
    verboseLog(`Handling message action: ${message.action}`, message);

    // 방이 종료·만료되면 보관한 호스트 토큰은 더 이상 쓸 수 없다
    if (message.action === 'room-closed' || message.action === 'room-session-expired') {
      clearHostRoomIfMatches(message.roomCode);
      if (message.roomCode && message.roomCode === this.roomCode) {
        this.hostToken = null;
        this.roomExpiresAt = null;
        // 관리자가 삭제한 방에는 leave를 보내지 않습니다.
        if (message.action === 'room-closed' && message.data?.reason === 'admin') this.roomCode = null;
      }
    }
    
    // 특정 액션에 대한 콜백 호출
    const callbacks = this.messageCallbacks.get(message.action);
    if (callbacks) {
      // 실행 중 함수를 해제해도 다음 함수를 건너뛰지 않도록 복사본을 순회합니다.
      [...callbacks].forEach(callback => callback(message));
    }

    // 시그널링 메시지 처리
    if (message.action === 'signaling' && message.data) {
      const signalingMessage: SignalingMessage = {
        type: message.data.type!,
        from: message.data.from!,
        to: this.clientId,
        roomCode: message.roomCode!,
        data: {
          sdp: message.data.sdp,
          candidate: message.data.candidate
        },
        timestamp: message.timestamp || Date.now()
      };

      this.signalingCallbacks.forEach(callback => callback(signalingMessage));
    }

    // 에러 처리
    if (message.action === 'error') {
      this.socket.logFailure('[SignalingClient] Server error:', message.error);
    }
  }

  /**
   * 룸 상태 복원 (재연결 시)
   */
  private async restoreRoomState(): Promise<boolean> {
    if (!this.roomCode) {
      return true;
    }

    // 룸 상태 복원 콜백 실행
    let restored = true;
    for (const callback of this.roomRestoreCallbacks) {
      try {
        await callback();
      } catch (error) {
        restored = false;
        this.socket.logFailure('[SignalingClient] Room restore callback failed:', error);
      }
    }
    return restored;
  }

  /**
   * 룸 상태 복원 콜백 등록
   */
  onRoomRestore(callback: () => Promise<void>): void {
    this.roomRestoreCallbacks.push(callback);
  }

  /**
   * 룸 상태 복원 콜백 제거
   */
  offRoomRestore(callback: () => Promise<void>): void {
    const index = this.roomRestoreCallbacks.indexOf(callback);
    if (index > -1) {
      this.roomRestoreCallbacks.splice(index, 1);
    }
  }

  /**
   * 룸 생성 (호스트)
   */
  async registerRoom(hostId: string): Promise<string> {    
    // WebSocket 연결 확인
    if (!this.connected) {
      await this.connect();
    }

    // REST API로 룸 생성 (타임아웃 처리)
    // 기존 호스트 토큰이 있으면 같은 방 재등록을 시도하고, 거절되면 새 방을 만든다.
    let room: RoomRegistration;
    const logFailure = (...details: unknown[]) => this.socket.logFailure(...details);
    try {
      // 새로고침 뒤에는 메모리 토큰이 없으므로 같은 탭에 보관한 토큰을 사용한다 (자동 복구는 하지 않음)
      if (!this.hostToken) {
        this.hostToken = loadHostRoom(hostId)?.hostToken ?? null;
      }
      room = await registerRoomRequest(this.transport, hostId, this.hostToken, logFailure);
    } catch (err) {
      if (this.hostToken && err instanceof RoomRegistrationRejectedError) {
        this.hostToken = null;
        clearHostRoom();
        room = await registerRoomRequest(this.transport, hostId, null, logFailure);
      } else {
        throw err;
      }
    }
    // register를 보내기 전에 보관해, 확인 응답이 없어도 토큰을 잃지 않습니다.
    this.keepHostRoom(hostId, room);
    const { roomCode } = room;

    // WebSocket으로 룸 등록
    const previousRoomCode = this.roomCode;
    this.roomCode = roomCode;
    // 계약: register의 data.hostToken으로 호스트 소유권을 증명한다 (30-app-contract.md Register Host)
    const registerMessage = {
      action: 'register',
      roomCode,
      clientId: this.clientId,
      data: {
        role: 'host',
        hostToken: this.hostToken ?? undefined
      }
    };
    // hostToken은 로그에 남기지 않는다
    verboseLog('Sending register message:', JSON.stringify({ ...registerMessage, data: { role: 'host', hostToken: registerMessage.data.hostToken ? '[redacted]' : undefined } }, null, 2));

    // 등록 확인 대기
    await this.sendAndAwait(registerMessage, 'registered', roomCode,
      message => message.roomCode === roomCode,
      'Registration timeout: Server did not respond within 5 seconds. Please check your connection and try again.',
      'Registration failed').catch((error: unknown) => {
        // 열지 못한 방 때문에 끝없이 재연결하지 않게 합니다.
        if (previousRoomCode === null) this.roomCode = null;
        throw error;
      });
    return roomCode;
  }

  /**
   * 수신 함수를 등록한 뒤 요청을 보내고, 성공 응답이나 서버의 error를 5초까지 기다립니다.
   */
  private sendAndAwait(
    request: object,
    successAction: 'registered' | 'joined',
    roomCode: string,
    accepts: (message: ServerToClientMessage) => boolean,
    timeoutMessage: string,
    failureMessage: string,
  ): Promise<ServerToClientMessage> {
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timeout);
        this.offMessage(successAction, onSuccess);
        this.offMessage('error', onError);
      };
      const onSuccess = (message: ServerToClientMessage) => {
        if (!accepts(message)) return;
        finish();
        resolve(message);
      };
      // error에는 roomCode가 없을 수 있습니다.
      const onError = (message: ServerToClientMessage) => {
        if (message.roomCode && message.roomCode !== roomCode) return;
        finish();
        reject(new Error(message.error || failureMessage));
      };
      const timeout = setTimeout(() => {
        finish();
        reject(new Error(timeoutMessage));
      }, 5000);

      this.onMessage(successAction, onSuccess);
      this.onMessage('error', onError);
      try {
        this.socket.send(request);
      } catch (error) {
        finish();
        reject(error);
      }
    });
  }

  /**
   * 방 생성 응답의 토큰과 만료 시각을 메모리와 같은 탭에 보관합니다.
   */
  private keepHostRoom(hostId: string, { roomCode, hostToken, expiresAt: answered }: RoomRegistration): void {
    // 새 방에서만 토큰 원문이 온다. 재등록 응답의 hostToken=null은 기존 토큰을 덮어쓰지 않는다.
    if (typeof hostToken === 'string' && hostToken) {
      this.hostToken = hostToken;
    }
    const previous = loadHostRoom(hostId);
    const expiresAt = typeof answered === 'number' && Number.isFinite(answered)
      ? answered
      : previous?.roomCode === roomCode ? previous.expiresAt : null;
    this.roomExpiresAt = expiresAt;
    if (this.hostToken) {
      saveHostRoom({ hostId, roomCode, hostToken: this.hostToken, expiresAt });
    }
  }

  /**
   * 호스트로 등록한 방의 만료 시각 (epoch ms). 알 수 없으면 null
   */
  getRoomExpiresAt(): number | null {
    return this.roomExpiresAt;
  }

  /**
   * 룸 정보 조회
   */
  getRoom(roomCode: string): Promise<RoomInfo> {
    return getRoomRequest(this.transport, roomCode, this.clientId);
  }

  /**
   * 조인 허용 활성화 (호스트)
   */
  allowJoin(roomCode: string, duration: number = 60): Promise<void> {
    return allowJoinRequest(this.transport, roomCode, this.hostToken, duration);
  }

  /**
   * 룸 참여 (참가자)
   */
  async joinRoom(roomCode: string): Promise<HostInfo> {
    const epoch = this.sessionEpoch;
    // WebSocket 연결 확인
    if (!this.connected) {
      await this.connect();
    }

    // 룸 정보 확인
    const roomInfo = await this.getRoom(roomCode);
    // 기다리는 동안 연결을 끊었으면 룸 코드를 남기거나 join을 보내지 않습니다.
    if (epoch !== this.sessionEpoch) throw new JoinAbandonedError();
    
    if (!roomInfo.success) {
      throw new Error(roomInfo.error || 'Room not found');
    }

    if (!roomInfo.allowJoin) {
      throw new Error('Room is not accepting new participants');
    }

    // WebSocket으로 룸 조인
    this.roomCode = roomCode;
    const joinMessage = {
      action: 'join',
      roomCode,
      clientId: this.clientId,
      data: {
        role: 'participant'
      }
    };
    verboseLog('Sending join message:', JSON.stringify(joinMessage, null, 2));

    // 조인 확인 대기
    const joined = await this.sendAndAwait(joinMessage, 'joined', roomCode,
      message => message.roomCode === roomCode && !!message.data?.hostId,
      'Join timeout', 'Join failed')
      .catch((error: unknown) => {
        if (!(error instanceof Error) || error.message === 'Join timeout') throw error;
        throw new JoinRejectedError(error.message, roomInfo);
      });
    return { hostId: joined.data!.hostId!, roomCode };
  }

  /**
   * 참가자 강퇴 (호스트)
   */
  kickParticipant(roomCode: string, participantId: string): Promise<void> {
    return kickParticipantRequest(this.transport, roomCode, this.hostToken, participantId);
  }

  /**
   * 룸 삭제 (호스트)
   */
  async deleteRoom(roomCode: string): Promise<void> {
    const token = this.hostToken;
    await deleteRoomRequest(this.transport, roomCode, token);
    // 요청을 기다리는 동안 새 세션이 시작됐으면 그 상태를 지우지 않습니다.
    if (this.hostToken !== token || (this.roomCode !== null && this.roomCode !== roomCode)) return;
    // 룸 코드·호스트 토큰 초기화
    this.roomCode = null;
    this.hostToken = null;
    this.roomExpiresAt = null;
    clearHostRoom();
  }

  /**
   * 시그널링 메시지 전송
   */
  sendSignalingMessage(message: SignalingMessage): void {
    if (!this.socket.isOpen) {
      throw new Error('WebSocket is not connected');
    }

    this.socket.send({
      action: 'signaling',
      roomCode: message.roomCode,
      clientId: this.clientId,
      data: {
        type: message.type,
        to: message.to,
        sdp: message.data.sdp,
        candidate: message.data.candidate
      }
    });
  }

  /**
   * 시그널링 메시지 수신 콜백 등록
   */
  onSignalingMessage(callback: (message: SignalingMessage) => void): void {
    this.signalingCallbacks.push(callback);
  }

  /**
   * 시그널링 메시지 콜백 제거
   */
  offSignalingMessage(callback: (message: SignalingMessage) => void): void {
    const index = this.signalingCallbacks.indexOf(callback);
    if (index > -1) {
      this.signalingCallbacks.splice(index, 1);
    }
  }

  /**
   * 서버 메시지 수신 콜백 등록
   */
  onMessage(action: string, callback: (message: ServerToClientMessage) => void): void {
    if (!this.messageCallbacks.has(action)) {
      this.messageCallbacks.set(action, []);
    }
    this.messageCallbacks.get(action)!.push(callback);
  }

  /**
   * 서버 메시지 콜백 제거
   */
  offMessage(action: string, callback: (message: ServerToClientMessage) => void): void {
    const callbacks = this.messageCallbacks.get(action);
    if (callbacks) {
      const index = callbacks.indexOf(callback);
      if (index > -1) {
        callbacks.splice(index, 1);
      }
    }
  }

  /**
   * 연결 종료
   */
  disconnect(): void {
    this.sessionEpoch += 1;
    this.socket.stopReconnecting();

    if (this.roomCode && this.connected) {
      // 룸 나가기 메시지 전송
      this.socket.send({
        action: 'leave',
        roomCode: this.roomCode,
        clientId: this.clientId
      });
    }

    this.roomCode = null;
    this.hostToken = null;
    this.roomExpiresAt = null;
    this.socket.close();
    clearHostRoom();
  }

  /**
   * 현재 연결 상태
   */
  get connected(): boolean {
    return this.socket.connected;
  }

  /**
   * 현재 룸 코드
   */
  get currentRoomCode(): string | null {
    return this.roomCode;
  }

  /**
   * 클라이언트 ID
   */
  get id(): string {
    return this.clientId;
  }
}
