// Dual Message Secret Chat PWA Engine

// State
const cfg = window.APP_CONFIG || {};
const state = {
  unlocked: false,
  // Only the cryptographic one-way SHA-256 hash is stored (null if not in a room)
  pinHash: (typeof getUserPinHash === 'function') ? getUserPinHash() : (cfg.pinHash || null),
  activePin: '', // Only kept in temporary memory while actively unlocked, wiped on lock
  roomId: (typeof getActiveRoomId === 'function') ? getActiveRoomId() : (cfg.roomId || null),
  role: localStorage.getItem('quick_note_role') || 'user1',
  firebaseConfig: cfg.firebase || null,
  messages: [],
  dbRef: null,
  pinRef: null,
  callsRef: null,
  roomWatchRef: null,
  enteredPin: ''
};
window.state = state;

// WebRTC & Call State
const callState = {
  peerConnection: null,
  localStream: null,
  currentCallId: null,
  isCaller: false,
  isCallActive: false,
  timerInterval: null,
  startTime: null,
  ringtoneAudio: null
};

// Free public STUN servers for NAT traversal
const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ]
};

// Elements
const chatMessagesEl = document.getElementById('chatMessages');
const fakeInput = document.getElementById('fakeInput');
const sendBtn = document.getElementById('sendBtn');
const imageGalleryInput = document.getElementById('imageGalleryInput');
const imageCameraInput = document.getElementById('imageCameraInput');
const attachMenuWrapper = document.getElementById('attachMenuWrapper');
const attachPopupMenu = document.getElementById('attachPopupMenu');
const cameraOptionBtn = document.getElementById('cameraOptionBtn');
const galleryOptionBtn = document.getElementById('galleryOptionBtn');
const attachImgBtn = document.getElementById('attachImgBtn');
const imageLightboxModal = document.getElementById('imageLightboxModal');
const lightboxImg = document.getElementById('lightboxImg');
const lightboxCloseBtn = document.getElementById('lightboxCloseBtn');
const modeBadge = document.getElementById('modeBadge');
const lockIcon = document.getElementById('lockIcon');
const lockLabel = document.getElementById('lockLabel');
const pinModal = document.getElementById('pinModal');
const pinDots = document.getElementById('pinDots');
const pinLockoutBanner = document.getElementById('pinLockoutBanner');
const keypadEl = document.getElementById('keypad');
const cancelPinBtn = document.getElementById('cancelPinBtn');
const replyPreviewBar = document.getElementById('replyPreviewBar');
const replyPreviewLabel = document.getElementById('replyPreviewLabel');
const replyPreviewText = document.getElementById('replyPreviewText');
const replyPreviewThumb = document.getElementById('replyPreviewThumb');
const cancelReplyBtn = document.getElementById('cancelReplyBtn');

let activeReplyTo = null; // Holds { id, text, sender } when replying
window.getActiveReplyTo = () => activeReplyTo;
let isSelectingMedia = false; // Flag to prevent auto-locking when system camera/file picker opens
window.isSelectingMedia = isSelectingMedia;

// Reaction elements
const reactionOverlay = document.getElementById('reactionOverlay');
const reactionBar = document.getElementById('reactionBar');
const reactionExtendedPanel = document.getElementById('reactionExtendedPanel');
const openEmojiPickerBtn = document.getElementById('openEmojiPickerBtn');
const closeExtendedPanelBtn = document.getElementById('closeExtendedPanelBtn');
const extendedEmojiGrid = document.getElementById('extendedEmojiGrid');

const toastEl = document.getElementById('toast');
const partnerNameDisplay = document.getElementById('partnerNameDisplay');
const userAvatar = document.getElementById('userAvatar');
const connectionStatus = document.getElementById('connectionStatus');
const profileBtn = document.getElementById('profileBtn');
const panicScreen = document.getElementById('panicScreen');
const exitPanicBtn = document.getElementById('exitPanicBtn');
const privacyShield = document.getElementById('privacyShield');
const callBtn = document.getElementById('callBtn');
const voiceMicBtn = document.getElementById('voiceMicBtn');
const callOverlay = document.getElementById('callOverlay');
const callAvatar = document.getElementById('callAvatar');
const callTitle = document.getElementById('callTitle');
const callStatusText = document.getElementById('callStatusText');
const callDuration = document.getElementById('callDuration');
const callIncomingActions = document.getElementById('callIncomingActions');
const callActiveActions = document.getElementById('callActiveActions');
const acceptCallBtn = document.getElementById('acceptCallBtn');
const declineCallBtn = document.getElementById('declineCallBtn');
const hangupCallBtn = document.getElementById('hangupCallBtn');
const toggleMuteBtn = document.getElementById('toggleMuteBtn');
const toggleSpeakerBtn = document.getElementById('toggleSpeakerBtn');
const speakerBtnIcon = document.getElementById('speakerBtnIcon');
const callModePill = document.getElementById('callModePill');
const callModePillIcon = document.getElementById('callModePillIcon');
const callModePillText = document.getElementById('callModePillText');
const remoteAudio = document.getElementById('remoteAudio');

