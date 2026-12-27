/**
 * 화면에서 시작한 WAV 내보내기 하나의 진행 상태입니다. 시작할 때의 곡을 복사해 그리므로
 * 이어지는 편집과 재생은 파일에 들어가지 않습니다.
 */
import { createProjectSnapshot } from '../../store/projectState';
import { showError, showSuccess, showWarning } from '../../utils/toastStore';
import { playbackAudioEngine } from '../audio/playbackAudioEngine';
import { getSound, holdSounds } from '../sounds/soundStore';
import { exportWav, WavExportError, type WavExportOptions } from './wavExport';

export interface WavExportState {
  fileName: string;
  fraction: number;
  cancel: () => void;
}

let current: WavExportState | null = null;
const listeners = new Set<() => void>();

const publish = (next: WavExportState | null) => {
  current = next;
  listeners.forEach(listener => listener());
};

export const getWavExport = () => current;
export const subscribeWavExport = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

const clock = (seconds: number) => {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export async function runWavExport(
  fileName: string, options: WavExportOptions, save: (file: Blob, fileName: string) => void,
): Promise<void> {
  if (current) {
    showWarning('Another WAV export is still running.');
    return;
  }
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
    publish(null);
  };
  publish({ fileName, fraction: 0, cancel });
  const releaseSounds = holdSounds();
  try {
    const result = await exportWav(createProjectSnapshot(), options, {
      getSound,
      pitchOffsetMaxMs: playbackAudioEngine.getPitchOffsetMaxMs(),
      signal: controller.signal,
      onProgress: fraction => {
        if (!controller.signal.aborted) publish({ fileName, fraction, cancel });
      },
    });
    if (controller.signal.aborted) return;
    save(result.file, fileName);
    const done = `Exported ${fileName} (${clock(result.seconds)}).`;
    const notes = [
      result.clippedDb !== null && `The loudest peak was ${Math.max(0.1, result.clippedDb).toFixed(1)} dB above full scale and was clipped. Lower the master volume and export again to avoid it.`,
      result.tailCut && 'The effect tail was still sounding after 30 seconds and was faded out there.',
    ].filter(Boolean);
    if (notes.length) showWarning([done, ...notes].join(' '), 0);
    else showSuccess(done, 5000);
  } catch (error) {
    if (controller.signal.aborted) return;
    console.error('[WavExport] Export failed', error);
    showError(error instanceof WavExportError ? error.message
      : `No file was written. The export failed: ${error instanceof Error ? error.message : String(error)}`, 0);
  } finally {
    releaseSounds();
    // 취소한 뒤에 새로 시작한 내보내기의 표시는 지우지 않습니다.
    if (!controller.signal.aborted) publish(null);
  }
}
