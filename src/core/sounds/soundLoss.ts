/** 저장하지 않은 소리를 잃거나 보내던 소리를 끊는 일을 하기 전에 묻습니다. 창은 SoundLossDialog가 그립니다. */
import { isSendingSounds } from '../sync/soundTransferStatus';
import { hasUnsavedSounds } from './soundStore';

/** unsaved는 곡을 바꿔 소리를 지울 때, sending은 다른 사람이 받는 중에 방을 나갈 때 */
export type SoundQuestion = 'unsaved' | 'sending';

let question: SoundQuestion | null = null;
let answer: ((proceed: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach(listener => listener());

export const subscribeSoundLoss = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getSoundQuestion = () => question;

export function answerSoundLoss(proceed: boolean): void {
  const resolve = answer;
  question = null;
  answer = null;
  publish();
  resolve?.(proceed);
}

function ask(next: SoundQuestion): Promise<boolean> {
  // 먼저 물은 일은 취소합니다.
  answer?.(false);
  return new Promise(resolve => {
    question = next;
    answer = resolve;
    publish();
  });
}

/** 잃을 것이 없으면 바로 true */
export const confirmSoundLoss = (): Promise<boolean> =>
  hasUnsavedSounds() ? ask('unsaved') : Promise.resolve(true);

/** 보내는 중인 소리가 없으면 바로 true */
export const confirmStopSending = (): Promise<boolean> =>
  isSendingSounds() ? ask('sending') : Promise.resolve(true);