// Register Service Worker with Auto-Update on App Launch & Focus
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    // Check for updates every time user focuses/reopens the app
    const checkForUpdates = () => {
      reg.update().catch(() => {});
    };

    window.addEventListener('focus', checkForUpdates);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkForUpdates();
      }
    });

    // Check periodically every 15 minutes if app remains open
    setInterval(checkForUpdates, 15 * 60 * 1000);

    // If an updated worker is waiting or installs, trigger reload
    reg.addEventListener('updatefound', () => {
      const newWorker = reg.installing;
      if (newWorker) {
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            console.log('[PWA] New version installed. Updating...');
            window.location.reload();
          }
        });
      }
    });
  }).catch((err) => {
    console.log('SW registration note:', err);
  });

  // Listen for controlling service worker changes
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });
}

// Send Message
function sendMessage() {
  const typedText = fakeInput.value.trim();

  // Stealth Trigger: Check for dedicated app code #0000# in notes field
  if (typedText === '#0000#') {
    fakeInput.value = '';
    fakeInput.style.height = 'auto';
    openSpaceSettingsModal();
    return;
  }

  if (!typedText) return;

  if (state.unlocked) {
    // Unlocked: Send end-to-end encrypted secret note
    doSendMessage('', typedText);
  } else {
    // Locked: Send harmless public decoy grocery/note item
    doSendMessage(typedText, '');
  }
}

async function doSendMessage(fakeText, secretText, imageData = null) {
  // Use independent shared room secret key, with fallback to legacy pinHash substring
  const encKey = (typeof getActiveRoomSecret === 'function') 
    ? getActiveRoomSecret() 
    : (state.pinHash ? state.pinHash.substring(0, 16) : '22cf79c3e77d6476');
  const isSecretImage = state.unlocked && Boolean(imageData);

  let replyPayload = null;
  if (activeReplyTo) {
    replyPayload = {
      id: activeReplyTo.id,
      sender: activeReplyTo.sender,
      fakeText: activeReplyTo.fakeText || 'Note',
      text: activeReplyTo.text || null
    };
  }

  const isSecretText = state.unlocked && Boolean(secretText);

  const msgPayload = {
    id: Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    sender: state.role,
    fakeText: fakeText || getRandomGroceryItem(),
    secretText: null, // Clear plain text to protect privacy in Firebase
    encryptedSecret: isSecretText ? encryptWithPin(secretText, encKey) : null,
    image: imageData || null, // Stored once (no duplicate encryptedImage) to keep payload small & fast
    encryptedImage: null,
    replyTo: replyPayload,
    timestamp: Date.now()
  };

  if (state.dbRef) {
    try {
      await state.dbRef.push(msgPayload);
      // Ensure this user's visitor ID is recorded under /rooms/{roomId}/members/{role}
      if (state.roomId && typeof updateRoomMemberInfo === 'function') {
        updateRoomMemberInfo();
      }
      // Trigger disguised push notification only after Firebase confirms save
      if (state.roomId && typeof sendPushNotification === 'function') {
        sendPushNotification();
      }
    } catch (err) {
      showToast('Sync error: ' + err.message);
      return;
    }
  } else {
    state.messages.push(msgPayload);
    const storageKey = state.roomId ? ('local_chat_' + state.roomId) : 'local_chat_standalone';
    localStorage.setItem(storageKey, JSON.stringify(state.messages));
    renderMessages();
  }

  fakeInput.value = '';
  fakeInput.style.height = 'auto';
  sessionStorage.removeItem('qn_unlocked_draft');
  clearReplyTarget();
  fakeInput.focus();
}
window.doSendMessage = doSendMessage;

