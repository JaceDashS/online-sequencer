/**
 * MIDI 노트 녹음. 메시지의 `timeStamp`를 들리고 있던 오디오 시각으로 바꾼 뒤 곡의 tick으로 옮깁니다.
 */
import { NoteTake, type TakePosition, type TakeResult } from './noteTake';
import { commitTake } from './commitTake';
import type { RecordingSource } from './recordingSession';
import type { MidiInputMessage } from '../midi-input/midiMessages';
import { getHeardAudioTimeByTimestamp, type LoopPosition, type LoopSpan, type OutputClock } from '../audio/playbackTimeline';
import type { MidiNote, MidiPart } from '../../types/project';
import { getProject } from '../../store/projectState';
import { getCompiledTempoMap } from '../../domain/timing/timingCache';
import { getPpqn, getTimeSignature } from '../../domain/timing/timingUtils';

/** 시작 직전 이 시간 안에 친 음은 시작 위치의 음입니다 (초) */
const EARLY_SECONDS = 0.15;
const PREVIEW_INTERVAL_MS = 50;

export interface RecordingClock {
  /** `MIDIMessageEvent.timeStamp`와 같은 기준의 지금 시각 (ms) */
  now(): number;
  /** 출력 시각을 읽는 값들. 컨텍스트가 없으면 null */
  outputClock(): OutputClock | null;
  audioNow(): number;
  /** 예약한 소리가 귀에 닿기까지 걸리는 시간 (초) */
  outputLatency(): number;
}

export interface RecordingTransport {
  locateAudioTime(audioTime: number): LoopPosition | null;
  getActiveLoop(): LoopSpan | null;
  setRecordingOverlay(part: MidiPart | null): void;
}

export interface RecorderOptions {
  clock: RecordingClock;
  transport: RecordingTransport;
  isQuantizeEnabled(): boolean;
  pedalsDown(): Array<{ channel: number; value: number }>;
  unavailableReason(): string | null;
}

/** 아직 저장하지 않은 녹음. 노트의 tick은 곡의 처음부터 셉니다. */
export interface RecordingDraft { trackId: string; notes: MidiNote[] }

/**
 * `timeStamp`에 사용자가 듣고 있던 소리의 오디오 시각.
 * `currentTime`은 출력 버퍼 단위로 끊어 나아가므로, 쓸 만한 출력 시각이 있으면 그것으로 정한다.
 */
export function heardAudioTime(clock: RecordingClock, timeStamp: number): number {
  const now = clock.now();
  const age = Math.max(0, now - timeStamp) / 1000;
  const output = clock.outputClock();
  const heardNow = output ? getHeardAudioTimeByTimestamp(output, now) : null;
  return (heardNow ?? clock.audioNow() - clock.outputLatency()) - age;
}

export class MidiRecorder implements RecordingSource {
  private options: RecorderOptions;
  private take: NoteTake | null = null;
  private trackId = '';
  private last: TakePosition | null = null;
  /**
   * 이 녹음에서 메시지와 지금 시각으로 각각 읽은 가장 늦은 오디오 시각. 출력 시각이 흔들리거나 계산 방법이 바뀌어도
   * 위치가 뒤로 가지 않게 한다. 늦게 도착한 메시지는 그사이의 `update`보다 앞일 수 있어 따로 둔다.
   */
  private messageFloor = -Infinity;
  private nowFloor = -Infinity;
  private draft: RecordingDraft | null = null;
  private overlayCount = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();

  constructor(options: RecorderOptions) {
    this.options = options;
  }

  getDraft = (): RecordingDraft | null => this.draft;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  unavailableReason(): string | null {
    return this.options.unavailableReason();
  }

