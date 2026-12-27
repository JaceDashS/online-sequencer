/**
 * 곡 안의 템포 변화 목록(템포맵)을 다루는 순수 함수입니다.
 * 목록은 tick 오름차순이고 tick이 겹치지 않으며 첫 항목은 tick 0입니다.
 */
import type { TempoEvent } from '../../types/project';

export const MIN_BPM = 30;
export const MAX_BPM = 400;
/** 사용자가 더할 수 있고 협업 메시지로 받아들이는 항목 수의 상한 */
export const MAX_TEMPO_EVENTS = 20_000;
/** SMF의 Set Tempo는 3바이트입니다. */
const MAX_MPQN = 0xFFFFFF;
const DEFAULT_MPQN = 500_000;

/** 한 tick의 템포가 `from`에서 `to`로 바뀝니다. null은 그 자리에 변화가 없음입니다. */
export interface TempoChange { tick: number; from: number | null; to: number | null }

/**
 * 읽어 온 목록을 위의 형태로 맞춥니다. `compileTempoMap`의 해석(같은 tick은 뒤의 것,
 * 첫 항목 앞은 120 BPM)과 같으므로 들리는 소리는 달라지지 않습니다.
 */
export function normalizeTempoMap(tempoMap: TempoEvent[]): TempoEvent[] {
  const sorted = [...tempoMap].sort((a, b) => a.tick - b.tick);
  const result: TempoEvent[] = [];
  for (const event of sorted) {
    if (result.at(-1)?.tick === event.tick) result[result.length - 1] = event;
    else result.push(event);
  }
  if (result.length === 0 || result[0].tick > 0) result.unshift({ tick: 0, mpqn: DEFAULT_MPQN });
  return result;
}

/** 협업으로 받은 값을 검사합니다. 하나라도 어긋나면 null입니다. */
export function readTempoMap(value: unknown): TempoEvent[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_TEMPO_EVENTS) return null;
  const result: TempoEvent[] = [];
  let previous = -1;
  for (const item of value) {
    const { tick, mpqn } = (item ?? {}) as Partial<TempoEvent>;
    if (typeof tick !== 'number' || !(tick > previous) || tick > Number.MAX_SAFE_INTEGER) return null;
    if (typeof mpqn !== 'number' || !(mpqn >= 1) || mpqn > MAX_MPQN) return null;
    if (result.length === 0 && tick !== 0) return null;
    previous = tick;
    result.push({ tick, mpqn });
  }
  return result;
}

/** `tick`에 적용 중인 항목의 번호 */
export function tempoIndexAt(tempoMap: TempoEvent[], tick: number): number {
  let low = 0;
  let high = tempoMap.length;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    if (tempoMap[mid].tick <= tick) low = mid;
    else high = mid;
  }
  return low;
}

export function tempoEventAt(tempoMap: TempoEvent[], tick: number): TempoEvent | undefined {
  const event = tempoMap[tempoIndexAt(tempoMap, tick)];
  return event?.tick === tick ? event : undefined;
}

/** 템포 비교는 BPM으로 합니다. 저장과 역산을 거친 값의 끝자리 차이는 무시합니다. */
export const sameTempo = (a: number | null, b: number | null): boolean =>
  a === null || b === null ? a === b : Math.abs(60_000_000 / a - 60_000_000 / b) < 1e-6;

/** 바꾸려는 tick들이 지금도 편집 전의 값인지 확인합니다. */
export function matchesTempo(tempoMap: TempoEvent[], changes: TempoChange[], undo: boolean): boolean {
  return changes.every(change =>
    sameTempo(tempoEventAt(tempoMap, change.tick)?.mpqn ?? null, undo ? change.to : change.from));
}

/** 바뀐 tick만 갈아 끼운 새 목록을 돌려줍니다. */
export function applyTempoChanges(tempoMap: TempoEvent[], changes: TempoChange[], undo = false): TempoEvent[] {
  const next = new Map(tempoMap.map(event => [event.tick, event.mpqn]));
  for (const change of changes) {
    const mpqn = undo ? change.from : change.to;
    if (mpqn === null) next.delete(change.tick);
    else next.set(change.tick, mpqn);
  }
  return normalizeTempoMap([...next].map(([tick, mpqn]) => ({ tick, mpqn })));
}

/** 입력한 글을 30~400, 소수 첫째 자리의 BPM으로 읽습니다. 숫자가 아니면 null입니다. */
export function parseBpm(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  if (!text.trim() || !Number.isFinite(value)) return null;
  return Math.round(Math.max(MIN_BPM, Math.min(MAX_BPM, value)) * 10) / 10;
}

export const formatBpm = (bpm: number): string => String(Math.round(bpm * 10) / 10);
