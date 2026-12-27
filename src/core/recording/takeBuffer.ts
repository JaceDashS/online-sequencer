/**
 * 녹음 중에 받은 PCM을 모읍니다. 위치는 모두 컨텍스트 프레임이며 Web Audio에 기대지 않습니다.
 * 1초쯤 모이면 Blob으로 넘겨 긴 녹음도 JavaScript 힙이 늘지 않습니다.
 */
import { PEAK_FRAMES, type Peaks } from '../../domain/audio/peaks';
import { wavHeader } from '../../domain/audio/wav';

export interface TakeChunk {
  /** 첫 샘플의 컨텍스트 프레임 */
  frame: number;
  /** 채널별 16비트 샘플. 하나 또는 둘 */
  channels: Int16Array[];
}

export const PIECE_FRAMES = 48000;
/** 이만큼의 조각씩 묶고, 묶을 때마다 화면이 끼어들 틈을 줍니다. */
const PIECES_PER_TURN = 64;
const COARSE_FACTOR = 32;

interface Piece {
  from: number;
  frames: number;
  channels: 1 | 2;
  data: Blob;
}

/** 늘어나는 최소·최대 쌍. 파일의 파형(`computePeaks`)과 같은 모양입니다. */
class GrowingPeaks {
  private data = new Int8Array(2048);
  private length = 0;
  private readonly frames: number;

  constructor(frames: number) {
    this.frames = frames;
  }

  add(at: number, min: number, max: number): void {
    const pair = Math.floor(at / this.frames) * 2;
    if (pair + 2 > this.data.length) {
      const next = new Int8Array(Math.max(this.data.length * 2, pair + 2));
      next.set(this.data);
      this.data = next;
    }
    this.length = Math.max(this.length, pair + 2);
    this.data[pair] = Math.min(this.data[pair], Math.floor(min * 127 / 32768));
    this.data[pair + 1] = Math.max(this.data[pair + 1], Math.min(127, Math.ceil(max * 127 / 32768)));
  }

  level() {
    return { frames: this.frames, data: this.data.subarray(0, this.length) };
  }
}

export class TakeBuffer {
  private readonly sampleRate: number;
  private pieces: Piece[] = [];
  /** 아직 Blob으로 넘기지 않은 인터리브 조각 */
  private pending: Int16Array<ArrayBuffer>[] = [];
  private pendingFrom = 0;
  private pendingFrames = 0;
  private pendingChannels: 1 | 2 = 1;
  private fine = new GrowingPeaks(PEAK_FRAMES);
  private coarse = new GrowingPeaks(PEAK_FRAMES * COARSE_FACTOR);

