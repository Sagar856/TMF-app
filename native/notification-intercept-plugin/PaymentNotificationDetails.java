package com.trackmoneyflow.app;

import java.math.BigDecimal;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Summary for the Android card and capture matcher. Retain the original for JS. */
public final class PaymentNotificationDetails {
    public final String amount, details;
    final String money, direction, accountSuffix, merchant, reference;
    private static Pattern re(String value) { return Pattern.compile(value, Pattern.CASE_INSENSITIVE); }
    private static final String CURRENCY = "(?:INR\\.?|Rs\\.?|₹|USD|EUR|GBP|\\$|€|£)";
    private static final Pattern MONEY = re("(" + CURRENCY + ")\\s*([\\d][\\d,]*(?:\\.\\d{1,2})?)|([\\d][\\d,]*(?:\\.\\d{1,2})?)\\s*(" + CURRENCY + ")");
    private static final Pattern BALANCE = re("\\b(?:bal(?:ance)?|limit)\\s*[:=]?\\s*$");
    private static final Pattern VERB = re("\\b(?:paid|sent|transferred|debited|credited|received|spent|withdrawn|deducted|deposited|refund(?:ed)?|revers(?:al|ed)|payment)\\b");
    private static final Pattern CREDIT = re("\\b(?:credited|received|deposited)\\b");
    private static final Pattern CREDIT_OVERRIDE = re("\\b(?:refund(?:ed)?|revers(?:ed|al)|cashback|(?:paid|sent) you)\\b");
    private static final Pattern DEBIT = re("\\b(?:paid|sent|debited|transferred|spent|withdrawn|deducted|payment successful)\\b");
    private static final Pattern ROUTE = re("\\bUPI[/-](?:P2[AP][/-])?\\d{8,22}[/-]([^.;\\n]+)");
    private static final Pattern SENDER = re("(?:^|\\n)([^.;\\n]{2,60}?)\\s+(?:sent|paid) you\\s+" + CURRENCY);
    private static final Pattern PARTY = re("\\b(?:to|from|at)\\s+([^\\n,;.!?]+?)(?=\\s+(?:to|from|at|was|is|successfully|thru|through|via|upi|ref|txn|utr|on|using|vpa)\\b|[\\n,;.!?]|$)");
    private static final Pattern NOT_PARTY = re("^(?:a/c|ac|account|acct|your|you|vpa|the|bank|block upi)\\b|[\\d]{7,}|^[X*]+\\d+$");
    private static final Pattern[] REFS = {
        re("\\b(?:upi\\s*(?:ref(?:erence)?(?:\\s*(?:no|number|id))?|(?:txn|transaction)\\s*id)|ref(?:erence)?\\s*(?:no|number|id)|rrn|utr)[\\s:=#.-]*([a-z0-9]{8,22})\\b"),
        re("\\bupi[/:\\-](?:p2[ap][/:\\-])?([0-9]{8,22})\\b"),
        re("\\b(?:ref|txn\\s*id|transaction\\s*id)[\\s:=#.-]+([a-z0-9]{8,22})\\b")
    };

    public PaymentNotificationDetails(String title, String text, long postedAt, String packageName) {
        String combined = title + "\n" + text;
        Matcher amounts = MONEY.matcher(combined);
        String value = "", currency = "";
        int best = Integer.MAX_VALUE;
        while (amounts.find()) {
            if (BALANCE.matcher(combined.substring(0, amounts.start())).find()) continue;
            String number = amounts.group(2) != null ? amounts.group(2) : amounts.group(3);
            if (new BigDecimal(number.replace(",", "")).signum() <= 0) continue;
            Matcher verbs = VERB.matcher(combined);
            int distance = Integer.MAX_VALUE - 1;
            while (verbs.find()) distance = Math.min(distance, Math.abs(verbs.start() - amounts.start()));
            if (distance >= best) continue;
            best = distance;
            value = number;
            currency = (amounts.group(1) != null ? amounts.group(1) : amounts.group(4)).toUpperCase(Locale.ROOT);
            if (currency.matches("INR\\.?|RS\\.?")) currency = "₹";
            if ("USD".equals(currency)) currency = "$";
            if ("EUR".equals(currency)) currency = "€";
            if ("GBP".equals(currency)) currency = "£";
        }
        money = value.isEmpty() ? "" : currency + new BigDecimal(value.replace(",", "")).stripTrailingZeros().toPlainString();
        Matcher cr = CREDIT.matcher(combined), dr = DEBIT.matcher(combined);
        int creditAt = cr.find() ? cr.start() : Integer.MAX_VALUE;
        int debitAt = dr.find() ? dr.start() : Integer.MAX_VALUE;
        if (debitAt == Integer.MAX_VALUE && re("\\b(?:payment|transfer) of\\b.{2,100}\\b(?:successful|completed)\\b").matcher(combined).find())
            debitAt = combined.length();
        direction = CREDIT_OVERRIDE.matcher(combined).find() || creditAt < debitAt ? "Credit" : debitAt < Integer.MAX_VALUE ? "Debit" : "";
        amount = (value.isEmpty() ? "Payment" : currency + value) + (direction.isEmpty() ? "" : "  " + direction);
        String account = match(combined, re("\\b(?:a/c|acct?|account|card)\\s*(?:no\\.?|number|ending(?: in)?)?\\s*[:.]?\\s*([X*N]*\\d{4,})"));
        accountSuffix = account.isEmpty() ? "" : account.substring(account.length() - 4);
        String party = match(combined, ROUTE);
        if (party.isEmpty()) party = match(combined, SENDER);
        Matcher parties = PARTY.matcher(combined);
        while (party.isEmpty() && parties.find()) {
            String candidate = parties.group(1).trim();
            if (candidate.length() >= 2 && candidate.length() <= 60 && !NOT_PARTY.matcher(candidate).find()) party = candidate;
        }
        merchant = NOT_PARTY.matcher(party).find() ? "" : party;
        String ref = "";
        for (Pattern pattern : REFS) {
            String id = match(combined, pattern);
            if (id.matches(".*\\d{4,}.*")) { ref = id.toLowerCase(Locale.ROOT); break; }
        }
        reference = ref;
        String bank = match(combined, re("\\b(Axis Bank|HDFC Bank|ICICI Bank|SBI|Kotak|PNB|Bank of Baroda|Canara Bank|IDFC|IndusInd|Federal Bank)\\b"));
        String mode = re("\\bUPI\\b").matcher(combined).find() || TransactionEligibility.isUpiApp(packageName) ? "UPI" : "Bank payment";
        String date = match(combined, re("(\\d{2}[-/]\\d{2}[-/]\\d{2,4}[, ]+\\d{2}:\\d{2}(?::\\d{2})?)"));
        if (date.isEmpty()) date = new SimpleDateFormat("dd MMM yyyy, hh:mm a", Locale.getDefault()).format(new Date(postedAt));
        details = "Account  " + (account.isEmpty() ? "Review in app" : account)
            + "\nDate & time  " + date + "\nMode  " + mode
            + "\n" + ("Credit".equals(direction) ? "From" : "Debit".equals(direction) ? "To / merchant" : "Merchant")
            + "  " + (merchant.isEmpty() ? "Review in app" : merchant) + "\nBank  " + (bank.isEmpty() ? "Review in app" : bank);
    }

    private static String match(String text, Pattern pattern) {
        Matcher m = pattern.matcher(text);
        return m.find() ? m.group(1).trim() : "";
    }
}
