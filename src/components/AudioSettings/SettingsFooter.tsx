import React from 'react';
import styles from './AudioSettings.module.css';
import { APP_VERSION } from '../../constants/app';
import { getSiteUrl } from '../../utils/apiConfig';
import { openFeedbackFromSettings } from '../../utils/audioSettingsWindow';

/** 설정 창 아래에 고정되는 버전, 개발자 소개, 의견 보내기 줄입니다. */
const SettingsFooter: React.FC = () => (
  <div className={styles.footer}>
    <span className={styles.version}>v{APP_VERSION}</span>
    <div className={styles.footerActions}>
      <a
        className={styles.footerAction}
        href={`${getSiteUrl() ?? 'https://jace-s.com'}/about`}
        target="_blank"
        rel="noopener noreferrer"
      >
        About Developer
      </a>
      <button type="button" className={styles.footerAction} title="Send feedback" onClick={openFeedbackFromSettings}>
        Feedback
      </button>
    </div>
  </div>
);

export default SettingsFooter;
