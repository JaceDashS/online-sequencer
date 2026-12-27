/**
 * 서버가 조용해진 연결을 찾아냅니다. 연결마다 하나를 만듭니다.
 */

/** 서버 heartbeat 간격의 이 배수를 넘게 아무 메시지도 없으면 끊긴 것으로 봅니다. */
const SILENCE_INTERVALS = 2.5;
/** 예약보다 이만큼 늦게 실행된 검사는 탭 절전이나 컴퓨터 잠자기를 겪은 것으로 봅니다. */
const LATE_CHECK_MS = 1000;
/** 늦게 실행된 검사가 대기 중인 메시지를 기다리는 시간 */
const LATE_CHECK_GRACE_MS = 2000;

export class SilenceWatch {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastMessageAt = 0;
  private limit = 0;
  private readonly onSilent: () => void;

  constructor(onSilent: () => void) {
    this.onSilent = onSilent;
  }

  /** 내용을 읽을 수 없는 메시지도 연결이 살아 있다는 뜻입니다. */
  heard(): void {
    this.lastMessageAt = Date.now();
  }

  /** 처음 알게 된 heartbeat 간격으로 시작합니다. 간격을 보내지 않는 이전 서버는 감시하지 않습니다. */
  start(heartbeatSeconds: number | undefined): void {
    if (this.timer !== null || typeof heartbeatSeconds !== 'number' || !(heartbeatSeconds > 0)) return;
    this.limit = heartbeatSeconds * 1000 * SILENCE_INTERVALS;
    this.schedule(this.limit + 1, false);
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
  }

  private schedule(delay: number, graced: boolean): void {
    const due = Date.now() + delay;
    this.timer = setTimeout(() => {
      const now = Date.now();
      const remaining = this.lastMessageAt + this.limit - now;
      if (remaining >= 0) return this.schedule(Math.min(remaining, this.limit) + 1, false);
      if (!graced && now - due > LATE_CHECK_MS) return this.schedule(LATE_CHECK_GRACE_MS, true);
      console.warn('[SignalingClient] No message from the server; reconnecting');
      this.onSilent();
    }, delay);
  }
}
