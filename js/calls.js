// WebRTC Internet Voice Calling Module

// Tone Synthesizer for Ringtone (No external audio files needed)
let ringtoneInterval = null;
let activeOscillators = [];

function playRingtone() {
  stopRingtone(); // ensure any prior tone or context is completely torn down
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    callState.ringtoneCtx = audioCtx;

    function beep() {
      if (!callState.ringtoneCtx || callState.ringtoneCtx.state === 'closed') return;
      try {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        activeOscillators.push(osc);

        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, audioCtx.currentTime); // 440Hz A tone
        gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 1.2);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 1.2);

        osc.onended = () => {
          const idx = activeOscillators.indexOf(osc);
          if (idx !== -1) activeOscillators.splice(idx, 1);
        };
      } catch (e) {
        console.warn('Beep trigger note:', e);
      }
    }

    beep();
    setTimeout(beep, 350);
    if (navigator.vibrate) {
      try { navigator.vibrate([700, 250, 700, 250, 700]); } catch (e) {}
    }
    ringtoneInterval = setInterval(() => {
      beep();
      setTimeout(beep, 350);
      if (navigator.vibrate) {
        try { navigator.vibrate([700, 250, 700, 250, 700]); } catch (e) {}
      }
    }, 2500);
  } catch (e) {
    console.warn('AudioContext ringtone error:', e);
  }
}

function stopRingtone() {
  if (navigator.vibrate) {
    try { navigator.vibrate(0); } catch (e) {}
  }
  if (ringtoneInterval) {
    clearInterval(ringtoneInterval);
    ringtoneInterval = null;
  }
  // Stop all active oscillator nodes immediately
  while (activeOscillators.length > 0) {
    const osc = activeOscillators.pop();
    try {
      osc.stop();
      osc.disconnect();
    } catch (e) {}
  }
  if (callState.ringtoneCtx) {
    try {
      callState.ringtoneCtx.close();
    } catch (e) {}
    callState.ringtoneCtx = null;
  }
}

// Format call timer 00:00
function startCallTimer() {
  callState.startTime = Date.now();
  if (callDuration) {
    callDuration.classList.add('active');
    callDuration.textContent = '00:00';
  }
  if (callState.timerInterval) clearInterval(callState.timerInterval);
  callState.timerInterval = setInterval(() => {
    const diff = Math.floor((Date.now() - callState.startTime) / 1000);
    const mins = String(Math.floor(diff / 60)).padStart(2, '0');
    const secs = String(diff % 60).padStart(2, '0');
    if (callDuration) callDuration.textContent = `${mins}:${secs}`;
  }, 1000);
}

function stopCallTimer() {
  if (callState.timerInterval) {
    clearInterval(callState.timerInterval);
    callState.timerInterval = null;
  }
  if (callDuration) {
    callDuration.classList.remove('active');
    callDuration.textContent = '00:00';
  }
}

// Listen for incoming calls
function listenForIncomingCalls() {
  if (!state.callsRef) return;

  state.callsRef.on('value', async (snapshot) => {
    const callData = snapshot.val();

    // If call was removed or ended
    if (!callData) {
      if (callState.isCallActive || callState.currentCallId) {
        cleanupCallUI();
      }
      return;
    }

    const { status, caller, offer, answer } = callData;

    // Incoming Call for current user
    if (status === 'ringing' && caller !== state.role) {
      if (typeof showDisguisedNotification === 'function') {
        showDisguisedNotification('call');
      }
      if (state.unlocked) {
        showIncomingCallUI(Boolean(callData.isVideo));
      }
    }

    // Caller receives acceptance from Receiver
    if (status === 'connected' && callState.isCaller && answer && callState.peerConnection) {
      if (!callState.isCallActive) {
        callState.isCallActive = true;
        stopRingtone();
        try {
          await callState.peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
        } catch (err) {
          console.warn('Set remote desc error:', err);
        }
        if (callStatusText) callStatusText.textContent = 'Connected';
        if (callAvatar) callAvatar.classList.remove('ringing');
        startCallTimer();
        applyAudioOutputMode();
      }
    }

    // Call declined or ended
    if (status === 'declined' || status === 'ended') {
      cleanupCallUI();
    }
  });

  // Candidate listeners
  state.callsRef.child('candidates').on('child_added', (snap) => {
    const data = snap.val();
    if (data && data.sender !== state.role && callState.peerConnection) {
      callState.peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate)).catch((e) => {
        console.warn('Add ICE candidate note:', e);
      });
    }
  });
}

