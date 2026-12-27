/**
 * 마이크 입력을 16비트 PCM 조각으로 넘기는 AudioWorklet입니다. 조각마다 첫 샘플의 컨텍스트 프레임을
 * 붙이므로 받는 쪽이 빠진 구간을 알 수 있습니다. 소리는 내보내지 않습니다.
 * CSP가 data:와 blob: 스크립트를 막으므로 번들에 합치지 않고 파일 그대로 읽습니다.
 */
/* global AudioWorkletProcessor, registerProcessor, currentFrame */

const CHUNK_FRAMES = 2048;

class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffers = [];
    this.filled = 0;
    this.start = 0;
    /** 다음 블록의 컨텍스트 프레임 */
    this.next = 0;
    this.closed = false;
    this.port.onmessage = ({ data }) => {
      this.post();
      if (data === 'close') this.closed = true;
      this.port.postMessage({ flushed: true });
    };
  }

  post() {
    if (!this.filled) return;
    const channels = this.buffers.map(buffer => buffer.slice(0, this.filled));
    this.port.postMessage({ frame: this.start, channels }, channels.map(channel => channel.buffer));
    this.filled = 0;
  }

  process(inputs) {
    if (this.closed) return false;
    const input = inputs[0];
    // 입력이 아직 없으면 채널 수를 모르므로 기다리고, 중간에 끊기면 무음으로 이어 갑니다.
    const count = Math.min(2, input.length) || this.buffers.length;
    if (!count) return true;
    const frames = input[0]?.length ?? 128;
    // 메인 스레드가 오디오 그래프를 바꾸는 동안 Chromium의 currentFrame은 잠시 멈췄다가 따라잡습니다.
    // 그때도 입력은 이어지는 새 소리이므로 위치는 뒤로 가지 않으며, 앞으로 건너뛴 값만 빠진 구간입니다.
    const frame = Math.max(this.next, currentFrame);
    this.next = frame + frames;
    if (count !== this.buffers.length || this.start + this.filled !== frame) {
      this.post();
      this.buffers = Array.from({ length: count }, () => new Int16Array(CHUNK_FRAMES));
    }
    if (!this.filled) this.start = frame;
    for (let channel = 0; channel < count; channel++) {
      const source = input[channel];
      const target = this.buffers[channel];
      for (let i = 0; i < frames; i++) {
        // 범위를 넘는 값은 뒤집히지 않고 끝값에서 멈춥니다.
        const value = source ? Math.round(source[i] * 32768) : 0;
        target[this.filled + i] = value > 32767 ? 32767 : value < -32768 ? -32768 : value;
      }
    }
    this.filled += frames;
    if (this.filled + frames > CHUNK_FRAMES) this.post();
    return true;
  }
}

registerProcessor('recorder', RecorderProcessor);