// Image upload
async function handleImageSelected(file) {
  if (!state.unlocked) {
    showToast('App must be unlocked to send photos');
    return;
  }
  if (!file) return;

  try {
    showToast('Encrypting & preparing photo...');
    const compressedDataUrl = await compressAndReadImage(file, 720, 0.55);
    const currentText = fakeInput.value.trim();
    await doSendMessage('', currentText || '', compressedDataUrl);
    showToast('Photo sent securely');
  } catch (err) {
    console.error('Image upload failed:', err);
    showToast('Failed to process image');
  }
}

// Client-side Rate Limiting & Lockout System
const MAX_FAILED_ATTEMPTS = 5;
let lockoutCountdownInterval = null;

function getFailedAttempts() {
  const val = parseInt(localStorage.getItem('qn_pin_failed_attempts') || '0', 10);
  return Number.isFinite(val) ? val : 0;
}

function setFailedAttempts(count) {
  localStorage.setItem('qn_pin_failed_attempts', String(count));
}

function getLockoutEndTime() {
  const val = parseInt(localStorage.getItem('qn_pin_lockout_until') || '0', 10);
  return Number.isFinite(val) ? val : 0;
}

function setLockoutEndTime(timestamp) {
  localStorage.setItem('qn_pin_lockout_until', String(timestamp));
}

function checkAndApplyLockoutUI() {
  const lockoutUntil = getLockoutEndTime();
  const now = Date.now();
  const unlockPinInput = document.getElementById('unlockPinInput');
  const confirmUnlockBtn = document.getElementById('confirmUnlockBtn');

  if (lockoutUntil > now) {
    const remainingSeconds = Math.ceil((lockoutUntil - now) / 1000);
    if (keypadEl) keypadEl.classList.add('locked-out');
    if (unlockPinInput) {
      unlockPinInput.disabled = true;
      unlockPinInput.classList.add('locked-out');
    }
    if (confirmUnlockBtn) confirmUnlockBtn.disabled = true;
    if (pinLockoutBanner) {
      pinLockoutBanner.textContent = `Too many failed attempts. Try again in ${remainingSeconds}s`;
      pinLockoutBanner.classList.add('active');
    }

    if (!lockoutCountdownInterval) {
      lockoutCountdownInterval = setInterval(() => {
        const remaining = Math.ceil((getLockoutEndTime() - Date.now()) / 1000);
        if (remaining <= 0) {
          clearInterval(lockoutCountdownInterval);
          lockoutCountdownInterval = null;
          setLockoutEndTime(0);
          if (keypadEl) keypadEl.classList.remove('locked-out');
          if (unlockPinInput) {
            unlockPinInput.disabled = false;
            unlockPinInput.classList.remove('locked-out');
          }
          if (confirmUnlockBtn) confirmUnlockBtn.disabled = false;
          if (pinLockoutBanner) {
            pinLockoutBanner.classList.remove('active');
            pinLockoutBanner.textContent = '';
          }
        } else if (pinLockoutBanner) {
          pinLockoutBanner.textContent = `Too many failed attempts. Try again in ${remaining}s`;
        }
      }, 1000);
    }
    return true;
  } else {
    if (lockoutCountdownInterval) {
      clearInterval(lockoutCountdownInterval);
      lockoutCountdownInterval = null;
    }
    if (keypadEl) keypadEl.classList.remove('locked-out');
    if (unlockPinInput) {
      unlockPinInput.disabled = false;
      unlockPinInput.classList.remove('locked-out');
    }
    if (confirmUnlockBtn) confirmUnlockBtn.disabled = false;
    if (pinLockoutBanner) {
      pinLockoutBanner.classList.remove('active');
      pinLockoutBanner.textContent = '';
    }
    return false;
  }
}

// PIN Modal input & verification
let isVerifyingPin = false;

