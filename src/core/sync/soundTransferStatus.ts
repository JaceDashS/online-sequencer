/** 화면이 읽는 소리 전송 상태입니다. */
export interface SoundTransferStatus {
  /** 받는 중인 소리 ID와 백분율 */
  receiving: Record<string, number>;
  /** 상대가 아직 다 받지 못한 소리의 수 */
  sending: number;
}

let status: SoundTransferStatus = { receiving: {}, sending: 0 };
const listeners = new Set<() => void>();

export const getSoundTransferStatus = () => status;
export const isSendingSounds = () => status.sending > 0;

export function subscribeSoundTransfer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishSoundTransferStatus(next: SoundTransferStatus): void {
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  status = next;
  listeners.forEach(listener => listener());
}
