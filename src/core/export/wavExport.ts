/**
 * 곡의 스냅샷을 재생과 같은 `AudioEngine` 그래프로 `OfflineAudioContext`에 그려 WAV 파일을 만듭니다.
 * 저장소의 현재 상태와 UI 시간은 읽지 않습니다.
 */
// AudioEngine을 먼저 불러오면 순환 import에 걸리므로 재생 엔진을 먼저 불러옵니다.
import '../audio/playbackAudioEngine';
import {
  BLOCK_SECONDS, chainTailSeconds, MAX_RENDER_SECONDS, MAX_TAIL_SECONDS, MAX_WAV_DATA_BYTES, planBlocks,
  RANGE_END_FADE_SECONDS, TAIL_CUT_FADE_SECONDS, TAIL_FLOOR, type RenderBlock,
} from '../../domain/audio/exportPlan';
import { clipStartSeconds } from '../../domain/audio/audioClips';
import { readPianoNoteSpreadMs } from '../../domain/projectSettings';
import { ditherNoise, encodePcm16Dithered, encodePcm24, readWavFormat, readWavFrames, wavHeader, type WavFormat } from '../../domain/audio/wav';
import { songRangeSeconds, type SongRange } from '../../domain/songRange';
import type { Project } from '../../types/project';
import { getBpm, getTimeSignature } from '../../utils/midiTickUtils';
import { AudioEngine } from '../audio/AudioEngine';
import { clipSegments, clipSliceRequest, renderClipSlice } from '../audio/audioClipPlayer';
import { buildPlaybackEvents, isTrackAudible, type NoteEvent } from '../audio/buildPlaybackEvents';
import { sourceRange } from '../audio/clipRender';
import { resolveInstrument } from '../audio/instruments';

export type ExportSampleRate = 44100 | 48000;
export type ExportBitDepth = 16 | 24;

export interface WavExportOptions {
  /** null이면 곡 전체 */
  range: SongRange | null;
  sampleRate: ExportSampleRate;
  bitDepth: ExportBitDepth;
}

export interface WavExportDeps {
  getSound: (soundId: string) => Promise<Blob | null>;
  /** 테스트에서 블록 경계를 바꿉니다. */
  blockSeconds?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface WavExportResult {
  file: Blob;
  seconds: number;
  /** 가장 큰 샘플이 풀 스케일을 넘은 크기(dB). 넘지 않았으면 null */
  clippedDb: number | null;
  /** 이펙터 꼬리를 최대 길이에서 잘랐으면 true */
  tailCut: boolean;
}

/** 메시지를 그대로 사용자에게 보여 줍니다. */
export class WavExportError extends Error {}

/** 렌더링을 멈추고 다음 음을 예약하는 간격(초). 진행 표시와 취소도 이때 처리합니다. */
const SCHEDULE_STEP_SECONDS = 1;
/** 다음 멈춤보다 이만큼 뒤의 음까지 미리 예약합니다. */
const SCHEDULE_MARGIN_SECONDS = 0.1;
/** 시작 시각 계산의 부동소수점 오차 */
const SNAP_SECONDS = 1e-9;

const release = (event: NoteEvent) => {
  const instrument = resolveInstrument(event.track.instrument);
  return instrument?.kind === 'synth' ? instrument.preset.release : 0;
};

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('The export was cancelled.', 'AbortError');
}

/** 취소하면 기다리던 일을 바로 놓습니다. */
function abortable<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('The export was cancelled.', 'AbortError'));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** 화면이 그리고 입력과 `onended`를 처리할 틈을 둡니다. 숨은 탭에서도 `setTimeout`처럼 늦춰지지 않습니다. */
const yieldToPage = () => new Promise<void>(resolve => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(null);
});

const list = (names: string[]) => names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');

