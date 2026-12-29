/**
 * オートスクロールの規則。
 * 仕様: docs/specs/editor/10-eventdisplay.md
 */
export type AutoScrollMode = 'page' | 'centered';

export interface AutoScrollState {
  enabled: boolean;
  /** 마지막으로 쓴 방식. 다시 켤 때 이 방식으로 켭니다. */
  mode: AutoScrollMode;
}

/**
 * 다른 조작 없이 이어진 누름 가운데 `press`번째(1부터)를 적용합니다.
 * 홀수 번째는 켜고 끄고, 짝수 번째는 방식을 바꾸고 켠 채로 둡니다.
 */
export function applyAutoScrollPress({ enabled, mode }: AutoScrollState, press: number): AutoScrollState {
  if (press % 2 === 1) return { enabled: !enabled, mode };
  return { enabled: true, mode: mode === 'page' ? 'centered' : 'page' };
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);

interface RunKey { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }

/**
 * 이 keydown이 이어진 누름을 끊는지 답합니다. F와 보조 키만 눌린 것은 끊지 않습니다.
 * `onToggle`은 오토스크롤 버튼에 포커스가 있다는 뜻이며, 그 버튼을 누르는 키도 끊지 않습니다.
 */
export function endsAutoScrollRun({ key, ctrlKey, metaKey, altKey }: RunKey, onToggle: boolean): boolean {
  if (MODIFIER_KEYS.has(key)) return false;
  if (ctrlKey || metaKey || altKey) return true;
  if (onToggle && (key === 'Enter' || key === ' ')) return false;
  return key !== 'f' && key !== 'F';
}

/** 재생 헤드가 보이는 폭의 가운데에 오는 스크롤 위치. 양 끝에서는 화면이 더 움직이지 않습니다. */
export function centeredScrollLeft(playheadX: number, viewportWidth: number, maxScrollLeft: number): number {
  const centered = Math.round(playheadX) - Math.floor(viewportWidth / 2);
  return Math.max(0, Math.min(centered, Math.floor(maxScrollLeft)));
}
