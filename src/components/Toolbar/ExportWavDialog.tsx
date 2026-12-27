import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { runWavExport, getWavExport, subscribeWavExport } from '../../core/export/wavExportRun';
import type { ExportBitDepth, ExportSampleRate } from '../../core/export/wavExport';
import { useSongRange } from '../../hooks/useSongRange';
import { getProject, subscribeToProjectChanges } from '../../store/projectStore';
import { songRangeBars } from '../../domain/songRange';
import { downloadBlob } from '../../utils/downloadBlob';
import styles from './SaveLoadButtons.module.css';

interface ExportWavDialogProps {
  onClose: () => void;
}

/** 내보낼 범위와 파일 형식을 고릅니다. 고른 값은 곡에 저장하지 않습니다. */
export const ExportWavDialog: React.FC<ExportWavDialogProps> = ({ onClose }) => {
  const songRange = useSongRange();
  const [name, setName] = useState('project');
  const [rangeOnly, setRangeOnly] = useState(false);
  const [sampleRate, setSampleRate] = useState<ExportSampleRate>(48000);
  const [bitDepth, setBitDepth] = useState<ExportBitDepth>(24);
  const [, setRevision] = useState(0);
  const nameRef = useRef<HTMLInputElement>(null);
  const bars = songRange && songRangeBars(getProject(), songRange);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
    // 박자가 바뀌면 마디 번호가 달라집니다.
    return subscribeToProjectChanges(() => setRevision(value => value + 1));
  }, []);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const base = name.trim().replace(/[<>:"/\\|?*]/g, '') || 'project';
    onClose();
    void runWavExport(`${base}.wav`, { range: rangeOnly ? songRange : null, sampleRate, bitDepth }, downloadBlob);
  };

  return createPortal(
    <div className={styles.modalOverlay} onClick={onClose}>
      <form
        className={styles.modalContent}
        role="dialog"
        aria-modal="true"
        aria-label="Export WAV"
        onSubmit={submit}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => { if (event.key === 'Escape') onClose(); }}
      >
        <div className={styles.modalHeader}><h3>Export WAV</h3></div>
        <div className={styles.modalBody}>
          <div className={styles.modalInputGroup}>
            <label className={styles.modalInputLabel}>
              WAV File Name:
              <input
                ref={nameRef}
                type="text"
                value={name}
                onChange={event => setName(event.target.value)}
                // 한글·일본어 조합을 확정하는 키는 내보내기로 처리하지 않는다.
                onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }}
                className={styles.modalInput}
                placeholder="project"
                maxLength={100}
              />
            </label>
            {bars && (
              <fieldset className={styles.modalRadioGroup}>
                <legend>Export</legend>
                <label className={styles.modalCheckboxLabel}>
                  <input type="radio" name="wav-export-range" checked={!rangeOnly} onChange={() => setRangeOnly(false)} />
                  <span>Whole song</span>
                </label>
                <label className={styles.modalCheckboxLabel}>
                  <input type="radio" name="wav-export-range" checked={rangeOnly} onChange={() => setRangeOnly(true)} />
                  <span>Range, bars {bars.first} to {bars.last}</span>
                </label>
              </fieldset>
            )}
            <label className={styles.modalSelectLabel}>
              Sample rate
              <select className={styles.modalSelect} value={sampleRate} onChange={event => setSampleRate(Number(event.target.value) as ExportSampleRate)}>
                <option value={48000}>48 kHz</option>
                <option value={44100}>44.1 kHz</option>
              </select>
            </label>
            <label className={styles.modalSelectLabel}>
              Bit depth
              <select className={styles.modalSelect} value={bitDepth} onChange={event => setBitDepth(Number(event.target.value) as ExportBitDepth)}>
                <option value={24}>24 bit</option>
                <option value={16}>16 bit</option>
              </select>
            </label>
            <p className={styles.modalHint}>The file holds the song as it is now. The metronome and keyboard previews are left out.</p>
          </div>
        </div>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.modalButtonCancel} onClick={onClose}>Cancel</button>
          <button type="submit" className={styles.modalButtonConfirm}>Export</button>
        </div>
      </form>
    </div>,
    document.body,
  );
};

/** 내보내는 동안의 진행과 취소입니다. 화면을 가리지 않아 편집과 재생을 계속할 수 있습니다. */
export const WavExportProgress: React.FC = () => {
  const state = useSyncExternalStore(subscribeWavExport, getWavExport);
  if (!state) return null;
  return createPortal(
    <div className={styles.exportProgress} role="status" aria-label="WAV export">
      <span>Exporting {state.fileName} ({Math.floor(state.fraction * 100)}%)</span>
      <progress value={state.fraction} max={1} aria-label="Export progress" />
      <button type="button" className={styles.modalButtonCancel} onClick={state.cancel}>Cancel</button>
    </div>,
    document.body,
  );
};