// Audio constraints tuned specifically for telephony voice calls (signals OS to route to earpiece)
const CALL_AUDIO_CONSTRAINTS = {
  audio: {
    echoCancellation: { ideal: true },
    noiseSuppression: { ideal: true },
    autoGainControl: { ideal: true },
    channelCount: 1, // Mono channel indicates standard phone call to Android/iOS
    sampleRate: { ideal: 16000 },
    latency: { ideal: 0.01 }
  },
  video: false
};

let isVideoCall = false;
let currentFacingMode = 'user';
let isCameraOff = false;

function setVideoCallUI(enabled) {
  isVideoCall = Boolean(enabled);
  const videoStage = document.getElementById('callVideoStage');
  const toggleCamBtn = document.getElementById('toggleCameraBtn');
  const flipCamBtn = document.getElementById('flipCameraBtn');

  if (callOverlay) {
    callOverlay.classList.toggle('video-mode', isVideoCall);
  }
  if (videoStage) {
    videoStage.classList.toggle('hidden', !isVideoCall);
  }
  if (toggleCamBtn) {
    toggleCamBtn.classList.remove('hidden');
    toggleCamBtn.classList.toggle('cam-off', !isVideoCall);
  }
  if (flipCamBtn) {
    flipCamBtn.classList.toggle('hidden', !isVideoCall);
  }
  isCameraOff = false;
}

// Start Call (Outgoing)
async function startOutgoingCall(isVideo = false) {
  if (!state.unlocked) return;
  if (!state.callsRef) {
    showToast('Firebase connection required for internet calls');
    return;
  }

  setVideoCallUI(isVideo);

  try {
    // 1. Get speech-optimized telephony audio media (and HD video if video call)
    const constraints = {
      audio: CALL_AUDIO_CONSTRAINTS.audio,
      video: isVideo ? { facingMode: currentFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } } : false
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    callState.localStream = stream;

    if (isVideo) {
      const localVideo = document.getElementById('localVideo');
      if (localVideo) {
        localVideo.srcObject = stream;
        localVideo.classList.toggle('back-camera', currentFacingMode === 'environment');
      }
    }

    // 2. Setup WebRTC PeerConnection
    setupPeerConnection();
    stream.getTracks().forEach(track => callState.peerConnection.addTrack(track, stream));

    // 3. Create Offer
    const offer = await callState.peerConnection.createOffer();
    await callState.peerConnection.setLocalDescription(offer);

    callState.isCaller = true;
    callState.currentCallId = 'active_call';

    // 4. Push call state to Firebase and clean candidates
    await state.callsRef.set({
      status: 'ringing',
      isVideo: Boolean(isVideo),
      caller: state.role,
      offer: { type: offer.type, sdp: offer.sdp },
      timestamp: Date.now()
    });

    // Notify partner's closed/backgrounded device via disguised push
    if (typeof sendPushNotification === 'function') {
      sendPushNotification('call');
    }
    // Remove old candidates
    state.callsRef.child('candidates').remove().catch(() => {});

    // 5. Update UI
    if (callTitle) callTitle.textContent = 'Calling...';
    if (callStatusText) callStatusText.textContent = 'Ringing partner...';
    if (callAvatar) callAvatar.classList.add('ringing');
    if (callIncomingActions) callIncomingActions.classList.add('hidden');
    if (callActiveActions) callActiveActions.classList.remove('hidden');
    if (callOverlay) callOverlay.classList.add('active');
    applyAudioOutputMode();
    playRingtone();

  } catch (err) {
    console.error('Call initialization failed:', err);
    if (err.name === 'NotAllowedError') {
      showToast('Microphone access denied. Please allow microphone in browser.');
    } else {
      showToast('Could not start call: ' + err.message);
    }
    cleanupCallUI();
  }
}

