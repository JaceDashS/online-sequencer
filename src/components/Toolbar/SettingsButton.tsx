import React, { useState } from 'react';
import styles from './ThemeToggle.module.css';
import { isAudioSettingsOpen, isFeedbackOpen, setAudioSettingsOpen } from '../../utils/audioSettingsWindow';
import { OWN_KEYBOARD_ATTRIBUTE } from '../../utils/keyboardScope';

/** 설정 창을 한 번에 여는 톱니바퀴 버튼입니다. */
const SettingsButton: React.FC = () => {
  const [byPointer, setByPointer] = useState(false);

  return (
    <button
      type="button"
      className={styles.themeToggle}
      aria-label="Settings"
      title="Settings"
      // 키보드로 쓸 때는 Enter와 Space가 이 버튼의 것이다.
      // 마우스로 연 뒤 돌아온 포커스에서는 Space가 그대로 재생을 토글한다.
      {...{ [OWN_KEYBOARD_ATTRIBUTE]: byPointer ? undefined : true }}
      onClick={event => {
        setByPointer(event.detail > 0);
        // 클릭한 버튼에 포커스를 주지 않는 브라우저에서도 창을 닫으면 여기로 돌아온다.
        event.currentTarget.focus();
        setAudioSettingsOpen(true);
      }}
      onBlur={() => {
        if (!isAudioSettingsOpen() && !isFeedbackOpen()) setByPointer(false);
      }}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>
  );
};

export default SettingsButton;
