/**
 * 소리 전송 검증: 요청과 응답, 호스트 중계, 순서, 이어받기, 틀린 데이터, 한도, 이전 클라이언트.
 * 데이터 채널과 소리 보관소는 모의 객체를 사용한다.
 */
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import {
  BLOCK_BYTES, BUFFER_HIGH, CHUNK_BYTES, DOWNLOADS_PER_PEER, MAX_RETRY_MS, RETRY_MS, SoundTransfer, soundHash, STALL_MS, UPLOADS_PER_PEER,
  type SoundChannel, type SoundShelf,
} from '../../src/core/sync/soundTransfer';
import { WebRTCManager } from '../../src/core/sync/WebRTCManager';
import type { ProjectAudioFile } from '../../src/types/project';
import { wavBytes } from '../unit-tests/song-wav';

type Sent = Record<string, unknown> & { type: string };

class FakeChannel implements SoundChannel {
  readyState = 'open';
  bufferedAmount = 0;
  peakBuffered = 0;
  bufferedAmountLowThreshold = 0;
  binaryType = 'blob';
  onopen: (() => void) | null = null;
  onbufferedamountlow: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  other!: FakeChannel;
  /** 보낸 제어 메시지와 데이터 바이트 */
  control: Sent[] = [];
  dataBytes = 0;

  send(data: string | ArrayBuffer): void {
    assert.equal(this.readyState, 'open');
    const size = typeof data === 'string' ? data.length : data.byteLength;
    if (typeof data === 'string') this.control.push(JSON.parse(data));
    else this.dataBytes += size - 4;
    this.bufferedAmount += size;
    this.peakBuffered = Math.max(this.peakBuffered, this.bufferedAmount);
    const copy = typeof data === 'string' ? data : data.slice(0);
    setImmediate(() => {
      const before = this.bufferedAmount;
      this.bufferedAmount -= size;
      if (this.readyState !== 'open') return;
      this.other.onmessage?.({ data: copy });
      if (before > this.bufferedAmountLowThreshold && this.bufferedAmount <= this.bufferedAmountLowThreshold) {
        this.onbufferedamountlow?.();
      }
    });
  }
  close(): void {
    this.readyState = 'closed';
    if (this.other) this.other.readyState = 'closed';
  }
  of(type: string) { return this.control.filter(message => message.type === type); }
}

interface Member {
  transfer: SoundTransfer;
  shelf: SoundShelf;
  list: ProjectAudioFile[];
  data: Map<string, Blob>;
  used: Set<string>;
  warnings: string[];
  free: number | null;
  changed(): void;
}

const all: Member[] = [];

function member(sounds: Array<{ entry: ProjectAudioFile; data?: Blob }> = []): Member {
  const listeners = new Set<() => void>();
  const value = {
    list: sounds.map(sound => sound.entry),
    data: new Map(sounds.filter(sound => sound.data).map(sound => [sound.entry.id, sound.data!])),
    used: new Set(sounds.map(sound => sound.entry.id)),
    warnings: [] as string[],
    free: null as number | null,
    changed: () => listeners.forEach(listener => listener()),
  } as Member;
  value.shelf = {
    missing: () => value.list.filter(entry => value.used.has(entry.id) && !value.data.has(entry.id)),
    listed: id => value.list.find(entry => entry.id === id),
    has: id => value.data.has(id),
    open: async id => value.data.get(id) ?? null,
    save: async (id, data) => { value.data.set(id, data); value.changed(); },
    freeBytes: async () => value.free,
    onChange: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  value.transfer = new SoundTransfer({ shelf: value.shelf, warn: message => value.warnings.push(message) });
  all.push(value);
  return value;
}

test.beforeEach(() => { mock.method(console, 'warn', () => {}); });
test.afterEach(() => { mock.timers.reset(); mock.restoreAll(); for (const one of all.splice(0)) one.transfer.dispose(); });

function sound(id: string, bytes: number) {
  const frames = (bytes - 44) / 2;
  const data = new Blob([wavBytes(frames)]);
  const entry: ProjectAudioFile = {
    id, file: `${id}.wav`, originalName: `${id}.wav`, sampleRate: 8000, channels: 1, frames, byteLength: data.size,
  };
  return { entry, data };
}
const without = ({ entry }: { entry: ProjectAudioFile }) => ({ entry: { ...entry } });

/** 두 사람을 잇습니다. 돌려주는 것은 각자가 보내는 쪽의 채널입니다. */
function link(host: Member, guest: Member, guestId: string) {
  const up = new FakeChannel();
  const down = new FakeChannel();
  up.other = down;
  down.other = up;
  host.transfer.setPeer(guestId, down);
  guest.transfer.setPeer('host', up);
  const cut = () => {
    down.close();
    host.transfer.setPeer(guestId, null);
    guest.transfer.setPeer('host', null);
  };
  return { fromHost: down, fromGuest: up, cut };
}

async function until(condition: () => boolean, label = 'condition'): Promise<void> {
  const end = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > end) assert.fail(`Timed out: ${label}`);
    await new Promise(resolve => setImmediate(resolve));
  }
}
const idle = async () => { for (let i = 0; i < 100; i++) await new Promise(resolve => setImmediate(resolve)); };

