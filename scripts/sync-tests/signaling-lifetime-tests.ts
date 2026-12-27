/**
 * 시그널링 수명 검증: heartbeat 침묵 감시, 방이 열려 있는 동안의 재연결, 관리자의 방 삭제, 방 세션의 상태와 로그.
 * 시간은 node:test의 mock timers로 진행한다.
 */
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';

import { CollaborationManager } from '../../src/core/sync/CollaborationManager';
import { SignalingClient } from '../../src/core/sync/SignalingClient';
import { setTransport, resetTransport, type IHttpResponse, type IWebSocket } from '../../src/transport';
import { loadHostRoom } from '../../src/core/sync/hostTokenStore';

const storage = new Map<string, string>();
const windowEvents = new EventTarget();
Object.assign(globalThis, {
  sessionStorage: { getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) },
  window: {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    addEventListener: windowEvents.addEventListener.bind(windowEvents),
    removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
  },
});

/** ICE 후보 수집이 끝나지 않아 offer가 2초 제한까지 기다리는 피어 */
class GatheringPeer {
  static all: GatheringPeer[] = [];
  iceGatheringState = 'gathering';
  localDescription = null;
  closed = false;
  constructor() { GatheringPeer.all.push(this); }
  createDataChannel() { return { readyState: 'connecting', close() {} }; }
  async createOffer() { return { type: 'offer', sdp: 'offer' }; }
  async setLocalDescription() {}
  addEventListener() {}
  removeEventListener() {}
  close() { this.closed = true; }
}
Object.assign(globalThis, { RTCPeerConnection: GatheringPeer });
process.env.VITE_API_URL = 'https://example.test';

const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
async function advance(ms: number, step = 500) {
  for (let elapsed = 0; elapsed < ms; elapsed += step) { mock.timers.tick(Math.min(step, ms - elapsed)); await flush(); }
}

/** close()를 불러도 onclose를 알리지 않는, 끊긴 줄 모르는 소켓 */
class FakeSocket implements IWebSocket {
  readyState = 0;
  closed = false;
  sent: Array<{ action: string }> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((error: Error) => void) | null = null;
  onclose: (() => void) | null = null;
  send(data: string) {
    const request = JSON.parse(data) as { action: string; roomCode: string };
    this.sent.push(request);
    if (request.action === 'join') {
      queueMicrotask(() => this.receive({ action: 'joined', roomCode: request.roomCode, data: { hostId: 'host' } }));
    }
    if (request.action === 'register') queueMicrotask(() => this.receive({ action: 'registered', roomCode: request.roomCode }));
  }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
  drop() { this.readyState = 3; this.onclose?.(); }
}