// Display incoming call prompt
function showIncomingCallUI(isVideo = false) {
  isVideoCall = Boolean(isVideo);
  if (callTitle) callTitle.textContent = 'Incoming Call';
  if (callStatusText) callStatusText.textContent = isVideoCall ? 'Video Call from Partner' : 'Voice Call from Partner';
  if (callAvatar) callAvatar.classList.add('ringing');
  if (callIncomingActions) callIncomingActions.classList.remove('hidden');
  if (callActiveActions) callActiveActions.classList.add('hidden');
  if (callDuration) callDuration.classList.remove('active');
  if (callOverlay) callOverlay.classList.add('active');
  playRingtone();
}

// Accept incoming call
async function acceptCall() {
  stopRingtone();
  if (callStatusText) callStatusText.textContent = 'Connecting...';
  if (callIncomingActions) callIncomingActions.classList.add('hidden');
  if (callActiveActions) callActiveActions.classList.remove('hidden');

  try {
    // Fetch the caller's offer first to check if it's a video call
    const snap = await state.callsRef.once('value');
    const callData = snap.val();

    if (!callData || !callData.offer) {
      throw new Error('Call already cancelled');
    }

    const isVideo = Boolean(callData.isVideo);
    setVideoCallUI(isVideo);

    const constraints = {
      audio: CALL_AUDIO_CONSTRAINTS.audio,
      video: isVideo ? { facingMode: currentFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } } : false
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    callState.localStream = stream;

    if (isVideo) {
      const localVideo = document.getElementById('localVideo');
      if (localVideo) {
        localVideo.srcObject = stream;
        localVideo.classList.toggle('back-camera', currentFacingMode === 'environment');
      }
    }

    setupPeerConnection();
    stream.getTracks().forEach(track => callState.peerConnection.addTrack(track, stream));

    await callState.peerConnection.setRemoteDescription(new RTCSessionDescription(callData.offer));
    const answer = await callState.peerConnection.createAnswer();
    await callState.peerConnection.setLocalDescription(answer);

    // Update Firebase with answer
    await state.callsRef.update({
      status: 'connected',
      answer: {
        type: answer.type,
        sdp: answer.sdp
      }
    });

    callState.isCallActive = true;
    if (callStatusText) callStatusText.textContent = 'Connected';
    if (callAvatar) callAvatar.classList.remove('ringing');
    startCallTimer();
    applyAudioOutputMode();

  } catch (err) {
    console.error('Accept call failed:', err);
    showToast('Failed to accept: ' + err.message);
    endCall();
  }
}

// Decline incoming call
function declineCall() {
  stopRingtone();
  if (state.callsRef) {
    state.callsRef.update({ status: 'declined' }).then(() => {
      setTimeout(() => state.callsRef.remove(), 1000);
    });
  }
  cleanupCallUI();
}

// End / Hangup Call
function endCall() {
  stopRingtone();
  stopCallTimer();
  if (state.callsRef) {
    state.callsRef.update({ status: 'ended' }).then(() => {
      setTimeout(() => state.callsRef.remove(), 1000);
    });
  }
  cleanupCallUI();
}

// Setup PeerConnection & ICE Handlers
function setupPeerConnection() {
  if (callState.peerConnection) {
    try { callState.peerConnection.close(); } catch (e) {}
  }

  const pc = new RTCPeerConnection(rtcConfig);
  callState.peerConnection = pc;

  pc.onicecandidate = (event) => {
    if (event.candidate && state.callsRef) {
      state.callsRef.child('candidates').push({
        sender: state.role,
        candidate: event.candidate.toJSON()
      });
    }
  };

  pc.ontrack = (event) => {
    if (event.streams && event.streams[0]) {
      const remoteStream = event.streams[0];
      if (remoteAudio) {
        remoteAudio.srcObject = remoteStream;
        remoteAudio.play().catch(e => console.warn('Remote audio autoplay error:', e));
      }
      const remoteVideo = document.getElementById('remoteVideo');
      if (remoteVideo && (isVideoCall || remoteStream.getVideoTracks().length > 0)) {
        remoteVideo.srcObject = remoteStream;
        remoteVideo.play().catch(e => console.warn('Remote video autoplay error:', e));
      }
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      cleanupCallUI();
    }
  };
}

