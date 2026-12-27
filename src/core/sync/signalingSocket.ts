/**
 * 시그널링 WebSocket의 수명: 연결, 제한 시간, 침묵 감시, 재연결, away 상태, 전송
 * 방은 생성자에 받은 SignalingRoom으로만 압니다.
 */

import type { ITransport, IWebSocket } from '../../transport';
import { buildWebSocketUrl } from '../../utils/apiConfig';
import type { ServerToClientMessage } from './signalingMessages';
import { SilenceWatch } from './silenceWatch';

export interface SignalingRoom {
  /** 열려 있는 방의 코드. 방이 없으면 null */
  code(): string | null;
  /** 새 연결에서 방을 되찾습니다. 실패하면 false */
  restore(): Promise<boolean>;
  receive(message: ServerToClientMessage): void;
}

/** 한 번의 연결 시도와 그 소켓 */
interface ConnectionAttempt {
  /** false가 되면 이 시도의 이벤트는 아무 상태도 바꾸지 않습니다. */
  active: boolean;
  settled: boolean;
  socket: IWebSocket | null;
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
  readonly watch: SilenceWatch;
  deadline?: ReturnType<typeof setTimeout>;
}

const OPEN = 1; // WebSocket.OPEN 상수
const CONNECTING = 0;
const CONNECT_TIMEOUT_MS = 10_000;
/** 방이 없을 때의 재시도 횟수이자, 실패를 console.error로 남기는 횟수 */
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY_MS = 1000;
/** 방이 열려 있는 동안의 재연결 간격 상한 */
const MAX_RECONNECT_DELAY_MS = 30_000;

const CLOSED_EARLY = 'WebSocket closed before connection completed';

/**
 * 상세 로그 출력 여부 확인
 */
const isVerboseLogging = (): boolean => {
  const viteEnv = import.meta.env as unknown as Record<string, string | undefined> | undefined;
  const nodeProcess = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process;
  return (viteEnv?.LOG_VERBOSE ?? nodeProcess?.env?.LOG_VERBOSE) === 'true';
};

/**
 * 상세 로그 출력 헬퍼
 */
export const verboseLog = (message: string, ...args: unknown[]): void => {
  if (isVerboseLogging()) {
    console.log(`[SignalingClient] ${message}`, ...args);
  }
};

export class SignalingSocket {
  private readonly transport: ITransport;
  private readonly clientId: string;
  private readonly room: SignalingRoom;
  private ws: IWebSocket | null = null;
  private isConnected = false;
  /** 진행 중이거나 열려 있는 시도 */
  private attempt: ConnectionAttempt | null = null;
  // 중복 연결 방지: 연결 중인 Promise 저장
  private connectingPromise: Promise<void> | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private reconnectEnabled = true;
  /** 방은 열려 있는데 시그널링이 없는 상태 */
  private away = false;
  private awayCallbacks: Array<(away: boolean) => void> = [];
  private restoring: Promise<boolean> | null = null;

  constructor(transport: ITransport, clientId: string, room: SignalingRoom) {
    this.transport = transport;
    this.clientId = clientId;
    this.room = room;
  }

