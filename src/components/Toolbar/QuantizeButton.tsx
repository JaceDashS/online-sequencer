import React from 'react';
import styles from './QuantizeButton.module.css';
import type { AutoScrollMode } from '../../domain/autoScroll';
import { AUTO_SCROLL_TOGGLE_ATTRIBUTE } from '../../utils/autoScrollRun';
import { OWN_KEYBOARD_ATTRIBUTE } from '../../utils/keyboardScope';

interface QuantizeButtonProps {
  isActive: boolean;
  onToggle: () => void;
  isMetronomeOn?: boolean;
  onMetronomeToggle?: () => void;
  isAutoScrollEnabled?: boolean;
  autoScrollMode?: AutoScrollMode;
  onAutoScrollToggle?: () => void;
}

const QuantizeButton: React.FC<QuantizeButtonProps> = ({ 
  isActive, 
  onToggle,
  isMetronomeOn = false,
  onMetronomeToggle,
  isAutoScrollEnabled = false,
  autoScrollMode = 'page',
  onAutoScrollToggle
}) => {
  const centered = isAutoScrollEnabled && autoScrollMode === 'centered';
  const autoScrollLabel = !isAutoScrollEnabled
    ? 'Auto scroll: off. F turns it on, F again changes the mode'
    : `Auto scroll: ${centered ? 'Centered' : 'Page'}. F again changes the mode`;
  return (
    <div className={styles.quantizeButton}>
      {onMetronomeToggle && (
        <button 
          className={`${styles.metronomeButton} ${isMetronomeOn ? styles.metronomeActive : ''}`} 
          onClick={(e) => {
            e.stopPropagation();
            onMetronomeToggle();
          }}
          title="Metronome"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            {/* 메트로놈 본체 (삼각형) */}
            <path d="M12 4L18 18H6L12 4Z" fill="currentColor"/>
            {/* 진자 줄 */}
            <line x1="12" y1="12" x2="12" y2="18" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            {/* 진자 추 */}
            <circle cx="12" cy="18" r="2" fill="currentColor"/>
          </svg>
        </button>
      )}
      <button
        type="button"
        aria-label="Quantize"
        aria-pressed={isActive}
        className={styles.buttonWrapper}
        onClick={onToggle}
      >
        <span className={`${styles.buttonText} ${isActive ? styles.active : ''}`}>Q</span>
      </button>
      {onAutoScrollToggle && (
        <button
          type="button"
          className={`${styles.autoScrollButton} ${isAutoScrollEnabled ? styles.autoScrollActive : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            // 마우스와 터치로 누른 버튼에는 포커스를 남기지 않아, 이어서 누르는 Space는 재생이다.
            if (e.detail > 0) e.currentTarget.blur();
            onAutoScrollToggle();
          }}
          title={autoScrollLabel}
          aria-label={autoScrollLabel}
          aria-pressed={isAutoScrollEnabled}
          data-auto-scroll={centered ? 'centered' : isAutoScrollEnabled ? 'page' : 'off'}
          {...{ [OWN_KEYBOARD_ATTRIBUTE]: true, [AUTO_SCROLL_TOGGLE_ATTRIBUTE]: true }}
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            {centered ? (
              <>
                {/* 가운데 선과 그쪽을 향한 두 삼각형 */}
                <line x1="12" y1="1" x2="12" y2="23" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>
                <path d="M0 5L8 12L0 19Z" fill="currentColor"/>
                <path d="M24 5L16 12L24 19Z" fill="currentColor"/>
              </>
            ) : (
              <>
                {/* 꺼져 있으면 삼각형의 테두리만 그려, 색이 아니어도 구분된다. */}
                <path d={isAutoScrollEnabled ? 'M0 0L12 12L24 0Z' : 'M2 1.5L12 11L22 1.5Z'}
                  fill={isAutoScrollEnabled ? 'currentColor' : 'none'}
                  stroke={isAutoScrollEnabled ? 'none' : 'currentColor'} strokeWidth="2.5" strokeLinejoin="round"/>
                <line x1="12" y1="12" x2="12" y2="24" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>
              </>
            )}
          </svg>
        </button>
      )}
    </div>
  );
};

export default QuantizeButton;
