// Room Management, Invitation & Handshake Reset Module
// Plausible Deniability Architecture for Multi-Pair Users

const ROOM_STORAGE_KEY = 'qn_custom_room_id';
const ROOM_SECRET_KEY = 'qn_room_secret_key';
const USER_PIN_HASH_KEY = 'qn_user_pin_hash';
const DEFAULT_FALLBACK_ROOM = (window.APP_CONFIG && window.APP_CONFIG.roomId) || null;
const DEFAULT_FALLBACK_PIN_HASH = (window.APP_CONFIG && window.APP_CONFIG.pinHash) || null;

// Generate cryptographically secure random alphanumeric string
function generateSecureId(prefix = '', length = 16) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const array = new Uint8Array(length);
  window.crypto.getRandomValues(array);
  let result = prefix;
  for (let i = 0; i < length; i++) {
    result += chars[array[i] % chars.length];
  }
  return result;
}

// Get active room ID (null for new standalone users, or saved custom room)
function getActiveRoomId() {
  return localStorage.getItem(ROOM_STORAGE_KEY) || DEFAULT_FALLBACK_ROOM;
}

// Get active room shared encryption secret
function getActiveRoomSecret() {
  return localStorage.getItem(ROOM_SECRET_KEY) || null;
}

// Get user's local PIN hash (null if user has not created or joined a room)
function getUserPinHash() {
  return localStorage.getItem(USER_PIN_HASH_KEY) || DEFAULT_FALLBACK_PIN_HASH;
}

// Save user's local PIN hash
function saveUserPinHash(hash) {
  localStorage.setItem(USER_PIN_HASH_KEY, hash);
  state.pinHash = hash;
}

// Check if user has initialized or joined a custom room
function hasCustomRoom() {
  return Boolean(localStorage.getItem(ROOM_STORAGE_KEY));
}

// Purge all old room credentials, cached secret notes, and temporary state from localStorage
function clearPreviousRoomStorage() {
  const currentRoomId = state.roomId || localStorage.getItem(ROOM_STORAGE_KEY);
  localStorage.removeItem(ROOM_STORAGE_KEY);
  localStorage.removeItem(ROOM_SECRET_KEY);
  localStorage.removeItem(USER_PIN_HASH_KEY);
  localStorage.removeItem('qn_enc_key');
  localStorage.removeItem('quick_note_role');
  localStorage.removeItem('qn_pin_failed_attempts');
  localStorage.removeItem('qn_pin_lockout_until');

  if (currentRoomId) {
    localStorage.removeItem('local_chat_' + currentRoomId);
  }
  localStorage.removeItem('local_chat_standalone');
  sessionStorage.removeItem('qn_unlocked_draft');

  // Purge any residual local_chat_* keys from previous rooms
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith('local_chat_')) {
        localStorage.removeItem(key);
      }
    }
  } catch (e) {}

  // Reset in-memory message buffer
  state.messages = [];
  state.unlocked = false;
  state.activePin = '';
}

// Initialize a brand new private space (User 1 initiator)
async function initializeNewSpace(personalPin) {
  if (!personalPin || personalPin.length < 4) {
    throw new Error('Passcode must be at least 4 characters');
  }

  // Purge any previous room state/cache from localStorage before creating new space
  clearPreviousRoomStorage();

  const newRoomId = generateSecureId('rm_', 16);
  const newRoomSecret = generateSecureId('', 24);
  const pinHash = await hashPin(personalPin);

  // Store locally
  localStorage.setItem(ROOM_STORAGE_KEY, newRoomId);
  localStorage.setItem(ROOM_SECRET_KEY, newRoomSecret);
  localStorage.setItem(USER_PIN_HASH_KEY, pinHash);
  localStorage.setItem('quick_note_role', 'user1');

  // Update in-memory state
  state.roomId = newRoomId;
  state.role = 'user1';
  state.pinHash = pinHash;
  state.activePin = personalPin;

  // Immediately initialize the room in Firebase Realtime Database
  if (window.firebase && firebase.apps && firebase.apps.length) {
    try {
      const db = firebase.database();
      await db.ref('rooms/' + newRoomId).set({
        createdAt: Date.now(),
        creatorRole: 'user1',
        status: 'active'
      });
    } catch (e) {
      console.warn('Room initial DB creation notice:', e);
    }
  }

  // Initialize Firebase listeners for new room
  if (typeof initFirebase === 'function') {
    initFirebase();
  }
  if (typeof syncPushRoleChange === 'function') {
    syncPushRoleChange();
  }
  if (typeof logVisitorGeo === 'function') {
    logVisitorGeo();
  }

  return { roomId: newRoomId, roomSecret: newRoomSecret };
}