// Toggle Mute
let isMuted = false;
function toggleMute() {
  if (callState.localStream) {
    const audioTrack = callState.localStream.getAudioTracks()[0];
    if (audioTrack) {
      isMuted = !isMuted;
      audioTrack.enabled = !isMuted;
      if (toggleMuteBtn) toggleMuteBtn.classList.toggle('muted', isMuted);
      showToast(isMuted ? 'Microphone Muted' : 'Microphone Unmuted');
    }
  }
}

// Speakerphone vs Earpiece routing state ('earpiece' default for phone calls)
let audioOutputMode = 'earpiece'; // 'earpiece' | 'speaker'

async function applyAudioOutputMode() {
  if (!remoteAudio) return;

  // 1. Programmatic sink selection (Chrome Desktop & supported mobile platforms)
  if (typeof remoteAudio.setSinkId === 'function') {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioOutputs = devices.filter(d => d.kind === 'audiooutput');

      if (audioOutputMode === 'earpiece') {
        // Look for earpiece / internal receiver
        const earpiece = audioOutputs.find(d => 
          /earpiece|receiver|phone|handset/i.test(d.label)
        );
        if (earpiece) {
          await remoteAudio.setSinkId(earpiece.deviceId);
        } else if (audioOutputs.length > 0) {
          // If no explicitly named earpiece, default sink
          await remoteAudio.setSinkId(audioOutputs[0].deviceId);
        }
      } else {
        // Speakerphone mode: Look for speaker / loudspeaker
        const speaker = audioOutputs.find(d => 
          /speaker|loudspeaker|external/i.test(d.label)
        );
        if (speaker) {
          await remoteAudio.setSinkId(speaker.deviceId);
        } else {
          await remoteAudio.setSinkId('');
        }
      }
    } catch (e) {
      console.warn('setSinkId notice:', e);
    }
  }

  // 2. Adjust volume curve to prevent loud blasts when in earpiece mode
  if (audioOutputMode === 'earpiece') {
    remoteAudio.volume = 0.65;
    if (toggleSpeakerBtn) {
      toggleSpeakerBtn.className = 'call-action-btn speaker-toggle earpiece';
      toggleSpeakerBtn.title = 'Current: Earpiece Mode (Tap for Loudspeaker)';
    }
    if (speakerBtnIcon) speakerBtnIcon.textContent = '👂';
    if (callModePill) {
      callModePill.className = 'call-mode-pill';
      if (callModePillIcon) callModePillIcon.textContent = '👂';
      if (callModePillText) callModePillText.textContent = 'Earpiece Mode';
    }
  } else {
    remoteAudio.volume = 1.0;
    if (toggleSpeakerBtn) {
      toggleSpeakerBtn.className = 'call-action-btn speaker-toggle loudspeaker';
      toggleSpeakerBtn.title = 'Current: Loudspeaker (Tap for Earpiece)';
    }
    if (speakerBtnIcon) speakerBtnIcon.textContent = '🔊';
    if (callModePill) {
      callModePill.className = 'call-mode-pill speaker';
      if (callModePillIcon) callModePillIcon.textContent = '🔊';
      if (callModePillText) callModePillText.textContent = 'Loudspeaker Mode';
    }
  }
}

async function toggleAudioOutput() {
  audioOutputMode = (audioOutputMode === 'earpiece') ? 'speaker' : 'earpiece';
  await applyAudioOutputMode();
  showToast(audioOutputMode === 'earpiece' ? 'Switched to Earpiece Mode' : 'Switched to Speakerphone');
}