async function same(a: Blob | undefined, b: Blob): Promise<void> {
  assert.ok(a, 'the sound is stored');
  assert.ok(Buffer.from(await a.arrayBuffer()).equals(Buffer.from(await b.arrayBuffer())), 'same bytes');
}

test('a missing sound is asked for, sent in small chunks under flow control and confirmed', async () => {
  const take = sound('take', 3 * BLOCK_BYTES + 1000);
  const host = member([without(take)]);
  const guest = member([take]);
  const { fromHost, fromGuest } = link(host, guest, 'a');
  const percents: number[] = [];
  await until(() => {
    percents.push(host.transfer.status().receiving.take ?? -1);
    return host.data.has('take') && guest.transfer.status().sending === 0;
  });
  await same(host.data.get('take'), take.data);
  assert.deepEqual(fromHost.of('want').map(m => [m.id, m.offset]), [['take', 0]]);
  assert.equal(fromHost.of('done').length, 1);
  assert.ok(percents.some(percent => percent > 0 && percent < 100));
  assert.deepEqual(host.transfer.status(), { receiving: {}, sending: 0 });
  // 대기열은 한도를 조각 하나보다 넘지 않습니다.
  assert.ok(fromGuest.peakBuffered <= BUFFER_HIGH + CHUNK_BYTES + 4 + 1024, String(fromGuest.peakBuffered));
});

test('the host relays a sound while it is still receiving it, to two guests that ask at once', async () => {
  const take = sound('take', 8 * BLOCK_BYTES);
  const host = member([without(take)]);
  const source = member([take]);
  const second = member([without(take)]);
  const third = member([without(take)]);
  const links = [link(host, second, 'b'), link(host, third, 'c')];
  await until(() => links.every(l => l.fromHost.of('none').length === 1), 'both wait');
  link(host, source, 'a');
  await until(() => links.every(l => l.fromHost.dataBytes > 0), 'relay starts');
  assert.equal(host.data.has('take'), false, 'the host has not finished yet');
  await until(() => second.data.has('take') && third.data.has('take'));
  await same(second.data.get('take'), take.data);
  await same(third.data.get('take'), take.data);
  assert.ok(host.data.has('take'));
  assert.equal([...second.warnings, ...third.warnings, ...host.warnings].length, 0);
});

test('a host whose song does not use the sound still passes it on', async () => {
  const take = sound('take', 8 * BLOCK_BYTES);
  const host = member([without(take)]);
  host.used.clear();
  const source = member([take]);
  const waiting = member([without(take)]);
  link(host, waiting, 'b');
  link(host, source, 'a');
  await until(() => waiting.data.has('take'));
  await same(waiting.data.get('take'), take.data);
});

test('a guest that joins later gets the sound from the host', async () => {
  const take = sound('take', BLOCK_BYTES + 500);
  const host = member([take]);
  const late = member([without(take)]);
  link(host, late, 'late');
  await until(() => late.data.has('take'));
  await same(late.data.get('take'), take.data);
});

test('smaller sounds are asked for first, two at a time', async () => {
  const sounds = [sound('large', 4 * BLOCK_BYTES), sound('small', 1000), sound('middle', 2000)];
  const host = member(sounds);
  const guest = member(sounds.map(without));
  const { fromGuest } = link(host, guest, 'a');
  await until(() => fromGuest.of('want').length === DOWNLOADS_PER_PEER);
  assert.deepEqual(fromGuest.of('want').map(m => m.id), ['small', 'middle']);
  await until(() => guest.data.size === 3);
  assert.deepEqual(fromGuest.of('want').map(m => m.id), ['small', 'middle', 'large']);
});

