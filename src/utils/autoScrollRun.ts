/** F 키와 툴바 버튼이 함께 쓰는 이어진 누름의 횟수입니다. 시간이 아니라 다른 조작이 끊습니다. */
import { endsAutoScrollRun } from '../domain/autoScroll';

/** 이 속성이 붙은 버튼을 누르는 것은 이어진 누름을 끊지 않습니다. */
export const AUTO_SCROLL_TOGGLE_ATTRIBUTE = 'data-auto-scroll-toggle';

let presses = 0;
export const nextAutoScrollPress = (): number => ++presses;

const onToggle = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(`[${AUTO_SCROLL_TOGGLE_ATTRIBUTE}]`) !== null;

/** 다른 처리기가 전파를 멈추어도 보이도록 capture 단계에서 듣습니다. */
export function watchAutoScrollRun(): () => void {
  const keydown = (event: KeyboardEvent) => {
    if (endsAutoScrollRun(event, onToggle(event.target))) presses = 0;
  };
  const pointerdown = (event: PointerEvent) => {
    if (!onToggle(event.target)) presses = 0;
  };
  const wheel = () => { presses = 0; };
  const options = { capture: true, passive: true };
  window.addEventListener('keydown', keydown, options);
  window.addEventListener('pointerdown', pointerdown, options);
  window.addEventListener('wheel', wheel, options);
  return () => {
    window.removeEventListener('keydown', keydown, options);
    window.removeEventListener('pointerdown', pointerdown, options);
    window.removeEventListener('wheel', wheel, options);
  };
}