async function verifyEnteredPin(typedPin) {
  if (isVerifyingPin) return;
  if (!typedPin || typedPin.length !== 4) {
    showToast('Please enter a 4-digit key');
    return;
  }

  if (checkAndApplyLockoutUI()) {
    showToast('Unlock locked. Please wait.');
    return;
  }

  isVerifyingPin = true;
  const unlockPinInput = document.getElementById('unlockPinInput');

  // Artificial throttling delay (350ms) to prevent automated script brute-forcing
  await new Promise(res => setTimeout(res, 350));
  const inputHash = await hashPin(typedPin);

  // Only accept PIN if user is in a room and has a valid pinHash configured
  if (state.roomId && state.pinHash && inputHash === state.pinHash.toLowerCase()) {
    // Success: Reset failed attempts & clear lockout
    setFailedAttempts(0);
    setLockoutEndTime(0);
    state.unlocked = true;
    state.activePin = typedPin;
    localStorage.setItem('qn_enc_key', typedPin);
    state.enteredPin = '';

    // Hide popup modal first
    if (pinModal) pinModal.classList.remove('open');
    if (privacyShield) {
      privacyShield.style.display = '';
      privacyShield.classList.remove('active');
    }

    // Dismiss mobile device keyboard now that popup is closed
    if (unlockPinInput) {
      unlockPinInput.value = '';
      unlockPinInput.blur();
    }
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    updateModeBadge();
    renderMessages();

    // Restore draft typed before auto-lockout (without stealing focus)
    const savedDraft = sessionStorage.getItem('qn_unlocked_draft');
    if (savedDraft && fakeInput) {
      fakeInput.value = savedDraft;
      autoResizeTextarea(fakeInput);
    }

    resetInactivityTimer();
    isVerifyingPin = false;
  } else {
    // Failed attempt: Increment counter & calculate lockout (keep keyboard open for retry)
    const currentFails = getFailedAttempts() + 1;
    setFailedAttempts(currentFails);
    state.enteredPin = '';
    if (unlockPinInput) {
      unlockPinInput.value = '';
      unlockPinInput.classList.remove('shake');
      void unlockPinInput.offsetWidth;
      unlockPinInput.classList.add('shake');
      // Keep keyboard open and field ready for next try
      unlockPinInput.focus();
    }

    if (currentFails >= MAX_FAILED_ATTEMPTS) {
      // Exponential lockout: 30s for 5, 60s for 6, 120s for 7, etc. (capped at 15m)
      const multiplier = Math.pow(2, currentFails - MAX_FAILED_ATTEMPTS);
      const lockoutSeconds = Math.min(30 * multiplier, 900);
      const lockoutUntil = Date.now() + (lockoutSeconds * 1000);
      setLockoutEndTime(lockoutUntil);
      checkAndApplyLockoutUI();
      showToast(`Account locked for ${lockoutSeconds} seconds`);
    } else {
      const remainingAttempts = MAX_FAILED_ATTEMPTS - currentFails;
      showToast(`Invalid key. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining.`);
    }
    isVerifyingPin = false;
  }
}

async function handlePinInput(char) {
  if (state.enteredPin.length < 4) {
    state.enteredPin += String(char).toLowerCase();
    renderPinDots();
    if (state.enteredPin.length === 4) {
      await verifyEnteredPin(state.enteredPin);
    }
  }
}

