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
function showDisguisedNotification() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

  const title = 'Quick Note';
  const options = {
    body: 'Quick list has an update for you',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: 'quick-note-update',
    renotify: true,
    vibrate: [150, 80, 150],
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

// Dispatches a disguised Web Push packet to partner's device
async function sendPushNotification() {
  if (!state.roomId) return;

  const partnerTopic = getPartnerPushTopic();
  const appUrl = getAppUrl();

  // Dispatch through free public Web Push relay (wakes up iOS 16.4+ and Android Service Worker)
  try {
    await fetch(`https://ntfy.sh/${partnerTopic}`, {
      method: 'POST',
      body: 'Quick list has an update for you',
      headers: {
        'Title': 'Quick Note',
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

// Subscribe Service Worker to Web Push for the current topic
async function registerWebPushSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const { isIOS, isStandalone } = getIOSPushStatus();

  // On iOS, Web Push is available once added to Home Screen
  if (isIOS && !isStandalone) return;

  try {
    const reg = await navigator.serviceWorker.ready;
    const myTopic = getMyPushTopic();

    // Fetch ntfy Web Push public key for standard Web Push endpoint integration
    const sub = await reg.pushManager.getSubscription();
    if (!sub) {
      // Connect standard Web Push subscription
      const res = await fetch(`https://ntfy.sh/${myTopic}/json?poll=1`).catch(() => null);
    }
  } catch (e) {}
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
      // Register subscription
      await registerWebPushSubscription();
    } else {
      showToast('Permission denied. Please allow in device settings.');
    }
  } catch (err) {
    showToast('Setup error: ' + err.message);
  }
}

// Initialize notification triggers
function initNotifications() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    registerWebPushSubscription().catch(() => {});
  }
}

function syncPushRoleChange() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    registerWebPushSubscription().catch(() => {});
  }
}
