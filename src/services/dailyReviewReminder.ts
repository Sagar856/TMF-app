import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { toLocalISODate } from '../utils/dates';
import { safeGetItem, safeSetItem } from '../utils/storage';

// Outside the ID range used by nextNotificationId.
const reminderId = 2_100_000_021;
const title = 'Daily transaction review';
const body = "Review or add today's transactions.";
let nativeQueue = Promise.resolve();

export async function syncNativeReviewReminder(enabled: boolean,
  notifications: Pick<typeof LocalNotifications, 'checkPermissions' | 'schedule' | 'cancel'> = LocalNotifications) {
  if (!enabled || (await notifications.checkPermissions()).display !== 'granted') {
    await notifications.cancel({ notifications: [{ id: reminderId }] });
    return;
  }
  await notifications.schedule({ notifications: [{
    id: reminderId, title, body, smallIcon: 'ic_stat_tmf',
    schedule: { on: { hour: 21, minute: 0, second: 0 }, allowWhileIdle: true },
  }] });
}

export function nextReviewTime(now: Date) {
  const next = new Date(now);
  next.setHours(21, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next;
}

export function configureDailyReviewReminder(owner: string | null, enabled: boolean, onError: (reason: unknown) => void) {
  if (Capacitor.getPlatform() !== 'web') {
    // A slow schedule must finish before a subsequent opt-out/sign-out cancels it.
    nativeQueue = nativeQueue.then(() => syncNativeReviewReminder(Boolean(owner && enabled))).catch(onError);
    return;
  }
  if (!owner || !enabled || typeof Notification === 'undefined') return;
  let active = true;
  let timer: ReturnType<typeof setTimeout>;
  const key = `tmf_daily_review_${owner}`;
  const post = async () => {
    const registration = await navigator.serviceWorker?.getRegistration();
    const now = new Date();
    const day = toLocalISODate(now);
    if (!active || now.getHours() !== 21 || Notification.permission !== 'granted'
      || safeGetItem('tmf_cache_owner') !== owner || safeGetItem(key) === day) return;
    const options = { body, tag: `minarth-daily-review-${day}` };
    if (registration) await registration.showNotification(title, options);
    else {
      const notice = new Notification(title, options);
      notice.onclick = () => { window.focus(); notice.close(); };
    }
    if (active) safeSetItem(key, day);
  };
  const check = (expectedDay?: string) => {
    clearTimeout(timer);
    if (!active) return;
    const now = new Date();
    if (now.getHours() === 21 && (now.getMinutes() === 0 || expectedDay === toLocalISODate(now))) {
      const work = navigator.locks ? navigator.locks.request(key, post) : post();
      void work.catch(onError);
    }
    const next = nextReviewTime(now);
    timer = setTimeout(() => check(toLocalISODate(next)), next.getTime() - now.getTime());
  };
  const refresh = () => check();
  check();
  window.addEventListener('focus', refresh);
  return () => { active = false; clearTimeout(timer); window.removeEventListener('focus', refresh); };
}
