// 100% Free Push Notification Engine for Firebase Spark (Free) Plan
// Zero paid Cloud Functions, zero external apps, zero user accounts.
// Dual-Layer Architecture:
// 1. Direct Web Push Relay (via public VAPID Web Push relay for OS-level background/closed-app delivery)
// 2. Realtime Database Listener (for immediate instant notifications while app is in background/screen on)

function getAppUrl() {
  const origin = window.location.origin;
  if (origin.includes('localhost') || origin.includes('127.0.0.1')) {
    return 'https://quicknote.futurelab.co.in/';
  }
  return origin + '/';
}

function getIOSPushStatus() {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const isStandalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  return { isIOS, isStandalone };
}

// Show native disguised notification through Service Worker
function showDisguisedNotification(type = 'message') {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

  const isCall = (type === 'call');
  const title = 'Quick Note';
  const options = {
    body: isCall ? 'Your cart is calling you' : 'Quick Note has an update for you',
    icon: 'icon-192.png',
    tag: isCall ? 'quick-note-call' : 'quick-note-update',
    renotify: true,
    vibrate: isCall ? [500, 200, 500, 200, 500] : [200],
    data: {
      url: '/'
    }
  };

  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.ready.then((reg) => {
      reg.showNotification(title, options);
    }).catch(() => {
      try { new Notification(title, options); } catch (e) {}
    });
  } else {
    try {
      new Notification(title, options);
    } catch (e) {}
  }
}

// Generate topic name for Web Push dispatch
function getPushTopic(roomId, role) {
  const safeRoom = (roomId || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const safeRole = role || 'user1';
  return `qn_${safeRoom}_${safeRole}`;
}

// Topic this device listens for
function getMyPushTopic() {
  const roomId = state.roomId || null;
  const role = state.role || 'user1';
  return getPushTopic(roomId, role);
}

// Topic of partner to notify
function getPartnerPushTopic() {
  const roomId = state.roomId || null;
  const role = state.role || 'user1';
  const partnerRole = role === 'user1' ? 'user2' : 'user1';
  return getPushTopic(roomId, partnerRole);
}

const DEFAULT_VAPID_PUBLIC_KEY = 'BKdk458Z5yue10ANggItJ6WBZ3eIbS33d7x7lfhEnLVRQm7q8I5fLDgHeXshaD7FtZtnvDDwjj21U1LnmFiMM_o';
const DEFAULT_PUSH_WORKER_URL = 'https://quicknote-push.automation-sushil.workers.dev';

// Dispatches a disguised Web Push packet to partner's device
async function sendPushNotification(type = 'message') {
  if (!state.roomId) return;
  const workerUrl = (window.APP_CONFIG && window.APP_CONFIG.pushWorkerUrl) || DEFAULT_PUSH_WORKER_URL;
  const isCall = (type === 'call');
  const title = 'QuickNote';
  const body = isCall ? 'Your cart is calling you' : 'Quick Note has an update for you';

  // 1. Primary: Cloudflare Worker Web Push (wakes up closed iOS 16.4+ & Android PWAs)
  if (workerUrl && window.firebase && firebase.apps && firebase.apps.length) {
    try {
      const partnerRole = (state.role === 'user1') ? 'user2' : 'user1';
      const snap = await firebase.database()
        .ref(`rooms/${state.roomId}/pushSubscriptions/${partnerRole}/subscription`)
        .once('value');

      if (snap.exists()) {
        const res = await fetch(workerUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subscription: snap.val(),
            title,
            body,
            url: getAppUrl()
          })
        }).catch(() => null);
        // If subscription is expired (410/404), remove stale entry from Firebase
        if (res && (res.status === 410 || res.status === 404)) {
          firebase.database().ref(`rooms/${state.roomId}/pushSubscriptions/${partnerRole}`).remove().catch(() => {});
        }
        return;
      }
    } catch (e) {
      console.warn('Worker push dispatch note:', e);
    }
  }

  // 2. Fallback: ntfy.sh relay
  const partnerTopic = getPartnerPushTopic();
  const appUrl = getAppUrl();
  try {
    await fetch(`https://ntfy.sh/${partnerTopic}`, {
      method: 'POST',
      body,
      headers: {
        'Title': title,
        'Priority': 'high',
        'Tags': 'memo',
        'Click': appUrl,
        'Actions': `view, Open Note, ${appUrl}, clear=true`
      }
    });
  } catch (err) {
    console.warn('Push relay dispatch note:', err);
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Subscribe Service Worker to Web Push for the current topic
async function registerWebPushSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const { isIOS, isStandalone } = getIOSPushStatus();

  // On iOS, Web Push is available once added to Home Screen
  if (isIOS && !isStandalone) return;

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    const vapidKey = DEFAULT_VAPID_PUBLIC_KEY;

    // If VAPID key changed since last subscription, unsubscribe old one first
    const savedVapid = localStorage.getItem('qn_vapid_key');
    if (sub && vapidKey && savedVapid !== vapidKey) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }

    if (!sub && vapidKey) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey)
      });
      localStorage.setItem('qn_vapid_key', vapidKey);
    }

    // Store roomId in Cache Storage so sw.js can check if an incoming push is a ringing call
    if (state.roomId && 'caches' in window) {
      caches.open('qn-meta').then(c => c.put('/qn-room-id', new Response(state.roomId))).catch(() => {});
    }

    // Store push subscription in Firebase under the current room & role
    if (sub && state.roomId && window.firebase && firebase.apps && firebase.apps.length) {
      const role = state.role || 'user1';
      await firebase.database().ref(`rooms/${state.roomId}/pushSubscriptions/${role}`).set({
        subscription: sub.toJSON ? sub.toJSON() : JSON.parse(JSON.stringify(sub)),
        updatedAt: Date.now()
      }).catch(() => {});
    }
  } catch (e) {
    console.warn('[Push] Subscription error:', e);
  }
}

