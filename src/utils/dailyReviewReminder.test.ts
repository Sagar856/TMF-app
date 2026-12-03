import assert from 'node:assert/strict';
import test from 'node:test';
import { nextReviewTime, syncNativeReviewReminder } from '../services/dailyReviewReminder';
import type { LocalNotifications } from '@capacitor/local-notifications';

test('daily review uses the next local 9 PM across a calendar boundary', () => {
  for (const [hour, expected] of [[20, new Date(2026, 11, 31, 21)], [21, new Date(2027, 0, 1, 21)]] as const) {
    assert.equal(+nextReviewTime(new Date(2026, 11, 31, hour, 59)), +expected);
  }
});

test('native review repeats on wall-clock time and cancels that same reminder on opt-out or permission loss', async () => {
  const alarms = new Map<number, unknown>();
  let granted = true;
  const native: Pick<typeof LocalNotifications, 'checkPermissions' | 'schedule' | 'cancel'> = {
    checkPermissions: async () => ({ display: granted ? 'granted' : 'denied' }),
    schedule: async ({ notifications }) => {
      for (const n of notifications) alarms.set(n.id, n.schedule);
      return { notifications };
    },
    cancel: async ({ notifications }) => { notifications.forEach(n => alarms.delete(n.id)); },
  };
  await syncNativeReviewReminder(true, native);
  await syncNativeReviewReminder(true, native);
  assert.deepEqual([...alarms.values()], [{ on: { hour: 21, minute: 0, second: 0 }, allowWhileIdle: true }]);
  await syncNativeReviewReminder(false, native);
  assert.equal(alarms.size, 0);
  await syncNativeReviewReminder(true, native);
  granted = false;
  await syncNativeReviewReminder(true, native);
  assert.equal(alarms.size, 0);
});