export async function exportWav(project: Project, options: WavExportOptions, deps: WavExportDeps): Promise<WavExportResult> {
  const { sampleRate, bitDepth } = options;
  const { signal, onProgress } = deps;
  const range = options.range && songRangeSeconds(project, options.range);
  const start = range?.start ?? 0;

  const hasSolo = project.tracks.some(track => track.solo);
  const audible = new Set(project.tracks.filter(track => isTrackAudible(track, hasSolo)).map(track => track.id));
  const allClips = (project.audioClips ?? []).filter(clip => audible.has(clip.trackId));
  const allEvents = buildPlaybackEvents(project);
  let songEnd = 0;
  for (const event of allEvents) songEnd = Math.max(songEnd, event.startTime + event.duration + release(event));
  for (const clip of allClips) songEnd = Math.max(songEnd, clipStartSeconds(project, clip) + clip.durationSeconds);
  const end = range?.end ?? songEnd;
  const bodyFrames = Math.round((end - start) * sampleRate);
  if (bodyFrames <= 0) throw new WavExportError('There is nothing to export. Add notes or audio to a track that is not muted.');

  const events = allEvents.filter(event => event.startTime < end && event.startTime + event.duration + release(event) > start);
  const clips = allClips.filter(clip => {
    const at = clipStartSeconds(project, clip);
    return at < end && at + clip.durationSeconds > start;
  });

  const sounds = new Map<string, { data: Blob; format: WavFormat }>();
  const missing = new Set<string>();
  for (const soundId of new Set(clips.map(clip => clip.soundId))) {
    const data = await deps.getSound(soundId);
    const format = data && await readWavFormat(data);
    if (data && format) sounds.set(soundId, { data, format });
    else missing.add(project.audioFiles?.find(file => file.id === soundId)?.originalName ?? soundId);
  }
  if (missing.size) {
    throw new WavExportError(`No file was written. Sounds missing on this computer: ${list([...missing])}.`);
  }

  const loader = new AudioEngine({ createContext: () => new OfflineAudioContext(2, 1, sampleRate) });
  try {
    await abortable(loader.ensureReady().then(() => loader.prefetchSamplesForEvents(events)), signal);
  } catch (error) {
    throwIfAborted(signal);
    console.error('[WavExport] Could not load the instruments', error);
    throw new WavExportError('No file was written. The instrument samples could not be loaded.');
  }
  const unloaded = loader.missingSamples(events);
  if (unloaded.length) {
    throw new WavExportError(`No file was written. Instrument samples that could not be loaded: ${list(unloaded)}.`);
  }

  const bpm = getBpm(project);
  const timeSignature = getTimeSignature(project);
  const tail = (effects: Parameters<typeof chainTailSeconds>[0]) => chainTailSeconds(effects, bpm, timeSignature[1]);
  const effectTail = tail(project.masterEffects) + Math.max(0, ...project.tracks
    .filter(track => audible.has(track.id)).map(track => tail(track.effects)));
  // 반올림과 클립 진입 페이드가 버리는 구간 안에 들어가도록 여유를 둡니다.
  const warmup = effectTail + 0.5;
  // 범위는 끝에서 자르고, 곡 전체는 이펙터 꼬리를 남깁니다.
  const tailFrames = range ? 0 : Math.round(Math.min(warmup, MAX_TAIL_SECONDS) * sampleRate);
  const totalFrames = bodyFrames + tailFrames;
  const blockAlign = 2 * bitDepth / 8;
  if (totalFrames * blockAlign > MAX_WAV_DATA_BYTES) {
    throw new WavExportError('This is too long for a WAV file (4 GB at most). Export a shorter range or use 16 bit.');
  }

  const spreadMs = readPianoNoteSpreadMs(project);
  const pitchSpread = spreadMs / 1000;
  const spans = events.map(event => ({
    start: event.startTime - start,
    end: event.startTime + event.duration + release(event) + pitchSpread - start,
  }));
  const blocks = planBlocks(totalFrames, sampleRate, spans, warmup, deps.blockSeconds ?? BLOCK_SECONDS);
  if (blocks.some(block => block.to - block.origin > MAX_RENDER_SECONDS * sampleRate)) {
    throw new WavExportError(`This song cannot be rendered in parts, because a delay takes too long to fade out or a note is held too long. Lower the delay feedback, or export a range shorter than ${MAX_RENDER_SECONDS / 60} minutes.`);
  }

  const renderBlock = async ({ from, to, origin }: RenderBlock): Promise<Float32Array[]> => {
    const length = to - origin;
    const context = new OfflineAudioContext(2, length, sampleRate);
    const engine = new AudioEngine({ createContext: () => context, samplesFrom: loader });
    engine.setPitchOffsetMaxMs(spreadMs);
    engine.setTiming(bpm, timeSignature);
    engine.updateMasterVolume(project.masterVolume ?? 1);
    engine.updateMasterPan(project.masterPan ?? 0);
    engine.updateMasterEffects(project.masterEffects ?? []);
    await engine.ensureReady();
    for (const track of project.tracks) engine.prepareTrack(track, audible.has(track.id));

    const originTime = start + origin / sampleRate;
    let next = 0;
    // 아직 울리지 않는 음도 렌더 단위마다 계산하므로, 재생의 lookahead처럼 곧 울릴 음만 예약합니다.
    const scheduleUntil = (seconds: number) => {
      for (; next < events.length; next++) {
        const event = events[next];
        let at = event.startTime - originTime;
        if (at >= seconds || event.startTime >= start + to / sampleRate) break;
        if (Math.abs(at) < SNAP_SECONDS) at = 0;
        // 중간의 블록은 시작 전에 끝난 음만 앞에 남깁니다. 파일의 처음에서는 재생처럼 걸친 음을 이어 냅니다.
        if (at < 0 && origin > 0) continue;
        const { id: trackId, volume: trackVolume = 1, pan: trackPan = 0, instrument } = event.track;
        engine.scheduleNote({
          midi: event.note.note, velocity: event.note.velocity ?? 100,
          startTime: at, duration: event.duration, playbackTime: 0, audioStartTime: at,
          trackId, trackVolume, trackPan, instrument, ...(event.bend && { bend: event.bend }),
        });
      }
    };
    scheduleUntil(SCHEDULE_STEP_SECONDS + SCHEDULE_MARGIN_SECONDS);

    const output = engine.clipOutput()!;
    const segments = clipSegments({
      project: { ...project, audioClips: clips }, loop: null, lookaheadSeconds: length / sampleRate,
      anchor: { timelineTime: originTime, audioTime: 0 },
    }, sampleRate, 0, length / sampleRate);
    for (const segment of segments) {
      const first = Math.max(0, segment.from);
      const count = Math.min(segment.to, length) - first;
      if (count <= 0) continue;
      const { data, format } = sounds.get(segment.clip.soundId)!;
      const need = sourceRange(clipSliceRequest(segment, first, count, sampleRate, format.sampleRate));
      const sourceFrom = Math.max(0, need.from);
      const source = await readWavFrames(data, format, sourceFrom, need.to - sourceFrom);
      throwIfAborted(signal);
      const entry = first > segment.origin ? first : null;
      output.play(segment.track,
        renderClipSlice(segment, first, count, entry, sampleRate, format.sampleRate, source, sourceFrom),
        first / sampleRate);
    }

    for (let step = 1; step * SCHEDULE_STEP_SECONDS * sampleRate < length; step++) {
      const at = step * SCHEDULE_STEP_SECONDS;
      void context.suspend(at).then(async () => {
        await yieldToPage();
        if (signal?.aborted) engine.silence();
        else {
          scheduleUntil(at + SCHEDULE_STEP_SECONDS + SCHEDULE_MARGIN_SECONDS);
          onProgress?.(Math.min(to, Math.max(from, origin + at * sampleRate)) / totalFrames);
        }
        await context.resume();
      });
    }
    const buffer = await abortable(context.startRendering(), signal);
    return [0, 1].map(channel => buffer.getChannelData(channel).subarray(from - origin));
  };

  const random = ditherNoise();
  const parts: Blob[] = [];
  let written = 0;
  let peak = 0;
  const write = (channels: Float32Array[], frames: number) => {
    for (const data of channels) {
      for (let i = 0; i < frames; i++) {
        const value = Math.abs(data[i]);
        if (value > peak) peak = value;
      }
    }
    // 블록마다 Blob으로 만들면 브라우저가 긴 파일을 힙 밖에 둘 수 있습니다.
    parts.push(new Blob([bitDepth === 16 ? encodePcm16Dithered(channels, 0, frames, random) : encodePcm24(channels, 0, frames)]));
    written += frames;
  };
  const fadeEnd = (channels: Float32Array[], frames: number, fade: number) => {
    const length = Math.min(frames, fade);
    for (const data of channels) {
      for (let i = 0; i < length; i++) data[frames - 1 - i] *= i / length;
    }
  };

  const tailData = [new Float32Array(tailFrames), new Float32Array(tailFrames)];
  onProgress?.(0);
  for (const block of blocks) {
    throwIfAborted(signal);
    const channels = await renderBlock(block);
    const bodyCount = Math.max(0, Math.min(block.to, bodyFrames) - block.from);
    if (bodyCount > 0) {
      const body = channels.map(data => data.subarray(0, bodyCount));
      // 마지막 블록이 페이드보다 짧을 수 있어 파일의 프레임 번호로 줄입니다.
      if (range) {
        const fade = Math.round(RANGE_END_FADE_SECONDS * sampleRate);
        for (const data of body) {
          for (let i = Math.max(0, bodyFrames - fade - block.from); i < bodyCount; i++) {
            data[i] *= (bodyFrames - 1 - block.from - i) / fade;
          }
        }
      }
      write(body, bodyCount);
    }
    if (block.to > bodyFrames) {
      tailData.forEach((data, i) => data.set(channels[i].subarray(bodyCount), block.from + bodyCount - bodyFrames));
    }
    onProgress?.(block.to / totalFrames);
    await yieldToPage();
  }
  throwIfAborted(signal);

  let kept = tailFrames;
  while (kept > 0 && Math.abs(tailData[0][kept - 1]) < TAIL_FLOOR && Math.abs(tailData[1][kept - 1]) < TAIL_FLOOR) kept--;
  // 최대 길이까지 줄어들지 않았으면 잘린 것입니다. 메아리 사이의 빈틈을 생각해 끝 1초를 봅니다.
  const tailCut = tailFrames === MAX_TAIL_SECONDS * sampleRate && kept > tailFrames - sampleRate;
  if (kept > 0) {
    if (tailCut) fadeEnd(tailData, kept, Math.round(TAIL_CUT_FADE_SECONDS * sampleRate));
    write(tailData, kept);
  }

  return {
    file: new Blob([wavHeader(written, sampleRate, 2, bitDepth), ...parts], { type: 'audio/wav' }),
    seconds: written / sampleRate,
    clippedDb: peak > 1 ? 20 * Math.log10(peak) : null,
    tailCut,
  };
}
