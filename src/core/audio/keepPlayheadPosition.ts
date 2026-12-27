/**
 * 템포가 바뀌어도 멈춰 있는 재생 헤드가 같은 음악 위치에 남게 합니다.
 * 재생 중의 위치는 PlaybackController가 기준점을 옮겨 유지합니다.
 */
import { getMeasureTicks } from '../../domain/songRange';
import { getCompiledTempoMap } from '../../domain/timing/timingCache';
import { getPpqn } from '../../domain/timing/timingUtils';
import { subscribeToProjectChanges } from '../../store/projectEvents';
import { getProject, isReplacingProject } from '../../store/projectState';
import { getPlaybackTime, setPlaybackTime } from '../../utils/playbackTimeStore';

function readTiming() {
  const project = getProject();
  return {
    tempo: getCompiledTempoMap(project.timing?.tempoMap ?? [], getPpqn(project)),
    measureTicks: getMeasureTicks(project),
  };
}

/** @param move 옮겨 간 위치(초)를 화면 상태에도 반영합니다. */
export function keepPlayheadPosition(isPlaying: () => boolean, move: (seconds: number) => void): () => void {
  let previous = readTiming();
  return subscribeToProjectChanges((event) => {
    if (event.type !== 'bpm' && event.type !== 'timeSignature' && event.type !== 'replace') return;
    const before = previous;
    previous = readTiming();
    // 곡을 새로 연 것은 템포 편집이 아닙니다.
    if (event.type !== 'bpm' || isReplacingProject() || isPlaying()) return;
    const time = getPlaybackTime();
    const measure = before.tempo.secondsToTick(time) / before.measureTicks;
    const next = previous.tempo.tickToSeconds(measure * previous.measureTicks);
    if (Math.abs(next - time) < 1e-9) return;
    // 화면 상태가 반영되기 전에 다음 편집이 와도 옮긴 위치에서 계산합니다.
    setPlaybackTime(next);
    move(next);
  });
}