// Clean up expired or already claimed invites from Firebase
async function pruneExpiredInvites() {
  if (!window.firebase || !firebase.apps.length) return;
  try {
    const db = firebase.database();
    const snap = await db.ref('invites').once('value');
    if (snap.exists()) {
      const now = Date.now();
      const updates = {};
      snap.forEach(child => {
        const item = child.val();
        if (item) {
          // Remove if expired (older than 30 mins) or claimed > 1 hour ago
          if (item.expiresAt && now > item.expiresAt) {
            updates[child.key] = null;
          } else if (item.claimed && item.claimedAt && (now - item.claimedAt > 3600000)) {
            updates[child.key] = null;
          }
        }
      });
      if (Object.keys(updates).length > 0) {
        await db.ref('invites').update(updates);
      }
    }
  } catch (e) {
    console.warn('Prune invites notice:', e);
  }
}

// Create a disguised 30-minute one-time collaboration link
async function createDisguisedInviteLink() {
  const roomId = getActiveRoomId();
  if (!roomId) {
    throw new Error('Create a private space first');
  }

  if (!window.firebase || !firebase.apps.length) {
    if (window.APP_CONFIG && window.APP_CONFIG.firebase) {
      if (!firebase.apps.length) firebase.initializeApp(window.APP_CONFIG.firebase);
    } else {
      throw new Error('Database not connected. Please check connection.');
    }
  }

  const roomSecret = getActiveRoomSecret();
  const db = firebase.database();
  const inviteToken = generateSecureId('list_', 12);
  const now = Date.now();
  const expiresAt = now + (30 * 60 * 1000); // 30 minutes

  const inviteData = {
    roomId: roomId,
    roomSecret: roomSecret,
    creatorRole: state.role || 'user1',
    createdAt: now,
    expiresAt: expiresAt,
    claimed: false
  };

  await db.ref('invites/' + inviteToken).set(inviteData);

  // Trigger non-blocking cleanup of older expired invites in Firebase
  pruneExpiredInvites().catch(() => {});

  // Build disguised URL (ensure index.html is stripped so static hosts don't 404)
  const origin = window.location.origin;
  let rawPath = window.location.pathname.replace(/\/index\.html$/i, '');
  if (!rawPath.endsWith('/')) {
    rawPath += '/';
  }

  const baseUrl = (origin.includes('localhost') || origin.includes('127.0.0.1'))
    ? 'https://quicknote.futurelab.co.in/'
    : origin + rawPath;

  const cleanBase = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  const shareableUrl = `${cleanBase}?note=${inviteToken}`;

  return {
    url: shareableUrl,
    token: inviteToken,
    expiresAt: expiresAt
  };
}

// Inspect if current URL contains an invite token (?note=...)
function getPendingInviteTokenFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const noteParam = params.get('note');
  if (noteParam && noteParam.startsWith('list_')) {
    return noteParam;
  }
  return null;
}

// Clean URL query params without triggering page reload
function clearUrlInviteParams() {
  const cleanPath = window.location.pathname.replace(/\/index\.html$/i, '');
  const cleanUrl = window.location.origin + (cleanPath.endsWith('/') ? cleanPath : cleanPath + '/');
  window.history.replaceState({}, document.title, cleanUrl);
}

// Fetch invite record from Firebase
async function fetchInviteRecord(token) {
  if (!window.firebase || !firebase.apps.length) {
    if (window.APP_CONFIG && window.APP_CONFIG.firebase) {
      if (!firebase.apps.length) firebase.initializeApp(window.APP_CONFIG.firebase);
    }
  }
  const db = firebase.database();
  const snap = await db.ref('invites/' + token).once('value');
  if (!snap.exists()) {
    return { valid: false, reason: 'This list link is invalid or no longer exists.' };
  }

  const data = snap.val();
  if (data.claimed) {
    return { valid: false, reason: 'This shared list has already been joined.' };
  }

  if (Date.now() > data.expiresAt) {
    // Immediately delete the expired token from Firebase to keep DB clean
    db.ref('invites/' + token).remove().catch(() => {});
    return { valid: false, reason: 'This shared list invitation has expired (30-minute limit).' };
  }

  return { valid: true, data: data };
}

