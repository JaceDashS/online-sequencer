/** 소리가 들어오는지 보여 주기 위해 마이크를 열고 크기를 읽습니다. 소리는 내보내지 않습니다. */
export interface MicMonitor {
  stream: MediaStream;
  /** 0 ~ 1 */
  readLevel(): number;
  stop(): void;
}

export async function openMicrophone(
  deviceId: string, constraints?: MediaTrackConstraints,
): Promise<{ stream: MediaStream; missing: boolean }> {
  const open = (audio: MediaTrackConstraints | boolean) => navigator.mediaDevices.getUserMedia({ audio });
  const anyDevice = constraints ?? true;
  if (!deviceId) return { stream: await open(anyDevice), missing: false };
  try {
    return { stream: await open({ ...constraints, deviceId: { exact: deviceId } }), missing: false };
  } catch (error) {
    const name = (error as DOMException).name;
    if (name !== 'NotFoundError' && name !== 'OverconstrainedError') throw error;
    return { stream: await open(anyDevice), missing: true };
  }
}

// Chromium은 닫은 AudioContext를 놓지 않으므로 하나를 만들어 다시 쓰고, 쓰지 않을 때는 멈춰 둔다.
let monitorContext: AudioContext | null = null;

export function monitorStream(stream: MediaStream): MicMonitor {
  const context = monitorContext ??= new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  const data = new Float32Array(analyser.fftSize);
  const input = context.createMediaStreamSource(stream);
  input.connect(analyser);
  void context.resume().catch(() => {});
  return {
    stream,
    readLevel() {
      analyser.getFloatTimeDomainData(data);
      let peak = 0;
      for (const sample of data) peak = Math.max(peak, Math.abs(sample));
      return Math.min(1, peak);
    },
    stop() {
      for (const track of stream.getTracks()) track.stop();
      input.disconnect();
      void context.suspend().catch(() => {});
    },
  };
}
