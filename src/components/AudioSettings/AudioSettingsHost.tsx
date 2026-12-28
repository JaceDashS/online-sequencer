import React, { useEffect, useSyncExternalStore } from 'react';
import AudioSettingsDialog from './AudioSettingsDialog';
import FeedbackModal from '../Floating/FeedbackModal';
import { startAudioDevices } from '../../core/audio/startAudioDevices';
import {
  isAudioSettingsOpen,
  isFeedbackOpen,
  setAudioSettingsOpen,
  setFeedbackOpen,
  subscribeAudioSettings,
} from '../../utils/audioSettingsWindow';

const close = () => setAudioSettingsOpen(false);
const closeFeedback = () => setFeedbackOpen(false);

/** 저장한 장치를 시작 때 되살리고, 요청이 있으면 설정 창이나 의견 창을 그립니다. */
const AudioSettingsHost: React.FC = () => {
  const open = useSyncExternalStore(subscribeAudioSettings, isAudioSettingsOpen, isAudioSettingsOpen);
  const feedbackOpen = useSyncExternalStore(subscribeAudioSettings, isFeedbackOpen, isFeedbackOpen);
  useEffect(() => startAudioDevices(), []);

  return (
    <>
      {open && <AudioSettingsDialog onClose={close} />}
      <FeedbackModal isOpen={feedbackOpen} onClose={closeFeedback} />
    </>
  );
};

export default AudioSettingsHost;
