/**
 * 書き出しの計算です。화면, 저장소, Web Audio에 기대지 않습니다.
 */
import { BPM_CONSTANTS } from '../../constants/ui';
import type { Effect } from '../../types/project';

/** 곡 끝 뒤에 남기는 이펙터 꼬리의 최댓값 */
export const MAX_TAIL_SECONDS = 30;
/** 이 크기(-80 dBFS)보다 작아지면 꼬리를 끝냅니다. */
export const TAIL_FLOOR = 1e-4;
/** 꼬리가 최댓값에서 잘리면 줄이는 길이 */
export const TAIL_CUT_FADE_SECONDS = 1;
/** 범위의 끝에서 딱 소리를 막는 길이 */
export const RANGE_END_FADE_SECONDS = 0.005;
/** 한 블록의 기본 길이 */
export const BLOCK_SECONDS = 120;
/** 앞선 이펙터 상태를 되살리는 구간이 이보다 길면 나누지 않고 한 번에 렌더링합니다. */
export const MAX_WARMUP_SECONDS = 300;
/** 한 번에 렌더링할 수 있는 가장 긴 길이 (48kHz 스테레오 float로 약 460MB) */
export const MAX_RENDER_SECONDS = 1200;
/** 블록의 시작을 렌더 단위에 맞춰야 k-rate 값의 계산 위치가 같습니다. */
export const RENDER_QUANTUM = 128;
/** RIFF 길이 필드가 담을 수 있는 데이터 바이트 */
export const MAX_WAV_DATA_BYTES = 0xffffffff - 36;

/** 다음 블록에서 무시해도 되는 메아리의 크기 (-120 dB) */
const ECHO_FLOOR = 1e-6;
const MAX_DELAY_SECONDS = 4 * 60 / BPM_CONSTANTS.MIN;
const EQ_RING_SECONDS = 0.5;

/**
 * 이펙터 하나가 입력이 끝난 뒤에도 소리를 내는 시간입니다. 값과 기본값은 `core/effects`를 따릅니다.
 * 끝나지 않는 딜레이는 Infinity입니다.
 */
function effectTailSeconds(effect: Effect, bpm: number, beatUnit: number): number {
  if (!effect.enabled) return 0;
  if (effect.type === 'eq') return EQ_RING_SECONDS;
  if (effect.type === 'reverb') {
    // 되먹임이 없어 가장 긴 지연선과 필터의 울림만 남습니다.
    return 0.043 * (0.3 + (effect.params.roomSize ?? 50) / 100 * 2.7) + 0.1;
  }
  if ((effect.params.mix ?? 30) <= 0) return 0;
  const division = effect.params.delayDivision;
  const delay = division !== undefined && division !== null
    ? Math.min(division * 60 / bpm * 4 / beatUnit, MAX_DELAY_SECONDS)
    : Math.min((effect.params.delayTime ?? 250) / 1000, 1);
  const feedback = (effect.params.feedback ?? 30) / 100;
  if (feedback >= 1) return Infinity;
  const echoes = feedback > 0 ? Math.ceil(Math.log(ECHO_FLOOR) / Math.log(feedback)) : 0;
  return delay * (1 + echoes);
}

/** 직렬로 연결한 체인의 꼬리 길이 */
export const chainTailSeconds = (effects: readonly Effect[] | undefined, bpm: number, beatUnit: number): number =>
  (effects ?? []).reduce((sum, effect) => sum + effectTailSeconds(effect, bpm, beatUnit), 0);

/** 노트 하나가 소리를 내는 구간(초, 내보내는 시작이 0) */
export interface SoundingSpan {
  start: number;
  end: number;
}

export interface RenderBlock {
  /** 파일에 쓰는 프레임 [from, to) */
  from: number;
  to: number;
  /** 렌더링을 시작하는 프레임. `from`까지는 버립니다. */
  origin: number;
}

/**
 * 파일을 블록으로 나눕니다. 블록마다 새 컨텍스트에서 그리므로, 이펙터 꼬리(`warmupSeconds`)만큼 앞에서,
 * 그리고 그 사이에 울리는 음은 그 음의 시작에서 렌더링해야 한 번에 그린 것과 같아집니다.
 */
export function planBlocks(
  totalFrames: number, sampleRate: number, spans: readonly SoundingSpan[],
  warmupSeconds: number, blockSeconds = BLOCK_SECONDS,
): RenderBlock[] {
  if (warmupSeconds > MAX_WARMUP_SECONDS) return [{ from: 0, to: totalFrames, origin: 0 }];
  const size = Math.max(1, Math.round(Math.max(blockSeconds, warmupSeconds) * sampleRate));
  const warmup = Math.ceil(warmupSeconds * sampleRate);
  const blocks: RenderBlock[] = [];
  for (let from = 0; from < totalFrames; from += size) {
    const to = Math.min(totalFrames, from + size);
    const warmStart = Math.max(0, from - warmup);
    let origin = warmStart;
    for (const span of spans) {
      if (span.end * sampleRate <= warmStart || span.start * sampleRate >= to) continue;
      origin = Math.min(origin, Math.max(0, Math.floor(span.start * sampleRate)));
    }
    blocks.push({ from, to, origin: origin - origin % RENDER_QUANTUM });
  }
  return blocks;
}