  begin(trackId: string, startTime: number): void {
    const project = getProject();
    const tempo = this.tempo();
    const step = getPpqn(project) * 4 / getTimeSignature(project)[1];
    const startTick = Math.round(tempo.secondsToTick(startTime));
    this.trackId = trackId;
    this.messageFloor = -Infinity;
    this.nowFloor = -Infinity;
    this.take = new NoteTake({
      startTick,
      earliestTick: Math.round(tempo.secondsToTick(startTime - EARLY_SECONDS)),
      quantizeStep: this.options.isQuantizeEnabled() ? step : null,
      pedals: this.options.pedalsDown(),
    });
    // 첫 위치를 읽기 전에 정지하면 시작 위치에서 끝난다.
    this.last = { pass: 0, tick: startTick, loop: null };
    this.overlayCount = 0;
    this.draft = { trackId, notes: [] };
    this.timer = setInterval(() => this.update(), PREVIEW_INTERVAL_MS);
    this.emit();
  }

  handle(message: MidiInputMessage, timeStamp: number, inputId: string): void {
    if (!this.take) return;
    const position = this.position(timeStamp);
    if (!position) return;
    if (message.type === 'sustain') this.take.pedal(message.channel, message.value, position);
    else {
      const key = `${inputId}:${message.channel}:${message.note}`;
      if (message.type === 'noteOn') this.take.noteOn(key, message.note, message.velocity, message.channel, position);
      else this.take.noteOff(key, position);
    }
    this.publish(position);
  }

  releaseKeys(forgetPedals = false): void {
    const position = this.position();
    if (!this.take || !position) return;
    this.take.releaseKeys(position, forgetPedals);
    this.publish(position);
  }

  /** 누르고 있는 음의 길이와 반복의 넘어감을 반영합니다. */
  update(): void {
    const position = this.position();
    if (!this.take || !position) return;
    this.take.advance(position);
    this.publish(position);
  }

  finish(): void {
    const take = this.take;
    if (!take) return;
    const position = this.position() ?? this.last!;
    const result = take.finish(position);
    const { trackId } = this;
    this.close();
    commitTake(trackId, take.startTick, result);
  }

  discard(): void {
    this.close();
  }

  private close(): void {
    this.take = null;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.draft = null;
    this.options.transport.setRecordingOverlay(null);
    this.emit();
  }

  private tempo() {
    const project = getProject();
    return getCompiledTempoMap(project.timing?.tempoMap ?? [], getPpqn(project));
  }

  /** `timeStamp`가 없으면 지금의 위치입니다. */
  private position(timeStamp?: number): TakePosition | null {
    const { clock, transport } = this.options;
    const heard = heardAudioTime(clock, timeStamp ?? clock.now());
    let audioTime = Math.max(heard, this.messageFloor);
    if (timeStamp === undefined) this.nowFloor = audioTime = Math.max(audioTime, this.nowFloor);
    else this.messageFloor = audioTime;
    const located = transport.locateAudioTime(audioTime);
    if (!located) return null;
    const tempo = this.tempo();
    const tick = (seconds: number) => Math.round(tempo.secondsToTick(seconds));
    const loop = transport.getActiveLoop();
    this.last = {
      pass: located.pass,
      tick: tick(located.time),
      loop: loop && { startTick: tick(loop.start), endTick: tick(loop.end) },
    };
    return this.last;
  }

  private publish(position: TakePosition): void {
    const take = this.take!;
    this.draft = { trackId: this.trackId, notes: take.preview(position).notes };
    if (position.loop) this.publishOverlay(take.playedBefore(position), position);
    this.emit();
  }

  private publishOverlay(played: TakeResult, position: TakePosition): void {
    const count = played.notes.length + played.pedals.length;
    if (count === this.overlayCount) return;
    this.overlayCount = count;
    const end = played.notes.reduce((max, note) => Math.max(max, note.startTick + note.durationTicks), position.loop!.endTick);
    this.options.transport.setRecordingOverlay({
      id: 'recording-overlay', trackId: this.trackId, startTick: 0, durationTicks: end, notes: played.notes,
      controlChanges: played.pedals.flatMap(range => [
        { tick: range.startTick, controller: 64, value: range.value, channel: range.channel },
        { tick: range.endTick, controller: 64, value: 0, channel: range.channel },
      ]),
    });
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
