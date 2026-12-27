/**
 * 마이크를 열어 재생과 같은 AudioContext의 워크릿에 잇습니다. 시계가 하나라서 녹음과 재생이 어긋나지 않습니다.
 */
import { openMicrophone } from '../audio/micMonitor';
import { getAudioDeviceSettings, subscribeAudioDeviceSettings, updateAudioDeviceSettings } from '../../utils/audioDeviceSettings';
import { showToast, showWarning } from '../../utils/toastStore';
import { speakersLikely } from './speakerHint';
import type { Capture, CaptureEndReason } from './audioRecorder';

/** 처리하지 않은 소리를 받습니다. */
export const CAPTURE_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 },
};

/** 워크릿이 남은 소리를 넘기기를 기다리는 가장 긴 시간 (ms) */
const FLUSH_TIMEOUT_MS = 500;

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

function loadWorklet(context: AudioContext): Promise<void> {
  let ready = loaded.get(context);
  if (!ready) {
    // Node에서 도는 테스트가 이 모듈을 읽을 수 있도록 주소는 쓸 때 가져옵니다.
    ready = import('./recorderWorklet.js?url&no-inline').then(({ default: url }) => context.audioWorklet.addModule(url));
    loaded.set(context, ready);
    ready.catch(() => loaded.delete(context));
  }
  return ready;
}

export const microphoneSupported = (): boolean =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';

function describe(error: unknown): string {
  const name = (error as DOMException | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone access was blocked. Allow it for this site in the browser or system settings, then press Record again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found. Connect one and press Record again.';
  if (name === 'NotReadableError') return 'The microphone could not be started. Another application may be using it.';
  return 'The microphone could not be opened.';
}

async function showHeadphoneHintOnce(inputLabel: string): Promise<void> {
  const settings = getAudioDeviceSettings();
  if (settings.headphoneHintShown) return;
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  if (!speakersLikely(devices, inputLabel, settings.outputDeviceId)) return;
  updateAudioDeviceSettings({ headphoneHintShown: true });
  showToast('Use headphones while recording. Speakers can put the song itself into your take.', 'info', 15000);
}

/**
 * @param getContext 실행 중인 재생 컨텍스트를 돌려줍니다.
 * @throws {Error} 사용자에게 보일 이유를 담습니다.
 */
export async function openCapture(getContext: () => Promise<AudioContext>): Promise<Capture> {
  let stream: MediaStream | null = null;
  const stopStream = () => stream?.getTracks().forEach(track => track.stop());
  try {
    // 권한 창이 뜬 동안 컨텍스트가 바뀔 수 있으므로 마이크를 연 뒤에 컨텍스트를 고릅니다.
    const opened = await openMicrophone(getAudioDeviceSettings().inputDeviceId, CAPTURE_CONSTRAINTS);
    stream = opened.stream;
    if (opened.missing) {
      showWarning('The saved input device is not available. Recording from the system microphone.', 10000);
    }
    const context = await getContext();
    await loadWorklet(context);
    const [track] = stream.getAudioTracks();
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, 'recorder', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    source.connect(node);
    // 출력은 늘 무음입니다. 연결해야 워크릿이 계속 돕니다.
    node.connect(context.destination);
    void showHeadphoneHintOnce(track.label);
    return connectCapture(context, stream, node, source);
  } catch (error) {
    stopStream();
    console.warn('[Recording] Could not open the microphone', error);
    throw new Error(describe(error));
  }
}

function connectCapture(
  context: AudioContext, stream: MediaStream, node: AudioWorkletNode, source: MediaStreamAudioSourceNode,
): Capture {
  const [track] = stream.getAudioTracks();
  const opened = getAudioDeviceSettings();
  let onEnded: (reason: CaptureEndReason) => void = () => {};
  let flushed: (() => void) | null = null;
  let closed = false;
  const lost = () => onEnded('device');
  const state = () => { if (context.state === 'closed') onEnded('context'); };
  track.addEventListener('ended', lost);
  context.addEventListener('statechange', state);
  const unsubscribe = subscribeAudioDeviceSettings(() => {
    const next = getAudioDeviceSettings();
    if (next.inputDeviceId !== opened.inputDeviceId || next.outputDeviceId !== opened.outputDeviceId) onEnded('settings');
  });
  const capture: Capture = {
    sampleRate: context.sampleRate,
    now: () => Math.round(context.currentTime * context.sampleRate),
    inputLatency: () => (track.getSettings() as MediaTrackSettings & { latency?: number }).latency ?? null,
    listen(onChunk, ended) {
      onEnded = ended;
      node.port.onmessage = ({ data }) => {
        if (data.flushed) flushed?.();
        else onChunk(data);
      };
    },
    flush() {
      if (closed || context.state !== 'running') return Promise.resolve();
      return new Promise<void>(resolve => {
        const timer = setTimeout(resolve, FLUSH_TIMEOUT_MS);
        flushed = () => { clearTimeout(timer); resolve(); };
        node.port.postMessage('flush');
      });
    },
    close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      track.removeEventListener('ended', lost);
      context.removeEventListener('statechange', state);
      node.port.postMessage('close');
      node.port.onmessage = null;
      source.disconnect();
      node.disconnect();
      stream.getTracks().forEach(item => item.stop());
    },
  };
  return capture;
}
