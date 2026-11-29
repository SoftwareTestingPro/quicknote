// Native W3C Web Push Notification Module (iOS 16.4+ & Android PWA)
// Zero 3rd party apps, zero accounts.
// Subscribes via standard Apple/Google Push Services (push.apple.com / fcm.googleapis.com)
// and synchronizes subscription endpoint to Firebase RTDB (/rooms/{roomId}/push_tokens/{role}).

// Convert URL-safe base64 string to Uint8Array for applicationServerKey
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Check if device is iOS and running inside standalone PWA mode
function getIOSPushStatus() {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const isStandalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  return { isIOS, isStandalone };
}

// Subscribe current device to standard W3C Web Push and register to Firebase
async function subscribeDeviceToPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    console.warn('Push messaging is not supported in this browser.');
    return null;
  }

  // On iOS, Web Push is ONLY supported when installed to Home Screen (iOS 16.4+)
  const { isIOS, isStandalone } = getIOSPushStatus();
  if (isIOS && !isStandalone) {
    showToast('On iPhone, tap Share ⬆️ and "Add to Home Screen" to enable alerts');
    return null;
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    const vapidKey = (window.APP_CONFIG && window.APP_CONFIG.vapidPublicKey) || 'BHwTbrXXumIarIOftkyfx49NT0vsLDSbgx5npcHN4YLaQI01htGN42SYZOjkrPD-Rgrk7h9NZC1Qo1dhd0uiQ3Y';

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      const convertedVapidKey = urlBase64ToUint8Array(vapidKey);
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedVapidKey
      });
    }

    if (subscription) {
      await savePushSubscriptionToFirebase(subscription);
      return subscription;
    }
  } catch (err) {
    console.warn('Web Push subscription failed:', err);
  }
  return null;
}

// Save subscription to Firebase under current room and role
async function savePushSubscriptionToFirebase(subscription) {
  if (!state.roomId || !state.role) return;
  if (!window.firebase || !firebase.apps.length) return;

  try {
    const db = firebase.database();
    const rawSub = subscription.toJSON();
    const subRecord = {
      endpoint: rawSub.endpoint,
      keys: {
        p256dh: rawSub.keys.p256dh,
        auth: rawSub.keys.auth
      },
      updatedAt: Date.now()
    };

    await db.ref(`rooms/${state.roomId}/push_tokens/${state.role}`).set(subRecord);
    console.log(`Push subscription registered for [${state.role}] in room [${state.roomId}]`);
  } catch (err) {
    console.warn('Failed to save push subscription to Firebase:', err);
  }
}

// Remove subscription from Firebase (e.g. when leaving room or deleting room)
async function removePushSubscriptionFromFirebase() {
  if (!state.roomId || !state.role) return;
  if (!window.firebase || !firebase.apps.length) return;

  try {
    const db = firebase.database();
    await db.ref(`rooms/${state.roomId}/push_tokens/${state.role}`).remove();
  } catch (err) {}
}

// One-Click User Setup for OS-level background alerts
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
      const sub = await subscribeDeviceToPush();
      if (sub) {
        showToast('Closed-app alerts active!');
      } else {
        showToast('Alerts enabled on device');
      }
    } else {
      showToast('Permission denied. Please allow notifications in device settings.');
    }
  } catch (err) {
    showToast('Failed to enable: ' + err.message);
  }
}

// Initialize notification listeners on startup
async function initNotifications() {
  if (!('Notification' in window)) return;

  if (Notification.permission === 'granted' && state.roomId) {
    subscribeDeviceToPush().catch(() => {});
  }
}

// Synchronize push role change when room or role updates
function syncPushRoleChange() {
  if (state.roomId && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    subscribeDeviceToPush().catch(() => {});
  }
}

// Send push notification trigger (Cloud Function handles this on message create,
// but client can also directly trigger push for instant delivery fallback)
async function sendPushNotification() {
  // Handled automatically server-side by Firebase Cloud Function (functions/index.js)
  // on message creation, delivering directly to Apple Push / FCM endpoints.
}
