import React, { useSyncExternalStore } from 'react';
import styles from './EventDisplay.module.css';
import { audioRecorder } from '../../core/midi-input/midiSession';
import { peakRange } from '../../domain/audio/peaks';

/** 파형을 그리는 최대 열 수 */
const MAX_COLUMNS = 4096;

interface AudioRecordingClipProps {
  trackId: string;
  height: number;
  pixelsPerSecond: number;
  visibleStartTime: number;
  visibleEndTime: number;
}

/** 녹음 중인 소리를 저장 전에 늘어나는 조각과 파형으로 보여 줍니다. */
export const AudioRecordingClip: React.FC<AudioRecordingClipProps> = ({
  trackId, height, pixelsPerSecond, visibleStartTime, visibleEndTime,
}) => {
  const draft = useSyncExternalStore(audioRecorder.subscribe, audioRecorder.getDraft, audioRecorder.getDraft);
  if (draft?.trackId !== trackId || draft.durationSeconds <= 0) return null;
  const { startSeconds, durationSeconds, sampleRate, peaks, peakOffset } = draft;
  // 보이는 부분만 그려서 긴 녹음에서도 그리는 양이 늘지 않게 합니다.
  const from = Math.max(0, visibleStartTime - startSeconds);
  const to = Math.min(durationSeconds, visibleEndTime - startSeconds);
  const columns = Math.min(MAX_COLUMNS, Math.ceil((to - from) * pixelsPerSecond));
  const middle = height / 2;
  const top: string[] = [];
  const bottom: string[] = [];
  for (let column = 0; column < columns; column++) {
    const at = peakOffset + (from + (to - from) * column / columns) * sampleRate;
    const [min, max] = peakRange(peaks, at, at + (to - from) / columns * sampleRate);
    top.push(`${column},${(middle - Math.max(max * middle, 0.5)).toFixed(1)}`);
    bottom.push(`${column},${(middle - Math.min(min * middle, -0.5)).toFixed(1)}`);
  }
  return (
    <div
      className={`${styles.recordingClip} ${styles.audioRecordingClip}`}
      data-recording-clip
      style={{ left: `${startSeconds * pixelsPerSecond}px`, width: `${durationSeconds * pixelsPerSecond}px`, height: `${height}px` }}
    >
      {columns > 0 && (
        <svg
          className={styles.recordingWave} data-waveform aria-hidden="true" preserveAspectRatio="none"
          viewBox={`0 0 ${columns} ${height}`} height={height}
          style={{ left: `${from * pixelsPerSecond}px`, width: `${(to - from) * pixelsPerSecond}px` }}
        >
          <path d={`M${top.join('L')}L${bottom.reverse().join('L')}Z`} />
        </svg>
      )}
    </div>
  );
};
