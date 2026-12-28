/**
 * 설정 창의 Advanced 값 가운데 이 컴퓨터에만 저장하는 값입니다.
 * 읽어 들일 때와 바꿀 때 바로 적용하므로 창을 열지 않아도 쓰입니다.
 */
import { useSyncExternalStore } from 'react';
import { audioLevelStore } from './audioLevelStore';
import { setLongTaskLogEnabled, setScheduleLogEnabled } from './debugLogToggles';
import { setPlaybackDriftLoggingEnabled, setPlaybackDriftThresholdMs } from './playbackTimeStore';

export interface ComputerSettings {
  levelMeters: boolean;
  /** 타임라인을 보이는 영역 밖까지 그리는 너비 (화면 너비의 배수) */
  timelineOverscan: number;
  /** 재생 헤드 보정을 빠르게 하기 시작하는 어긋남 (ms) */
  playheadThresholdMs: number;
  logDrift: boolean;
  logScheduling: boolean;
  logLongTasks: boolean;
}

export const COMPUTER_SETTINGS_KEY = 'online-sequencer:advanced';
export const TIMELINE_OVERSCAN = { default: 0.5, min: 0, max: 2 } as const;
export const PLAYHEAD_THRESHOLD_MS = { default: 10, min: 0, max: 500 } as const;

const DEFAULTS: ComputerSettings = {
  levelMeters: true,
  timelineOverscan: TIMELINE_OVERSCAN.default,
  playheadThresholdMs: PLAYHEAD_THRESHOLD_MS.default,
  logDrift: false,
  logScheduling: false,
  logLongTasks: false,
};

const numberWithin = (value: unknown, range: { default: number; min: number; max: number }): number =>
  typeof value === 'number' && value >= range.min && value <= range.max ? value : range.default;

export function parseComputerSettings(raw: string | null): ComputerSettings {
  let value: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object') value = parsed as Record<string, unknown>;
  } catch {
    // 깨진 저장값은 기본값으로 읽습니다.
  }
  return {
    levelMeters: value.levelMeters !== false,
    timelineOverscan: numberWithin(value.timelineOverscan, TIMELINE_OVERSCAN),
    playheadThresholdMs: numberWithin(value.playheadThresholdMs, PLAYHEAD_THRESHOLD_MS),
    logDrift: value.logDrift === true,
    logScheduling: value.logScheduling === true,
    logLongTasks: value.logLongTasks === true,
  };
}

function apply(settings: ComputerSettings): void {
  audioLevelStore.setEnabled(settings.levelMeters);
  setPlaybackDriftThresholdMs(settings.playheadThresholdMs);
  setPlaybackDriftLoggingEnabled(settings.logDrift);
  setScheduleLogEnabled(settings.logScheduling);
  setLongTaskLogEnabled(settings.logLongTasks);
}

function load(): ComputerSettings {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(COMPUTER_SETTINGS_KEY);
  } catch {
    // 저장소 접근이 막힌 환경입니다.
  }
  return parseComputerSettings(raw);
}

// 저장소를 쓸 수 없어도 이번 실행에서는 값이 남아야 합니다.
let current = load();
apply(current);
const listeners = new Set<() => void>();

export const getComputerSettings = (): ComputerSettings => current;

export function updateComputerSettings(changes: Partial<ComputerSettings>): void {
  current = parseComputerSettings(JSON.stringify({ ...current, ...changes }));
  try {
    localStorage.setItem(COMPUTER_SETTINGS_KEY, JSON.stringify(current));
  } catch {
    // 저장에 실패해도 메모리의 값은 씁니다.
  }
  apply(current);
  listeners.forEach(listener => listener());
}

export const resetComputerSettings = (): void => updateComputerSettings(DEFAULTS);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useComputerSettings = (): ComputerSettings =>
  useSyncExternalStore(subscribe, getComputerSettings, getComputerSettings);