  /** 소켓이 열려 있는지. 열림 처리 전일 수 있습니다. */
  get isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === OPEN;
  }

  get connected(): boolean {
    return this.isConnected && this.isOpen;
  }

  async connect(): Promise<void> {
    if (this.connectingPromise) return this.connectingPromise;
    if (this.connected) return;
    const url = buildWebSocketUrl('/signaling', { clientId: this.clientId });
    this.reconnectEnabled = true;
    this.clearReconnectTimer();
    // 열려 있지 않은데 close를 알리지 않은 이전 연결이 새 연결의 상태를 바꾸지 않게 먼저 버립니다.
    this.cancelAttempt();
    globalThis.window?.addEventListener?.('online', this.handleOnline);
    const attempt = this.startAttempt();
    this.openSocket(attempt, url);
    return attempt.promise;
  }

  send(message: unknown): void {
    if (!this.ws || this.ws.readyState !== OPEN) {
      console.error('[SignalingClient] WebSocket is not connected, readyState:', this.ws?.readyState);
      throw new Error('WebSocket is not connected');
    }

    const messageStr = JSON.stringify(message);
    // hostToken은 로그에 남기지 않는다
    verboseLog('Sending WebSocket message:', messageStr.replace(/"hostToken":"[^"]*"/g, '"hostToken":"[redacted]"'));
    this.ws.send(messageStr);
  }

  /** 자동 재연결을 끕니다. 열린 소켓은 close 전까지 쓸 수 있습니다. */
  stopReconnecting(): void {
    this.reconnectEnabled = false;
    globalThis.window?.removeEventListener?.('online', this.handleOnline);
    this.clearReconnectTimer();
  }

  close(): void {
    this.cancelAttempt();
    this.attempt = null;
    this.ws = null;
    this.isConnected = false;
    this.reconnectAttempts = 0;
    this.setAway(false);
  }

  isAway(): boolean {
    return this.away;
  }

  onAwayChange(callback: (away: boolean) => void): () => void {
    this.awayCallbacks.push(callback);
    return () => {
      this.awayCallbacks = this.awayCallbacks.filter(item => item !== callback);
    };
  }

  /** 끝없이 반복되는 재시도가 콘솔을 채우지 않게 처음 몇 번만 기록합니다. */
  logFailure(...details: unknown[]): void {
    if (this.reconnectAttempts <= MAX_RECONNECT_ATTEMPTS) console.error(...details);
    else verboseLog('Retry failed:', ...details);
  }

  /** 제한 시간이 걸린 새 시도를 만듭니다. 소켓을 만드는 중에도 제한 시간은 흐릅니다. */
  private startAttempt(): ConnectionAttempt {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    const attempt: ConnectionAttempt = {
      active: true,
      settled: false,
      socket: null,
      promise,
      resolve,
      reject,
      // close 이벤트가 오지 않을 수 있으므로 기다리지 않고 일반 종료와 같은 길로 보냅니다.
      watch: new SilenceWatch(() => this.stop(attempt, new Error('WebSocket connection lost'), true)),
    };
    this.connectingPromise = promise;
    this.attempt = attempt;
    attempt.deadline = setTimeout(() => {
      this.stop(attempt, new Error('WebSocket connection timeout: Unable to connect to server. Please check your connection and try again.'), true);
    }, CONNECT_TIMEOUT_MS);
    return attempt;
  }

  private openSocket(attempt: ConnectionAttempt, url: string): void {
    void Promise.resolve().then(() => this.transport.connectWebSocket(url)).then(
      socket => this.attach(attempt, socket),
      error => {
        this.stop(attempt, error instanceof Error ? error : new Error('Failed to create WebSocket connection'), true);
      });
  }

  private attach(attempt: ConnectionAttempt, socket: IWebSocket): void {
    if (!attempt.active) { socket.close(); return; }
    attempt.socket = socket;
    this.ws = socket;
    socket.onopen = () => this.handleOpen(attempt);
    socket.onmessage = event => this.handleData(attempt, event.data);
    socket.onerror = () => this.stop(attempt, new Error('WebSocket connection failed. Please check your connection and try again.'), true);
    socket.onclose = () => this.stop(attempt, new Error(CLOSED_EARLY), true);
    if (socket.readyState === OPEN) this.handleOpen(attempt);
    else if (socket.readyState !== CONNECTING) this.stop(attempt, new Error(CLOSED_EARLY), true);
  }

  private handleOpen(attempt: ConnectionAttempt): void {
    if (!attempt.active || attempt.settled) return;
    this.isConnected = true;
    this.settle(attempt);
    if (!this.room.code()) {
      this.markRecovered();
      return;
    }
    // 방을 되찾기 전에는 재시도 간격을 처음으로 돌리지 않습니다.
    void this.restoreInTurn().then(restored => {
      if (!attempt.active) return;
      if (!restored) return this.stop(attempt, new Error('Failed to restore the room'), true);
      this.markRecovered();
    });
  }

  private handleData(attempt: ConnectionAttempt, data: string): void {
    if (!attempt.active) return;
    attempt.watch.heard();
    try {
      const message = JSON.parse(data) as ServerToClientMessage;
      if (message.action === 'connected') attempt.watch.start(message.data?.heartbeatSeconds);
      this.room.receive(message);
    } catch (error) {
      console.error('[SignalingClient] Error parsing message:', error);
    }
  }

  /** 연결을 기다리는 쪽에 결과를 한 번만 알립니다. */
  private settle(attempt: ConnectionAttempt, error?: Error): void {
    if (attempt.settled) return;
    attempt.settled = true;
    clearTimeout(attempt.deadline);
    if (this.connectingPromise === attempt.promise) this.connectingPromise = null;
    if (error) attempt.reject(error);
    else attempt.resolve();
  }

  /** 시도를 끝내고 상태와 소켓을 정리한 뒤에 재연결을 정합니다. */
  private stop(attempt: ConnectionAttempt, error: Error, reconnect: boolean): void {
    if (!attempt.active) return;
    attempt.active = false;
    attempt.watch.stop();
    this.settle(attempt, error);
    if (this.ws === attempt.socket) this.ws = null;
    this.isConnected = false;
    if (this.attempt === attempt) this.attempt = null;
    attempt.socket?.close();
    if (reconnect) this.reconnectAfterLoss();
  }

  private cancelAttempt(): void {
    if (this.attempt) this.stop(this.attempt, new Error('WebSocket connection canceled'), false);
  }

  private reconnectAfterLoss(): void {
    if (!this.reconnectEnabled) return;
    // 방이 열려 있으면 횟수를 제한하지 않습니다.
    if (this.room.code() !== null) this.setAway(true);
    else if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) return;
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (!this.reconnectEnabled || this.reconnectTimer !== null) {
      return; // 이미 스케줄됨
    }

    this.reconnectAttempts++;
    const delay = Math.min(MAX_RECONNECT_DELAY_MS,
      RECONNECT_DELAY_MS * Math.pow(2, this.reconnectAttempts - 1)); // 지수 백오프
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.reconnectEnabled) return;
      this.reconnect();
    }, delay);
  }

  private reconnect(): void {
    this.connect().catch(error => this.logFailure('[SignalingClient] Reconnect failed:', error));
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer === null) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private handleOnline = (): void => {
    if (this.room.code() === null || !this.reconnectEnabled) return;
    // 진행 중인 시도가 실패해도 곧바로 다시 시도합니다.
    this.reconnectAttempts = 0;
    if (this.reconnectTimer === null) return;
    this.clearReconnectTimer();
    this.reconnect();
  };

  private markRecovered(): void {
    this.reconnectAttempts = 0;
    this.setAway(false);
  }

  private setAway(away: boolean): void {
    if (this.away === away) return;
    this.away = away;
    this.awayCallbacks.forEach(callback => callback(away));
  }

  /** 끊긴 연결의 복원이 남아 있으면 끝난 뒤에 실행해, 방 등록 요청이 겹치지 않게 합니다. */
  private restoreInTurn(): Promise<boolean> {
    const run = () => this.room.restore();
    const next = this.restoring ? this.restoring.then(run) : run();
    this.restoring = next;
    void next.then(() => {
      if (this.restoring === next) this.restoring = null;
    });
    return next;
  }
}