test('after a lost connection the transfer goes on at the last whole block', async () => {
  const take = sound('take', 12 * BLOCK_BYTES);
  const host = member([without(take)]);
  const guest = member([take]);
  const first = link(host, guest, 'a');
  await until(() => first.fromGuest.dataBytes > 3 * BLOCK_BYTES);
  first.cut();
  await idle();
  assert.equal(host.data.has('take'), false, 'no part is stored');
  assert.deepEqual(host.transfer.status(), { receiving: {}, sending: 0 });
  const second = link(host, guest, 'a');
  await until(() => host.data.has('take'));
  const [want] = second.fromHost.of('want');
  assert.ok((want.offset as number) >= 2 * BLOCK_BYTES && (want.offset as number) % BLOCK_BYTES === 0, String(want.offset));
  assert.equal(second.fromGuest.dataBytes, take.data.size - (want.offset as number));
  await same(host.data.get('take'), take.data);
});

test('a relay that loses its source tells the waiting guest and resumes when the source returns', async () => {
  const take = sound('take', 12 * BLOCK_BYTES);
  const host = member([without(take)]);
  const source = member([take]);
  const waiting = member([without(take)]);
  const toSource = link(host, source, 'a');
  const toWaiting = link(host, waiting, 'b');
  await until(() => toWaiting.fromHost.dataBytes > BLOCK_BYTES, 'relay');
  toSource.cut();
  await until(() => toWaiting.fromHost.of('none').length > 0, 'told');
  assert.equal(waiting.data.has('take'), false);
  link(host, source, 'a');
  await until(() => waiting.data.has('take'));
  await same(waiting.data.get('take'), take.data);
  assert.ok((toWaiting.fromGuest.of('want').at(-1)!.offset as number) > 0);
});

test('a partial with another hash is dropped and the sound starts again', async () => {
  const take = sound('take', 6 * BLOCK_BYTES);
  const changed = new Uint8Array(await take.data.arrayBuffer());
  changed[1000] ^= 1;
  const host = member([without(take)]);
  const first = member([take]);
  const other = member([{ entry: take.entry, data: new Blob([changed]) }]);
  const a = link(host, first, 'a');
  await until(() => a.fromGuest.dataBytes > 3 * BLOCK_BYTES);
  a.cut();
  const b = link(host, other, 'b');
  await until(() => host.data.has('take'));
  await same(host.data.get('take'), new Blob([changed]));
  assert.equal(b.fromHost.of('want').at(-1)!.offset, 0);
});

test('a sound nobody has stays missing and is asked for again when somebody joins', async () => {
  const take = sound('take', 1000);
  const host = member([without(take)]);
  const empty = member([without(take)]);
  const a = link(host, empty, 'a');
  await until(() => a.fromHost.of('none').length === 1 && a.fromGuest.of('none').length === 1);
  await idle();
  assert.equal(a.fromHost.of('want').length, 1, 'no repeated requests');
  const owner = member([take]);
  link(host, owner, 'b');
  await until(() => empty.data.has('take'));
});

test('removing the clip cancels, and putting it back resumes', async () => {
  const take = sound('take', 12 * BLOCK_BYTES);
  const host = member([take]);
  const guest = member([without(take)]);
  const { fromHost, fromGuest } = link(host, guest, 'a');
  await until(() => fromHost.dataBytes > 3 * BLOCK_BYTES);
  guest.used.clear();
  guest.changed();
  await until(() => fromGuest.of('cancel').length === 1);
  await idle();
  const sent = fromHost.dataBytes;
  await idle();
  assert.equal(fromHost.dataBytes, sent, 'nothing more is sent');
  assert.equal(host.transfer.status().sending, 0);
  guest.used.add('take');
  guest.changed();
  await until(() => guest.data.has('take'));
  assert.ok((fromGuest.of('want').at(-1)!.offset as number) > 0);
  await same(guest.data.get('take'), take.data);
});

test('a project without the sound ends its transfer and drops the part', async () => {
  const take = sound('take', 12 * BLOCK_BYTES);
  const host = member([take]);
  const guest = member([without(take)]);
  const { fromHost, fromGuest } = link(host, guest, 'a');
  await until(() => fromHost.dataBytes > 2 * BLOCK_BYTES);
  const [entry] = guest.list.splice(0);
  guest.changed();
  await until(() => fromGuest.of('cancel').length === 1);
  await idle();
  guest.list.push(entry);
  guest.changed();
  await until(() => guest.data.has('take'));
  assert.equal(fromGuest.of('want').at(-1)!.offset, 0);
});

