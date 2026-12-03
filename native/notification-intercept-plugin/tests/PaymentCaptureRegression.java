package com.trackmoneyflow.app;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.util.HashMap;
import java.util.Map;

/** Standalone JVM test; does not need an Activity, SDK, account or network. */
public final class PaymentCaptureRegression {
    private static void check(boolean ok, String label) {
        if (!ok) throw new AssertionError(label);
    }

    private static boolean capture(Map<String, Long> index, String owner, String delivery, long time, String pkg, String body) {
        PaymentNotificationDetails details = new PaymentNotificationDetails("", body, time, pkg);
        return PaymentCaptureIndex.observe(index, owner, delivery, TransactionEligibility.pairingChannel(pkg, body), time, details);
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
        String row;
        int count = 0;
        while ((row = in.readLine()) != null) {
            String[] f = row.split("\t", -1);
            check(TransactionEligibility.accepts(f[0], f[1], f[2]) == Boolean.parseBoolean(f[3]), "eligibility row " + count);
            count++;
        }
        check(count > 0, "missing shared fixtures");
        String sms = "com.google.android.apps.messaging", app = "com.phonepe.app";
        String body = "A/c X0042 debited INR 270.00 Dt 05-10-26 19:12:34 to Sample spoon re thru UPI:000000123456.Bal INR 310.75 Not u?Fwd this SMS to 0000000000 to block UPI.-PNB";
        PaymentNotificationDetails p = new PaymentNotificationDetails("VM-PNBSMS-S", body, 1, sms);
        check(p.amount.equals("₹270.00  Debit") && p.merchant.equals("Sample spoon re") && p.reference.equals("000000123456")
            && p.details.contains("Account  X0042") && p.details.contains("05-10-26 19:12:34"), "PNB card");
        PaymentNotificationDetails titleOnly = new PaymentNotificationDetails("Received ₹270 from Sample Payer", "", 1, app);
        check(titleOnly.amount.equals("₹270  Credit") && titleOnly.merchant.equals("Sample Payer") && titleOnly.details.contains("Mode  UPI"), "title-only card");

        String paid = "Paid ₹270 to SAMPLE SPOON RE";
        String ref = ". UPI Ref No. 000000123456";
        for (boolean bankFirst : new boolean[] { true, false }) {
            Map<String, Long> index = new HashMap<>();
            check(!capture(index, "owner-a", "one", 1000, bankFirst ? sms : app, bankFirst ? body : paid), "first delivery");
            // Hydrate a fresh index, as happens after resolve, process death or background Add.
            index = new HashMap<>(index);
            check(capture(index, "owner-a", "two", 2000, bankFirst ? app : sms, bankFirst ? paid : body), "cross-source pair");
            check(capture(index, "owner-a", "two", 2000, bankFirst ? app : sms, bankFirst ? paid : body), "alias replay");
            check(!capture(index, "owner-a", "three", 3000, app, paid), "second identical spend");
            check(!capture(index, "owner-b", "one", 1000, sms, body), "different owner");
        }
        Map<String, Long> index = new HashMap<>();
        check(!capture(index, "a", "s1", 1000, sms, body), "first referenced SMS");
        check(capture(index, "a", "a1", 90000, app, paid + ref), "reference beyond soft window");
        check(!capture(index, "a", "refund", 90000, app, "Refunded ₹270" + ref), "debit vs refund");
        check(!capture(index, "a", "s2", 90000, sms, body.replace("123456", "123457")), "different reference");
        check(!capture(index, "a", "a2", 90500, app, paid + ref.replace("123456", "123458")), "conflicting references");
        check(!capture(index, "a", "a3", 91000, app, paid + " from A/c X0043"), "different accounts");
        check(!capture(index, "a", "a4", 91000, app, "Paid ₹270"), "no merchant");
        check(!capture(index, "a", "a5", 91000, app, "Paid ₹270 to Another Store"), "different merchant");
        check(!capture(index, "a", "a6", 160000, app, paid), "out of window");
        index.clear();
        check(!capture(index, "a", "b1", 1000, sms, body), "first close spend");
        check(!capture(index, "a", "b2", 2000, sms, body.replace("123456", "123457")), "second close spend");
        check(!capture(index, "a", "b3", 3000, app, paid), "ambiguous pairing");
        System.out.println("Verified native summary, capture index and " + count + " shared eligibility fixtures");
    }
}
