// UI Helpers & Disguise Mode Module

// Toast helper
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 2500);
}

// Escape HTML for safe display
function escapeHTML(str) {
  if (!str) return '';
  return str.replace(/[&<>'"]/g,
    tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
  );
}

// Check if string contains only emojis (1 to 3 emojis) with optional whitespace
function isOnlyEmojis(str) {
  if (!str) return false;
  const trimmed = str.trim();
  if (!trimmed) return false;

  try {
    // Comprehensive emoji regex matching pictographics, presentation forms, regional indicators (flags),
    // dingbats, keycaps, skin tone modifiers, variation selectors and zero-width joiners.
    const emojiRegex = /^(?:(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u{1F1E6}-\u{1F1FF}]|[\u{2600}-\u{27BF}]|[0-9#*]\uFE0F?\u20E3)(?:[\uFE00-\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]|(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u{1F1E6}-\u{1F1FF}]|[\u{2600}-\u{27BF}]))*|\s)+$/u;
    if (!emojiRegex.test(trimmed)) return false;

    // Count grapheme clusters (up to 3 emojis like WhatsApp / MS Teams)
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
      const segments = Array.from(segmenter.segment(trimmed)).filter(s => s.segment.trim().length > 0);
      return segments.length >= 1 && segments.length <= 3;
    }

    // Fallback: character sequence heuristic
    const cleaned = trimmed.replace(/\s+/g, '');
    return cleaned.length > 0 && cleaned.length <= 14;
  } catch (e) {
    // If unicode property escapes fail in older environments, fallback to basic unicode range check
    try {
      const basicEmojiRegex = /^([\u200d\ufe0e\ufe0f\u2600-\u27bf\ud83c-\ud83e][\ud000-\udfff]|\s)+$/;
      return basicEmojiRegex.test(trimmed);
    } catch (err) {
      return false;
    }
  }
}

// Convert links in text to clickable <a> tags (opens in default browser)
function formatMessageContent(str, enableLinks = false) {
  if (!str) return '';
  const escaped = escapeHTML(str);
  if (!enableLinks) return escaped;

  // Match URLs starting with http://, https://, or www.
  const urlPattern = /(\b(?:https?:\/\/|www\.)[^\s<]+)/gi;
  return escaped.replace(urlPattern, (rawUrl) => {
    let cleanUrl = rawUrl;
    let trailingPunct = '';
    while (cleanUrl && /[.,;:!?)]$/.test(cleanUrl)) {
      trailingPunct = cleanUrl.slice(-1) + trailingPunct;
      cleanUrl = cleanUrl.slice(0, -1);
    }
    const href = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : 'https://' + cleanUrl;
    return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="chat-link" onclick="event.stopPropagation()">${cleanUrl}</a>${trailingPunct}`;
  });
}

// Image & GIF reader helper (preserves full GIF animation without flattening into static canvas)
function compressAndReadImage(file, maxWidth = 800, quality = 0.65) {
  return new Promise((resolve, reject) => {
    // If it's an animated GIF, read directly as DataURL to retain all animation frames
    if (file.type === 'image/gif' || (file.name && file.name.toLowerCase().endsWith('.gif'))) {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function openLightbox(src) {
  if (!imageLightboxModal || !lightboxImg) return;
  lightboxImg.src = src;
  imageLightboxModal.classList.add('open');
}

function closeLightbox() {
  if (!imageLightboxModal || !lightboxImg) return;
  imageLightboxModal.classList.remove('open');
  lightboxImg.src = '';
}

function autoResizeTextarea(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 120) + 'px';
}

function setReplyTarget(target) {
  if (!state.unlocked) return;
  activeReplyTo = target;
  if (!replyPreviewBar) return;
  if (target) {
    const isMe = typeof target.isMe === 'boolean' ? target.isMe : (target.sender === state.role);
    replyPreviewLabel.textContent = isMe ? 'Replying to yourself' : 'Replying to Note';
    replyPreviewText.textContent = target.text || (target.hasImage ? '📷 Photo' : 'Note');

    if (replyPreviewThumb) {
      if (target.imageSrc) {
        replyPreviewThumb.src = target.imageSrc;
        replyPreviewThumb.style.display = 'block';
      } else {
        replyPreviewThumb.src = '';
        replyPreviewThumb.style.display = 'none';
      }
    }

    replyPreviewBar.style.display = 'flex';
    fakeInput.focus();
  } else {
    replyPreviewBar.style.display = 'none';
    if (replyPreviewThumb) {
      replyPreviewThumb.src = '';
      replyPreviewThumb.style.display = 'none';
    }
  }
}

function clearReplyTarget() {
  activeReplyTo = null;
  if (replyPreviewBar) {
    replyPreviewBar.style.display = 'none';
  }
  if (replyPreviewThumb) {
    replyPreviewThumb.src = '';
    replyPreviewThumb.style.display = 'none';
  }
}

function updateRoleUI() {
  // Automatic role management: role is assigned via space creation or invite claim
}

function updateModeBadge() {
  if (state.unlocked) {
    document.body.classList.add('is-unlocked');
    modeBadge.className = 'mode-badge unlocked';
    lockIcon.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';
    lockLabel.textContent = 'Premium Active';
    fakeInput.placeholder = 'Type secret note...';
    if (callBtn) callBtn.classList.remove('hidden');
    const vCallBtn = document.getElementById('videoCallBtn');
    if (vCallBtn) vCallBtn.classList.remove('hidden');
    if (window.voiceMicBtn) window.voiceMicBtn.classList.remove('hidden');
    const micEl = document.getElementById('voiceMicBtn');
    if (micEl) micEl.classList.remove('hidden');
  } else {
    document.body.classList.remove('is-unlocked');
    modeBadge.className = 'mode-badge locked';
    lockIcon.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path></svg>';
    lockLabel.textContent = 'Go Premium';
    fakeInput.placeholder = 'Enter a note...';
    if (callBtn) callBtn.classList.add('hidden');
    const vCallBtn = document.getElementById('videoCallBtn');
    if (vCallBtn) vCallBtn.classList.add('hidden');
    if (window.voiceMicBtn) window.voiceMicBtn.classList.add('hidden');
    const micEl = document.getElementById('voiceMicBtn');
    if (micEl) micEl.classList.add('hidden');
    // If locked while in a call or incoming call, safely end/decline
    if (callState.isCallActive || callState.currentCallId) {
      endCall();
    }
  }
}

function renderPinDots() {
  if (!pinDots) return;
  const dots = pinDots.querySelectorAll('.dot');
  dots.forEach((dot, idx) => {
    if (idx < state.enteredPin.length) {
      dot.classList.add('filled');
    } else {
      dot.classList.remove('filled');
    }
  });
}

// Lock app to "Go Premium" standard disguised mode
function lockToDisguiseMode() {
  if (inactivityTimeout) {
    clearTimeout(inactivityTimeout);
    inactivityTimeout = null;
  }

  // Blur any active inputs (e.g. keyboard on iOS/Android)
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }

  // Instant visual cover: veil screen synchronously so no frame can leak
  if (privacyShield) {
    privacyShield.classList.add('active');
  }

  // Safely stash draft typed while unlocked so it is preserved upon unlock
  // while keeping the locked screen input completely blank and leak-free:
  if (state.unlocked && fakeInput) {
    if (fakeInput.value) {
      sessionStorage.setItem('qn_unlocked_draft', fakeInput.value);
    } else {
      sessionStorage.removeItem('qn_unlocked_draft');
    }
  }

  state.unlocked = false;
  state.activePin = ''; // Wipe plaintext PIN from memory immediately
  state.enteredPin = '';

  // Prevent secret message leak on locked screen:
  if (fakeInput) {
    fakeInput.value = '';
    fakeInput.style.height = 'auto';
  }

  if (pinModal) pinModal.classList.remove('open');
  if (attachPopupMenu) attachPopupMenu.classList.remove('open');
  if (typeof callOverlay !== 'undefined' && callOverlay && callOverlay.classList.contains('active')) {
    callOverlay.classList.remove('active');
    if (typeof endCall === 'function') {
      try { endCall(); } catch (e) {}
    }
  }
  closeReactionOverlay();
  clearReplyTarget();
  closeLightbox();
  renderPinDots();
  updateModeBadge();
  renderMessages();

  // Remove privacy shield ONLY if the app is currently focused and visible
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (privacyShield && !document.hidden && document.hasFocus()) {
        privacyShield.classList.remove('active');
      }
    });
  });
}

// Inactivity Auto-Lock: if user stops touching/typing for 20 seconds while unlocked, lock automatically
let inactivityTimeout = null;
function resetInactivityTimer() {
  if (inactivityTimeout) clearTimeout(inactivityTimeout);
  if (state.unlocked) {
    inactivityTimeout = setTimeout(() => {
      // Don't auto-lock while selecting media (camera / gallery) or mid-call
      if (isSelectingMedia) {
        resetInactivityTimer();
        return;
      }
      if (!callState.isCallActive && !callState.currentCallId) {
        lockToDisguiseMode();
        showToast('App locked due to inactivity');
      }
    }, 20000); // 20 seconds
  }
}

// UI Setup & Viewport management
function initUI() {
  if (userAvatar) userAvatar.textContent = 'QN';
  if (partnerNameDisplay) partnerNameDisplay.textContent = 'Quick Note';
  updateRoleUI();
  updateModeBadge();

  // Keep app pinned, header on top, and chat input visible above mobile keyboard on iOS & Android
  if (window.visualViewport) {
    const updateViewportHeight = () => {
      const vv = window.visualViewport;
      document.documentElement.style.setProperty('--app-height', `${vv.height}px`);
      const appEl = document.getElementById('app');
      if (appEl) {
        const offsetTop = Math.max(0, vv.offsetTop || 0);
        appEl.style.top = `${offsetTop}px`;
      }
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      if (document.activeElement && document.activeElement.id === 'fakeInput') {
        chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
      }
    };
    window.visualViewport.addEventListener('resize', updateViewportHeight);
    window.visualViewport.addEventListener('scroll', updateViewportHeight);
    window.addEventListener('scroll', () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
    });
    updateViewportHeight();
  }

  if (fakeInput) {
    fakeInput.addEventListener('focus', () => {
      setTimeout(() => {
        window.scrollTo(0, 0);
        chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
      }, 300);
    });
  }

  // Textarea input auto-expansion
  if (fakeInput) {
    fakeInput.addEventListener('input', () => autoResizeTextarea(fakeInput));
    fakeInput.addEventListener('keydown', () => {
      setTimeout(() => autoResizeTextarea(fakeInput), 0);
    });
  }
  // Lightbox handlers
  if (lightboxCloseBtn) {
    lightboxCloseBtn.addEventListener('click', closeLightbox);
  }
  if (imageLightboxModal) {
    imageLightboxModal.addEventListener('click', (e) => {
      if (e.target === imageLightboxModal) {
        closeLightbox();
        closeReactionOverlay();
      }
    });
  }

  // Cancel reply preview button
  if (cancelReplyBtn) {
    cancelReplyBtn.addEventListener('click', () => {
      clearReplyTarget();
    });
  }

  // Subscription / Mode badge trigger
  if (modeBadge) {
    modeBadge.addEventListener('click', () => {
      if (state.unlocked) {
        lockToDisguiseMode();
      } else {
        state.enteredPin = '';
        renderPinDots();
        const unlockInput = document.getElementById('unlockPinInput');
        if (unlockInput) {
          unlockInput.value = '';
        }
        if (typeof checkAndApplyLockoutUI === 'function') {
          checkAndApplyLockoutUI();
        }
        if (pinModal) {
          pinModal.classList.add('open');
          if (unlockInput) {
            setTimeout(() => unlockInput.focus(), 150);
          }
        }
      }
    });
  }

  // PIN modal cancel
  if (cancelPinBtn) {
    cancelPinBtn.addEventListener('click', () => {
      if (pinModal) pinModal.classList.remove('open');
      state.enteredPin = '';
      const unlockInput = document.getElementById('unlockPinInput');
      if (unlockInput) unlockInput.value = '';
    });
  }

  // Panic screen trigger and exit
  if (profileBtn) {
    profileBtn.addEventListener('click', () => {
      if (panicScreen) panicScreen.classList.add('active');
      lockToDisguiseMode();
    });
  }
  if (exitPanicBtn) {
    exitPanicBtn.addEventListener('click', () => {
      if (panicScreen) panicScreen.classList.remove('active');
    });
  }

  // Auto-lock listeners: strictly black out & lock whenever window focus/visibility is lost
  const activateStrictPrivacyLock = (e) => {
    if (isSelectingMedia) return;
    // Ignore blur events from child inputs (e.g. unlockPinInput.blur()); only lock when window loses focus
    if (e && e.type === 'blur' && e.target !== window) return;
    if (typeof callOverlay !== 'undefined' && callOverlay) {
      callOverlay.classList.remove('active');
    }
    if (privacyShield) {
      privacyShield.style.display = 'block';
      privacyShield.classList.add('active');
    }
    lockToDisguiseMode();
  };

  window.addEventListener('blur', activateStrictPrivacyLock);
  window.addEventListener('pagehide', activateStrictPrivacyLock);
  document.addEventListener('freeze', activateStrictPrivacyLock);
  window.addEventListener('beforeunload', activateStrictPrivacyLock);

  let _shieldRevealTimer = null;
  const scheduleShieldReveal = () => {
    if (_shieldRevealTimer) clearTimeout(_shieldRevealTimer);
    _shieldRevealTimer = setTimeout(() => {
      if (privacyShield && !document.hidden && document.hasFocus()) {
        privacyShield.style.display = '';
        privacyShield.classList.remove('active');
      }
    }, 1000);
  };

  window.addEventListener('focus', () => {
    if (!document.hidden && privacyShield) {
      scheduleShieldReveal();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || document.visibilityState !== 'visible') {
      if (_shieldRevealTimer) clearTimeout(_shieldRevealTimer);
      activateStrictPrivacyLock();
    } else {
      if (privacyShield && document.hasFocus()) {
        scheduleShieldReveal();
      }
      if (!state.unlocked) {
        updateModeBadge();
        renderMessages();
      }
    }
  });

  window.addEventListener('focus', () => {
    if (isSelectingMedia) {
      resetInactivityTimer();
      return;
    }
    if (!state.unlocked) {
      updateModeBadge();
      renderMessages();
    }
  });

  window.addEventListener('pageshow', () => {
    if (isSelectingMedia) {
      resetInactivityTimer();
      return;
    }
    lockToDisguiseMode();
  });

  window.addEventListener('pagehide', () => {
    lockToDisguiseMode();
  });

  document.addEventListener('freeze', () => {
    lockToDisguiseMode();
  });

  // Inactivity touch/keypress listeners & input reset
  ['touchstart', 'mousedown', 'keydown', 'scroll', 'input'].forEach(evt => {
    window.addEventListener(evt, resetInactivityTimer, { passive: true });
  });
}