test('a sound that does not fit in the storage is not asked for', async () => {
  const take = sound('take', 1000);
  const host = member([take]);
  const guest = member([without(take)]);
  guest.free = 999;
  const { fromGuest } = link(host, guest, 'a');
  await until(() => guest.warnings.length === 1);
  await idle();
  assert.match(guest.warnings[0], /Not enough browser storage/);
  assert.equal(fromGuest.of('want').length, 0);
});

test('a file that differs from the project list is not offered', async () => {
  const take = sound('take', 1000);
  const host = member([{ entry: take.entry, data: new Blob([new Uint8Array(1000)]) }]);
  const guest = member([without(take)]);
  const { fromHost } = link(host, guest, 'a');
  await until(() => fromHost.of('none').length === 1);
  assert.equal(fromHost.of('offer').length, 0);
});

/** 손으로 만든 상대. 받은 메시지를 보고 무엇이든 답합니다. */
function rogue(victim: Member) {
  const mine = new FakeChannel();
  const theirs = new FakeChannel();
  mine.other = theirs;
  theirs.other = mine;
  const received: Sent[] = [];
  mine.onmessage = event => { if (typeof event.data === 'string') received.push(JSON.parse(event.data)); };
  victim.transfer.setPeer('rogue', theirs);
  return {
    channel: mine, received,
    say: (message: object) => mine.send(JSON.stringify(message)),
    data(req: number, bytes: number) {
      const frame = new Uint8Array(4 + bytes);
      new DataView(frame.buffer).setUint32(0, req);
      mine.send(frame.buffer);
    },
    stopped: () => until(() => theirs.readyState === 'closed', 'stopped'),
  };
}

const wanted = async (peer: ReturnType<typeof rogue>) => {
  await until(() => peer.received.some(m => m.type === 'want'));
  return peer.received.find(m => m.type === 'want')!.req as number;
};

const HASH = 'a'.repeat(64);
const attacks: Array<[string, (peer: ReturnType<typeof rogue>, req: number) => void]> = [
  ['data nobody asked for', peer => peer.data(999, 10)],
  ['data before the offer', (peer, req) => peer.data(req, 10)],
  ['an offer nobody asked for', peer => peer.say({ type: 'offer', req: 999, size: 1000, hash: HASH })],
  ['a wrong size', (peer, req) => peer.say({ type: 'offer', req, size: 2000, hash: HASH })],
  ['more data than offered', (peer, req) => {
    peer.say({ type: 'offer', req, size: 1000, hash: HASH });
    peer.data(req, 1001);
  }],
  ['a wrong hash', (peer, req) => {
    peer.say({ type: 'offer', req, size: 1000, hash: HASH });
    peer.data(req, 1000);
  }],
  ['an oversized chunk', (peer, req) => peer.data(req, 64 * 1024 + 1)],
  ['an oversized control message', peer => peer.say({ type: 'have', id: 'x'.repeat(600) })],
  ['an unknown message', peer => peer.say({ type: 'push', req: 1 })],
  ['text that is not JSON', peer => peer.channel.send('hello' as never)],
  ['an offset inside a block', peer => peer.say({ type: 'want', req: 1, id: 'take', offset: 7 })],
  ['an invalid sound ID', peer => peer.say({ type: 'want', req: 1, id: '../etc', offset: 0 })],
];

for (const [name, attack] of attacks) {
  test(`a peer that sends ${name} is stopped and nothing is stored`, async () => {
    const take = sound('take', 1000);
    const host = member([without(take)]);
    const peer = rogue(host);
    const req = await wanted(peer);
    // 가짜 채널은 JSON이 아닌 글을 기록할 수 없어 직접 넣습니다.
    if (name === 'text that is not JSON') setImmediate(() => peer.channel.other.onmessage?.({ data: 'hello' }));
    else attack(peer, req);
    await peer.stopped();
    assert.equal(host.data.size, 0);
    assert.equal(host.warnings.length, 1);
    // 같은 상대가 다시 이어도 받지 않습니다.
    const again = new FakeChannel();
    again.other = new FakeChannel();
    host.transfer.setPeer('rogue', again);
    assert.equal(again.readyState, 'closed');
  });
}