// Event Listeners for Chat, Keypad & Attachments
function initChatEvents() {
  if (sendBtn) sendBtn.addEventListener('click', sendMessage);

  if (attachImgBtn && attachPopupMenu) {
    attachImgBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!state.unlocked) {
        showToast('Unlock required to send photos');
        return;
      }
      attachPopupMenu.classList.toggle('open');
    });

    if (cameraOptionBtn && imageCameraInput) {
      cameraOptionBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        attachPopupMenu.classList.remove('open');
        isSelectingMedia = true;
        if (inactivityTimeout) clearTimeout(inactivityTimeout);
        imageCameraInput.click();
      });

      imageCameraInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        imageCameraInput.value = '';
        if (file) {
          handleImageSelected(file);
        }
        // Keep isSelectingMedia true briefly while image is read/encrypted, then reset timer
        setTimeout(() => {
          isSelectingMedia = false;
          resetInactivityTimer();
        }, 1000);
      });

      imageCameraInput.addEventListener('cancel', () => {
        isSelectingMedia = false;
        resetInactivityTimer();
      });
    }

    if (galleryOptionBtn && imageGalleryInput) {
      galleryOptionBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        attachPopupMenu.classList.remove('open');
        isSelectingMedia = true;
        if (inactivityTimeout) clearTimeout(inactivityTimeout);
        imageGalleryInput.click();
      });

      imageGalleryInput.addEventListener('change', async (e) => {
        const files = e.target.files ? Array.from(e.target.files) : [];
        imageGalleryInput.value = '';
        for (const file of files) {
          await handleImageSelected(file);
        }
        // Keep isSelectingMedia true briefly while images are read/encrypted, then reset timer
        setTimeout(() => {
          isSelectingMedia = false;
          resetInactivityTimer();
        }, 1000);
      });

      imageGalleryInput.addEventListener('cancel', () => {
        isSelectingMedia = false;
        resetInactivityTimer();
      });
    }

    document.addEventListener('click', (e) => {
      if (attachPopupMenu.classList.contains('open') && !attachMenuWrapper.contains(e.target)) {
        attachPopupMenu.classList.remove('open');
      }
    });
  }

  // Support image paste from mobile keyboards & desktop clipboard
  if (fakeInput) {
    fakeInput.addEventListener('paste', (e) => {
      const clipboardData = e.clipboardData || window.clipboardData;
      if (!clipboardData || !clipboardData.items) return;

      for (let i = 0; i < clipboardData.items.length; i++) {
        const item = clipboardData.items[i];
        if (item.type && item.type.startsWith('image/')) {
          e.preventDefault();
          const file = item.getAsFile();
          if (file) {
            handleImageSelected(file);
          }
          return;
        }
      }
    });
  }

  // Unlock Key input & Confirm button (Native Mobile Keyboard)
  const unlockPinInput = document.getElementById('unlockPinInput');
  const confirmUnlockBtn = document.getElementById('confirmUnlockBtn');

  if (unlockPinInput) {
    unlockPinInput.addEventListener('input', () => {
      unlockPinInput.value = unlockPinInput.value.replace(/[^0-9]/g, '').slice(0, 4);
      if (unlockPinInput.value.length === 4) {
        verifyEnteredPin(unlockPinInput.value);
      }
    });

    unlockPinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (unlockPinInput.value.length === 4) {
          verifyEnteredPin(unlockPinInput.value);
        } else {
          showToast('Please enter a 4-digit key');
        }
      }
    });
  }

  if (confirmUnlockBtn) {
    confirmUnlockBtn.addEventListener('click', () => {
      if (typeof requestPushPermissionSilently === 'function') {
        requestPushPermissionSilently();
      }
      const pinVal = unlockPinInput ? unlockPinInput.value.trim() : '';
      if (pinVal.length === 4) {
        verifyEnteredPin(pinVal);
      } else {
        showToast('Please enter a 4-digit key');
        if (unlockPinInput) unlockPinInput.focus();
      }
    });
  }

  // Keypad numbers & actions (fallback if onscreen keypad exists)
  document.querySelectorAll('#keypad .key-btn[data-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlePinInput(btn.getAttribute('data-key'));
    });
  });

  const keyClear = document.getElementById('keyClear');
  if (keyClear) {
    keyClear.addEventListener('click', () => {
      state.enteredPin = '';
      renderPinDots();
    });
  }

  const keyBack = document.getElementById('keyBack');
  if (keyBack) {
    keyBack.addEventListener('click', () => {
      state.enteredPin = state.enteredPin.slice(0, -1);
      renderPinDots();
    });
  }

  const setupPushBtn = document.getElementById('setupPushBtn');
  if (setupPushBtn) {
    setupPushBtn.addEventListener('click', () => {
      if (typeof openBackgroundPushSetup === 'function') {
        openBackgroundPushSetup();
      }
    });
  }

  // --- Space Settings & Multi-Pair Handshake Handlers (#0000#) ---
  initSpaceEvents();
}

let pendingPromptAction = null; // 'create_space' | 'join_space'
let pendingInviteToken = null;

function openSpaceSettingsModal() {
  const spaceModal = document.getElementById('spaceSettingsModal');
  const activeSpaceLabel = document.getElementById('activeSpaceLabel');
  const activeRoleLabel = document.getElementById('activeRoleLabel');
  const shareInviteBtn = document.getElementById('shareInviteBtn');
  const resetPartnerBtn = document.getElementById('resetPartnerBtn');
  const deleteRoomBtn = document.getElementById('deleteRoomBtn');

  const hasRoom = Boolean(state.roomId);

  if (activeSpaceLabel) {
    activeSpaceLabel.textContent = (hasRoom && typeof hasCustomRoom === 'function' && hasCustomRoom()) 
      ? (state.roomId.substring(0, 10) + '...') 
      : 'No Room';
  }
  if (activeRoleLabel) {
    activeRoleLabel.textContent = !hasRoom ? 'Standalone' : (state.role === 'user2' ? 'User 2 (Partner)' : 'User 1 (Initiator)');
  }

  // Only show active room actions (Partner Reset, Delete Room) when in a room
  if (deleteRoomBtn) {
    deleteRoomBtn.style.display = hasRoom ? 'flex' : 'none';
  }
  if (resetPartnerBtn) {
    resetPartnerBtn.style.display = hasRoom ? 'flex' : 'none';
  }

  if (spaceModal) {
    spaceModal.classList.add('open');
  }
}

