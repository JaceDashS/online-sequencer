/**
 * 마이크 녹음입니다. 마이크, 트랜스포트, 곡에 놓는 일은 밖에서 받아 Web Audio 없이 시험합니다.
 *
 * 받은 프레임과 곡 위치의 관계는 시작할 때의 오디오 기준점으로 정합니다. 곡 위치 s의 연주는
 * 컨텍스트 시각 `기준점 + s + 지연 보정`에 들어옵니다. 그래서 끝낼 때도 프레임만 봅니다.
 */
import { locateInLoop, type LoopSpan, type PlaybackAnchor } from '../audio/playbackTimeline';
import type { ClipSilence } from '../audio/audioClipPlayer';
import type { Recording } from '../sounds/placeSounds';
import { MIN_CLIP_SECONDS } from '../../domain/audio/audioClips';
import type { Peaks } from '../../domain/audio/peaks';
import { AudioImportError, MAX_WAV_BYTES } from '../sounds/importAudio';
import { getRecordingOffsetSeconds, type RecordingLatencies } from '../../utils/recordingOffset';
import type { RecordingSource } from './recordingSession';
import { TakeBuffer, type TakeChunk } from './takeBuffer';
import { completedPasses, passStartFrame, planTake, type TakeFrames } from './takePlan';

export type CaptureEndReason = 'device' | 'context' | 'settings';

export interface Capture {
  readonly sampleRate: number;
  /** 컨텍스트의 지금 프레임 */
  now(): number;
  /** 입력 장치가 알려 주는 지연 (초) */
  inputLatency(): number | null;
  listen(onChunk: (chunk: TakeChunk) => void, onEnded: (reason: CaptureEndReason) => void): void;
  /** 워크릿에 남은 소리까지 받습니다. */
  flush(): Promise<void>;
  /** 마이크를 닫습니다. */
  close(): void;
}

export interface RecorderTransport {
  getPlaybackAnchor(): PlaybackAnchor | null;
  getActiveLoop(): LoopSpan | null;
  subscribeTransport(listener: () => void): () => void;
  setRecordingSilence(silence: ClipSilence | null): void;
}

export interface AudioRecorderEnvironment {
  supported(): boolean;
  open(): Promise<Capture>;
  transport: RecorderTransport;
  outputLatencies(): RecordingLatencies;
  /** 곡의 초를 정수 tick에 맞춘 위치 */
  position(seconds: number): { tick: number; seconds: number };
  place(recording: Recording): Promise<unknown>;
  /** 녹음을 끝내야 할 때 부릅니다. `message`는 사용자에게 보일 이유입니다. */
  stop(message: string): void;
  warn(message: string): void;
  notify(message: string): void;
  maxBytes?: number;
}

/** 녹음 중에 화면에 보이는 조각 */
export interface AudioDraft {
  trackId: string;
  /** 곡의 초 */
  startSeconds: number;
  durationSeconds: number;
  sampleRate: number;
  peaks: Peaks;
  /** 조각의 시작이 파형에서 몇 번째 프레임인가 */
  peakOffset: number;
  /** 바뀔 때마다 늘어납니다. */
  revision: number;
}

/** 시작 위치보다 앞에 남겨 두는 소리. 예비 박에 더합니다. */
const PRE_ROLL_SECONDS = 1;
/** 끝낸 위치의 소리가 아직 들어오는 중일 때 더 기다리는 시간의 여유 (ms) */
const TAIL_GRACE_MS = 500;
const DRAFT_INTERVAL_FRAMES = 4096;

const INTERRUPTIONS: Record<CaptureEndReason, string> = {
  device: 'The microphone was disconnected.',
  context: 'The audio output was restarted.',
  settings: 'The audio device was changed.',
};

interface Timing {
  trackId: string;
  startTick: number;
  startSeconds: number;
  /** 곡의 0초에 해당하는 컨텍스트 초 (첫 회차) */
  base: number;
  offset: number;
  loop: LoopSpan | null;
  frames: TakeFrames;
  /** 시작 위치 앞에 남길 프레임 수 */
  preRoll: number;
}

interface Take {
  capture: Capture | null;
  buffer: TakeBuffer | null;
  timing: Timing | null;
  unsubscribe: (() => void) | null;
  completed: number;
  drawnTo: number;
  limited: boolean;
  /** 끝낸 뒤 남은 소리를 기다립니다. */
  drained: (() => void) | null;
}

export class AudioRecorder implements RecordingSource {
  private env: AudioRecorderEnvironment;
  private take: Take | null = null;
  private saving = 0;
  private silenced: Take | null = null;
  private draft: AudioDraft | null = null;
  private listeners = new Set<() => void>();

  constructor(env: AudioRecorderEnvironment) {
    this.env = env;
  }

