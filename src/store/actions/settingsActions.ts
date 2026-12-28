import {
  isAudioBufferSize,
  isPianoNoteSpreadMs,
  isScheduleAheadSeconds,
  readAudioBufferSize,
  readAutoScheduleAhead,
  readPianoNoteSpreadMs,
  readScheduleAheadSeconds,
  readSettings,
} from '../../domain/projectSettings';
import type { ProjectSettings } from '../../types/project';
import { notifyProjectChange } from '../projectEvents';
import { getProject } from '../projectState';

/** 곡의 설정을 바꿉니다. 편집 히스토리에는 넣지 않습니다. */
function writeSettings(changes: ProjectSettings): void {
  const project = getProject();
  project.settings = { ...readSettings(project), ...changes };
  notifyProjectChange({ type: 'settings' });
}

export function setAudioBufferSize(size: number): void {
  if (!isAudioBufferSize(size) || size === readAudioBufferSize(getProject())) return;
  writeSettings({ audioBufferSize: size });
}

export function setScheduleAheadSeconds(seconds: number): void {
  if (!isScheduleAheadSeconds(seconds) || seconds === readScheduleAheadSeconds(getProject())) return;
  writeSettings({ scheduleAheadSeconds: seconds });
}

export function setAutoScheduleAhead(enabled: boolean): void {
  if (enabled === readAutoScheduleAhead(getProject())) return;
  writeSettings({ autoScheduleAhead: enabled });
}

export function setPianoNoteSpreadMs(spread: number): void {
  if (!isPianoNoteSpreadMs(spread) || spread === readPianoNoteSpreadMs(getProject())) return;
  writeSettings({ pianoNoteSpreadMs: spread });
}

/** 고급 재생 값의 필드를 지워 기본값으로 되돌립니다. 버퍼 크기와 모르는 필드는 둡니다. */
export function resetPlaybackSettings(): void {
  const project = getProject();
  const settings = { ...readSettings(project) };
  const keys = ['scheduleAheadSeconds', 'autoScheduleAhead', 'pianoNoteSpreadMs'] as const;
  if (!keys.some(key => key in settings)) return;
  for (const key of keys) delete settings[key];
  project.settings = settings;
  notifyProjectChange({ type: 'settings' });
}
