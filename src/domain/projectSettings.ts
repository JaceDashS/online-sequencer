import { AUDIO_BUFFER_CONSTANTS } from '../constants/ui';
import type { Project, ProjectSettings } from '../types/project';

export const isAudioBufferSize = (value: unknown): value is number =>
  (AUDIO_BUFFER_CONSTANTS.BUFFER_SIZES as readonly unknown[]).includes(value);

/** 파일에서 온 `settings`는 객체가 아닐 수도 있습니다. */
export const readSettings = (project: Project): ProjectSettings => {
  const settings: unknown = project.settings;
  return settings && typeof settings === 'object' && !Array.isArray(settings) ? settings as ProjectSettings : {};
};

/** 값이 없거나 선택지에 없으면 기본값입니다. */
export const readAudioBufferSize = (project: Project): number => {
  const size = readSettings(project).audioBufferSize;
  return isAudioBufferSize(size) ? size : AUDIO_BUFFER_CONSTANTS.DEFAULT_BUFFER_SIZE;
};

/**
 * 곡에 저장하고 각자 따로 쓰는 재생 설정의 기본값과 범위입니다.
 * 미리 예약하는 시간의 하한은 지연 없이 도는 스케줄러 간격(50ms × 2.2) + 가장 큰 버퍼가 시계를 한 번에
 * 진행시키는 길이(약 85ms) + 부족으로 세는 잔량(50ms) = 245ms를 올림한 값입니다.
 */
export const SCHEDULE_AHEAD_SECONDS = { default: 0.75, min: 0.25, max: 5 } as const;
export const PIANO_NOTE_SPREAD_MS = { default: 0, min: 0, max: 20 } as const;

/** 협업에서 주고받지 않고 각자의 것을 쓰는 `settings` 필드 */
export const LOCAL_SETTING_KEYS = [
  'audioBufferSize', 'scheduleAheadSeconds', 'autoScheduleAhead', 'pianoNoteSpreadMs',
] as const;

const isWithin = (value: unknown, range: { min: number; max: number }): value is number =>
  typeof value === 'number' && value >= range.min && value <= range.max;

export const isScheduleAheadSeconds = (value: unknown): value is number => isWithin(value, SCHEDULE_AHEAD_SECONDS);
export const isPianoNoteSpreadMs = (value: unknown): value is number =>
  isWithin(value, PIANO_NOTE_SPREAD_MS) && Number.isInteger(value);

export const readScheduleAheadSeconds = (project: Project): number => {
  const seconds = readSettings(project).scheduleAheadSeconds;
  return isScheduleAheadSeconds(seconds) ? seconds : SCHEDULE_AHEAD_SECONDS.default;
};

export const readAutoScheduleAhead = (project: Project): boolean => readSettings(project).autoScheduleAhead !== false;

export const readPianoNoteSpreadMs = (project: Project): number => {
  const spread = readSettings(project).pianoNoteSpreadMs;
  return isPianoNoteSpreadMs(spread) ? spread : PIANO_NOTE_SPREAD_MS.default;
};

/** `AudioContext`에 넘기는 `latencyHint` (초) */
export const getLatencyHintSeconds = (bufferSize: number): number =>
  (bufferSize / AUDIO_BUFFER_CONSTANTS.SAMPLE_RATE) * AUDIO_BUFFER_CONSTANTS.PERIODS;
