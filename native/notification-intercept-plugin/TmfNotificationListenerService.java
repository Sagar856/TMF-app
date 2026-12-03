package com.trackmoneyflow.app;

import android.app.Notification;
import android.os.Bundle;
import android.os.Build;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;

/**
 * Android NotificationListenerService: once the user grants "Notification
 * Access" (see NotificationInterceptPlugin.requestPermission), the OS calls
 * onNotificationPosted() in real time for every notification posted by any
 * app on the device — including bank/UPI transaction alerts from apps like
 * Google Pay, PhonePe, Paytm, or the phone's default SMS app.
 */
public class TmfNotificationListenerService extends NotificationListenerService {

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        try {
            StatusBarNotification[] notifications = getActiveNotifications();
            if (notifications != null) {
                for (StatusBarNotification notification : notifications) onNotificationPosted(notification);
            }
        } catch (SecurityException error) {
            Log.e("TMFInterceptor", "Could not read active payment notifications", error);
        }
    }

    @Override
    public void onListenerDisconnected() {
        super.onListenerDisconnected();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            requestRebind(new android.content.ComponentName(this, TmfNotificationListenerService.class));
        } else {
            Log.w("TMFInterceptor", "Listener disconnected; automatic rebind requires Android 7 or later");
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;

        // Ignore our own app's notifications (e.g. the "Add this transaction?"
        // prompt we post ourselves) to avoid feedback loops.
        String packageName = sbn.getPackageName();
        if (packageName != null && packageName.equals(getPackageName())) return;

        Notification notification = sbn.getNotification();
        if (notification == null) return;
        if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;

        Bundle extras = notification.extras;
        if (extras == null) return;

        CharSequence titleChars = extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence textChars = extras.getCharSequence(Notification.EXTRA_TEXT);
        CharSequence bigTextChars = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);

        String title = titleChars == null ? "" : titleChars.toString();
        String text = bigTextChars != null && bigTextChars.length() > 0 ? bigTextChars.toString() : (textChars == null ? "" : textChars.toString());
        long postedAt = sbn.getPostTime();
        // A MessagingStyle transcript can contain yesterday's payments or OTPs.
        // Inspect only the latest SMS, with its own sender and delivery time.
        if (TransactionEligibility.isSms(packageName)) {
            androidx.core.app.NotificationCompat.MessagingStyle style =
                androidx.core.app.NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification);
            if (style != null && !style.getMessages().isEmpty()) {
                androidx.core.app.NotificationCompat.MessagingStyle.Message latest = style.getMessages().get(style.getMessages().size() - 1);
                if (latest.getText() == null) return;
                text = latest.getText().toString();
                if (latest.getPerson() != null && latest.getPerson().getName() != null) title = latest.getPerson().getName().toString();
                if (latest.getTimestamp() > 0) postedAt = latest.getTimestamp();
            }
        }

        if (title.isEmpty() && text.isEmpty()) return;

        if ("com.google.android.gm".equals(packageName) && !InterceptedPaymentStore.emailNotificationsEnabled(this)) return;
        if (TransactionEligibility.isStatement(packageName, title, text)) {
            try {
                InterceptedPaymentStore.showStatementAlert(this, sbn.getKey());
            } catch (IllegalStateException | SecurityException error) {
                Log.e("TMFInterceptor", "Could not show statement alert", error);
            }
            return;
        }
        if (!TransactionEligibility.accepts(packageName, title, text)) return;
        try {
            org.json.JSONObject record = InterceptedPaymentStore.capture(this, packageName, title, text, postedAt);
            if (record != null) NotificationInterceptPlugin.dispatchNotification(record);
        } catch (org.json.JSONException | IllegalStateException | SecurityException error) {
            Log.e("TMFInterceptor", "Could not capture payment notification", error);
        }
    }
}