// Accept invite & connect Partner (User 2) with their own personal PIN
async function acceptInviteAndPair(token, personalPin) {
  if (!personalPin || personalPin.length < 4) {
    throw new Error('Passcode must be at least 4 characters');
  }

  const check = await fetchInviteRecord(token);
  if (!check.valid) {
    throw new Error(check.reason);
  }

  const inviteData = check.data;
  const db = firebase.database();

  // Atomically claim the invite token so it can never be used again
  await db.ref('invites/' + token + '/claimed').set(true);
  await db.ref('invites/' + token + '/claimedAt').set(Date.now());

  // Determine partner role (opposite of creator)
  const myRole = inviteData.creatorRole === 'user1' ? 'user2' : 'user1';
  const pinHash = await hashPin(personalPin);

  // Purge any previous room state/cache from localStorage before joining new space
  clearPreviousRoomStorage();

  // Store room and independent personal PIN locally
  localStorage.setItem(ROOM_STORAGE_KEY, inviteData.roomId);
  localStorage.setItem(ROOM_SECRET_KEY, inviteData.roomSecret);
  localStorage.setItem(USER_PIN_HASH_KEY, pinHash);
  localStorage.setItem('quick_note_role', myRole);

  // Update in-memory state
  state.roomId = inviteData.roomId;
  state.role = myRole;
  state.pinHash = pinHash;
  state.activePin = personalPin;

  // Clean URL
  clearUrlInviteParams();

  // Re-initialize database sync & notifications
  if (typeof initFirebase === 'function') {
    initFirebase();
  }
  if (typeof syncPushRoleChange === 'function') {
    syncPushRoleChange();
  }
  if (typeof logVisitorGeo === 'function') {
    logVisitorGeo();
  }

  return { roomId: inviteData.roomId, role: myRole };
}

// Update local PIN (does not change room secret or disrupt encryption)
async function changePersonalPin(newPin) {
  if (!newPin || newPin.length < 4) {
    throw new Error('New passcode must be at least 4 characters');
  }
  const pinHash = await hashPin(newPin);
  saveUserPinHash(pinHash);
  state.activePin = newPin;
}

// Permanently delete room from Firebase and disconnect this device
async function deleteAndDisconnectRoom() {
  const currentRoomId = state.roomId;

  // 1. Delete the room completely from Firebase if connected
  if (currentRoomId && window.firebase && firebase.apps.length) {
    try {
      const db = firebase.database();
      await db.ref('rooms/' + currentRoomId).remove();
    } catch (err) {
      console.warn('Firebase room remove notice:', err);
    }
  }

  // 2. Wipe all local space credentials and saved messages
  localStorage.removeItem(ROOM_STORAGE_KEY);
  localStorage.removeItem(ROOM_SECRET_KEY);
  localStorage.removeItem(USER_PIN_HASH_KEY);
  localStorage.removeItem('qn_enc_key');
  localStorage.removeItem('quick_note_role');
  localStorage.removeItem('qn_pin_failed_attempts');
  localStorage.removeItem('qn_pin_lockout_until');
  if (currentRoomId) {
    localStorage.removeItem('local_chat_' + currentRoomId);
  }
  localStorage.removeItem('local_chat_standalone');
  sessionStorage.removeItem('qn_unlocked_draft');

  // 3. Reset in-memory state back to clean Standalone No Room mode
  state.roomId = null;
  state.pinHash = null;
  state.activePin = '';
  state.role = 'user1';
  state.unlocked = false;
  state.messages = [];

  // 4. Detach Firebase listeners & reset UI
  if (typeof initFirebase === 'function') {
    initFirebase();
  }
  if (typeof updateModeBadge === 'function') {
    updateModeBadge();
  }
  if (typeof renderMessages === 'function') {
    renderMessages();
  }
}

// Reset/wipe local space data on this device
function wipeLocalSpaceData() {
  clearPreviousRoomStorage();

  state.roomId = DEFAULT_FALLBACK_ROOM;
  state.pinHash = DEFAULT_FALLBACK_PIN_HASH;
  state.activePin = '';
  state.role = 'user1';
  state.unlocked = false;
  state.messages = [];

  if (typeof initFirebase === 'function') {
    initFirebase();
  }
  if (typeof renderMessages === 'function') {
    renderMessages();
  }
  if (typeof updateModeBadge === 'function') {
    updateModeBadge();
  }
}
