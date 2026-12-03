package com.trackmoneyflow.app;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/** Bounded, owner-scoped delivery receipts; never persist message bodies here. */
final class PaymentCaptureIndex {
    private static final long PAIR_MS = 60_000L;
    private static final long RETAIN_MS = 30L * 86400000L;
    private static final int CAP = 1500;

    static boolean observe(Map<String, Long> index, String owner, String delivery, String channel,
                           long postedAt, PaymentNotificationDetails details) {
        prune(index, postedAt);
        String scope = hash(owner + "|" + details.direction + "|" + details.money + "|");
        String exact = "id:" + hash(owner + "|" + delivery);
        if (index.containsKey(exact)) return true;
        index.put(exact, postedAt);
        if (details.money.isEmpty() || details.direction.isEmpty()) return false;
        String ref = details.reference.isEmpty() ? "" : hash(scope + details.reference);
        String strong = "ref:" + ref;
        boolean duplicate = !ref.isEmpty() && index.containsKey(strong);
        if (!ref.isEmpty()) index.put(strong, postedAt);
        if (channel.isEmpty()) return duplicate;

        String party = details.merchant.trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
        String weak = party.isEmpty() ? "" : hash(scope + party);
        String account = details.accountSuffix.isEmpty() ? "" : hash(owner + "|" + details.accountSuffix);
        String opposite = "bank".equals(channel) ? "app" : "bank";
        String candidate = null;
        for (String key : new ArrayList<>(index.keySet())) {
            if (!key.startsWith(opposite + "|")) continue;
            String[] parts = key.split("\\|", -1);
            if (parts.length != 5) continue;
            if (duplicate) {
                if (ref.equals(parts[2])) index.remove(key);
                continue;
            }
            if (weak.isEmpty() || !weak.equals(parts[1]) || Math.abs(postedAt - index.get(key)) > PAIR_MS
                || (!ref.isEmpty() && !parts[2].isEmpty() && !ref.equals(parts[2]))
                || (!account.isEmpty() && !parts[3].isEmpty() && !account.equals(parts[3]))) continue;
            if (candidate != null) { candidate = null; break; } // ambiguous: keep the new capture
            candidate = key;
        }
        if (candidate != null) {
            index.remove(candidate); // one SMS may account for at most one app delivery, and vice versa
            return true;
        }
        if (!duplicate && !weak.isEmpty()) index.put(channel + "|" + weak + "|" + ref + "|" + account + "|" + delivery, postedAt);
        return duplicate;
    }

    private static String hash(String input) {
        return UUID.nameUUIDFromBytes(input.getBytes(StandardCharsets.UTF_8)).toString();
    }

    private static void prune(Map<String, Long> index, long now) {
        java.util.Iterator<Map.Entry<String, Long>> keys = index.entrySet().iterator();
        while (keys.hasNext()) {
            Map.Entry<String, Long> entry = keys.next();
            boolean weak = entry.getKey().contains("|");
            if (now - entry.getValue() > (weak ? PAIR_MS : RETAIN_MS)) keys.remove();
        }
        if (index.size() <= CAP - 3) return;
        List<String> oldest = new ArrayList<>(index.keySet());
        Collections.sort(oldest, new Comparator<String>() {
            public int compare(String a, String b) { return Long.compare(index.get(a), index.get(b)); }
        });
        for (int i = 0; i < oldest.size() - (CAP - 3); i++) index.remove(oldest.get(i));
    }
}