/** online이 false이면 연결이 바로 실패하는 서버 */
function server() {
  const state = { online: true, sockets: [] as FakeSocket[], attempts: [] as number[], requests: [] as string[], status: 200,
    /** 연결 시도와 HTTP 요청이 응답 없이 남는다. */
    holdConnect: false, holdRequest: false,
    authorizations: [] as Array<string | undefined> };
  const response = (): IHttpResponse => ({ ok: state.status < 400, status: state.status,
    json: async () => state.status < 400
      ? { success: true, roomCode: '1234', hostToken: 'secret-token', hostId: 'host', status: 'active', allowJoin: true,
        expiresAt: 9_000_000 } : {},
    text: async () => '' });
  setTransport({
    connectWebSocket: async () => {
      state.attempts.push(Date.now());
      if (!state.online) throw new Error('offline');
      if (state.holdConnect) return new Promise<IWebSocket>(() => {});
      const socket = new FakeSocket();
      state.sockets.push(socket);
      queueMicrotask(() => socket.open());
      return socket;
    },
    request: async options => {
      state.requests.push(options.method ?? 'GET');
      state.authorizations.push(options.headers?.Authorization);
      if (state.holdRequest) {
        return new Promise<IHttpResponse>((_resolve, reject) => options.signal?.addEventListener('abort',
          () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      }
      return response();
    },
  });
  return state;
}

const connected = (heartbeatSeconds?: number) => ({ action: 'connected', data: heartbeatSeconds === undefined ? {} : { heartbeatSeconds } });

test.beforeEach(() => {
  storage.clear();
  mock.method(console, 'warn', () => {});
  mock.method(console, 'error', () => {});
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
});
test.afterEach(() => { GatheringPeer.all = []; mock.restoreAll(); mock.timers.reset(); resetTransport(); });

async function open(state: ReturnType<typeof server>, heartbeatSeconds?: number) {
  const client = new SignalingClient();
  await client.connect();
  state.sockets[0].receive(connected(heartbeatSeconds));
  return client;
}

/** 방을 연 호스트 */
async function host(state: ReturnType<typeof server>) {
  const manager = new CollaborationManager();
  const sessions: Array<[string | null, string | undefined]> = [];
  manager.onSessionChange((code, message) => sessions.push([code, message]));
  await manager.startHosting();
  const client = (manager as unknown as { signalingClient: SignalingClient }).signalingClient;
  state.sockets[0].receive(connected(30));
  return { manager, client, sessions };
}

test('more than two and a half silent intervals lose the connection without waiting for onclose', async () => {
  const state = server();
  const client = await open(state, 30);
  await advance(75_000);
  assert.equal(state.sockets[0].closed, false);
  await advance(500);
  assert.equal(state.sockets[0].closed, true);
  assert.equal(client.connected, false);
  await advance(1000);
  assert.equal(state.sockets.length, 2);
  assert.equal(client.connected, true);

  // 늦게 도착한 이전 연결의 이벤트는 새 연결을 건드리지 않는다.
  state.sockets[0].drop();
  state.sockets[0].onerror?.(new Error('late'));
  state.sockets[0].receive(connected(1));
  await advance(10_000);
  assert.equal(client.connected, true);
  assert.equal(state.sockets.length, 2);
  client.disconnect();
});

test('any message counts as life', async () => {
  const state = server();
  const client = await open(state, 30);
  for (let i = 0; i < 6; i++) {
    await advance(60_000);
    state.sockets[0].receive({ action: i % 2 ? 'heartbeat' : 'participant-left' });
  }
  assert.equal(state.sockets.length, 1);
  assert.equal(client.connected, true);
  client.disconnect();
});

test('a server without heartbeats is not watched', async () => {
  for (const seconds of [undefined, 0]) {
    const state = server();
    const client = await open(state, seconds);
    await advance(600_000, 10_000);
    assert.equal(state.sockets[0].closed, false);
    client.disconnect();
  }
});

test('a check that ran late waits for queued messages before deciding', async () => {
  for (const alive of [true, false]) {
    const state = server();
    const client = await open(state, 30);
    // 잠자기: 예약 시각을 한참 지나 타이머가 실행된다.
    mock.timers.setTime(Date.now() + 600_000);
    mock.timers.tick(0);
    await flush();
    assert.equal(state.sockets[0].closed, false, 'the late check gives a grace period');
    if (alive) state.sockets[0].receive({ action: 'heartbeat' });
    await advance(2000);
    assert.equal(state.sockets[0].closed, !alive);
    client.disconnect();
  }
});

test('disconnect leaves no timer and no online listener behind', async () => {
  const state = server();
  const client = await open(state, 30);
  client.disconnect();
  windowEvents.dispatchEvent(new Event('online'));
  await advance(600_000, 10_000);
  assert.equal(state.sockets.length, 1);
  assert.equal(state.attempts.length, 1);
});

test('without a room reconnecting stops after five attempts', async () => {
  const state = server();
  const client = await open(state);
  state.online = false;
  state.sockets[0].drop();
  await advance(600_000, 1000);
  assert.equal(state.attempts.length, 6);
  client.disconnect();
});

test('an open room keeps reconnecting with a capped delay and quiet logs', async () => {
  const state = server();
  const { manager, client } = await host(state);
  const away: boolean[] = [];
  manager.onSignalingAwayChange(value => away.push(value));
  const errors = mock.method(console, 'error', () => {});
  state.online = false;
  state.sockets[0].drop();
  await advance(600_000);
  const gaps = state.attempts.slice(1).map((at, i) => at - state.attempts[i]).slice(1);
  assert.deepEqual(gaps.slice(0, 6), [2000, 4000, 8000, 16_000, 30_000, 30_000]);
  assert.ok(gaps.length > 15);
  assert.ok(errors.mock.callCount() <= 5, `${errors.mock.callCount()} error lines`);
  assert.equal(manager.isSignalingAway(), true);

  state.online = true;
  await advance(30_000);
  assert.equal(client.connected, true);
  assert.equal(manager.isSignalingAway(), false);
  assert.deepEqual(away, [true, false]);
  assert.equal(manager.getRoomCode(), '1234');
  assert.deepEqual(state.sockets.at(-1)!.sent.map(message => message.action), ['register']);
  manager.disconnect();
});

test('the online event tries at once', async () => {
  const state = server();
  const { manager, client } = await host(state);
  state.online = false;
  state.sockets[0].drop();
  await advance(120_000);
  state.online = true;
  const before = state.attempts.length;
  windowEvents.dispatchEvent(new Event('online'));
  await flush();
  assert.equal(state.attempts.length, before + 1);
  assert.equal(client.connected, true);
  manager.disconnect();
});

test('a re-registration that fails for a while is retried until it succeeds', async () => {
  const state = server();
  const { manager, client } = await host(state);
  state.status = 503;
  state.sockets[0].drop();
  await advance(60_000);
  assert.equal(manager.isSignalingAway(), true);
  assert.ok(state.requests.length >= 4 && state.requests.length <= 8, `${state.requests.length} requests`);
  state.status = 200;
  await advance(31_000);
  assert.equal(manager.isSignalingAway(), false);
  assert.equal(client.connected, true);
  assert.equal(manager.getRoomCode(), '1234');
  manager.disconnect();
});

test('a refused re-registration does not loop', async () => {
  for (const status of [409, 429]) {
    const state = server();
    const { manager, sessions } = await host(state);
    state.status = status;
    state.sockets[0].drop();
    await advance(600_000, 1000);
    assert.equal(state.requests.length, 2, 'one registration and one refused restore');
    assert.equal(state.sockets.length, 2);
    assert.equal(sessions.length, 1);
    assert.equal(manager.getRoomCode(), null);
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  }
});

test('an administrator closing the room ends the session without leaving or deleting', async () => {
  const state = server();
  const { manager, sessions } = await host(state);
  state.sockets[0].receive({ action: 'room-closed', roomCode: '1234', data: { status: 'closed', reason: 'admin' } });
  assert.deepEqual(sessions, [[null, 'An administrator closed the room.']]);
  assert.equal(manager.getRoomCode(), null);
  assert.equal(manager.getIsHost(), false);
  assert.equal(loadHostRoom(manager.getClientId()), null);
  assert.deepEqual(state.sockets[0].sent.map(message => message.action), ['register']);
  assert.deepEqual(state.requests, ['POST']);
  await advance(600_000, 10_000);
  assert.equal(state.sockets.length, 1);
});

test('a room-closed without a reason is left to the screen', async () => {
  const state = server();
  const { manager, sessions } = await host(state);
  state.sockets[0].receive({ action: 'room-closed', roomCode: '1234', data: { status: 'closed' } });
  assert.deepEqual(sessions, []);
  assert.equal(manager.getRoomCode(), '1234');
  manager.disconnect();
});

/** 참가 결과를 기록하는 게스트. 참가는 ICE 수집에서 멈춘다. */
async function joiningGuest() {
  const state = server();
  const manager = new CollaborationManager();
  const notices: Array<string | undefined> = [];
  manager.onSessionChange((_code, message) => notices.push(message));
  const join = (code: string) => {
    const result = { settled: '' };
    manager.joinRoom(code).then(() => { result.settled = 'joined'; }, (error: Error) => { result.settled = error.name; });
    return result;
  };
  const offers = () => state.sockets.flatMap(socket => socket.sent).filter(message => message.action === 'signaling');
  return { state, manager, notices, join, offers };
}

test('a room closed by an administrator while the offer is gathering leaves only that notice', async () => {
  const { state, manager, notices, join, offers } = await joiningGuest();
  const abandoned = join('1234');
  await flush();
  assert.equal(GatheringPeer.all.length, 1, 'the join waits for ICE gathering');
  state.sockets[0].receive({ action: 'room-closed', roomCode: '1234', data: { status: 'closed', reason: 'admin' } });
  await advance(60_000);
  assert.equal(abandoned.settled, 'JoinAbandonedError');
  assert.deepEqual(notices, ['An administrator closed the room.']);
  assert.equal(manager.getRoomCode(), null);
  assert.equal(GatheringPeer.all.length, 1);
  assert.equal(offers().length, 0);
});

test('an abandoned join does not touch the join started right after it', async () => {
  const { manager, join, offers } = await joiningGuest();
  const abandoned = join('1234');
  await flush();
  manager.disconnect();
  await advance(1000);
  const next = join('5678');
  await flush();
  await advance(2500);
  assert.equal(abandoned.settled, 'JoinAbandonedError');
  assert.equal(next.settled, 'joined');
  assert.equal(manager.getRoomCode(), '5678');
  assert.equal(GatheringPeer.all[1].closed, false);
  assert.equal(offers().length, 1);
  manager.disconnect();
});

test('a join abandoned while the room is looked up sends nothing', async () => {
  const { state, manager, join } = await joiningGuest();
  const abandoned = join('1234');
  manager.disconnect();
  await advance(10_000);
  assert.equal(abandoned.settled, 'JoinAbandonedError');
  assert.equal(manager.getRoomCode(), null);
  assert.equal(GatheringPeer.all.length, 0);
  assert.deepEqual(state.sockets.flatMap(socket => socket.sent), []);
});

/** CollaborationManager 없이 방을 연 클라이언트 */
async function registered(state: ReturnType<typeof server>) {
  const client = await open(state);
  await client.registerRoom('host');
  return client;
}

test('a second connect shares the pending attempt and a connected client does nothing', async () => {
  const state = server();
  const client = new SignalingClient();
  await Promise.all([client.connect(), client.connect()]);
  await client.connect();
  assert.equal(state.attempts.length, 1);
  client.disconnect();

  const canceled = Promise.all([client.connect(), client.connect()].map(pending => assert.rejects(pending, /canceled/)));
  client.disconnect();
  await canceled;
  assert.equal(state.attempts.length, 2);
});

test('a half closed socket is dropped before the next attempt starts', async () => {
  const state = server();
  const client = await open(state);
  state.sockets[0].readyState = 2;
  const next = client.connect();
  assert.equal(state.sockets[0].closed, true);
  await next;
  await advance(60_000);
  assert.equal(state.attempts.length, 2);
  assert.equal(client.connected, true);
  client.disconnect();
});

test('away listeners see a connection that is already torn down', async () => {
  const state = server();
  const client = await registered(state);
  const seen: boolean[][] = [];
  client.onAwayChange(away => seen.push([away, client.connected, state.sockets[0].closed]));
  state.sockets[0].drop();
  assert.deepEqual(seen, [[true, false, true]]);
  client.disconnect();
});

test('restores never overlap and the backoff resets only after the room is restored', async () => {
  const state = server();
  const client = await registered(state);
  const finish: Array<() => void> = [];
  client.onRoomRestore(() => new Promise<void>(resolve => { finish.push(resolve); }));
  state.sockets[0].drop();
  await advance(1000);
  assert.equal(finish.length, 1);
  assert.equal(client.isAway(), true);

  state.sockets[1].drop();
  await advance(1500);
  assert.equal(state.sockets.length, 2, 'the delay keeps growing until the room is back');
  await advance(500);
  assert.equal(state.sockets.length, 3);
  assert.equal(finish.length, 1, 'the second restore waits for the first');
  finish[0]();
  await flush();
  assert.equal(finish.length, 2);
  assert.equal(client.isAway(), true);
  finish[1]();
  await flush();
  assert.equal(client.isAway(), false);
  client.disconnect();
});

test('the silence watch starts once per socket and any payload counts as life', async () => {
  const state = server();
  const client = await open(state, 30);
  state.sockets[0].receive(connected(1));
  await advance(60_000);
  assert.equal(state.sockets[0].closed, false, 'the first interval stays');
  state.sockets[0].onmessage?.({ data: 'not json' });
  await advance(75_000);
  assert.equal(state.sockets[0].closed, false, 'an unreadable message still counts');
  await advance(500);
  assert.equal(state.sockets[0].closed, true);
  client.disconnect();
});

test('the online event restarts the backoff while an attempt is still running', async () => {
  const state = server();
  const client = await registered(state);
  state.online = false;
  state.sockets[0].drop();
  await advance(60_000);
  state.online = true;
  state.holdConnect = true;
  await advance(2000); // 61秒目の試行が応答待ちになる。
  const before = state.attempts.length;
  windowEvents.dispatchEvent(new Event('online'));
  await flush();
  assert.equal(state.attempts.length, before);
  await advance(9000);
  await advance(1000);
  assert.equal(state.attempts.length, before + 1);
  client.disconnect();
});

test('restore, room creation and server errors stop being logged after five attempts', async () => {
  const state = server();
  const { manager, client } = await host(state);
  state.status = 503;
  state.sockets[0].drop();
  await advance(40_000);
  const errors = mock.method(console, 'error', () => {});
  const requests = state.requests.length;
  await advance(600_000);
  assert.ok(state.requests.length > requests);
  assert.equal(errors.mock.callCount(), 0);

  client.onRoomRestore(() => new Promise<void>(() => {}));
  await advance(31_000);
  assert.equal(client.connected, true);
  state.sockets.at(-1)!.receive({ action: 'error', error: 'boom' });
  assert.equal(errors.mock.callCount(), 0);
  manager.disconnect();
});

test('a failed register keeps a room code only when a room was already open', async () => {
  const state = server();
  const client = await open(state);
  const socket = state.sockets[0];
  const atSend: unknown[] = [];
  let refuse = true;
  socket.send = () => {
    atSend.push([client.currentRoomCode, loadHostRoom('host')?.hostToken, client.getRoomExpiresAt()]);
    queueMicrotask(() => socket.receive(refuse ? { action: 'error', error: 'No' } : { action: 'registered', roomCode: '1234' }));
  };
  await assert.rejects(client.registerRoom('host'), /No/);
  assert.equal(client.currentRoomCode, null);
  assert.deepEqual(atSend, [['1234', 'secret-token', 9_000_000]], 'stored before register is sent');
  refuse = false;
  await client.registerRoom('host');
  refuse = true;
  await assert.rejects(client.registerRoom('host'), /No/);
  assert.equal(client.currentRoomCode, '1234');
  client.disconnect();
});

test('a closed or expired room loses its token before the listeners run', async () => {
  for (const [action, reason, room] of [['room-closed', undefined, '1234'], ['room-closed', 'admin', null],
    ['room-session-expired', undefined, '1234']] as const) {
    const state = server();
    const client = await registered(state);
    const seen: unknown[] = [];
    client.onMessage(action, () => {
      seen.push([client.currentRoomCode, client.getRoomExpiresAt(), loadHostRoom('host')]);
      void client.allowJoin('1234');
    });
    state.sockets[0].receive({ action, roomCode: '1234', data: { reason } });
    await flush();
    assert.deepEqual(seen, [[room, null, null]]);
    assert.equal(state.authorizations.at(-1), undefined);
    client.disconnect();
  }
});

test('disconnect sends leave before closing and forgets the room', async () => {
  const state = server();
  const client = await registered(state);
  const socket = state.sockets[0];
  let sentAtClose: string[] = [];
  socket.close = () => { sentAtClose = socket.sent.map(message => message.action); };
  client.disconnect();
  assert.deepEqual(sentAtClose, ['register', 'leave']);
  assert.equal(client.currentRoomCode, null);
  assert.equal(client.getRoomExpiresAt(), null);
  assert.equal(loadHostRoom('host'), null);
  await client.allowJoin('1234');
  assert.equal(state.authorizations.at(-1), undefined);
});

test('deleting another room leaves the current session alone', async () => {
  const state = server();
  const client = await registered(state);
  await client.deleteRoom('9999');
  assert.equal(client.currentRoomCode, '1234');
  assert.equal(loadHostRoom('host')?.hostToken, 'secret-token');
  client.disconnect();
});

test('a room creation without an answer is aborted after ten seconds', async () => {
  const state = server();
  const client = await open(state);
  state.holdRequest = true;
  let failure = '';
  client.registerRoom('host').catch((error: Error) => { failure = error.message; });
  await flush();
  await advance(9500);
  assert.equal(failure, '');
  await advance(500);
  assert.equal(failure, 'Server did not respond. Please check your connection and try again.');
  client.disconnect();
});

test('verbose logs never carry the host token', async () => {
  const lines: string[] = [];
  mock.method(console, 'log', (...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
  process.env.LOG_VERBOSE = 'true';
  try {
    const state = server();
    const client = await registered(state);
    await client.registerRoom('host');
    client.disconnect();
  } finally {
    delete process.env.LOG_VERBOSE;
  }
  assert.ok(lines.some(line => line.includes('[redacted]')));
  assert.ok(lines.every(line => !line.includes('secret-token')));
});