  getDraft = (): AudioDraft | null => this.draft;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** 아직 곡에 들어가지 않은 소리가 있는가 */
  isBusy(): boolean {
    return this.saving > 0 || !!this.take?.timing;
  }

  unavailableReason(): string | null {
    return this.env.supported() ? null : 'This browser cannot record from a microphone.';
  }

  prepare(): Promise<boolean> {
    const take: Take = {
      capture: null, buffer: null, timing: null, unsubscribe: null,
      completed: 0, drawnTo: 0, limited: false, drained: null,
    };
    this.take = take;
    return this.env.open().then(capture => {
      // 기다리는 동안 취소했으면 늦게 열린 마이크를 바로 닫습니다.
      if (this.take !== take) {
        capture.close();
        return false;
      }
      take.capture = capture;
      take.buffer = new TakeBuffer(capture.sampleRate);
      capture.listen(chunk => this.receive(take, chunk), reason => this.interrupted(take, reason));
      return true;
    }, (error: Error) => {
      if (this.take === take) this.env.warn(error.message);
      return false;
    });
  }

  cancel(): void {
    this.take?.capture?.close();
    this.take = null;
  }

  begin(trackId: string, startTime: number): void {
    const take = this.take;
    const anchor = this.env.transport.getPlaybackAnchor();
    if (!take?.capture || !anchor || take.timing) return;
    const { sampleRate } = take.capture;
    const loop = this.env.transport.getActiveLoop();
    let base = anchor.audioTime - anchor.timelineTime;
    const latencies = { ...this.env.outputLatencies(), inputLatency: take.capture.inputLatency() };
    // 재생 중에 켠 녹음은 지금 들리는 회차에서 시작합니다.
    if (loop) {
      const output = latencies.outputLatency || latencies.baseLatency || 0;
      const heard = take.capture.now() / sampleRate - output - base;
      base += locateInLoop(loop, heard).pass * (loop.end - loop.start);
    }
    const start = this.env.position(startTime);
    const offset = getRecordingOffsetSeconds(latencies);
    const frame = (seconds: number) => (base + seconds + offset) * sampleRate;
    // 예비 박은 곡이 시작하기 전의 소리이므로 함께 남깁니다.
    const countIn = Math.max(0, anchor.audioTime - take.capture.now() / sampleRate);
    take.timing = {
      trackId, startTick: start.tick, startSeconds: start.seconds, base, offset, loop,
      preRoll: Math.round((countIn + PRE_ROLL_SECONDS) * sampleRate),
      frames: {
        start: Math.round(frame(start.seconds)), end: 0,
        loop: loop && { firstEnd: frame(loop.end), length: (loop.end - loop.start) * sampleRate },
      },
    };
    this.silenced = take;
    this.env.transport.setRecordingSilence({ trackId, from: start.seconds });
    take.unsubscribe = this.env.transport.subscribeTransport(() => this.transportMoved(take));
  }

  finish(): void {
    const take = this.take;
    this.take = null;
    if (!take) return;
    const { capture, timing } = take;
    take.unsubscribe?.();
    this.setDraft(null);
    if (!capture || !timing) {
      capture?.close();
      return;
    }
    const latency = this.env.outputLatencies();
    // 지금 들리는 위치의 연주는 입력 지연만큼 뒤에 들어옵니다.
    const heard = capture.now() / capture.sampleRate - (latency.outputLatency || latency.baseLatency || 0);
    timing.frames.end = Math.round((heard + timing.offset) * capture.sampleRate);
    this.saving++;
    void this.save(take, capture, timing).finally(() => {
      this.saving--;
      take.buffer = null;
      if (this.silenced === take) {
        this.silenced = null;
        this.env.transport.setRecordingSilence(null);
      }
    });
  }

  discard(): void {
    const lost = !!this.take?.timing;
    this.take?.unsubscribe?.();
    this.cancel();
    this.setDraft(null);
    this.silenced = null;
    this.env.transport.setRecordingSilence(null);
    if (lost) this.env.warn('The recording was discarded because its track is no longer in the project.');
  }

  private receive(take: Take, chunk: TakeChunk): void {
    const { buffer, timing } = take;
    if (!buffer) return;
    buffer.push(chunk);
    if (!timing) return;
    if (this.take !== take) {
      if (buffer.endFrame >= timing.frames.end) take.drained?.();
      return;
    }
    const completed = completedPasses({ end: buffer.endFrame, loop: timing.frames.loop });
    if (completed > take.completed) {
      take.completed = completed;
      buffer.discardBefore(completed === 1
        ? timing.frames.start - timing.preRoll
        : passStartFrame(timing.frames.loop!, completed - 1));
    }
    if (buffer.endFrame - take.drawnTo >= DRAFT_INTERVAL_FRAMES) this.draw(take, buffer, timing);
    // 파일은 프레임마다 채널당 2바이트입니다.
    const bytes = buffer.heldFrames * (buffer.stereo ? 4 : 2);
    if (bytes >= (this.env.maxBytes ?? MAX_WAV_BYTES) - 1024 * 1024 && !take.limited) {
      take.limited = true;
      this.env.stop('The recording reached its length limit and was stopped.');
    }
  }

