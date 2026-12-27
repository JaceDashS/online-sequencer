/**
 * 방 안에서 소리 데이터를 주고받습니다. 연결마다 편집과 분리된 `sounds` 데이터 채널을 씁니다.
 *
 * 데이터가 없는 쪽이 요청하고(pull) 가진 쪽이 답합니다. 호스트와 게스트가 같은 코드를 쓰며,
 * 게스트끼리는 직접 이어져 있지 않으므로 호스트가 받으면서 다른 게스트에게 넘깁니다.
 * 메시지와 한도는 docs/specs/collaboration/40-sound-transfer.md에 있습니다.
 */
import { readWavFormat } from '../../domain/audio/wav';
import { subscribeToProjectChanges } from '../../store/projectEvents';
import { getProject } from '../../store/projectState';
import type { ProjectAudioFile } from '../../types/project';
import { showWarning } from '../../utils/toastStore';
import { MAX_WAV_BYTES } from '../sounds/importAudio';
import { getSound, hasSound, missingSounds, receiveSound } from '../sounds/soundStore';
import type { SoundTransferStatus } from './soundTransferStatus';

export const SOUND_CHANNEL = 'sounds';
/** 해시와 이어받기의 단위 */
export const BLOCK_BYTES = 256 * 1024;
export const CHUNK_BYTES = 16 * 1024;
const MAX_FRAME_BYTES = 4 + 64 * 1024;
/**
 * 대기열을 얕게 두어 같은 연결의 편집이 밀리지 않게 합니다. 256KiB에서는 큰 전송을 시작할 때
 * 편집 하나가 수 초 늦는 일이 반복됐고, 32KiB로 줄여도 전송 속도는 같았습니다(로컬 연결에서 측정).
 */
export const BUFFER_HIGH = 32 * 1024;
const BUFFER_LOW = 8 * 1024;
export const DOWNLOADS_PER_PEER = 2;
export const UPLOADS_PER_PEER = 4;
const MAX_CONTROL_CHARS = 512;
const MAX_REMEMBERED = 256;
export const STALL_MS = 60_000;
/** 답이 끊기거나 읽지 못한 소리를 다시 묻기까지의 첫 대기. 거듭 실패하면 두 배씩 늘립니다. */
export const RETRY_MS = 5_000;
export const MAX_RETRY_MS = 5 * 60_000;

const SOUND_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HASH = /^[0-9a-f]{64}$/;

export interface SoundChannel {
  readyState: string;
  bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  binaryType: string;
  onopen: (() => void) | null;
  onbufferedamountlow: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  send(data: string | ArrayBuffer): void;
  close(): void;
}

/** 소리를 두는 곳. 테스트는 메모리로 바꿉니다. */
export interface SoundShelf {
  /** 곡이 쓰는데 데이터가 없는 소리 */
  missing(): ProjectAudioFile[];
  listed(id: string): ProjectAudioFile | undefined;
  has(id: string): boolean;
  open(id: string): Promise<Blob | null>;
  save(id: string, data: Blob): Promise<void>;
  /** 알 수 없으면 null */
  freeBytes(): Promise<number | null>;
  onChange(listener: () => void): () => void;
}

const projectShelf: SoundShelf = {
  missing: missingSounds,
  listed: id => getProject().audioFiles?.find(entry => entry.id === id),
  has: hasSound,
  open: getSound,
  save: receiveSound,
  async freeBytes() {
    const estimate = await globalThis.navigator?.storage?.estimate?.().catch(() => null);
    return estimate?.quota === undefined ? null : estimate.quota - (estimate.usage ?? 0);
  },
  onChange: listener => subscribeToProjectChanges(event => {
    if (event.type === 'sounds' || event.type === 'audioClip' || event.type === 'replace') listener();
  }),
};

/** WebCrypto가 없는 곳(보안 컨텍스트가 아닌 주소)에서는 소리를 주고받지 않습니다. */
export const canTransferSounds = () => !!globalThis.crypto?.subtle;

const digest = (data: BufferSource) => crypto.subtle.digest('SHA-256', data);