  /** 처음 받은 프레임. 받은 것이 없으면 null */
  firstFrame: number | null = null;
  /** 받은 마지막 프레임의 다음 */
  endFrame = 0;
  /** 빠져서 무음으로 채운 프레임 수 */
  gapFrames = 0;
  /** 좌우가 다른 적이 있는가 */
  stereo = false;
  /** 파형의 0번 프레임 */
  peakOrigin = 0;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
  }

  push(chunk: TakeChunk): void {
    let { frame } = chunk;
    let channels = chunk.channels;
    if (!channels.length || !channels[0].length) return;
    if (this.firstFrame === null) {
      this.firstFrame = this.peakOrigin = this.endFrame = this.pendingFrom = frame;
    }
    if (frame < this.endFrame) {
      const skip = this.endFrame - frame;
      if (skip >= channels[0].length) return;
      channels = channels.map(data => data.subarray(skip));
      frame = this.endFrame;
    }
    // 빠진 블록은 무음으로 채워 뒤의 소리가 앞으로 당겨지지 않게 합니다.
    for (let missing = frame - this.endFrame; missing > 0;) {
      const frames = Math.min(missing, PIECE_FRAMES);
      this.gapFrames += frames;
      this.append([new Int16Array(frames)]);
      missing -= frames;
    }
    this.append(channels);
  }

  private append(channels: Int16Array[]): void {
    const frames = channels[0].length;
    const [left, right = left] = channels;
    const differs = right !== left && left.some((value, i) => value !== right[i]);
    const count: 1 | 2 = differs ? 2 : 1;
    this.stereo ||= differs;
    if (this.pendingFrames && count !== this.pendingChannels) this.seal();
    this.pendingChannels = count;
    const data = new Int16Array(frames * count);
    for (let i = 0; i < frames; i++) {
      data[i * count] = left[i];
      if (differs) data[i * 2 + 1] = right[i];
    }
    this.pending.push(data);
    this.pendingFrames += frames;
    this.addPeaks(this.endFrame - this.peakOrigin, left, right);
    this.endFrame += frames;
    if (this.pendingFrames >= PIECE_FRAMES) this.seal();
  }

  private addPeaks(at: number, left: Int16Array, right: Int16Array): void {
    for (let i = 0; i < left.length;) {
      const next = Math.min(left.length, i + PEAK_FRAMES - (at + i) % PEAK_FRAMES);
      const from = at + i;
      let min = 0;
      let max = 0;
      for (; i < next; i++) {
        min = Math.min(min, left[i], right[i]);
        max = Math.max(max, left[i], right[i]);
      }
      this.fine.add(from, min, max);
      this.coarse.add(from, min, max);
    }
  }

  private seal(): void {
    if (!this.pendingFrames) return;
    this.pieces.push({
      from: this.pendingFrom, frames: this.pendingFrames, channels: this.pendingChannels,
      data: new Blob(this.pending),
    });
    this.pendingFrom += this.pendingFrames;
    this.pending = [];
    this.pendingFrames = 0;
  }

  peaks(): Peaks {
    return { levels: [this.fine.level(), this.coarse.level()] };
  }

  /** `frame` 앞의 조각을 버립니다. 반복 녹음의 지난 회차가 쌓이지 않게 합니다. */
  discardBefore(frame: number): void {
    this.pieces = this.pieces.filter(piece => piece.from + piece.frames > frame);
  }

  /** 지금 들고 있는 프레임 수 */
  get heldFrames(): number {
    return this.pieces.reduce((sum, piece) => sum + piece.frames, this.pendingFrames);
  }

  /** `[from, to)`의 16비트 WAV. 받지 못한 자리는 무음이고, 좌우가 늘 같았으면 채널 하나입니다. */
  async wav(from: number, to: number): Promise<Blob> {
    this.seal();
    const used = this.pieces.filter(piece => piece.from < to && piece.from + piece.frames > from);
    const channels = used.some(piece => piece.channels === 2) ? 2 : 1;
    let parts: BlobPart[] = [wavHeader(to - from, this.sampleRate, channels)];
    const groups: Blob[] = [];
    const silence = (frames: number) => {
      for (let left = frames; left > 0; left -= PIECE_FRAMES) {
        parts.push(new Uint8Array(Math.min(left, PIECE_FRAMES) * channels * 2));
      }
    };
    let at = from;
    for (const [index, piece] of used.entries()) {
      // 긴 녹음은 조각이 수천 개라 한 번에 이으면 화면이 멈춥니다.
      if (index % PIECES_PER_TURN === PIECES_PER_TURN - 1) {
        groups.push(new Blob(parts));
        parts = [];
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      const start = Math.max(at, piece.from);
      const end = Math.min(to, piece.from + piece.frames);
      silence(start - at);
      const width = piece.channels * 2;
      // 잘라 내는 것은 비용이 있어 양 끝의 조각만 자릅니다.
      const slice = end - start === piece.frames
        ? piece.data : piece.data.slice((start - piece.from) * width, (end - piece.from) * width);
      if (piece.channels === channels) parts.push(slice);
      else {
        const mono = new Int16Array(await slice.arrayBuffer());
        const doubled = new Int16Array(mono.length * 2);
        mono.forEach((value, i) => { doubled[i * 2] = doubled[i * 2 + 1] = value; });
        parts.push(new Blob([doubled]));
      }
      at = end;
    }
    silence(to - at);
    return new Blob([...groups, ...parts], { type: 'audio/wav' });
  }
}
