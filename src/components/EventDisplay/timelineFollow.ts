/**
 * Centered 오토스크롤에서 트랙, 룰러, 재생 헤드를 같은 프레임에 옮기기 위한 연결입니다.
 * 룰러가 재생 헤드를 그릴 때 위치를 알리고, 이벤트 화면이 그 자리에서 스크롤을 정합니다.
 */
export interface FollowedFrame {
  scrollLeft: number;
  /** 스크롤과 같은 정수 격자에 맞춘 재생 헤드 위치 */
  playheadX: number;
}
type Follower = (playheadX: number) => FollowedFrame | null;

let follower: Follower | null = null;
let written: number | null = null;
let held = false;

/** 타임라인을 누르고 끄는 동안에는 포인터 밑의 화면이 움직이면 안 됩니다. */
export const isTimelinePointerHeld = (): boolean => held;

/** Esc처럼 버튼을 누른 채 끌기를 취소하는 곳에서 부릅니다. */
export const releaseTimelinePointer = (): void => {
  held = false;
};

export function watchTimelinePointer(): () => void {
  const down = (event: MouseEvent) => {
    if (event.button === 0 && event.target instanceof Element
      && event.target.closest('[data-timeline-view], [data-timeline-ruler]')) held = true;
  };
  const up = (event: MouseEvent) => {
    if (event.button === 0) releaseTimelinePointer();
  };
  window.addEventListener('mousedown', down, true);
  window.addEventListener('mouseup', up, true);
  window.addEventListener('blur', releaseTimelinePointer);
  return () => {
    window.removeEventListener('mousedown', down, true);
    window.removeEventListener('mouseup', up, true);
    window.removeEventListener('blur', releaseTimelinePointer);
    releaseTimelinePointer();
  };
}

export function setPlayheadFollower(next: Follower): () => void {
  follower = next;
  return () => {
    if (follower !== next) return;
    follower = null;
    written = null;
  };
}

export function followPlayheadFrame(playheadX: number): FollowedFrame | null {
  const frame = held ? null : follower?.(playheadX) ?? null;
  if (frame) written = frame.scrollLeft;
  return frame;
}

/** 배율이 정수가 아닌 화면에서는 scrollLeft가 반올림되어 읽히므로, 직접 쓴 값이면 그 값을 씁니다. */
export const readTimelineScroll = (scrollbar: Element): number =>
  written !== null && Math.abs(scrollbar.scrollLeft - written) < 1 ? written : scrollbar.scrollLeft;
