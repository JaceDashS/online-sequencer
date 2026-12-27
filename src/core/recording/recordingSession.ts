/**
 * 녹음 버튼의 상태. 무엇을 녹음하는지는 `RecordingSource` 뒤에 둡니다.
 */

/** MIDI 노트나 마이크 소리입니다. */
export interface RecordingSource {
  /** 녹음할 수 없으면 사용자에게 보일 이유 */
  unavailableReason(): string | null;
  /**
   * 트랜스포트를 시작하기 전에 할 일이 있으면 Promise를 돌려줍니다. 장치를 열지 못하면 이유를 알리고 false입니다.
   */
  prepare?(trackId: string): Promise<boolean> | undefined;
  /** `begin` 전에 끝낼 때 `prepare`가 연 것을 닫습니다. */
  cancel?(): void;
  /** 트랜스포트의 `startTime`(곡의 초)부터 담기 시작합니다. */
  begin(trackId: string, startTime: number): void;
  /** 담은 것을 프로젝트에 넣고 끝냅니다. */
  finish(): void;
  /** 담은 것을 버립니다. */
  discard(): void;
}

/** `preparing`은 장치를, `starting`은 트랜스포트를 기다리는 동안입니다. */
export type RecordingState = 'idle' | 'preparing' | 'starting' | 'countIn' | 'recording';

export class RecordingSession {
  private source: RecordingSource;
  private state: RecordingState = 'idle';
  private recordingTrackId: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  /** 취소한 뒤에 끝난 준비를 가려냅니다. */
  private armed = 0;

  constructor(source: RecordingSource) {
    this.source = source;
  }

  getState = (): RecordingState => this.state;
  /** 녹음 중인 트랙. 녹음하지 않으면 null */
  getTrackId = (): string | null => this.recordingTrackId;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  unavailableReason(): string | null {
    return this.source.unavailableReason();
  }

  /** 준비가 필요 없으면 바로 `starting`이 되고, 필요하면 트랜스포트를 시작해도 되는지를 나중에 알려 줍니다. */
  arm(trackId: string): Promise<boolean> | void {
    if (this.state !== 'idle') return;
    this.recordingTrackId = trackId;
    const token = ++this.armed;
    const pending = this.source.prepare?.(trackId);
    if (!pending) {
      this.set('starting');
      return;
    }
    this.set('preparing');
    return pending.then(ready => {
      if (token !== this.armed || this.state !== 'preparing') return false;
      if (ready) this.set('starting');
      else this.discard();
      return ready;
    });
  }

  /** 트랜스포트의 위치가 정해졌습니다. `countInSeconds`가 있으면 그동안 예비 박입니다. */
  begin(startTime: number, countInSeconds = 0): void {
    if (this.state !== 'starting') return;
    this.source.begin(this.recordingTrackId!, startTime);
    if (countInSeconds > 0) {
      this.set('countIn');
      this.timer = setTimeout(() => this.set('recording'), countInSeconds * 1000);
    } else this.set('recording');
  }

  stop(): void {
    this.end(() => this.source.finish());
  }

  discard(): void {
    this.end(() => this.source.discard());
  }

  private end(close: () => void): void {
    if (this.state === 'idle') return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const begun = this.state === 'countIn' || this.state === 'recording';
    // 저장이 내는 이벤트가 다시 끝내지 않도록 상태를 먼저 바꾼다.
    this.state = 'idle';
    this.recordingTrackId = null;
    if (begun) close();
    else this.source.cancel?.();
    for (const listener of this.listeners) listener();
  }

  private set(state: RecordingState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