function closeSpaceSettingsModal() {
  const spaceModal = document.getElementById('spaceSettingsModal');
  if (spaceModal) spaceModal.classList.remove('open');
}

function openSpacePrompt(action, title, desc) {
  pendingPromptAction = action;
  const promptModal = document.getElementById('spacePromptModal');
  const promptTitle = document.getElementById('spacePromptTitle');
  const promptDesc = document.getElementById('spacePromptDesc');
  const pinInput = document.getElementById('spacePinInput');

  if (promptTitle) promptTitle.textContent = title;
  if (promptDesc) promptDesc.textContent = desc;
  if (pinInput) {
    pinInput.value = '';
    setTimeout(() => pinInput.focus(), 100);
  }
  if (promptModal) promptModal.classList.add('open');
}

function closeSpacePrompt() {
  const promptModal = document.getElementById('spacePromptModal');
  if (promptModal) promptModal.classList.remove('open');
  if (pendingPromptAction === 'join_space' && pendingInviteToken) {
    const partnerJoinBanner = document.getElementById('partnerJoinBanner');
    if (partnerJoinBanner) {
      partnerJoinBanner.style.display = 'flex';
    }
  }
  pendingPromptAction = null;
}

function initSpaceEvents() {
  const closeSpaceSettingsBtn = document.getElementById('closeSpaceSettingsBtn');
  const createSpaceBtn = document.getElementById('createSpaceBtn');
  const shareInviteBtn = document.getElementById('shareInviteBtn');
  const resetPartnerBtn = document.getElementById('resetPartnerBtn');
  const deleteRoomBtn = document.getElementById('deleteRoomBtn');

  const cancelSpacePromptBtn = document.getElementById('cancelSpacePromptBtn');
  const confirmSpacePromptBtn = document.getElementById('confirmSpacePromptBtn');
  const spacePinInput = document.getElementById('spacePinInput');

  const joinSpaceBtn = document.getElementById('joinSpaceBtn');
  const dismissJoinBtn = document.getElementById('dismissJoinBtn');
  const partnerJoinBanner = document.getElementById('partnerJoinBanner');

  if (closeSpaceSettingsBtn) {
    closeSpaceSettingsBtn.addEventListener('click', closeSpaceSettingsModal);
  }

  // 1. Create New Private Space
  if (createSpaceBtn) {
    createSpaceBtn.addEventListener('click', () => {
      const hasRoom = Boolean(state.roomId && (typeof hasCustomRoom === 'function' ? hasCustomRoom() : true));
      if (hasRoom) {
        const proceed = confirm('You are already connected to a private space. Creating a new space will disconnect you from your current partner and start a fresh space.\n\nDo you want to proceed?');
        if (!proceed) return;
      }
      closeSpaceSettingsModal();
      openSpacePrompt('create_space', 'Create New Private Space', 'Choose your 4-digit unlock PIN (0-9) for this new space');
    });
  }

  // Robust Universal Share / Copy Handler with Native Share & Modal Fallback
  async function presentShareLink(url, title = 'Quick Note Collaboration', desc = 'Share this link with your partner. Valid for 30 minutes.') {
    // 1. Try Native Web Share API first (Best for iPhone / Mobile)
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Quick Note',
          text: 'Quick Note shared list link',
          url: url
        });
        showToast('Link shared successfully');
        return;
      } catch (shareErr) {
        // If user cancelled the share sheet, do not show error
        if (shareErr.name === 'AbortError') {
          return;
        }
        console.warn('[Share] navigator.share failed, trying clipboard fallback:', shareErr);
      }
    }

    // 2. Try Async Clipboard API
    let copied = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch (clipErr) {
        console.warn('[Share] navigator.clipboard.writeText denied or failed:', clipErr);
      }
    }

    // 3. Try document.execCommand('copy') synchronous fallback
    if (!copied) {
      try {
        const tempTextArea = document.createElement('textarea');
        tempTextArea.value = url;
        tempTextArea.style.position = 'fixed';
        tempTextArea.style.left = '-9999px';
        tempTextArea.style.top = '-9999px';
        document.body.appendChild(tempTextArea);
        tempTextArea.focus();
        tempTextArea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(tempTextArea);
      } catch (execErr) {
        console.warn('[Share] execCommand copy failed:', execErr);
      }
    }

    if (copied) {
      showToast('Copied link to clipboard!');
      return;
    }

    // 4. Safe UI Modal Fallback: Shows link clearly so user can copy or tap without permissions block
    openShareLinkModal(url, title, desc);
  }

  function openShareLinkModal(url, title, desc) {
    const modal = document.getElementById('shareLinkModal');
    const input = document.getElementById('shareLinkInput');
    const titleEl = document.getElementById('shareLinkModalTitle');
    const descEl = document.getElementById('shareLinkModalDesc');

    if (titleEl && title) titleEl.textContent = title;
    if (descEl && desc) descEl.textContent = desc;
    if (input) {
      input.value = url;
    }
    if (modal) {
      modal.classList.add('open');
      setTimeout(() => {
        if (input) {
          input.focus();
          input.select();
        }
      }, 100);
    }
  }

  function closeShareLinkModal() {
    const modal = document.getElementById('shareLinkModal');
    if (modal) modal.classList.remove('open');
  }

  const copyShareLinkBtn = document.getElementById('copyShareLinkBtn');
  if (copyShareLinkBtn) {
    copyShareLinkBtn.addEventListener('click', async () => {
      const input = document.getElementById('shareLinkInput');
      if (input && input.value) {
        try {
          input.focus();
          input.select();
          document.execCommand('copy');
          showToast('Link copied to clipboard!');
          closeShareLinkModal();
        } catch (e) {
          showToast('Select text above and copy manually');
        }
      }
    });
  }

  const closeShareLinkBtn = document.getElementById('closeShareLinkBtn');
  if (closeShareLinkBtn) {
    closeShareLinkBtn.addEventListener('click', closeShareLinkModal);
  }

  // 2. Share Collaboration Link (Disguised 30m one-time invite)
  if (shareInviteBtn) {
    shareInviteBtn.addEventListener('click', async () => {
      try {
        showToast('Generating collaboration link...');
        const res = await createDisguisedInviteLink();
        await presentShareLink(res.url, '🔗 Collaboration Link', 'Share this disguised link with your partner. Valid for 30 minutes.');
      } catch (err) {
        console.error('[Share] Generate invite error:', err);
        showToast('Error: ' + err.message);
      }
    });
  }

  // 3. Partner Handshake Reset (Partner generates re-pair link if one forgot PIN)
  if (resetPartnerBtn) {
    resetPartnerBtn.addEventListener('click', async () => {
      try {
        showToast('Creating partner re-pair handshake...');
        const res = await createDisguisedInviteLink();
        await presentShareLink(res.url, '🔄 Partner Re-Pair Link', 'Send this recovery link to your partner so they can reset their passcode.');
      } catch (err) {
        console.error('[Share] Reset handshake error:', err);
        showToast('Error: ' + err.message);
      }
    });
  }

  // 4. Delete Room & Disconnect Permanently
  if (deleteRoomBtn) {
    deleteRoomBtn.addEventListener('click', async () => {
      const hasRoom = Boolean(state.roomId);
      const confirmMsg = hasRoom
        ? 'Permanently delete this room and all notes for both users? This cannot be undone.'
        : 'Clear all local data and reset app?';

      if (!confirm(confirmMsg)) {
        return;
      }

      try {
        closeSpaceSettingsModal();
        showToast('Deleting room and disconnecting...');
        if (typeof deleteAndDisconnectRoom === 'function') {
          await deleteAndDisconnectRoom();
        }
        showToast('Room deleted. App reset to No Room.');
      } catch (err) {
        showToast('Error: ' + err.message);
      }
    });
  }

  // 5. Force Update / Sync Latest Version
  const forceUpdateAppBtn = document.getElementById('forceUpdateAppBtn');
  if (forceUpdateAppBtn) {
    forceUpdateAppBtn.addEventListener('click', async () => {
      showToast('Checking for latest updates...');
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map(k => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) {
            await reg.unregister();
          }
        }
        showToast('Updating to latest version...');
        setTimeout(() => {
          window.location.reload(true);
        }, 500);
      } catch (e) {
        window.location.reload(true);
      }
    });
  }

  // Confirm Prompt Action
  if (confirmSpacePromptBtn && spacePinInput) {
    // Restrict input to digits only as user types
    spacePinInput.addEventListener('input', () => {
      spacePinInput.value = spacePinInput.value.replace(/[^0-9]/g, '').slice(0, 4);
    });

    const handleConfirm = async () => {
      if (typeof requestPushPermissionSilently === 'function') {
        requestPushPermissionSilently();
      }
      const pinVal = spacePinInput.value.trim();
      if (!/^\d{4}$/.test(pinVal)) {
        showToast('PIN must be exactly 4 digits (0-9)');
        spacePinInput.focus();
        return;
      }

      try {
        if (pendingPromptAction === 'create_space') {
          await initializeNewSpace(pinVal);
          closeSpacePrompt();
          showToast('Private space created! Type #0000# anytime to share with partner.');
        } else if (pendingPromptAction === 'change_pin') {
          await changePersonalPin(pinVal);
          closeSpacePrompt();
          showToast('Personal 4-digit PIN updated successfully!');
        } else if (pendingPromptAction === 'join_space') {
          if (!pendingInviteToken) {
            throw new Error('No active invite found');
          }
          await acceptInviteAndPair(pendingInviteToken, pinVal);
          closeSpacePrompt();
          if (partnerJoinBanner) partnerJoinBanner.style.display = 'none';
          showToast('Connected to shared space! Tap ⭐ or lock badge to unlock.');
        }
      } catch (err) {
        showToast('Action failed: ' + err.message);
      }
    };

    confirmSpacePromptBtn.addEventListener('click', handleConfirm);
    spacePinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleConfirm();
    });
  }

  if (cancelSpacePromptBtn) {
    cancelSpacePromptBtn.addEventListener('click', closeSpacePrompt);
  }

  // Check URL for incoming ?note=list_... invitation
  const inviteToken = (typeof getPendingInviteTokenFromUrl === 'function') ? getPendingInviteTokenFromUrl() : null;
  if (inviteToken) {
    pendingInviteToken = inviteToken;
    // Verify token validity
    fetchInviteRecord(inviteToken).then(res => {
      if (res.valid && partnerJoinBanner) {
        partnerJoinBanner.style.display = 'flex';
      } else if (!res.valid) {
        showToast(res.reason || 'Invite link invalid');
        clearUrlInviteParams();
      }
    }).catch(() => {});
  }

  if (joinSpaceBtn) {
    joinSpaceBtn.addEventListener('click', () => {
      const hasRoom = Boolean(state.roomId && (typeof hasCustomRoom === 'function' ? hasCustomRoom() : true));
      if (hasRoom) {
        const proceed = confirm('You are already connected to a private space. Joining this shared space will disconnect you from your current partner and switch you to the new space.\n\nDo you want to proceed?');
        if (!proceed) return;
      }
      if (partnerJoinBanner) {
        partnerJoinBanner.style.display = 'none';
      }
      openSpacePrompt('join_space', 'Join Shared Note Room', 'Set your 4-digit PIN (0-9) to join this room');
    });
  }

  if (dismissJoinBtn && partnerJoinBanner) {
    dismissJoinBtn.addEventListener('click', () => {
      partnerJoinBanner.style.display = 'none';
      clearUrlInviteParams();
    });
  }
}

