package com.trackmoneyflow.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.widget.RemoteViews;
import android.location.Location;
import android.location.LocationManager;
import android.location.Geocoder;
import android.location.Address;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import android.view.View;
import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

public final class InterceptedPaymentStore {
    private static final String PREFS = "tmf_intercepted_payments";
    private static final String CHANNEL = "tmf_payment_review";

    public static synchronized JSONArray read(Context context) throws JSONException {
        return new JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("queue", "[]"));
    }

    public static synchronized JSONObject find(Context context, String id) throws JSONException {
        JSONArray records = read(context);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.getJSONObject(i);
            if (record.getString("id").equals(id)) return record;
        }
        return null;
    }

    public static synchronized JSONArray pending(Context context) throws JSONException {
        JSONArray records = read(context);
        JSONObject saved = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("saved", "{}"));
        java.util.Iterator<String> keys = saved.keys();
        while (keys.hasNext()) records.put(saved.getJSONObject(keys.next()));
        JSONObject reviews = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("categoryReviews", "{}"));
        keys = reviews.keys();
        while (keys.hasNext()) records.put(reviews.getJSONObject(keys.next()));
        return records;
    }

    public static synchronized void acknowledgeSaved(Context context, String id) throws JSONException {
        JSONObject saved = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("saved", "{}"));
        saved.remove(id);
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("saved", saved.toString()).commit()) {
            throw new IllegalStateException("Could not acknowledge saved payment");
        }
    }

    public static synchronized void completeSave(Context context, String id, JSONObject result) throws JSONException {
        JSONObject record = find(context, id);
        if (record == null) return;
        if (!record.optString("owner").equals(result.getString("owner"))) throw new SecurityException("Payment owner changed");
        if (!result.optBoolean("duplicate")) {
            JSONObject transaction = result.getJSONObject("transaction");
            if (!("tx_native_" + id).equals(transaction.getString("id"))) throw new SecurityException("Payment id changed");
            record.put("transaction", transaction);
            if (result.has("categoryReviewText")) record.put("categoryReviewText", result.getString("categoryReviewText"));
            if (result.has("account")) record.put("account", result.getJSONObject("account"));
            if (result.has("localBalance")) record.put("localBalance", result.getDouble("localBalance"));
            if (result.has("cashAccount")) record.put("cashAccount", result.getJSONObject("cashAccount"));
            if (result.has("localCashBalance")) record.put("localCashBalance", result.getDouble("localCashBalance"));
        }
        JSONObject saved = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("saved", "{}"));
        JSONObject categoryReviews = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("categoryReviews", "{}"));
        long revision = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("savedRevision", 0) + 1;
        record.put("action", "saved").put("savedRevision", revision);
        saved.put(id, record);
        if (record.has("categoryReviewText") && record.has("transaction")) {
            String transactionId = record.getJSONObject("transaction").getString("id");
            if (!categoryReviews.has(transactionId)) categoryReviews.put(transactionId, new JSONObject()
                .put("id", transactionId).put("owner", record.getString("owner"))
                .put("title", "Saved transaction: " + record.getJSONObject("transaction").getString("amount")).put("action", "category-review")
                .put("postedAt", System.currentTimeMillis()));
        }
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("saved", saved.toString()).putString("categoryReviews", categoryReviews.toString())
            .putLong("savedRevision", revision).commit()) {
            throw new IllegalStateException("Could not persist saved transaction");
        }
        resolve(context, id);
        if (record.has("categoryReviewText") && record.has("transaction")) {
            categoryReview(context, record.getJSONObject("transaction").getString("id"), record.getString("owner"),
                "Saved transaction needs a category", false);
        }
        record.put("action", "saved");
        NotificationInterceptPlugin.dispatchNotification(record);
    }

    public static synchronized void saveFailed(Context context, String id, String message) throws JSONException {
        JSONObject record = find(context, id);
        if (record == null || !"saving".equals(record.optString("action"))) return;
        record.put("saveError", message == null ? "Could not save payment" : message.substring(0, Math.min(message.length(), 200)));
        JSONArray records = read(context);
        for (int i = 0; i < records.length(); i++) {
            if (id.equals(records.getJSONObject(i).getString("id"))) records.put(i, record);
        }
        save(context, records);
        show(context, record);
    }

    public static synchronized void clear(Context context) throws JSONException {
        JSONArray records = read(context);
        save(context, new JSONArray());
        JSONObject reviews = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("categoryReviews", "{}"));
        java.util.Iterator<String> reviewIds = reviews.keys();
        while (reviewIds.hasNext()) ContextCompat.getSystemService(context, NotificationManager.class).cancel(reviewIds.next(), 3);
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("saved", "{}").putString("categoryReviews", "{}").remove("captureIndex").commit()) {
            throw new IllegalStateException("Could not clear saved payment receipts");
        }
        for (int i = 0; i < records.length(); i++) {
            androidx.work.WorkManager.getInstance(context).cancelUniqueWork("minarth-save-" + records.getJSONObject(i).getString("id"));
            ContextCompat.getSystemService(context, NotificationManager.class).cancel(records.getJSONObject(i).getString("id"), 1);
        }
        AccountSuggestionStore.clear(context);
    }

    public static synchronized boolean categoryReview(Context context, String id, String owner, String title, boolean remove) throws JSONException {
        String currentOwner = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("owner", "");
        if (owner.isEmpty() || !owner.equals(currentOwner)) throw new SecurityException("Category review owner changed");
        JSONObject reviews = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("categoryReviews", "{}"));
        if (remove) reviews.remove(id);
        else if (!reviews.has(id)) reviews.put(id, new JSONObject().put("id", id).put("owner", owner)
            .put("title", title).put("action", "category-review").put("postedAt", System.currentTimeMillis()));
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("categoryReviews", reviews.toString()).commit()) {
            throw new IllegalStateException("Could not retain saved category review");
        }
        NotificationManager manager = ContextCompat.getSystemService(context, NotificationManager.class);
        if (remove) { manager.cancel(id, 3); return true; }
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("notifications", false)
            || (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Payment confirmations", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
        PendingIntent save = open(context, id, "category-review-open");
        manager.notify(id, 3, new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_tmf).setContentTitle(reviews.getJSONObject(id).getString("title"))
            .setContentText("Already saved. Unlock MINARTH to select a category; Save will not add another payment.")
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setOnlyAlertOnce(true).setAutoCancel(false)
            .setContentIntent(save).addAction(0, "Save", save).build());
        return true;
    }

    public static synchronized void openCategoryReview(Context context, String id, boolean opening) throws JSONException {
        JSONObject reviews = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("categoryReviews", "{}"));
        JSONObject review = reviews.optJSONObject(id);
        if (review == null) return;
        String owner = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("owner", "");
        if (!owner.equals(review.getString("owner"))) throw new SecurityException("Category review owner changed");
        review.put("action", opening ? "category-review-open" : "category-review");
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("categoryReviews", reviews.toString()).commit()) {
            throw new IllegalStateException("Could not retain category review action");
        }
        if (opening) NotificationInterceptPlugin.dispatchNotification(review);
    }

    private static void save(Context context, JSONArray records) {
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("queue", records.toString()).commit()) {
            throw new IllegalStateException("Could not persist intercepted payment queue");
        }
    }

    public static synchronized JSONObject capture(Context context, String pkg, String title, String text, long time) throws JSONException {
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("enabled", false)) return null;
        String id = UUID.nameUUIDFromBytes((pkg + "|" + title + "|" + text + "|" + time).getBytes(StandardCharsets.UTF_8)).toString();
        JSONObject resolved = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("resolved", "{}"));
        if (resolved.has(id)) return null;
        JSONArray records = read(context);
        for (int i = 0; i < records.length(); i++) {
            if (id.equals(records.getJSONObject(i).getString("id"))) return null;
        }
        android.content.SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String owner = prefs.getString("owner", "");
        JSONObject previous = new JSONObject(prefs.getString("captureIndex", "{}"));
        java.util.Map<String, Long> index = new java.util.HashMap<>();
        java.util.Iterator<String> keys = previous.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            index.put(key, previous.getLong(key));
        }
        PaymentNotificationDetails details = new PaymentNotificationDetails(title, text, time, pkg);
        if (details.money.isEmpty()) return null; // e.g. a truncated alert containing only the balance
        String channel = TransactionEligibility.pairingChannel(pkg, title + " " + text);
        boolean duplicate = PaymentCaptureIndex.observe(index, owner, id, channel, time, details);
        android.content.SharedPreferences.Editor capture = prefs.edit().putString("captureIndex", new JSONObject(index).toString());
        if (duplicate) {
            if (!capture.commit()) throw new IllegalStateException("Could not retain duplicate capture receipt");
            return null;
        }
        JSONObject record = new JSONObject().put("id", id).put("packageName", pkg)
            .put("title", title).put("text", text).put("postedAt", time).put("action", "review")
            .put("owner", owner);
        record.put("classification", classify(context, title + " " + text));
        Location location = captureLocation(context, time);
        if (location != null) record.put("location", new JSONObject()
            .put("lat", location.getLatitude()).put("lng", location.getLongitude()).put("capturedAt", location.getTime()));
        records.put(record);
        if (!capture.putString("queue", records.toString()).commit()) throw new IllegalStateException("Could not persist payment capture");
        show(context, record);
        try {
            AccountSuggestionStore.capture(context, record.getString("owner"),
                new JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("knownAccounts", "[]")),
                new JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("ignoredAccounts", "[]")),
                title + " " + text, context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("notifications", false));
        } catch (JSONException | IllegalStateException | SecurityException error) {
            Log.e("TMFInterceptor", "Could not capture account suggestion", error);
        }
        if (location != null) resolveLocationName(context, id, location);
        return record;
    }

    private static Location captureLocation(Context context, long postedAt) {
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("locationTracking", false)
            || Math.abs(System.currentTimeMillis() - postedAt) > 120000L) return null;
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED
            && ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null;
        try {
            LocationManager manager = ContextCompat.getSystemService(context, LocationManager.class);
            Location best = null;
            for (String provider : manager.getProviders(true)) {
                Location candidate = manager.getLastKnownLocation(provider);
                if (candidate != null && Math.abs(candidate.getTime() - postedAt) <= 120000L
                    && (best == null || candidate.getTime() > best.getTime())) best = candidate;
            }

            return best;
        } catch (SecurityException error) {
            Log.w("TMFInterceptor", "Capture-time location is unavailable; background location is not requested", error);
            return null;
        }
    }

    private static String normalizeCategoryText(String text) {
        return text.toLowerCase(java.util.Locale.ROOT).replaceAll("[^a-z0-9\\s]", " ").replaceAll("\\s+", " ").trim();
    }

    private static JSONObject classify(Context context, String text) throws JSONException {
        JSONArray rules;
        try (java.io.InputStream input = context.getResources().openRawResource(R.raw.payment_category_rules)) {
            java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            rules = new JSONArray(output.toString("UTF-8"));
        } catch (java.io.IOException error) {
            throw new IllegalStateException("Could not read payment category rules", error);
        }
        String normalized = " " + normalizeCategoryText(text) + " ";
        for (int pass = 0; pass < 2; pass++) {
            for (int i = 0; i < rules.length(); i++) {
                JSONObject rule = rules.getJSONObject(i);
                JSONArray keywords = rule.getJSONArray("keywords");
                for (int k = 0; k < keywords.length(); k++) {
                    String keyword = keywords.getString(k);
                    boolean matches = pass == 0 ? normalized.contains(" " + normalizeCategoryText(keyword) + " ")
                        : keyword.length() >= 4 && normalized.contains(keyword.toLowerCase(java.util.Locale.ROOT));
                    if (matches) return new JSONObject().put("category", rule.getString("category"))
                        .put("subcategory", rule.getString("subcategory")).put("categoryType", rule.getString("categoryType"));
                }
            }
        }
        boolean credit = java.util.regex.Pattern.compile("\\b(?:credited|received|deposited|refunded)\\b",
            java.util.regex.Pattern.CASE_INSENSITIVE).matcher(text).find();
        return new JSONObject().put("category", credit ? "Salary" : "Food & Dining")
            .put("subcategory", credit ? "Primary Job" : "General").put("categoryType", credit ? "Income" : "Expense");
    }

    private static void resolveLocationName(Context context, String id, Location location) {
        new Thread(() -> {
            try {
                String name = readableLocationName(context, location.getLatitude(), location.getLongitude());
                if (name == null || name.trim().isEmpty()) {
                    Log.w("TMFInterceptor", "Capture-time address has no place name; coordinates retained for retry");
                    return;
                }
                synchronized (InterceptedPaymentStore.class) {
                    JSONArray records = read(context);
                    for (int i = 0; i < records.length(); i++) {
                        JSONObject record = records.getJSONObject(i);
                        if (!id.equals(record.getString("id"))) continue;
                        record.getJSONObject("location").put("name", name);
                        save(context, records);
                        NotificationInterceptPlugin.dispatchNotification(record);
                        break;
                    }
                }
            } catch (java.io.IOException | JSONException | IllegalStateException | IllegalArgumentException error) {
                Log.w("TMFInterceptor", "Could not resolve capture-time location", error);
            }
        }, "minarth-payment-geocoder").start();
    }

    public static String readableLocationName(Context context, double lat, double lng) throws java.io.IOException {
        java.util.List<Address> addresses = new Geocoder(context, java.util.Locale.getDefault()).getFromLocation(lat, lng, 1);
        if (addresses == null || addresses.isEmpty()) return null;
        Address address = addresses.get(0);
        String local = address.getSubLocality();
        String city = address.getLocality();
        return local != null && city != null && !local.equalsIgnoreCase(city) ? local + ", " + city
            : city != null ? city : address.getAdminArea();
    }

    public static synchronized void captureLocation(Context context, String id, double lat, double lng,
        String name, long capturedAt) throws JSONException {
        JSONArray records = read(context);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.getJSONObject(i);
            if (!id.equals(record.getString("id")) || record.has("location")) continue;
            if (Math.abs(capturedAt - record.getLong("postedAt")) > 120000L
                || Math.abs(System.currentTimeMillis() - capturedAt) > 120000L) {
                throw new IllegalStateException("Cannot attach today's location to a historical payment");
            }
            record.put("location", new JSONObject().put("lat", lat).put("lng", lng)
                .put("name", name).put("capturedAt", capturedAt));
            save(context, records);
            return;
        }
    }

    public static synchronized void category(Context context, String id, String category) throws JSONException {
        JSONArray records = read(context);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.getJSONObject(i);
            if (!id.equals(record.getString("id"))) continue;
            if ("ignore".equals(record.optString("action"))
                || ("saving".equals(record.optString("action")) && !record.has("saveError"))) return;
            String input = category.trim();
            record.put("categoryOverride", input.substring(0, Math.min(input.length(), 100)));
            save(context, records);
            show(context, record);
            NotificationInterceptPlugin.dispatchNotification(record);
            return;
        }
    }

    public static synchronized void description(Context context, String id, String description) throws JSONException {
        JSONArray records = read(context);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.getJSONObject(i);
            if (!id.equals(record.getString("id"))) continue;
            if ("ignore".equals(record.optString("action"))
                || ("saving".equals(record.optString("action")) && !record.has("saveError"))) return;
            String input = description.trim();
            input = input.substring(0, Math.min(input.length(), 200));
            record.put("description", input);
            save(context, records);
            show(context, record);
            NotificationInterceptPlugin.dispatchNotification(record);
            return;
        }
    }

    public static synchronized boolean action(Context context, String id, String action) throws JSONException {
        JSONArray records = read(context);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.getJSONObject(i);
            if (id.equals(record.getString("id"))) {
                if ("saving".equals(record.optString("action")) && !record.has("saveError") && !"saving".equals(action)) return false;
                record.put("action", action);
                record.remove("saveError");
                save(context, records);
                if ("saving".equals(action)) show(context, record);
                NotificationInterceptPlugin.dispatchNotification(record);
                return true;
            }
        }
        return false;
    }

    public static synchronized void resolve(Context context, String id) throws JSONException {
        JSONArray records = read(context);
        JSONArray remaining = new JSONArray();
        JSONObject resolved = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("resolved", "{}"));
        java.util.Iterator<String> keys = resolved.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (System.currentTimeMillis() - resolved.getLong(key) > 30L * 86400000L) keys.remove();
        }
        resolved.put(id, System.currentTimeMillis());
        for (int i = 0; i < records.length(); i++) {
            if (!id.equals(records.getJSONObject(i).getString("id"))) remaining.put(records.getJSONObject(i));
        }
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("queue", remaining.toString()).putString("resolved", resolved.toString()).commit()) {
            throw new IllegalStateException("Could not persist payment resolution");
        }
        ContextCompat.getSystemService(context, NotificationManager.class).cancel(id, 1);
    }

    public static synchronized void configure(Context context, boolean enabled, boolean notifications, boolean locationTracking, String owner, boolean emailNotifications, JSONArray knownAccounts, JSONArray ignoredAccounts) throws JSONException {
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("enabled", enabled).putBoolean("notifications", notifications).putBoolean("locationTracking", locationTracking)
            .putString("owner", owner).putBoolean("emailNotifications", emailNotifications)
            .putString("knownAccounts", knownAccounts.toString()).putString("ignoredAccounts", ignoredAccounts.toString()).commit()) {
            throw new IllegalStateException("Could not persist interceptor settings");
        }

        JSONArray records = read(context);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.getJSONObject(i);
            if (record.optString("owner").isEmpty() && enabled && !owner.isEmpty()) record.put("owner", owner);
            boolean ownsRecord = record.optString("owner").equals(owner);
            if (enabled && notifications && ownsRecord && !"ignore".equals(record.getString("action"))) show(context, record);
            else ContextCompat.getSystemService(context, NotificationManager.class).cancel(record.getString("id"), 1);
            if (enabled && ownsRecord && "saving".equals(record.optString("action"))) PaymentSaveWorker.enqueue(context, record.getString("id"));
        }
        save(context, records);
        JSONObject reviews = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("categoryReviews", "{}"));
        java.util.Iterator<String> reviewIds = reviews.keys();
        while (reviewIds.hasNext()) {
            String reviewId = reviewIds.next();
            JSONObject review = reviews.getJSONObject(reviewId);
            if (enabled && notifications && owner.equals(review.getString("owner"))) {
                categoryReview(context, reviewId, owner, review.getString("title"), false);
            } else ContextCompat.getSystemService(context, NotificationManager.class).cancel(reviewId, 3);
        }
        AccountSuggestionStore.configure(context, owner, knownAccounts, ignoredAccounts, enabled && notifications);
    }

    public static boolean emailNotificationsEnabled(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("emailNotifications", false);
    }

    public static void showStatementAlert(Context context, String key) {
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("enabled", false)
            || !context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("notifications", false)) return;
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = ContextCompat.getSystemService(context, NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Payment confirmations", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (launch == null) throw new IllegalStateException("No app launch activity");
        PendingIntent open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_tmf).setContentTitle("New statement available")
            .setContentText("Review the statement in your banking email.")
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setOnlyAlertOnce(true)
            .setAutoCancel(true).setContentIntent(open).build();
        manager.notify("statement:" + key, 2, notification);
    }

    private static PendingIntent open(Context context, String id, String action) {
        Intent intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (intent == null) throw new IllegalStateException("No app launch activity");
        intent.setAction("tmf.payment." + id + "." + action);
        intent.putExtra("tmfPaymentId", id).putExtra("tmfPaymentAction", action);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void show(Context context, JSONObject record) throws JSONException {
        if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("notifications", false)) return;
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            Log.w("TMFInterceptor", "Payment captured; notification display permission is missing");
            return;
        }
        NotificationManager manager = ContextCompat.getSystemService(context, NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Payment confirmations", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
        String id = record.getString("id");
        boolean saving = "saving".equals(record.optString("action"));
        boolean failed = record.has("saveError");
        boolean actionable = !saving || failed;
        Intent add = new Intent(context, PaymentActionReceiver.class).setAction("tmf.add." + id).putExtra("tmfPaymentId", id);
        PendingIntent addIntent = PendingIntent.getBroadcast(context, 0, add, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent ignore = new Intent(context, PaymentActionReceiver.class).setAction("tmf.ignore." + id).putExtra("tmfPaymentId", id);
        PendingIntent ignoreIntent = PendingIntent.getBroadcast(context, 0, ignore, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PaymentNotificationDetails summary = new PaymentNotificationDetails(record.getString("title"), record.getString("text"), record.getLong("postedAt"), record.getString("packageName"));
        String description = record.optString("description", "");
        RemoteViews card = new RemoteViews(context.getPackageName(), R.layout.payment_notification);
        card.setTextViewText(R.id.payment_amount, summary.amount);
        JSONObject classification = record.optJSONObject("classification");
        if (classification == null) classification = classify(context, record.getString("title") + " " + record.getString("text"));
        String override = record.optString("categoryOverride", "");
        String category = override.isEmpty() ? classification.getString("categoryType") + " · " + classification.getString("category")
            : override + " (matched on Add)";
        card.setTextViewText(R.id.payment_details, summary.details + "\nDetected  " + category);
        card.setTextViewText(R.id.payment_description, failed ? "Not saved: " + record.getString("saveError")
            : saving ? "Saving transaction and syncing account balance..." : description.isEmpty() ? "Use Category and Description below." : description);
        card.setTextViewText(R.id.payment_ignore, "Ignore");
        card.setTextColor(R.id.payment_ignore, Color.rgb(102, 45, 177));
        card.setViewVisibility(R.id.payment_ignore, actionable ? View.VISIBLE : View.GONE);
        if (actionable) card.setOnClickPendingIntent(R.id.payment_ignore, ignoreIntent);
        Intent categoryReply = new Intent(context, PaymentActionReceiver.class)
            .setAction("tmf.category." + id).putExtra("tmfPaymentId", id);
        PendingIntent categoryReplyIntent = PendingIntent.getBroadcast(context, 0, categoryReply,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        NotificationCompat.Action categoryAction = new NotificationCompat.Action.Builder(0, "Category", categoryReplyIntent)
            .addRemoteInput(new RemoteInput.Builder("tmfCategory").setLabel("Category name").build())
            .setAllowGeneratedReplies(false).setShowsUserInterface(false).build();
        Intent descriptionReply = new Intent(context, PaymentActionReceiver.class)
            .setAction("tmf.description." + id).putExtra("tmfPaymentId", id);
        PendingIntent descriptionReplyIntent = PendingIntent.getBroadcast(context, 0, descriptionReply,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        NotificationCompat.Action descriptionAction = new NotificationCompat.Action.Builder(0, "Description", descriptionReplyIntent)
            .addRemoteInput(new RemoteInput.Builder("tmfDescription").setLabel("Transaction description").build())
            .setAllowGeneratedReplies(false).setShowsUserInterface(false).build();
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_tmf).setContentTitle(failed ? "Payment save needs attention" : saving ? "Saving payment" : "New transaction detected")
            .setLargeIcon(BitmapFactory.decodeResource(context.getResources(), R.drawable.ic_minarth_purple))
            .setColor(Color.rgb(126, 58, 210)).setContentText(summary.amount + " · " + category)
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle()).setCustomBigContentView(card)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setOnlyAlertOnce(true).setAutoCancel(false)
            .setContentIntent(open(context, id, "open"));
        if (actionable) {
            builder.addAction(new NotificationCompat.Action.Builder(0, "Add", addIntent).setShowsUserInterface(false).build())
                .addAction(categoryAction)
                .addAction(descriptionAction);
        }
        manager.notify(id, 1, builder.build());
    }
}