test('too many open requests stop the peer', async () => {
  const sounds = Array.from({ length: UPLOADS_PER_PEER + 1 }, (_, i) => sound(`s${i}`, 4 * BLOCK_BYTES));
  const host = member(sounds);
  const peer = rogue(host);
  sounds.forEach((one, index) => peer.say({ type: 'want', req: index + 1, id: one.entry.id, offset: 0 }));
  await peer.stopped();
});

test('an unknown sound is answered with none', async () => {
  const host = member([]);
  const peer = rogue(host);
  peer.say({ type: 'want', req: 1, id: 'nothing', offset: 0 });
  await until(() => peer.received.some(m => m.type === 'none'));
  assert.equal(peer.channel.readyState, 'open');
});

test('a late answer to a cancelled request is ignored', async () => {
  const take = sound('take', 1000);
  const host = member([without(take)]);
  const peer = rogue(host);
  const req = await wanted(peer);
  host.used.clear();
  host.changed();
  await until(() => peer.received.some(m => m.type === 'cancel'));
  peer.say({ type: 'offer', req, size: 1000, hash: await soundHash(take.data) });
  peer.data(req, 1000);
  await idle();
  assert.equal(peer.channel.readyState, 'open');
  assert.equal(host.warnings.length, 0);
});

test('a sound that is not in the list is not given away', async () => {
  const take = sound('take', 1000);
  const host = member([take]);
  host.list.splice(0);
  const peer = rogue(host);
  peer.say({ type: 'want', req: 1, id: 'take', offset: 0 });
  await until(() => peer.received.some(m => m.type === 'none'));
});

test('a request that brings no data is given up', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const take = sound('take', 1000);
  const host = member([without(take)]);
  const peer = rogue(host);
  await wanted(peer);
  mock.timers.tick(STALL_MS);
  await idle();
  mock.timers.reset();
  assert.deepEqual(peer.received.map(m => m.type), ['want', 'cancel']);
});

/** 블록을 읽을 때 `read`를 거치는 파일. 몇 번째 읽기인지 알려 줍니다. 처음은 해시를 구할 때입니다. */
function flaky(data: Blob, read: (nth: number, block: () => Promise<ArrayBuffer>) => Promise<ArrayBuffer>): Blob {
  let nth = 0;
  return {
    size: data.size,
    slice: (from: number, to: number) => to - from < BLOCK_BYTES ? data.slice(from, to)
      : { arrayBuffer: () => read(++nth, () => data.slice(from, to).arrayBuffer()) },
  } as unknown as Blob;
}
const unreadable = () => Promise.reject(new DOMException('busy', 'NotReadableError'));

test('a request answered while another read is pending is sent too', async () => {
  const first = sound('first', 1000);
  const second = sound('second', 2000);
  const host = member([first, second]);
  let release = () => {};
  let reading = false;
  const held = new Promise<void>(resolve => { release = resolve; });
  const slow = flaky(first.data, async (nth, block) => {
    if (nth === 2) { reading = true; await held; }
    return block();
  });
  host.shelf.open = async id => id === 'first' ? slow : second.data;
  const peer = rogue(host);
  peer.say({ type: 'want', req: 1, id: 'first', offset: 0 });
  await until(() => reading, 'reading');
  peer.say({ type: 'cancel', req: 1 });
  peer.say({ type: 'want', req: 2, id: 'second', offset: 0 });
  await until(() => peer.received.some(m => m.type === 'offer' && m.req === 2), 'second offer');
  release();
  await until(() => peer.channel.other.dataBytes === second.data.size, 'second data');
});

test('a request that brought no data is made again after a growing pause', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const take = sound('take', 1000);
  const host = member([without(take)]);
  const peer = rogue(host);
  const count = (type: string) => peer.received.filter(m => m.type === type).length;
  const pass = async (ms: number) => { mock.timers.tick(ms); await idle(); };
  await wanted(peer);
  await pass(STALL_MS);
  await pass(RETRY_MS);
  assert.equal(count('want'), 2);
  await pass(STALL_MS);
  await pass(RETRY_MS);
  assert.equal(count('want'), 2, 'the pause grows');
  await pass(RETRY_MS);
  assert.equal(count('want'), 3);
  // 없다고 답한 상대에게는 `have`가 올 때까지 다시 묻지 않습니다.
  peer.say({ type: 'none', req: peer.received.filter(m => m.type === 'want').at(-1)!.req });
  await idle();
  await pass(MAX_RETRY_MS);
  assert.equal(count('want'), 3);
  assert.equal(host.warnings.length, 0);
  mock.timers.reset();
});

