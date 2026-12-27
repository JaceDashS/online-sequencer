import React, { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { answerSoundLoss, getSoundQuestion, subscribeSoundLoss } from '../../core/sounds/soundLoss';
import styles from './SaveLoadButtons.module.css';

const SoundLossDialog: React.FC = () => {
  const question = useSyncExternalStore(subscribeSoundLoss, getSoundQuestion);
  if (!question) return null;
  const sending = question === 'sending';
  const title = sending ? 'Sound is still being sent' : 'Unsaved sound will be lost';
  return createPortal(
    <div className={styles.modalOverlay} onClick={() => answerSoundLoss(false)}>
      <div
        className={styles.modalContent}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === 'Escape') answerSoundLoss(false); }}
      >
        <div className={styles.modalHeader}><h3>{title}</h3></div>
        <div className={styles.modalBody}>
          <p>{sending
            ? 'Others in the room have not received all of your sound yet. If you leave now, they may not get it.'
            : 'This project has sound that has not been saved to disk. Replacing the project deletes it.'}</p>
        </div>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.modalButtonCancel} onClick={() => answerSoundLoss(false)} autoFocus>
            Cancel
          </button>
          <button type="button" className={styles.modalButtonConfirm} onClick={() => answerSoundLoss(true)}>
            {sending ? 'Leave anyway' : 'Replace anyway'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default SoundLossDialog;