  private draw(take: Take, buffer: TakeBuffer, timing: Timing): void {
    take.drawnTo = buffer.endFrame;
    const { sampleRate } = take.capture!;
    const pass = take.completed;
    const from = pass === 0 ? timing.frames.start : passStartFrame(timing.frames.loop!, pass);
    this.setDraft({
      trackId: timing.trackId,
      startSeconds: pass === 0 ? timing.startSeconds : timing.loop!.start,
      durationSeconds: Math.max(0, buffer.endFrame - from) / sampleRate,
      sampleRate,
      peaks: buffer.peaks(),
      peakOffset: from - buffer.peakOrigin,
      revision: (this.draft?.revision ?? 0) + 1,
    });
  }

  private setDraft(draft: AudioDraft | null): void {
    if (this.draft === draft) return;
    this.draft = draft;
    for (const listener of this.listeners) listener();
  }

  private interrupted(take: Take, reason: CaptureEndReason): void {
    // 이미 끝내고 남은 소리를 기다리던 녹음은 받은 데까지 씁니다.
    if (this.take !== take) take.drained?.();
    else this.env.stop(`Recording stopped. ${INTERRUPTIONS[reason]}`);
  }

  /** 반복 구간을 바꾸거나 템포가 바뀌어 곡 위치와 프레임의 관계가 달라지면 거기서 끝냅니다. */
  private transportMoved(take: Take): void {
    const timing = take.timing!;
    const anchor = this.env.transport.getPlaybackAnchor();
    if (!anchor) return;
    const loop = this.env.transport.getActiveLoop();
    const same = (a: LoopSpan | null, b: LoopSpan | null) => a?.start === b?.start && a?.end === b?.end;
    const moved = Math.abs(anchor.audioTime - anchor.timelineTime - timing.base) > 0.001;
    if (same(loop, timing.loop) && (!moved || loop)) return;
    // 첫 회차 안에서 위치를 바꾸지 않고 반복을 켜거나 끈 것은 이어서 녹음합니다.
    if (!moved && take.completed === 0 && take.capture) {
      const { sampleRate } = take.capture;
      timing.loop = loop;
      timing.frames.loop = loop && {
        firstEnd: (timing.base + loop.end + timing.offset) * sampleRate,
        length: (loop.end - loop.start) * sampleRate,
      };
      return;
    }
    this.env.stop('Recording stopped because the loop or the tempo changed.');
  }

  private async save(take: Take, capture: Capture, timing: Timing): Promise<void> {
    const buffer = take.buffer!;
    try {
      const { end } = timing.frames;
      const tailMs = Math.max(0, end - capture.now()) / capture.sampleRate * 1000;
      if (buffer.endFrame < end) {
        await Promise.race([
          new Promise<void>(resolve => { take.drained = resolve; void capture.flush(); }),
          new Promise<void>(resolve => setTimeout(resolve, tailMs + TAIL_GRACE_MS)),
        ]);
      }
      await capture.flush();
    } finally {
      capture.close();
    }
    const { sampleRate } = capture;
    // 마이크가 먼저 끊겼으면 받은 데까지입니다.
    const frames = { ...timing.frames, end: Math.min(timing.frames.end, buffer.endFrame) };
    if (buffer.firstFrame === null) {
      this.env.warn('Nothing was recorded. The microphone sent no sound.');
      return;
    }
    const range = planTake(frames);
    // 예비 박 중에 멈춘 것처럼 시작 위치 뒤의 소리가 없으면 남길 것이 없습니다.
    if (range.clipTo - range.clipFrom < MIN_CLIP_SECONDS * sampleRate) return;
    const fileFrom = range.pass === 0
      ? Math.max(Math.min(buffer.firstFrame, range.clipFrom), range.clipFrom - timing.preRoll)
      : range.clipFrom;
    try {
      const inLoop = range.pass > 0;
      await this.env.place({
        wav: await buffer.wav(fileFrom, range.clipTo),
        trackId: timing.trackId,
        startTick: inLoop ? this.env.position(timing.loop!.start).tick : timing.startTick,
        offsetSeconds: (range.clipFrom - fileFrom) / sampleRate,
        durationSeconds: (range.clipTo - range.clipFrom) / sampleRate,
        replace: true,
      });
      if (range.completed > 0) this.env.notify('The last complete loop pass was kept.');
    } catch (error) {
      console.warn('[Recording] Could not add the recording', error);
      this.env.warn(error instanceof AudioImportError ? error.message : 'The recording could not be saved.');
    }
  }
}