/** 블록마다의 SHA-256을 이어 붙여 다시 SHA-256한 값이라 파일 전체를 메모리에 올리지 않습니다. */
async function listHash(digests: readonly ArrayBuffer[]): Promise<string> {
  const list = new Uint8Array(digests.length * 32);
  digests.forEach((value, index) => list.set(new Uint8Array(value), index * 32));
  return Array.from(new Uint8Array(await digest(list)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function soundHash(data: Blob): Promise<string> {
  const digests: ArrayBuffer[] = [];
  for (let at = 0; at < data.size; at += BLOCK_BYTES) {
    digests.push(await digest(await data.slice(at, at + BLOCK_BYTES).arrayBuffer()));
  }
  return listHash(digests);
}

async function matchesEntry(data: Blob, entry: ProjectAudioFile): Promise<boolean> {
  if (data.size !== entry.byteLength) return false;
  const format = await readWavFormat(data);
  return !!format && format.sampleRate === entry.sampleRate && format.channels === entry.channels
    && format.frames === entry.frames;
}

/** 받는 중인 소리. 끊겨도 남아서 다음 요청이 이어 받습니다. */
interface Partial {
  id: string;
  size: number;
  hash: string;
  blocks: Blob[];
  digests: Promise<ArrayBuffer>[];
  verifying: boolean;
  verified: boolean;
}

interface Download {
  req: number;
  id: string;
  size: number;
  offset: number;
  partial?: Partial;
  /** 아직 한 블록이 되지 않은 부분. 끊기면 버립니다. */
  tail?: Uint8Array<ArrayBuffer>;
  filled: number;
  timer?: ReturnType<typeof setTimeout>;
}

interface Upload {
  req: number;
  id: string;
  offset: number;
  source?: Source;
  block?: { at: number; bytes: Uint8Array };
}

interface Source {
  size: number;
  hash: string;
  partial?: Partial;
  /** 지금 보낼 수 있는 앞부분의 길이 */
  available(): number;
  read(at: number): Blob;
}

interface Peer {
  id: string;
  channel: SoundChannel;
  downloads: Map<number, Download>;
  uploads: Map<number, Upload>;
  /** 지금은 이 상대에게 묻지 않는 소리. `retries`에 없으면 `have`가 올 때까지입니다. */
  unavailable: Set<string>;
  /** 시간이 지나면 다시 물을 소리의 실패 횟수와 타이머 */
  retries: Map<string, { failures: number; timer?: ReturnType<typeof setTimeout> }>;
  /** 내가 없다고 답한 뒤 상대가 아직 받지 못한 소리. 생기면 알리고, 내 곡이 쓰지 않아도 받아 넘깁니다. */
  declined: Set<string>;
  pumping: boolean;
}

type Control =
  | { type: 'want'; req: number; id: string; offset: number }
  | { type: 'offer'; req: number; size: number; hash: string }
  /** `retry`는 없는 것이 아니라 읽지 못했으니 나중에 다시 물으라는 뜻입니다. */
  | { type: 'none'; req: number; retry?: boolean }
  | { type: 'cancel'; req: number }
  | { type: 'done'; req: number }
  | { type: 'have'; id: string };

export interface SoundTransferOptions {
  shelf?: SoundShelf;
  warn?: (message: string) => void;
  onStatus?: (status: SoundTransferStatus) => void;
}

const remember = (set: Set<string>, id: string) => {
  if (set.size >= MAX_REMEMBERED) set.delete(set.values().next().value!);
  set.add(id);
};

export class SoundTransfer {
  private readonly shelf: SoundShelf;
  private readonly warn: (message: string) => void;
  private readonly onStatus: (status: SoundTransferStatus) => void;
  private peers = new Map<string, Peer>();
  private blocked = new Set<string>();
  private partials = new Map<string, Partial>();
  private hashes = new Map<string, Promise<string>>();
  private noRoom = new Set<string>();
  private nextReq = 0;
  private scheduled = false;
  private disposed = false;
  private readonly unsubscribe: () => void;

  constructor({ shelf = projectShelf, warn = message => showWarning(message, 10000), onStatus = () => {} }: SoundTransferOptions = {}) {
    this.shelf = shelf;
    this.warn = warn;
    this.onStatus = onStatus;
    this.unsubscribe = shelf.onChange(() => this.schedule());
  }

  /** 연결의 `sounds` 채널을 넣거나(채널) 뺍니다(null). */
  setPeer(peerId: string, channel: SoundChannel | null): void {
    if (this.disposed) return;
    this.removePeer(peerId);
    if (!channel) return;
    if (this.blocked.has(peerId)) {
      channel.close();
      return;
    }
    const peer: Peer = {
      id: peerId, channel, downloads: new Map(), uploads: new Map(),
      unavailable: new Set(), retries: new Map(), declined: new Set(), pumping: false,
    };
    this.peers.set(peerId, peer);
    this.noRoom.clear();
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = BUFFER_LOW;
    channel.onopen = () => this.schedule();
    channel.onbufferedamountlow = () => void this.pump(peer);
    channel.onmessage = event => {
      if (this.peers.get(peerId) !== peer) return;
      try {
        this.receive(peer, event.data);
      } catch (error) {
        console.warn('[SoundTransfer] Unexpected data from a peer', error);
        this.stopPeer(peer);
      }
    };
    this.schedule();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    for (const peer of this.peers.values()) {
      for (const download of peer.downloads.values()) clearTimeout(download.timer);
      for (const retry of peer.retries.values()) clearTimeout(retry.timer);
      peer.channel.onmessage = null;
      peer.channel.close();
    }
    this.peers.clear();
    this.partials.clear();
    this.publish();
  }

  status(): SoundTransferStatus {
    const receiving: Record<string, number> = {};
    const sending = new Set<string>();
    for (const peer of this.peers.values()) {
      for (const download of peer.downloads.values()) {
        const done = download.partial ? download.partial.blocks.length * BLOCK_BYTES + download.filled : download.offset;
        receiving[download.id] = Math.min(99, Math.floor(done * 100 / download.size));
      }
      // 해시를 계산하는 동안에도 상대는 기다리고 있습니다.
      for (const upload of peer.uploads.values()) {
        if (upload.source || this.shelf.has(upload.id)) sending.add(upload.id);
      }
    }
    return { receiving, sending: sending.size };
  }

  private publish(): void {
    this.onStatus(this.status());
  }

  private schedule(): void {
    if (this.scheduled || this.disposed) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (!this.disposed) this.sync();
    });
  }

  private downloading(id: string): boolean {
    for (const peer of this.peers.values()) {
      for (const download of peer.downloads.values()) if (download.id === id) return true;
    }
    return false;
  }

  /** 받아야 할 것과 그만 받을 것을 정합니다. */
  private sync(): void {
    for (const [id] of this.partials) if (!this.shelf.listed(id)) this.discard(id);
    const wanted = new Map(this.shelf.missing().map(entry => [entry.id, entry]));
    // 다른 참가자가 기다리는 소리는 내 곡이 쓰지 않아도 받아 넘깁니다.
    for (const peer of this.peers.values()) {
      for (const id of peer.declined) {
        const entry = this.shelf.listed(id);
        if (entry && !this.shelf.has(id)) wanted.set(id, entry);
      }
    }
    for (const peer of this.peers.values()) {
      for (const download of peer.downloads.values()) {
        if (wanted.has(download.id) || download.partial?.verifying) continue;
        this.send(peer, { type: 'cancel', req: download.req });
        this.release(peer, download);
      }
    }
    // 작은 것부터 받습니다. 재생 위치는 받는 동안 옮겨지지만 크기는 그대로이고, 새 녹음이 큰 파일에 밀리지 않습니다.
    const order = [...wanted.values()].sort((a, b) => a.byteLength - b.byteLength || a.id.localeCompare(b.id));
    for (const entry of order) {
      if (this.noRoom.has(entry.id) || this.partials.get(entry.id)?.verifying || this.downloading(entry.id)) continue;
      if (entry.byteLength <= 0 || entry.byteLength > MAX_WAV_BYTES) continue;
      const peer = [...this.peers.values()]
        .filter(item => item.channel.readyState === 'open' && item.downloads.size < DOWNLOADS_PER_PEER
          && !item.unavailable.has(entry.id))
        .sort((a, b) => a.downloads.size - b.downloads.size)[0];
      if (peer) void this.request(peer, entry);
    }
    this.publish();
  }

  private async request(peer: Peer, entry: ProjectAudioFile): Promise<void> {
    const have = (this.partials.get(entry.id)?.blocks.length ?? 0) * BLOCK_BYTES;
    const download: Download = { req: ++this.nextReq, id: entry.id, size: entry.byteLength, offset: have, filled: 0 };
    peer.downloads.set(download.req, download);
    const free = await this.shelf.freeBytes();
    if (peer.downloads.get(download.req) !== download || this.peers.get(peer.id) !== peer) return;
    if (free !== null && free < entry.byteLength) {
      this.noRoom.add(entry.id);
      this.release(peer, download);
      this.warn(`Not enough browser storage to receive “${entry.originalName}” (${Math.ceil(entry.byteLength / 1024 ** 2)} MB). Free some space and join again.`);
      return;
    }
    this.watch(peer, download);
    this.send(peer, { type: 'want', req: download.req, id: download.id, offset: download.offset });
    this.publish();
  }

  private watch(peer: Peer, download: Download): void {
    clearTimeout(download.timer);
    download.timer = setTimeout(() => {
      this.send(peer, { type: 'cancel', req: download.req });
      this.postpone(peer, download.id);
      this.release(peer, download);
    }, STALL_MS);
  }

  /** 가졌을 수 있는 상대입니다. 점점 길게 쉬고 다시 묻습니다. */
  private postpone(peer: Peer, id: string): void {
    const retry = peer.retries.get(id) ?? { failures: 0 };
    clearTimeout(retry.timer);
    retry.timer = setTimeout(() => {
      peer.unavailable.delete(id);
      this.schedule();
    }, Math.min(RETRY_MS * 2 ** retry.failures, MAX_RETRY_MS));
    retry.failures++;
    peer.retries.set(id, retry);
    remember(peer.unavailable, id);
  }

  private forgetRetry(peer: Peer, id: string): void {
    clearTimeout(peer.retries.get(id)?.timer);
    peer.retries.delete(id);
  }

  /** 받기를 내려놓습니다. 받은 블록은 남깁니다. */
  private release(peer: Peer, download: Download): void {
    clearTimeout(download.timer);
    peer.downloads.delete(download.req);
    if (download.partial && !download.partial.verifying && !this.downloading(download.id)) this.stopRelays(download.partial);
    this.schedule();
  }

  private discard(id: string): void {
    const partial = this.partials.get(id);
    if (!partial) return;
    this.partials.delete(id);
    this.stopRelays(partial);
    for (const peer of this.peers.values()) {
      for (const download of peer.downloads.values()) {
        if (download.partial !== partial) continue;
        this.send(peer, { type: 'cancel', req: download.req });
        this.release(peer, download);
      }
    }
  }

  /** 더 이어지지 않는 부분 데이터를 넘겨받던 상대에게 알립니다. */
  private stopRelays(partial: Partial): void {
    for (const peer of this.peers.values()) {
      for (const upload of peer.uploads.values()) {
        if (upload.source?.partial !== partial || partial.verified) continue;
        peer.uploads.delete(upload.req);
        remember(peer.declined, upload.id);
        this.send(peer, { type: 'none', req: upload.req });
      }
    }
  }

  private removePeer(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    peer.channel.onmessage = null;
    peer.uploads.clear();
    for (const download of peer.downloads.values()) this.release(peer, download);
    for (const retry of peer.retries.values()) clearTimeout(retry.timer);
    this.schedule();
  }

  /** 요청하지 않았거나 틀린 것을 보낸 상대와는 더 주고받지 않습니다. */
  private stopPeer(peer: Peer): void {
    this.blocked.add(peer.id);
    this.warn('Sound transfer with a participant was stopped because it sent unexpected data.');
    const { channel } = peer;
    this.removePeer(peer.id);
    channel.close();
  }

  private send(peer: Peer, message: Control): void {
    if (this.peers.get(peer.id) !== peer || peer.channel.readyState !== 'open') return;
    try {
      peer.channel.send(JSON.stringify(message));
    } catch (error) {
      console.warn('[SoundTransfer] Could not send', error);
    }
  }

  private receive(peer: Peer, data: unknown): void {
    if (typeof data !== 'string') {
      this.receiveChunk(peer, data as ArrayBuffer);
      return;
    }
    if (data.length > MAX_CONTROL_CHARS) throw new Error('Control message too long');
    const message = JSON.parse(data) as Control;
    if (message.type === 'have') {
      if (!SOUND_ID.test(message.id)) throw new Error('Invalid sound ID');
      this.forgetRetry(peer, message.id);
      peer.unavailable.delete(message.id);
      this.schedule();
      return;
    }
    const { req } = message;
    if (!Number.isInteger(req) || req < 1 || req > 0xffffffff) throw new Error('Invalid request number');
    if (message.type === 'want') {
      this.receiveWant(peer, message);
      return;
    }
    if (message.type === 'cancel' || message.type === 'done') {
      const id = peer.uploads.get(req)?.id;
      peer.uploads.delete(req);
      if (id) peer.declined.delete(id);
      this.schedule();
      return;
    }
    if (message.type !== 'offer' && message.type !== 'none') throw new Error('Unknown message');
    const download = peer.downloads.get(req);
    if (!download) {
      // 그만둔 요청의 늦은 답은 버립니다. 보낸 적 없는 번호는 받지 않습니다.
      if (req > this.nextReq) throw new Error('Unasked answer');
      return;
    }
    if (message.type === 'none') {
      if (message.retry === true) {
        this.postpone(peer, download.id);
      } else {
        this.forgetRetry(peer, download.id);
        remember(peer.unavailable, download.id);
      }
      this.release(peer, download);
      this.publish();
      return;
    }
    this.receiveOffer(peer, download, message.size, message.hash);
  }

  private receiveOffer(peer: Peer, download: Download, size: number, hash: string): void {
    if (download.partial || size !== download.size || !HASH.test(hash)) throw new Error('Invalid offer');
    let partial = this.partials.get(download.id);
    if (partial && partial.hash !== hash) {
      this.discard(download.id);
      partial = undefined;
    }
    if ((partial?.blocks.length ?? 0) * BLOCK_BYTES !== download.offset) {
      this.send(peer, { type: 'cancel', req: download.req });
      this.release(peer, download);
      return;
    }
    if (!partial) {
      partial = { id: download.id, size, hash, blocks: [], digests: [], verifying: false, verified: false };
      this.partials.set(download.id, partial);
    }
    download.partial = partial;
    download.tail = new Uint8Array(BLOCK_BYTES);
    this.watch(peer, download);
    this.announce(download.id, peer);
    this.publish();
  }

  /** 없다고 답했던 상대에게 이제 줄 수 있다고 알립니다. */
  private announce(id: string, except?: Peer): void {
    for (const peer of this.peers.values()) {
      if (peer === except || !peer.declined.has(id)) continue;
      this.send(peer, { type: 'have', id });
    }
  }

  private receiveChunk(peer: Peer, buffer: ArrayBuffer): void {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 5 || buffer.byteLength > MAX_FRAME_BYTES) {
      throw new Error('Invalid chunk');
    }
    const req = new DataView(buffer).getUint32(0);
    const download = peer.downloads.get(req);
    if (!download) {
      if (req < 1 || req > this.nextReq) throw new Error('Unasked data');
      return;
    }
    const { partial, tail } = download;
    if (!partial || !tail || partial.verifying) throw new Error('Unasked data');
    let chunk = new Uint8Array(buffer, 4);
    if (partial.blocks.length * BLOCK_BYTES + download.filled + chunk.length > partial.size) throw new Error('Too much data');
    this.watch(peer, download);
    let grew = false;
    while (chunk.length) {
      const taken = Math.min(chunk.length, BLOCK_BYTES - download.filled);
      tail.set(chunk.subarray(0, taken), download.filled);
      download.filled += taken;
      chunk = chunk.subarray(taken);
      if (download.filled === BLOCK_BYTES || partial.blocks.length * BLOCK_BYTES + download.filled === partial.size) {
        const block = tail.subarray(0, download.filled);
        // Blob과 digest는 넘긴 순간의 내용을 복사하므로 tail을 다시 씁니다.
        partial.blocks.push(new Blob([block]));
        partial.digests.push(digest(block));
        download.filled = 0;
        grew = true;
        this.forgetRetry(peer, download.id);
      }
    }
    if (grew && partial.blocks.length === Math.ceil(partial.size / BLOCK_BYTES)) {
      void this.finish(peer, download, partial);
    }
    if (grew) for (const other of this.peers.values()) void this.pump(other);
    this.publish();
  }

  private async finish(peer: Peer, download: Download, partial: Partial): Promise<void> {
    partial.verifying = true;
    clearTimeout(download.timer);
    try {
      const data = new Blob(partial.blocks, { type: 'audio/wav' });
      const entry = this.shelf.listed(partial.id);
      const good = await listHash(await Promise.all(partial.digests)) === partial.hash
        && (!entry || await matchesEntry(data, entry));
      // 확인하는 사이에 곡에서 빠졌으면 저장하지 않고 넘깁니다.
      if (this.disposed) return;
      if (!good) {
        partial.verifying = false;
        this.discard(partial.id);
        if (this.peers.get(peer.id) === peer) this.stopPeer(peer);
        return;
      }
      if (entry) {
        await this.shelf.save(partial.id, data);
        this.hashes.set(partial.id, Promise.resolve(partial.hash));
      }
      partial.verified = true;
    } catch (error) {
      console.warn('[SoundTransfer] Could not store a sound', error);
      this.noRoom.add(partial.id);
      this.warn('A received sound could not be stored. Free some space and join again.');
      this.stopRelays(partial);
    }
    if (this.disposed) return;
    partial.verifying = false;
    if (this.partials.get(partial.id) === partial) this.partials.delete(partial.id);
    this.send(peer, { type: 'done', req: download.req });
    peer.downloads.delete(download.req);
    if (partial.verified) this.announce(partial.id, peer);
    for (const other of this.peers.values()) void this.pump(other);
    this.schedule();
    this.publish();
  }

  private receiveWant(peer: Peer, { req, id, offset }: { req: number; id: string; offset: number }): void {
    if (!SOUND_ID.test(id) || !Number.isSafeInteger(offset) || offset < 0 || offset % BLOCK_BYTES !== 0) {
      throw new Error('Invalid request');
    }
    if (peer.uploads.has(req) || peer.uploads.size >= UPLOADS_PER_PEER) throw new Error('Too many requests');
    const upload: Upload = { req, id, offset };
    peer.uploads.set(req, upload);
    this.publish();
    void this.answer(peer, upload);
  }

  private async answer(peer: Peer, upload: Upload): Promise<void> {
    let source: Source | null = null;
    let failed = false;
    try {
      source = await this.sourceFor(upload.id);
    } catch (error) {
      console.warn('[SoundTransfer] Could not read a sound', error);
      failed = true;
    }
    if (this.peers.get(peer.id) !== peer || peer.uploads.get(upload.req) !== upload) return;
    if (failed) {
      this.giveUp(peer, upload);
      return;
    }
    if (!source || upload.offset >= source.size) {
      peer.uploads.delete(upload.req);
      remember(peer.declined, upload.id);
      this.send(peer, { type: 'none', req: upload.req });
      this.schedule();
      this.publish();
      return;
    }
    upload.source = source;
    this.send(peer, { type: 'offer', req: upload.req, size: source.size, hash: source.hash });
    this.publish();
    await this.pump(peer);
  }

  /** 읽지 못한 요청 하나를 내려놓고 나중에 다시 묻게 합니다. */
  private giveUp(peer: Peer, upload: Upload): void {
    peer.uploads.delete(upload.req);
    this.send(peer, { type: 'none', req: upload.req, retry: true });
    this.publish();
  }

  private async sourceFor(id: string): Promise<Source | null> {
    // 곡의 목록에 없는 소리는 내주지 않습니다.
    const entry = this.shelf.listed(id);
    if (!entry) return null;
    if (this.shelf.has(id)) {
      const data = await this.shelf.open(id);
      // 파일이 목록과 다르면 보내지 않습니다. 받는 쪽이 틀린 데이터로 보고 끊습니다.
      if (!data || !await matchesEntry(data, entry)) return null;
      let hash = this.hashes.get(id);
      if (!hash) {
        this.hashes.set(id, hash = soundHash(data));
        // 파일을 쓰는 중이면 읽기가 한 번 실패할 수 있어, 실패는 남기지 않습니다.
        hash.catch(() => this.hashes.delete(id));
      }
      return {
        size: data.size, hash: await hash,
        available: () => data.size, read: at => data.slice(at, at + BLOCK_BYTES),
      };
    }
    const partial = this.partials.get(id);
    if (!partial || !(partial.verifying || this.downloading(id))) return null;
    // 마지막 블록은 여기서 검증한 뒤에 보냅니다. 틀린 데이터를 넘긴 탓을 받지 않기 위해서입니다.
    const held = Math.floor((partial.size - 1) / BLOCK_BYTES) * BLOCK_BYTES;
    return {
      size: partial.size, hash: partial.hash, partial,
      available: () => partial.verified ? partial.size : Math.min(partial.blocks.length * BLOCK_BYTES, held),
      read: at => partial.blocks[at / BLOCK_BYTES],
    };
  }

  /** 채널의 대기열이 비는 만큼 보냅니다. 여러 요청은 조각 하나씩 번갈아 보냅니다. */
  private async pump(peer: Peer): Promise<void> {
    if (peer.pumping) return;
    peer.pumping = true;
    const usable = () => this.peers.get(peer.id) === peer && peer.channel.readyState === 'open'
      && peer.channel.bufferedAmount <= BUFFER_HIGH;
    try {
      let progressed = true;
      while (progressed && usable()) {
        progressed = false;
        for (const upload of [...peer.uploads.values()]) {
          const { source } = upload;
          if (!source || upload.offset >= source.available()) continue;
          const at = upload.offset - upload.offset % BLOCK_BYTES;
          if (upload.block?.at !== at) {
            try {
              upload.block = { at, bytes: new Uint8Array(await source.read(at).arrayBuffer()) };
            } catch (error) {
              console.warn('[SoundTransfer] Could not read a sound', error);
              if (peer.uploads.get(upload.req) === upload) this.giveUp(peer, upload);
              progressed = true;
              continue;
            }
          }
          if (!usable()) break;
          if (peer.uploads.get(upload.req) !== upload) {
            // 읽는 사이에 요청이 바뀌었습니다. 새 요청의 pump는 바로 돌아갔으므로 여기서 다시 돕니다.
            progressed = true;
            continue;
          }
          const chunk = upload.block.bytes.subarray(upload.offset - at, upload.offset - at + CHUNK_BYTES);
          const frame = new Uint8Array(4 + chunk.length);
          new DataView(frame.buffer).setUint32(0, upload.req);
          frame.set(chunk, 4);
          peer.channel.send(frame.buffer);
          upload.offset += chunk.length;
          progressed = true;
        }
      }
    } catch (error) {
      // 채널에 넣지 못했습니다. 연결이 닫힌 경우는 다음 연결이 이어받습니다.
      console.warn('[SoundTransfer] Could not send a sound', error);
      for (const upload of [...peer.uploads.values()]) this.giveUp(peer, upload);
    } finally {
      peer.pumping = false;
    }
  }
}