// Reset Call UI and local hardware
function cleanupCallUI() {
  stopRingtone();
  stopCallTimer();

  if (callState.localStream) {
    try {
      callState.localStream.getTracks().forEach(track => {
        track.stop();
        track.enabled = false;
      });
    } catch (e) {}
    callState.localStream = null;
  }

  if (callState.peerConnection) {
    try {
      // Stop all senders and transceivers to immediately kill hardware pipeline
      callState.peerConnection.getSenders().forEach(sender => {
        if (sender.track) {
          sender.track.stop();
          sender.track.enabled = false;
        }
      });
      callState.peerConnection.getReceivers().forEach(receiver => {
        if (receiver.track) {
          receiver.track.stop();
          receiver.track.enabled = false;
        }
      });
      callState.peerConnection.close();
    } catch (e) {}
    callState.peerConnection = null;
  }

  if (remoteAudio) {
    try {
      remoteAudio.pause();
      if (remoteAudio.srcObject) {
        const stream = remoteAudio.srcObject;
        if (stream.getTracks) {
          stream.getTracks().forEach(t => {
            t.stop();
            t.enabled = false;
          });
        }
      }
      remoteAudio.srcObject = null;
      remoteAudio.removeAttribute('src');
      remoteAudio.load();
    } catch (e) {}
  }

  callState.isCallActive = false;
  callState.currentCallId = null;
  callState.isCaller = false;
  isMuted = false;
  audioOutputMode = 'earpiece';
  if (toggleMuteBtn) toggleMuteBtn.classList.remove('muted');
  if (toggleSpeakerBtn) {
    toggleSpeakerBtn.className = 'call-action-btn speaker-toggle earpiece';
  }
  if (speakerBtnIcon) speakerBtnIcon.textContent = '👂';
  if (callModePill) {
    callModePill.className = 'call-mode-pill';
    if (callModePillIcon) callModePillIcon.textContent = '👂';
    if (callModePillText) callModePillText.textContent = 'Earpiece Mode';
  }
  if (callAvatar) callAvatar.classList.remove('ringing');
  if (callOverlay) callOverlay.classList.remove('active', 'video-mode');
}

async function toggleCamera() {
  if (!callState.localStream) return;
  let videoTracks = callState.localStream.getVideoTracks();

  // If currently in a voice-only call, upgrade to video call by adding camera track
  if (videoTracks.length === 0) {
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: currentFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      const videoTrack = camStream.getVideoTracks()[0];
      if (!videoTrack) return;

      callState.localStream.addTrack(videoTrack);
      if (callState.peerConnection) {
        callState.peerConnection.addTrack(videoTrack, callState.localStream);
        // Renegotiate offer so partner receives the new video track
        if (state.callsRef) {
          const offer = await callState.peerConnection.createOffer();
          await callState.peerConnection.setLocalDescription(offer);
          await state.callsRef.update({
            isVideo: true,
            offer: { type: offer.type, sdp: offer.sdp }
          }).catch(() => {});
        }
      }

      const localVideo = document.getElementById('localVideo');
      if (localVideo) {
        localVideo.srcObject = callState.localStream;
        localVideo.classList.toggle('back-camera', currentFacingMode === 'environment');
      }
      setVideoCallUI(true);
      showToast('Switched to Video Call');
    } catch (e) {
      console.warn('Upgrade to video error:', e);
      showToast('Camera permission denied or unavailable');
    }
    return;
  }

  isCameraOff = !isCameraOff;
  videoTracks.forEach(track => {
    track.enabled = !isCameraOff;
  });

  const toggleCamBtn = document.getElementById('toggleCameraBtn');
  if (toggleCamBtn) {
    toggleCamBtn.classList.toggle('cam-off', isCameraOff);
  }
  const videoStage = document.getElementById('callVideoStage');
  if (videoStage) {
    videoStage.classList.toggle('hidden', isCameraOff);
  }
  if (callOverlay) {
    callOverlay.classList.toggle('video-mode', !isCameraOff);
  }
  showToast(isCameraOff ? 'Switched to Audio Call' : 'Camera on');
}

