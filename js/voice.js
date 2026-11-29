// Voice Note Recording, Encryption, and Playback Module
// WhatsApp-style Voice Messaging for QuickNote

(function() {
  let mediaRecorder = null;
  let audioChunks = [];
  let recordStartTime = 0;
  let recordTimerInterval = null;
  let isRecording = false;
  let audioStream = null;

  // Active audio element playing currently
  let currentPlayingAudio = null;
  let currentPlayBtn = null;
  let currentProgressFill = null;
  let currentTimeDisplay = null;

  // Supported mime types across iOS Safari, Android Chrome, and Desktop
  function getSupportedMimeType() {
    const types = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4;codecs=mp4a',
      'audio/mp4',
      'audio/aac',
      'audio/wav'
    ];
    for (const t of types) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) {
        return t;
      }
    }
    return '';
  }

  // Format seconds to mm:ss
  function formatTime(seconds) {
    if (isNaN(seconds) || seconds < 0) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  // Convert blob to base64 data URL
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  // Start recording voice note
  async function startRecording() {
    if (isRecording) return;

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showToast('Microphone access is not supported on this browser');
        return;
      }

      // Request microphone stream
      audioStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      // Pause inactivity auto-lock during recording
      if (typeof window.isSelectingMedia !== 'undefined') {
        window.isSelectingMedia = true;
      }

      audioChunks = [];
      const mimeType = getSupportedMimeType();
      const options = mimeType ? { mimeType } : {};
      mediaRecorder = new MediaRecorder(audioStream, options);

      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunks.push(e.data);
        }
      };

      mediaRecorder.start(100);
      isRecording = true;
      recordStartTime = Date.now();

      // UI state
      showRecordingOverlay();
      startRecordingTimer();

    } catch (err) {
      console.error('[VoiceNote] Error accessing microphone:', err);
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        showToast('Microphone permission denied. Allow mic in browser settings.');
      } else {
        showToast('Could not start microphone: ' + err.message);
      }
      cleanupStream();
    }
  }

  // Cancel recording and discard data
  function cancelRecording() {
    if (!isRecording) return;
    isRecording = false;
    stopRecordingTimer();
    hideRecordingOverlay();

    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.onstop = null;
      try { mediaRecorder.stop(); } catch (e) {}
    }
    audioChunks = [];
    cleanupStream();

    if (typeof window.isSelectingMedia !== 'undefined') {
      window.isSelectingMedia = false;
    }
    if (typeof resetInactivityTimer === 'function') {
      resetInactivityTimer();
    }
    showToast('Voice note discarded');
  }

  // Stop recording and send voice note
  async function finishAndSendRecording() {
    if (!isRecording) return;
    isRecording = false;
    stopRecordingTimer();
    hideRecordingOverlay();

    const durationSec = Math.max(1, Math.round((Date.now() - recordStartTime) / 1000));

    return new Promise((resolve) => {
      if (!mediaRecorder) {
        cleanupStream();
        resolve();
        return;
      }

      mediaRecorder.onstop = async () => {
        try {
          const mimeType = mediaRecorder.mimeType || 'audio/webm';
          const audioBlob = new Blob(audioChunks, { type: mimeType });

          // Voice note too short (< 0.4 seconds)
          if (audioBlob.size < 200 || (Date.now() - recordStartTime) < 400) {
            showToast('Voice note too short');
            cleanupStream();
            resolve();
            return;
          }

          const base64Audio = await blobToBase64(audioBlob);
          cleanupStream();

          // Send message with audio payload
          await sendVoiceNoteMessage(base64Audio, durationSec);
          resolve();
        } catch (err) {
          console.error('[VoiceNote] Failed to process audio recording:', err);
          showToast('Failed to send voice note');
          cleanupStream();
          resolve();
        } finally {
          if (typeof window.isSelectingMedia !== 'undefined') {
            window.isSelectingMedia = false;
          }
          if (typeof resetInactivityTimer === 'function') {
            resetInactivityTimer();
          }
        }
      };

      try {
        if (mediaRecorder.state !== 'inactive') {
          // Flush any pending timeslice buffers immediately
          if (typeof mediaRecorder.requestData === 'function') {
            try { mediaRecorder.requestData(); } catch (e) {}
          }
          mediaRecorder.stop();
        } else {
          cleanupStream();
          resolve();
        }
      } catch (e) {
        console.warn('[VoiceNote] mediaRecorder.stop() error:', e);
        cleanupStream();
        resolve();
      }
    });
  }

  function cleanupStream() {
    if (audioStream) {
      try {
        audioStream.getTracks().forEach(t => t.stop());
      } catch (e) {}
      audioStream = null;
    }
  }

  // Send voice note via normal app message dispatch
  async function sendVoiceNoteMessage(audioBase64, durationSec) {
    if (!audioBase64) return;

    // Disguised fake grocery item note for plausible deniability
    const fakeGroceries = [
      'Call store for order status',
      'Voice memo: pick up groceries',
      'Check fresh bakery stock',
      'Reminder: grocery items list'
    ];
    const fakeText = fakeGroceries[Math.floor(Math.random() * fakeGroceries.length)];

    const encKey = (typeof getActiveRoomSecret === 'function') 
      ? getActiveRoomSecret() 
      : (window.state && window.state.pinHash ? window.state.pinHash.substring(0, 16) : '22cf79c3e77d6476');

    const isSecretAudio = window.state && window.state.unlocked;

    let replyPayload = null;
    if (window.activeReplyTo) {
      replyPayload = {
        id: window.activeReplyTo.id,
        sender: window.activeReplyTo.sender,
        fakeText: window.activeReplyTo.fakeText || 'Note',
        text: window.activeReplyTo.text || null
      };
    }

    const msgPayload = {
      id: Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      sender: (window.state && window.state.role) || 'user1',
      fakeText: fakeText,
      secretText: null,
      audio: !isSecretAudio ? audioBase64 : null,
      encryptedAudio: isSecretAudio ? encryptWithPin(audioBase64, encKey) : null,
      audioDuration: durationSec,
      replyTo: replyPayload,
      timestamp: Date.now()
    };

    if (window.state && window.state.dbRef) {
      window.state.dbRef.push(msgPayload).then(() => {
        showToast('Voice note sent');
      }).catch((err) => {
        console.error('[VoiceNote] Firebase push error:', err);
        showToast('Sync error: ' + err.message);
      });

      if (window.state.roomId && typeof updateRoomMemberInfo === 'function') {
        updateRoomMemberInfo();
      }
    } else if (window.state) {
      window.state.messages.push(msgPayload);
      const storageKey = window.state.roomId ? ('local_chat_' + window.state.roomId) : 'local_chat_standalone';
      localStorage.setItem(storageKey, JSON.stringify(window.state.messages));
      if (typeof renderMessages === 'function') {
        renderMessages();
      }
      showToast('Voice note saved');
    }

    // Trigger push notification to partner
    if (window.state && window.state.roomId && typeof sendPushNotification === 'function') {
      sendPushNotification();
    }

    if (typeof clearReplyTarget === 'function') {
      clearReplyTarget();
    }
  }

  // Timer helpers for recording overlay
  function startRecordingTimer() {
    stopRecordingTimer();
    const timerEl = document.getElementById('voiceRecordingTime');
    if (timerEl) timerEl.textContent = '0:00';
    recordTimerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordStartTime) / 1000);
      if (timerEl) {
        timerEl.textContent = formatTime(elapsed);
      }
      // Safety limit: auto stop at 2 minutes
      if (elapsed >= 120) {
        finishAndSendRecording();
      }
    }, 500);
  }

  function stopRecordingTimer() {
    if (recordTimerInterval) {
      clearInterval(recordTimerInterval);
      recordTimerInterval = null;
    }
  }

  function showRecordingOverlay() {
    const overlay = document.getElementById('voiceRecordingOverlay');
    if (overlay) {
      overlay.style.display = 'flex';
      overlay.classList.add('active');
    }
  }

  function hideRecordingOverlay() {
    const overlay = document.getElementById('voiceRecordingOverlay');
    if (overlay) {
      overlay.style.display = 'none';
      overlay.classList.remove('active');
    }
  }

  // Audio Playback Manager (singleton - only 1 audio plays at a time)
  function playVoiceNote(audioSrc, playBtn, progressBarFill, timeEl, totalDuration) {
    // If clicking the currently playing audio button, toggle pause
    if (currentPlayingAudio && currentPlayBtn === playBtn) {
      if (!currentPlayingAudio.paused) {
        currentPlayingAudio.pause();
        setPlayIcon(playBtn, false);
      } else {
        currentPlayingAudio.play().catch(() => {});
        setPlayIcon(playBtn, true);
      }
      return;
    }

    // Stop any other currently playing audio
    stopCurrentAudio();

    const audio = new Audio(audioSrc);
    currentPlayingAudio = audio;
    currentPlayBtn = playBtn;
    currentProgressFill = progressBarFill;
    currentTimeDisplay = timeEl;

    setPlayIcon(playBtn, true);

    audio.addEventListener('timeupdate', () => {
      if (audio.duration && !isNaN(audio.duration)) {
        const pct = (audio.currentTime / audio.duration) * 100;
        if (progressBarFill) progressBarFill.style.width = pct + '%';
        if (timeEl) timeEl.textContent = formatTime(audio.currentTime);
      }
    });

    audio.addEventListener('ended', () => {
      setPlayIcon(playBtn, false);
      if (progressBarFill) progressBarFill.style.width = '0%';
      if (timeEl) timeEl.textContent = formatTime(totalDuration || audio.duration || 0);
      currentPlayingAudio = null;
      currentPlayBtn = null;
    });

    audio.addEventListener('error', () => {
      console.warn('[VoiceNote] Playback error');
      setPlayIcon(playBtn, false);
      stopCurrentAudio();
    });

    audio.play().catch((err) => {
      console.warn('[VoiceNote] Autoplay blocked or playback failed:', err);
      setPlayIcon(playBtn, false);
      stopCurrentAudio();
    });
  }

  function stopCurrentAudio() {
    if (currentPlayingAudio) {
      try {
        currentPlayingAudio.pause();
        currentPlayingAudio.currentTime = 0;
      } catch (e) {}
      if (currentPlayBtn) {
        setPlayIcon(currentPlayBtn, false);
      }
      if (currentProgressFill) {
        currentProgressFill.style.width = '0%';
      }
      currentPlayingAudio = null;
      currentPlayBtn = null;
      currentProgressFill = null;
      currentTimeDisplay = null;
    }
  }

  function setPlayIcon(button, isPlaying) {
    if (!button) return;
    if (isPlaying) {
      button.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <rect x="6" y="4" width="4" height="16" rx="1"></rect>
          <rect x="14" y="4" width="4" height="16" rx="1"></rect>
        </svg>
      `;
      button.classList.add('playing');
    } else {
      button.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <polygon points="5 3 19 12 5 21 5 3"></polygon>
        </svg>
      `;
      button.classList.remove('playing');
    }
  }

  // Seek on audio progress bar click
  function seekAudio(e, progressBarContainer, duration) {
    if (!currentPlayingAudio) return;
    const rect = progressBarContainer.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, clickX / rect.width));
    currentPlayingAudio.currentTime = ratio * (currentPlayingAudio.duration || duration);
  }

  // Expose global API
  window.VoiceNote = {
    startRecording,
    cancelRecording,
    finishAndSendRecording,
    playVoiceNote,
    stopCurrentAudio,
    seekAudio,
    formatTime
  };

  // Wire UI event listeners immediately or on DOMContentLoaded
  function initVoiceUI() {
    const micBtn = document.getElementById('voiceMicBtn');
    const cancelBtn = document.getElementById('cancelVoiceBtn');
    const sendVoiceBtn = document.getElementById('sendVoiceBtn');

    if (micBtn && !micBtn.dataset.voiceBound) {
      micBtn.dataset.voiceBound = 'true';
      micBtn.addEventListener('click', (e) => {
        e.preventDefault();
        startRecording();
      });
    }

    if (cancelBtn && !cancelBtn.dataset.voiceBound) {
      cancelBtn.dataset.voiceBound = 'true';
      cancelBtn.addEventListener('click', (e) => {
        e.preventDefault();
        cancelRecording();
      });
    }

    if (sendVoiceBtn && !sendVoiceBtn.dataset.voiceBound) {
      sendVoiceBtn.dataset.voiceBound = 'true';
      sendVoiceBtn.addEventListener('click', (e) => {
        e.preventDefault();
        finishAndSendRecording();
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initVoiceUI);
  } else {
    initVoiceUI();
  }

  // Pause audio on page unload or visibility change to background
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopCurrentAudio();
    }
  });
})();
