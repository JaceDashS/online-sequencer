/**
 * 룰러의 템포 표시가 놓이는 자리와 격자 이동을 계산합니다. 화면과 저장소에 기대지 않습니다.
 */
import type { TempoEvent } from '../../types/project';
import { formatBpm, tempoEventAt } from '../../domain/timing/tempoMap';
import type { ArrangementGrid } from './arrangementGrid';

/** 10px 고정폭 숫자 한 글자의 너비와, 테두리와 여백 */
const CHAR_PX = 6;
const PADDING_PX = 10;
const GAP_PX = 2;
/** 박이 이보다 좁으면 마디에 맞춥니다. */
const MIN_BEAT_PX = 12;

export interface TempoMarkerGroup {
  x: number;
  width: number;
  label: string;
  /** 하나이거나, 좁아서 합친 이웃한 변화들 */
  events: TempoEvent[];
}

const labelOf = (events: TempoEvent[]) => {
  const bpm = formatBpm(60_000_000 / events[0].mpqn);
  return events.length === 1 ? bpm : `${bpm} +${events.length - 1}`;
};
const widthOf = (label: string) => label.length * CHAR_PX + PADDING_PX;

/**
 * 첫 템포 뒤의 변화를 왼쪽부터 놓습니다. 앞 표시와 겹치는 변화는 그 표시에 합쳐 개수를 적습니다.
 */
export function layoutTempoMarkers(tempoMap: TempoEvent[], xAt: (tick: number) => number): TempoMarkerGroup[] {
  const groups: TempoMarkerGroup[] = [];
  let group: TempoMarkerGroup | undefined;
  for (const event of tempoMap) {
    if (event.tick <= 0) continue;
    const x = xAt(event.tick);
    if (x < 0) continue;
    if (group && x < group.x + group.width + GAP_PX) {
      group.events.push(event);
      group.label = labelOf(group.events);
      group.width = widthOf(group.label);
      continue;
    }
    const label = labelOf([event]);
    group = { x, width: widthOf(label), label, events: [event] };
    groups.push(group);
  }
  return groups;
}

/** 템포 변화를 놓는 간격. 퀀타이즈가 켜져 있고 박이 충분히 넓으면 박, 아니면 마디입니다. */
export function tempoStepTicks(grid: ArrangementGrid, tick: number, pixelsPerSecond: number, quantize: boolean): number {
  const beatPx = (grid.tickTime(tick + grid.beatTicks) - grid.tickTime(tick)) * pixelsPerSecond;
  return quantize && beatPx >= MIN_BEAT_PX ? grid.beatTicks : grid.measureTicks;
}

export function snapTempoTick(grid: ArrangementGrid, seconds: number, pixelsPerSecond: number, quantize: boolean): number {
  const tick = grid.timeTick(seconds);
  const step = tempoStepTicks(grid, tick, pixelsPerSecond, quantize);
  return Math.round(Math.round(tick / step) * step);
}

/** 화살표 키로 옮길 다음 빈 격자 자리. 곡의 처음에는 옮기지 않으며 없으면 null입니다. */
export function nextFreeTempoTick(tempoMap: TempoEvent[], tick: number, step: number, direction: -1 | 1): number | null {
  let index = direction > 0 ? Math.floor(tick / step) + 1 : Math.ceil(tick / step) - 1;
  for (; index > 0; index += direction) {
    const next = Math.round(index * step);
    if (!tempoEventAt(tempoMap, next)) return next;
  }
  return null;
}

/** 1부터 세는 마디와 박. 박 위가 아니면 박에서 지난 tick을 덧붙입니다. */
export function tempoPosition(grid: ArrangementGrid, tick: number): string {
  const bar = Math.floor(tick / grid.measureTicks);
  const inBar = tick - bar * grid.measureTicks;
  const beat = Math.floor(inBar / grid.beatTicks);
  const rest = Math.round(inBar - beat * grid.beatTicks);
  return `bar ${bar + 1} beat ${beat + 1}${rest ? ` +${rest} ticks` : ''}`;
}
