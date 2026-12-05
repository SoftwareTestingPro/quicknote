// Realtime Database & Storage Sync Module

let isDeleting = false;

function deleteNote(msg) {
  isDeleting = true;
  if (state.dbRef) {
    if (msg.key) {
      state.dbRef.child(msg.key).remove().then(() => {
        showToast('Note deleted');
      }).catch((err) => {
        isDeleting = false;
        showToast('Delete error: ' + err.message);
      });
    } else {
      // Find by matching id field
      state.dbRef.orderByChild('id').equalTo(msg.id).once('value', (snapshot) => {
        if (snapshot.exists()) {
          snapshot.forEach((child) => {
            child.ref.remove();
          });
          showToast('Note deleted');
        } else {
          isDeleting = false;
        }
      });
    }
  } else {
    // Local storage delete
    state.messages = state.messages.filter(m => m.id !== msg.id);
    const storageKey = state.roomId ? ('local_chat_' + state.roomId) : 'local_chat_standalone';
    localStorage.setItem(storageKey, JSON.stringify(state.messages));
    renderMessages(true);
    isDeleting = false;
    showToast('Note deleted');
  }
}

// Initialize Firebase Realtime Database
function initFirebase() {
  // If user has not created or joined a room yet, run in standalone local mode
  if (!state.roomId) {
    // Clean up any existing remote listeners if transitioning to standalone
    if (state.dbRef) {
      state.dbRef.off();
      state.dbRef = null;
    }
    if (state.pinRef) {
      state.pinRef.off();
      state.pinRef = null;
    }
    if (state.callsRef) {
      state.callsRef.off();
      state.callsRef = null;
    }
    if (state.roomWatchRef) {
      state.roomWatchRef.off();
      state.roomWatchRef = null;
    }

    if (connectionStatus) {
      connectionStatus.textContent = 'All notes synced';
      connectionStatus.style.color = 'var(--text-muted)';
    }

    const saved = localStorage.getItem('local_chat_standalone');
    if (saved) {
      try {
        state.messages = JSON.parse(saved);
      } catch (e) {
        state.messages = [];
      }
    } else {
      state.messages = [];
    }
    renderMessages();
    return;
  }

  const hasConfig = state.firebaseConfig && state.firebaseConfig.apiKey && state.firebaseConfig.databaseURL;
  if (!hasConfig) {
    if (connectionStatus) {
      connectionStatus.textContent = 'All notes synced';
      connectionStatus.style.color = 'var(--text-muted)';
    }
    
    const saved = localStorage.getItem('local_chat_' + state.roomId);
    if (saved) {
      try {
        state.messages = JSON.parse(saved);
      } catch (e) {
        state.messages = [];
      }
    } else {
      state.messages = [];
    }
    renderMessages();
    return;
  }

  try {
    if (!firebase.apps.length) {
      firebase.initializeApp(state.firebaseConfig);
    }
    const db = firebase.database();

    // Clean up previous listeners if room changed
    if (state.dbRef) state.dbRef.off();
    if (state.pinRef) state.pinRef.off();
    if (state.callsRef) state.callsRef.off();
    if (state.roomWatchRef) state.roomWatchRef.off();

    // Listen to the room root to detect if the room is deleted remotely by partner
    state.roomWatchRef = db.ref('rooms/' + state.roomId);
    let initialSyncCompleted = false;
    state.roomWatchRef.on('value', (snap) => {
      // If room is confirmed to exist, note that initial sync succeeded
      if (snap.exists()) {
        initialSyncCompleted = true;
        return;
      }

      // If room does not exist:
      // If it existed previously and is now deleted, OR if on first check it's definitely missing
      // (give a short 2.5s grace period on brand new creation in case network latency delays set())
      if (initialSyncCompleted) {
        console.warn('[Sync] Room deleted remotely by partner. Wiping local space.');
        if (state.roomWatchRef) {
          state.roomWatchRef.off();
          state.roomWatchRef = null;
        }
        if (typeof wipeLocalSpaceData === 'function') {
          wipeLocalSpaceData();
        }
        if (typeof showToast === 'function') {
          showToast('Room was deleted by partner. Disconnected.');
        }
      } else {
        // First check returned null - verify after short delay before assuming partner deleted it
        setTimeout(() => {
          if (!state.roomId) return;
          db.ref('rooms/' + state.roomId).once('value', (recheck) => {
            if (!recheck.exists() && state.roomId) {
              console.warn('[Sync] Room not found in database. Resetting space.');
              if (state.roomWatchRef) {
                state.roomWatchRef.off();
                state.roomWatchRef = null;
              }
              if (typeof wipeLocalSpaceData === 'function') {
                wipeLocalSpaceData();
              }
              if (typeof showToast === 'function') {
                showToast('Room was deleted by partner. Disconnected.');
              }
            } else {
              initialSyncCompleted = true;
            }
          });
        }, 2500);
      }
    });

    state.dbRef = db.ref('rooms/' + state.roomId + '/messages');
    
    state.pinRef = db.ref('rooms/' + state.roomId + '/auth_pin');
    state.pinRef.on('value', async (snap) => {
      const val = snap.val();
      if (val) {
        const strVal = String(val).trim();
        if (/^[a-fA-F0-9]{64}$/.test(strVal)) {
          state.pinHash = strVal.toLowerCase();
        } else {
          state.pinHash = await hashPin(strVal);
        }
      }
    });

    if (connectionStatus) {
      connectionStatus.textContent = 'Syncing...';
      connectionStatus.style.color = '#38bdf8';
    }

    state.callsRef = db.ref('rooms/' + state.roomId + '/calls');
    listenForIncomingCalls();

    let isFirstLoad = true;
    state.dbRef.limitToLast(100).on('value', (snapshot) => {
      const isScrolledUp = (chatMessagesEl.scrollHeight - chatMessagesEl.scrollTop - chatMessagesEl.clientHeight) > 80;
      const shouldPreserve = isDeleting || isScrolledUp;
      isDeleting = false;

      const previousCount = state.messages.length;
      state.messages = [];
      let latestMsg = null;

      if (snapshot.exists()) {
        snapshot.forEach((child) => {
          const item = child.val();
          item.key = child.key;
          state.messages.push(item);
          latestMsg = item;
        });
      }

      // If a new message arrived from partner, play notification chime & show disguised notification if hidden
      if (!isFirstLoad && latestMsg && latestMsg.sender !== state.role && state.messages.length > previousCount) {
        if (typeof playNotificationSound === 'function') {
          playNotificationSound();
        }
        if (document.hidden && typeof showDisguisedNotification === 'function') {
          showDisguisedNotification();
        }
      }
      isFirstLoad = false;

      if (connectionStatus) {
        connectionStatus.textContent = 'All notes synced';
        connectionStatus.style.color = 'var(--text-muted)';
      }
      renderMessages(shouldPreserve);
    }, (error) => {
      console.error('Database sync error:', error);
      if (connectionStatus) {
        connectionStatus.textContent = 'Sync offline';
        connectionStatus.style.color = 'var(--text-muted)';
      }
    });

  } catch (err) {
    console.error('Firebase initialization:', err);
    if (connectionStatus) {
      connectionStatus.textContent = 'All notes synced';
      connectionStatus.style.color = 'var(--text-muted)';
    }
  }
}