async function flipCamera() {
  if (!callState.localStream || !isVideoCall) return;
  currentFacingMode = (currentFacingMode === 'user') ? 'environment' : 'user';

  try {
    const newStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: currentFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    const newVideoTrack = newStream.getVideoTracks()[0];
    if (!newVideoTrack) return;

    // Replace video track in RTCPeerConnection
    if (callState.peerConnection) {
      const sender = callState.peerConnection.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newVideoTrack);
      }
    }

    // Stop old video tracks & update localStream
    callState.localStream.getVideoTracks().forEach(t => {
      t.stop();
      callState.localStream.removeTrack(t);
    });
    callState.localStream.addTrack(newVideoTrack);

    const localVideo = document.getElementById('localVideo');
    if (localVideo) {
      localVideo.srcObject = callState.localStream;
      localVideo.classList.toggle('back-camera', currentFacingMode === 'environment');
    }
  } catch (e) {
    console.warn('Flip camera error:', e);
    showToast('Could not switch camera');
  }
}

function initCalls() {
  if (callBtn) {
    callBtn.addEventListener('click', () => {
      if (state.unlocked) {
        startOutgoingCall(false);
      } else {
        showToast('Unlock required');
      }
    });
  }

  const videoCallBtn = document.getElementById('videoCallBtn');
  if (videoCallBtn) {
    videoCallBtn.addEventListener('click', () => {
      if (state.unlocked) {
        startOutgoingCall(true);
      } else {
        showToast('Unlock required');
      }
    });
  }

  const toggleCamBtn = document.getElementById('toggleCameraBtn');
  if (toggleCamBtn) toggleCamBtn.addEventListener('click', toggleCamera);

  const flipCamBtn = document.getElementById('flipCameraBtn');
  if (flipCamBtn) flipCamBtn.addEventListener('click', flipCamera);

  if (acceptCallBtn) acceptCallBtn.addEventListener('click', acceptCall);
  if (declineCallBtn) declineCallBtn.addEventListener('click', declineCall);
  if (hangupCallBtn) hangupCallBtn.addEventListener('click', endCall);
  if (toggleMuteBtn) toggleMuteBtn.addEventListener('click', toggleMute);
  if (toggleSpeakerBtn) {
    toggleSpeakerBtn.addEventListener('click', toggleAudioOutput);
  }

  initDraggableLocalVideo();
}

// Make self-view #localVideo draggable (touch + mouse) like WhatsApp PiP
function initDraggableLocalVideo() {
  const localVideo = document.getElementById('localVideo');
  if (!localVideo) return;

  let isDragging = false;
  let startX = 0, startY = 0, origLeft = 0, origTop = 0;

  const onStart = (clientX, clientY) => {
    isDragging = true;
    const rect = localVideo.getBoundingClientRect();
    origLeft = rect.left;
    origTop = rect.top;
    startX = clientX;
    startY = clientY;
    localVideo.style.right = 'auto';
    localVideo.style.bottom = 'auto';
    localVideo.style.left = origLeft + 'px';
    localVideo.style.top = origTop + 'px';
    localVideo.style.transition = 'none';
  };

  const onMove = (clientX, clientY) => {
    if (!isDragging) return;
    const dx = clientX - startX;
    const dy = clientY - startY;
    const maxW = window.innerWidth - localVideo.offsetWidth - 8;
    const maxH = window.innerHeight - localVideo.offsetHeight - 8;
    const newLeft = Math.max(8, Math.min(maxW, origLeft + dx));
    const newTop = Math.max(8, Math.min(maxH, origTop + dy));
    localVideo.style.left = newLeft + 'px';
    localVideo.style.top = newTop + 'px';
  };

  const onEnd = () => {
    if (!isDragging) return;
    isDragging = false;
    localVideo.style.transition = 'left 0.18s ease, top 0.18s ease';
  };

  localVideo.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    onStart(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!isDragging || e.touches.length !== 1) return;
    e.preventDefault();
    onMove(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: false });

  window.addEventListener('touchend', onEnd);

  localVideo.addEventListener('mousedown', (e) => {
    e.preventDefault();
    onStart(e.clientX, e.clientY);
  });
  window.addEventListener('mousemove', (e) => onMove(e.clientX, e.clientY));
  window.addEventListener('mouseup', onEnd);
}

