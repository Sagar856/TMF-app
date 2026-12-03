package com.trackmoneyflow.app;

import java.util.Arrays;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class TransactionEligibility {
    private static final String[] PAYMENTS = {
        "com.google.android.apps.nbu.paisa.user", "com.phonepe.app", "net.one97.paytm",
        "in.amazon.mShop.android.shopping", "money.super.payments", "com.naviapp",
        "com.dreamplug.androidapp", "in.org.npci.upiapp", "com.epifi.fi.money",
        "money.jupiter", "com.sliceit", "com.navi.app", "com.mobikwik",
        "com.csam.icici.bank.imobile", "com.snapwork.hdfc", "com.sbi.lotusintouch",
        "com.sbi.yonobusiness", "com.axis.mobile", "com.msf.kof", "com.pnb.mobile",
        "com.bankofbaroda.mconnect", "com.canarabank.mob", "com.idfcfirstbank.mobile",
        "com.indusind.mobile", "com.fedmobile"
    };
    private static final String[] SMS = {
        "com.android.mms", "com.google.android.apps.messaging", "com.samsung.android.messaging",
        "com.oneplus.mms", "com.miui.smsextra", "com.oppo.mms", "com.vivo.mms", "com.truecaller"
    };
    private static final String[] MAIL = { "com.google.android.gm" };
    private static final Pattern BANK = pattern("\\b(?:[a-z]{2}-)?(?:hdfc(?:bk|bank)?|icici(?:b|bank)?|sbi(?:inb|bnk|bank)?|axis(?:bk|bank)?|kotak(?:b|bank)?|pnb(?:sms|bnk|bank)?|punbnk|punjab national bank|bob(?:txn|sms|bank)?|can(?:bnk|bank)|idbi(?:bk|bank)?|idfc(?:fb|bank)?|indus(?:b|ind|bank)|fed(?:bnk|bank)|union(?:b|bank)|yes(?:bnk|bank)|aubank|rbl(?:bnk|bank))\\b");
    private static final Pattern REJECT = pattern("\\b(?:otp|one.time.(?:password|passcode)|verification.code|offer|offers|promo(?:tional)?|discount|coupon|cashback.up.to|earn.cashback|get.cashback|win|reward.points|pre.approved|apply.now|eligible|reminder|due.date|payment.due|collect.request|payment.request|request(?:ed)?.(?:money|payment)|requested\\s+(?:you|₹|rs|inr)|request\\s+(?:for|from|of)|mandate.(?:created|registered)|scheduled|will.be.(?:debited|credited)|to.be.(?:debited|credited)|not\\s+(?:been\\s+)?(?:debited|credited|paid|sent|received|successful|completed)|failed|declined|unsuccessful|cancelled|canceled|pending|processing)\\b");
    private static final Pattern AMAZON_PAYMENT = pattern("\\b(?:upi|amazon\\s*pay)\\b");
    private static final Pattern RETAIL = pattern("\\b(?:order|parcel|package|shipment|delivery|shipped|delivered)\\b");
    private static final Pattern INCOMPLETE = pattern("\\b(?:awaiting|initiated|unsent|denied|timed out|did not go through|could(?:n.t| not) (?:be )?(?:send|sent|pay|complete)|not (?:yet )?(?:processed|completed)|request (?:sent|received)|money request|requested (?:rs\\.?|inr|₹))\\b");
    private static final Pattern SUCCESS_TO = pattern("\\b(?:upi )?(?:payment|transfer) of (?:rs\\.?|inr\\.?|₹)\\s*[\\d,.]+ to [^\\n.!?]{2,60}? (?:was |is |has been )?(?:successful|completed)\\b");
    private static final Pattern COMPLETED = pattern("\\b(?:debited|credited|paid|sent|received|spent|withdrawn|transferred|deducted|deposited|refunded|reversed)\\b|\\b(?:payment|transaction|refund|reversal)\\s+(?:of\\s+(?:rs\\.?|inr\\.?|₹)\\s*[\\d,.]+\\s+)?(?:successful|completed|processed)\\b|\\bcredit\\s+card\\b.{0,80}\\b(?:has been|was) used for a transaction\\b");
    private static final Pattern AMOUNT = pattern("(?:rs\\.?|inr\\.?|₹|\\$|usd|€|eur|£|gbp)\\s*([\\d,]+(?:\\.\\d{1,2})?)|([\\d,]+(?:\\.\\d{1,2})?)\\s*(?:rs\\.?|inr|usd|eur|gbp)");
    private static final Pattern STATEMENT = pattern("\\b(?:statement|payment due|amount due)\\b");

    private static Pattern pattern(String value) {
        return Pattern.compile(value, Pattern.CASE_INSENSITIVE);
    }

    public static boolean isStatement(String packageName, String title, String text) {
        return Arrays.asList(MAIL).contains(packageName) && BANK.matcher(title).find()
            && STATEMENT.matcher(title + " " + text).find();
    }

    public static boolean accepts(String packageName, String title, String text) {
        if (!Arrays.asList(PAYMENTS).contains(packageName)
            && !((isSms(packageName) || Arrays.asList(MAIL).contains(packageName)) && BANK.matcher(title).find())) return false;
        String combined = title + " " + text;
        if ("in.amazon.mShop.android.shopping".equals(packageName) &&
            (!AMAZON_PAYMENT.matcher(combined).find() || RETAIL.matcher(combined).find())) return false;
        Matcher amount = AMOUNT.matcher(combined);
        if (!amount.find() || REJECT.matcher(combined).find() || INCOMPLETE.matcher(combined).find()
            || !(COMPLETED.matcher(combined).find() || SUCCESS_TO.matcher(combined).find())) return false;
        String value = amount.group(1) != null ? amount.group(1) : amount.group(2);
        value = value.replace(",", "");
        if (value.isEmpty()) return false;
        double numeric = Double.parseDouble(value);
        if (Double.isInfinite(numeric) || numeric <= 0) return false;
        return true;
    }

    static boolean isSms(String pkg) {
        return Arrays.asList(SMS).contains(pkg);
    }

    static String pairingChannel(String pkg, String text) {
        if (isSms(pkg) || Arrays.asList(MAIL).contains(pkg)) return pattern("\\bupi\\b").matcher(text).find() ? "bank" : "";
        return isUpiApp(pkg) ? "app" : "";
    }

    static boolean isUpiApp(String pkg) {
        return Arrays.asList("com.google.android.apps.nbu.paisa.user", "com.phonepe.app", "net.one97.paytm",
            "in.amazon.mShop.android.shopping", "money.super.payments", "in.org.npci.upiapp",
            "com.dreamplug.androidapp", "com.naviapp", "com.mobikwik").contains(pkg);
    }
}
