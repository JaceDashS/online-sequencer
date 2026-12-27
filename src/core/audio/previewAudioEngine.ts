import { AudioEngine } from './AudioEngine';

/** 편집 창의 미리듣기 엔진. 재생 엔진의 믹서를 거치지 않으며, 창을 닫아도 버리지 않고 다시 씁니다. */
export const previewAudioEngine = new AudioEngine();