test('one unreadable sound does not stop the others and is asked for again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const broken = sound('broken', 1000);
  const fine = sound('fine', 3 * BLOCK_BYTES);
  const host = member([without(broken), without(fine)]);
  const guest = member([broken, fine]);
  const once = flaky(broken.data, (nth, block) => nth === 2 ? unreadable() : block());
  guest.shelf.open = async id => id === 'broken' ? once : fine.data;
  link(host, guest, 'a');
  await until(() => host.data.has('fine'), 'the other sound');
  assert.equal(host.data.has('broken'), false);
  await idle();
  mock.timers.tick(RETRY_MS);
  await until(() => host.data.has('broken'), 'asked again');
  await same(host.data.get('broken'), broken.data);
  assert.equal(host.warnings.length + guest.warnings.length, 0);
  mock.timers.reset();
});

test('a failed read is not remembered as the hash of the sound', async () => {
  const take = sound('take', 1000);
  const host = member([take]);
  const once = flaky(take.data, (nth, block) => nth === 1 ? unreadable() : block());
  host.shelf.open = async () => once;
  const peer = rogue(host);
  peer.say({ type: 'want', req: 1, id: 'take', offset: 0 });
  await until(() => peer.received.some(m => m.type === 'none'), 'first answer');
  peer.say({ type: 'want', req: 2, id: 'take', offset: 0 });
  await until(() => peer.received.length === 2, 'second answer');
  assert.equal(peer.received[1].type, 'offer');
});

/** 채널을 만드는지만 보는 연결 */
function fakeConnection() {
  const created: string[] = [];
  return { created, connection: {
    createDataChannel: (label: string) => { created.push(label); return { label, close() {} }; },
    close() {},
  } };
}

type Internals = {
  hostConnection: unknown;
  guestConnections: Map<string, unknown>;
  setupDataChannel(channel: unknown, id: string): void;
};

test('a guest opens the sound channel only when the host says it can', () => {
  for (const sounds of [undefined, 1]) {
    const manager = new WebRTCManager('guest', false, { iceServers: [] });
    const { created, connection } = fakeConnection();
    const channel = { onmessage: null as null | ((event: { data: string }) => void), close() {} };
    const inside = manager as unknown as Internals;
    inside.hostConnection = { id: 'host', connection, dataChannel: channel };
    inside.setupDataChannel(channel, 'host');
    const seen: string[] = [];
    manager.onSoundChannel((id, value) => seen.push(`${id}:${value ? 'open' : 'closed'}`));
    const state = { id: `state-${sounds}`, type: 'initial-state', from: 'host', timestamp: 1, ...(sounds && { sounds }) };
    channel.onmessage!({ data: JSON.stringify(state) });
    channel.onmessage!({ data: JSON.stringify({ ...state, id: 'again' }) });
    assert.deepEqual(created, sounds ? ['sounds'] : []);
    manager.disconnect();
    assert.deepEqual(seen, sounds ? ['host:open', 'host:closed'] : []);
  }
});

test('the host keeps the sync channel when a guest adds the sound channel', async () => {
  const previous = { peer: globalThis.RTCPeerConnection, description: globalThis.RTCSessionDescription };
  let ondatachannel: ((event: { channel: unknown }) => void) | null = null;
  Object.assign(globalThis, {
    RTCPeerConnection: class {
      iceGatheringState = 'complete';
      connectionState = 'new';
      set ondatachannel(value: (event: { channel: unknown }) => void) { ondatachannel = value; }
      async setRemoteDescription() {}
      async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
      async setLocalDescription() {}
      close() {}
    },
    RTCSessionDescription: class {},
  });
  try {
    const manager = new WebRTCManager('host', true, { iceServers: [] });
    await manager.addGuest('guest', { type: 'offer', sdp: 'offer' });
    const sync = { label: 'sync', readyState: 'connecting', close() {} };
    const extra = { label: 'sounds', readyState: 'open', close() {} };
    const seen: unknown[] = [];
    manager.onSoundChannel((_id, channel) => seen.push(channel));
    ondatachannel!({ channel: sync });
    ondatachannel!({ channel: extra });
    const peers = (manager as unknown as Internals).guestConnections;
    assert.equal((peers.get('guest') as { dataChannel: unknown }).dataChannel, sync);
    manager.removeGuest('guest');
    assert.deepEqual(seen, [extra, null]);
  } finally {
    Object.assign(globalThis, { RTCPeerConnection: previous.peer, RTCSessionDescription: previous.description });
  }
});
