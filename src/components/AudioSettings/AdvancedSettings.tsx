import React, { useEffect, useState, useSyncExternalStore } from 'react';
import styles from './AudioSettings.module.css';
import modalStyles from '../Toolbar/SaveLoadButtons.module.css';
import { NumberSetting, ToggleSetting } from './SettingFields';
import {
  PIANO_NOTE_SPREAD_MS,
  readAutoScheduleAhead,
  readPianoNoteSpreadMs,
  readScheduleAheadSeconds,
  SCHEDULE_AHEAD_SECONDS,
} from '../../domain/projectSettings';
import { playbackController } from '../../core/audio/PlaybackController';
import {
  resetPlaybackSettings,
  setAutoScheduleAhead,
  setPianoNoteSpreadMs,
  setScheduleAheadSeconds,
} from '../../store/actions/settingsActions';
import { subscribeToProjectChanges } from '../../store/projectEvents';
import { getProject } from '../../store/projectState';
import {
  PLAYHEAD_THRESHOLD_MS,
  resetComputerSettings,
  TIMELINE_OVERSCAN,
  updateComputerSettings,
  useComputerSettings,
} from '../../utils/computerSettings';

const useSongValue = <T,>(read: (project: ReturnType<typeof getProject>) => T): T => {
  const snapshot = () => read(getProject());
  return useSyncExternalStore(subscribeToProjectChanges, snapshot, snapshot);
};

const times = (count: number) => `${count} ${count === 1 ? 'time' : 'times'}`;

/** 재생 중에 바뀌는 측정값이라 열려 있는 동안 1초마다 읽습니다. */
const PlaybackHealth: React.FC = () => {
  const [health, setHealth] = useState(() => playbackController.getScheduleHealth());
  const read = () => setHealth(playbackController.getScheduleHealth());
  useEffect(() => {
    const timer = window.setInterval(() => setHealth(playbackController.getScheduleHealth()), 1000);
    // 값을 바꾸면 다음 주기를 기다리지 않고 보여 준다.
    const unsubscribe = subscribeToProjectChanges(() => setHealth(playbackController.getScheduleHealth()));
    return () => {
      window.clearInterval(timer);
      unsubscribe();
    };
  }, []);

  return (
    <>
      <p className={styles.value} data-testid="playback-health">
        In use now: {health.effectiveLookaheadSeconds.toFixed(2)} s
        {health.autoExtraSeconds > 0 && ` (${health.autoExtraSeconds.toFixed(2)} s added automatically)`}
        <br />
        Playback ran low {times(health.lowCount)} and ran empty {times(health.depletedCount)}.
      </p>
      <button
        type="button"
        className={`${modalStyles.modalButtonCancel} ${styles.action}`}
        title="Also removes the time added automatically"
        onClick={() => { playbackController.resetScheduleHealth(); read(); }}
      >
        Clear counts
      </button>
    </>
  );
};

const Content: React.FC = () => {
  const scheduleAhead = useSongValue(readScheduleAheadSeconds);
  const autoScheduleAhead = useSongValue(readAutoScheduleAhead);
  const pianoNoteSpread = useSongValue(readPianoNoteSpreadMs);
  const computer = useComputerSettings();

  return (
    <>
      <fieldset className={styles.group}>
        <legend className={styles.groupTitle}>Playback</legend>
        <p className={modalStyles.modalHint}>Saved in the song. Everyone in a room uses their own.</p>
        <NumberSetting
          label="Schedule ahead (s)"
          hint="How far ahead sound is prepared. Raise it if playback stutters."
          value={scheduleAhead}
          {...SCHEDULE_AHEAD_SECONDS}
          step={0.05}
          onCommit={setScheduleAheadSeconds}
        />
        <ToggleSetting
          label="Add time when playback runs low"
          checked={autoScheduleAhead}
          onChange={setAutoScheduleAhead}
        />
        <PlaybackHealth />
        <NumberSetting
          label="Piano note spread (ms)"
          hint="Delays a piano note slightly while the same note name is sounding, so they blur less."
          value={pianoNoteSpread}
          {...PIANO_NOTE_SPREAD_MS}
          step={1}
          onCommit={setPianoNoteSpreadMs}
        />
      </fieldset>

      <fieldset className={styles.group}>
        <legend className={styles.groupTitle}>Display</legend>
        <p className={modalStyles.modalHint}>Saved on this computer.</p>
        <ToggleSetting
          label="Level meters"
          checked={computer.levelMeters}
          onChange={levelMeters => updateComputerSettings({ levelMeters })}
        />
        <NumberSetting
          label="Timeline drawn off screen (× width)"
          hint="A higher value shows less blank space while scrolling but takes more work."
          value={computer.timelineOverscan}
          {...TIMELINE_OVERSCAN}
          step={0.05}
          onCommit={timelineOverscan => updateComputerSettings({ timelineOverscan })}
        />
        <NumberSetting
          label="Playhead correction threshold (ms)"
          hint="How far the playhead may be off before it is pulled back faster."
          value={computer.playheadThresholdMs}
          {...PLAYHEAD_THRESHOLD_MS}
          step={1}
          onCommit={playheadThresholdMs => updateComputerSettings({ playheadThresholdMs })}
        />
      </fieldset>

      <fieldset className={styles.group}>
        <legend className={styles.groupTitle}>Log to the browser console</legend>
        <p className={modalStyles.modalHint}>Saved on this computer. For finding the cause of a problem.</p>
        <ToggleSetting label="Playhead drift" checked={computer.logDrift} onChange={logDrift => updateComputerSettings({ logDrift })} />
        <ToggleSetting label="Sound scheduling" checked={computer.logScheduling} onChange={logScheduling => updateComputerSettings({ logScheduling })} />
        <ToggleSetting label="Freezes during playback" checked={computer.logLongTasks} onChange={logLongTasks => updateComputerSettings({ logLongTasks })} />
      </fieldset>

      <button
        type="button"
        className={`${modalStyles.modalButtonCancel} ${styles.action}`}
        onClick={() => { resetPlaybackSettings(); resetComputerSettings(); }}
      >
        Reset advanced to defaults
      </button>
    </>
  );
};

/** 처음에는 닫혀 있고, 열었을 때만 값을 읽습니다. */
const AdvancedSettings: React.FC = () => {
  const [open, setOpen] = useState(false);
  return (
    <section className={styles.section}>
      <button type="button" className={styles.disclosure} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> Advanced
      </button>
      {open && <Content />}
    </section>
  );
};

export default AdvancedSettings;
