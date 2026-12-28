import React, { useId, useState } from 'react';
import styles from './AudioSettings.module.css';
import modalStyles from '../Toolbar/SaveLoadButtons.module.css';

interface NumberSettingProps {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (value: number) => void;
}

/** 입력을 마치면 범위 안의 값으로 맞춰 적용합니다. 비었거나 숫자가 아니면 현재 값으로 되돌립니다. */
export const NumberSetting: React.FC<NumberSettingProps> = ({ label, hint, value, min, max, step, onCommit }) => {
  const hintId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const parsed = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(parsed)) return;
    // 입력 단위에 맞춰 반올림합니다.
    onCommit(Math.max(min, Math.min(max, Math.round(Math.round(parsed / step) * step * 100) / 100)));
  };

  return (
    // 창이 keydown 전달을 막으므로 Enter는 폼의 암시적 제출로 받는다.
    <form noValidate onSubmit={event => { event.preventDefault(); commit(); }}>
      <label className={styles.field}>
        <span>{label}</span>
        <input
          className={`${modalStyles.modalInput} ${styles.number}`}
          type="number"
          min={min}
          max={max}
          step={step}
          value={draft ?? String(value)}
          aria-describedby={hintId}
          onChange={event => setDraft(event.target.value)}
          onBlur={commit}
        />
      </label>
      <p id={hintId} className={modalStyles.modalHint}>{hint}</p>
    </form>
  );
};

interface ToggleSettingProps {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export const ToggleSetting: React.FC<ToggleSettingProps> = ({ label, hint, checked, onChange }) => {
  const hintId = useId();
  return (
    <div>
      <label className={styles.field}>
        <span>{label}</span>
        <input
          type="checkbox"
          checked={checked}
          aria-describedby={hint ? hintId : undefined}
          onChange={event => onChange(event.target.checked)}
        />
      </label>
      {hint && <p id={hintId} className={modalStyles.modalHint}>{hint}</p>}
    </div>
  );
};
