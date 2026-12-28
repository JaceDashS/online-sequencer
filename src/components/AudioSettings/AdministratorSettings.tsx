import React, { useEffect, useState } from 'react';
import styles from './AudioSettings.module.css';
import modalStyles from '../Toolbar/SaveLoadButtons.module.css';
import { ToggleSetting } from './SettingFields';
import {
  describeApprovalFailure,
  getJaceSession,
  hasAdminAccess,
  requestAdminApproval,
  subscribeJaceSession,
} from '../../core/auth/jaceSession';
import { useUIState } from '../../store/uiStore';
import { DEVELOPER_PANEL_PERMISSION } from '../../utils/adminPreviewPermissions';
import { isDevBuild, isLoginAvailable } from '../../utils/apiConfig';
import { showError } from '../../utils/toastStore';

const LOG_BUFFER_SIZES = [0, 60, 120, 300, 600];

/**
 * 관리자 항목입니다. 값은 저장하지 않으므로 새로고침하면 기본값입니다.
 * 로그인할 수 없는 로컬 개발 서버에서는 `requestAdminApproval`처럼 로그인 없이 보입니다.
 */
const AdministratorSettings: React.FC = () => {
  const ui = useUIState();
  const [session, setSession] = useState(getJaceSession);
  const [pending, setPending] = useState(false);
  useEffect(() => subscribeJaceSession(setSession), []);
  const { menu, level } = DEVELOPER_PANEL_PERMISSION;

  if (!hasAdminAccess(session, menu, level) && !(isDevBuild() && !isLoginAvailable())) return null;

  /** 모든 변경은 적용 직전에 서버에서 권한을 다시 확인합니다. */
  const runApproved = async (action: () => void) => {
    setPending(true);
    try {
      const result = await requestAdminApproval(menu, level);
      if (result.approved) action();
      else showError(describeApprovalFailure(result.reason));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className={styles.section} aria-labelledby="administrator-settings-title">
      <h4 id="administrator-settings-title" className={styles.groupTitle}>Administrator</h4>
      <p className={modalStyles.modalHint}>Not saved. Reloading the page restores the defaults.</p>
      <ToggleSetting
        label="Timeline follows song changes"
        hint="Turn off to measure the app without the timeline redrawing."
        checked={ui.timelineProjectSubscriptionEnabled}
        onChange={enabled => void runApproved(() => ui.setTimelineProjectSubscriptionEnabled(enabled))}
      />
      <div>
        <label className={styles.field}>
          <span>Debug log buffer</span>
          <select
            className={modalStyles.modalSelect}
            value={ui.debugLogBufferSize}
            onChange={event => {
              const size = Number(event.target.value);
              void runApproved(() => ui.setDebugLogBufferSize(size));
            }}
          >
            {LOG_BUFFER_SIZES.map(size => <option key={size} value={size}>{size === 0 ? 'Off' : `${size} entries`}</option>)}
          </select>
        </label>
        <p className={modalStyles.modalHint}>Has no effect for now: debug logging is switched off in the code.</p>
      </div>
      {pending && <p className={styles.value} role="status">Checking permission…</p>}
    </section>
  );
};

export default AdministratorSettings;
