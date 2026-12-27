/**
 * 녹음한 프레임 가운데 조각으로 남길 부분을 정합니다. 위치는 컨텍스트 프레임이며 지연 보정을 이미 더한 값입니다.
 */

export interface TakeFrames {
  /** 시작 위치의 소리가 들어온 프레임 */
  start: number;
  /** 녹음을 끝낸 위치의 다음 프레임 */
  end: number;
  /** 반복 녹음일 때 첫 회차의 끝과 구간 길이. 정수가 아닐 수 있습니다. */
  loop: { firstEnd: number; length: number } | null;
}

export interface TakeRange {
  /** 조각이 시작하는 프레임 */
  clipFrom: number;
  clipTo: number;
  /** 0이면 시작 위치에서, 그 밖에는 반복 구간의 처음에서 시작하는 회차 */
  pass: number;
  /** 반복 끝에 닿은 회차 수 */
  completed: number;
}

/** 회차 `pass`(1부터)의 시작 프레임. 곱셈으로 구해 오차가 쌓이지 않습니다. */
export const passStartFrame = (loop: NonNullable<TakeFrames['loop']>, pass: number): number =>
  Math.round(loop.firstEnd + (pass - 1) * loop.length);

export function completedPasses({ end, loop }: Pick<TakeFrames, 'end' | 'loop'>): number {
  if (!loop || end < Math.round(loop.firstEnd)) return 0;
  let count = Math.floor((end - loop.firstEnd) / loop.length) + 1;
  if (passStartFrame(loop, count) > end) count--;
  return count;
}

/** 반복 끝에 닿은 마지막 회차를, 없으면 하나뿐인 회차를 남깁니다. */
export function planTake(take: TakeFrames): TakeRange {
  const completed = completedPasses(take);
  if (completed === 0) return { clipFrom: take.start, clipTo: take.end, pass: 0, completed };
  const loop = take.loop!;
  const pass = completed - 1;
  return {
    clipFrom: pass === 0 ? take.start : passStartFrame(loop, pass),
    clipTo: passStartFrame(loop, pass + 1),
    pass, completed,
  };
}