// User-Facing Setup Action
async function openBackgroundPushSetup() {
  const { isIOS, isStandalone } = getIOSPushStatus();

  if (isIOS && !isStandalone) {
    alert('iPhone Setup:\n\n1. In Safari, tap the Share button ⬆️\n2. Select "Add to Home Screen"\n3. Open QuickNote from your Home Screen to enable closed-app alerts.');
    return;
  }

  try {
    if (!('Notification' in window)) {
      showToast('Notifications not supported on this browser');
      return;
    }

    showToast('Enabling closed-app alerts...');
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      showToast('Closed-app alerts active!');
      updatePushSetupButtonUI();
      // Register subscription
      await registerWebPushSubscription();
    } else {
      showToast('Permission denied. Please allow in device settings.');
    }
  } catch (err) {
    showToast('Setup error: ' + err.message);
  }
}

function updatePushSetupButtonUI() {
  const btn = document.getElementById('setupPushBtn');
  if (!btn) return;
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    btn.textContent = '✅ Closed-App Alerts Active';
    btn.style.borderColor = '#10b981';
    btn.style.color = '#34d399';
  }
}

// Initialize notification triggers
function initNotifications() {
  updatePushSetupButtonUI();
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    registerWebPushSubscription().catch(() => {});
  }
}

function syncPushRoleChange() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    registerWebPushSubscription().catch(() => {});
  }
}

// Automatically request notification permission on user gesture (Unlock / Confirm) if not yet decided
function requestPushPermissionSilently() {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
    const { isIOS, isStandalone } = getIOSPushStatus();
    if (isIOS && !isStandalone) return;
    Notification.requestPermission().then((perm) => {
      if (perm === 'granted') {
        registerWebPushSubscription().catch(() => {});
      }
    }).catch(() => {});
  } catch (e) {}
}

// Play a subtle two-tone notification chime via Web Audio API when a partner message arrives
let _notifAudioCtx = null;
function playNotificationSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!_notifAudioCtx) {
      _notifAudioCtx = new AudioCtx();
    }
    if (_notifAudioCtx.state === 'suspended') {
      _notifAudioCtx.resume().catch(() => {});
    }

    const now = _notifAudioCtx.currentTime;
    const playTone = (freq, startOffset, duration) => {
      const osc = _notifAudioCtx.createOscillator();
      const gain = _notifAudioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.14, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(_notifAudioCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playTone(587.33, 0, 0.14);      // D5
    playTone(880.00, 0.11, 0.22);   // A5
    if (navigator.vibrate) {
      try { navigator.vibrate([200]); } catch (e) {}
    }
  } catch (e) {}
}
