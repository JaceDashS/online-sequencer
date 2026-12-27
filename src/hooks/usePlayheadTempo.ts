import { useSyncExternalStore } from 'react';
import { getCompiledTempoMap } from '../domain/timing/timingCache';
import { getPpqn } from '../domain/timing/timingUtils';
import { tempoIndexAt } from '../domain/timing/tempoMap';
import { subscribeToProjectChanges } from '../store/projectEvents';
import { getProject } from '../store/projectState';
import { getPlaybackTime, subscribePlaybackTime } from '../utils/playbackTimeStore';

/** "tick:mpqn". 같은 구간 안에서 재생 헤드가 움직이면 다시 렌더링하지 않습니다. */
function readKey(): string {
  const project = getProject();
  const map = project.timing?.tempoMap ?? [];
  // 초로 바꾼 위치를 되돌리면 경계에서 조금 모자랄 수 있습니다.
  const tick = getCompiledTempoMap(map, getPpqn(project)).secondsToTick(getPlaybackTime()) + 0.5;
  const event = map[tempoIndexAt(map, tick)];
  return `${event?.tick ?? 0}:${event?.mpqn ?? 500_000}`;
}

function subscribe(onChange: () => void): () => void {
  const stopTime = subscribePlaybackTime(onChange);
  const stopProject = subscribeToProjectChanges(onChange);
  return () => {
    stopTime();
    stopProject();
  };
}

/** 재생 헤드 위치에 적용 중인 템포와, 그 템포가 시작하는 tick */
export function usePlayheadTempo(): { tick: number; bpm: number } {
  const [tick, mpqn] = useSyncExternalStore(subscribe, readKey, readKey).split(':').map(Number);
  return { tick, bpm: 60_000_000 / mpqn };
}