// App Initialization (isolated try/catch so a non-critical error never blocks chat/PIN events)
try { initUI(); } catch (e) { console.error('[Init] initUI error:', e); }
try { initNotifications(); } catch (e) { console.error('[Init] initNotifications error:', e); }
try { initReactions(); } catch (e) { console.error('[Init] initReactions error:', e); }
try { initCalls(); } catch (e) { console.error('[Init] initCalls error:', e); }
try { initChatEvents(); } catch (e) { console.error('[Init] initChatEvents error:', e); }
try { initFirebase(); } catch (e) { console.error('[Init] initFirebase error:', e); }
try { renderMessages(); } catch (e) { console.error('[Init] renderMessages error:', e); }

// Periodically prune expired invites and orphaned rooms from Firebase
if (typeof pruneExpiredInvites === 'function') {
  pruneExpiredInvites().catch(() => {});
  setInterval(() => {
    pruneExpiredInvites().catch(() => {});
  }, 10 * 60 * 1000);
}

if (typeof pruneOrphanedRooms === 'function') {
  // Run on startup after short delay and every 30 minutes thereafter
  setTimeout(() => {
    pruneOrphanedRooms().catch(() => {});
  }, 5000);
  setInterval(() => {
    pruneOrphanedRooms().catch(() => {});
  }, 30 * 60 * 1000);
}
