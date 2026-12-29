/** 설정 창은 툴바 버튼, File 메뉴, MIDI 메뉴, 버퍼 안내에서 함께 엽니다. */
let open = false;
const listeners = new Set<() => void>();
const midiMenuListeners = new Set<() => void>();
let feedbackOpen = false;

export const isAudioSettingsOpen = () => open;
export const isFeedbackOpen = () => feedbackOpen;

export function setAudioSettingsOpen(value: boolean): void {
  if (open === value) return;
  open = value;
  listeners.forEach(listener => listener());
}

export function setFeedbackOpen(value: boolean): void {
  if (feedbackOpen === value) return;
  feedbackOpen = value;
  listeners.forEach(listener => listener());
}

/** 설정 창은 키 입력을 모두 가로채므로, 의견 창은 설정 창을 닫고 엽니다. */
export function openFeedbackFromSettings(): void {
  setAudioSettingsOpen(false);
  setFeedbackOpen(true);
}

/** 설정 창과 의견 창의 열림 상태가 바뀌면 알립니다. */
export function subscribeAudioSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** MIDI 장치 선택은 MIDI 메뉴 한 곳에만 있어, 설정 창은 그 메뉴를 열어 달라고 알립니다. */
export function requestMidiMenu(): void {
  setAudioSettingsOpen(false);
  midiMenuListeners.forEach(listener => listener());
}

export function subscribeMidiMenuRequest(listener: () => void): () => void {
  midiMenuListeners.add(listener);
  return () => midiMenuListeners.delete(listener);
}
