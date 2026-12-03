export const PAYMENT_PACKAGES = [
  'com.google.android.apps.nbu.paisa.user', 'com.phonepe.app', 'net.one97.paytm',
  'in.amazon.mShop.android.shopping', 'money.super.payments', 'com.naviapp',
  'com.dreamplug.androidapp', 'in.org.npci.upiapp', 'com.epifi.fi.money',
  'money.jupiter', 'com.sliceit', 'com.navi.app', 'com.mobikwik',
  'com.csam.icici.bank.imobile', 'com.snapwork.hdfc', 'com.sbi.lotusintouch',
  'com.sbi.yonobusiness', 'com.axis.mobile', 'com.msf.kof', 'com.pnb.mobile',
  'com.bankofbaroda.mconnect', 'com.canarabank.mob', 'com.idfcfirstbank.mobile',
  'com.indusind.mobile', 'com.fedmobile',
] as const;

export const SMS_PACKAGES = [
  'com.android.mms', 'com.google.android.apps.messaging', 'com.samsung.android.messaging',
  'com.oneplus.mms', 'com.miui.smsextra', 'com.oppo.mms', 'com.vivo.mms', 'com.truecaller',
] as const;
export const MAIL_PACKAGES = ['com.google.android.gm'] as const;

// Mirrored in native TransactionEligibility.java; both run the same fixtures.
const BANK_SENDER = /\b(?:[a-z]{2}-)?(?:hdfc(?:bk|bank)?|icici(?:b|bank)?|sbi(?:inb|bnk|bank)?|axis(?:bk|bank)?|kotak(?:b|bank)?|pnb(?:sms|bnk|bank)?|punbnk|punjab national bank|bob(?:txn|sms|bank)?|can(?:bnk|bank)|idbi(?:bk|bank)?|idfc(?:fb|bank)?|indus(?:b|ind|bank)|fed(?:bnk|bank)|union(?:b|bank)|yes(?:bnk|bank)|aubank|rbl(?:bnk|bank))\b/i;
const NON_PAYMENT = /\b(?:otp|one.time.(?:password|passcode)|verification.code|offer|offers|promo(?:tional)?|discount|coupon|cashback.up.to|earn.cashback|get.cashback|win|reward.points|pre.approved|apply.now|eligible|reminder|due.date|payment.due|collect.request|payment.request|request(?:ed)?.(?:money|payment)|requested\s+(?:you|₹|rs|inr)|request\s+(?:for|from|of)|mandate.(?:created|registered)|scheduled|will.be.(?:debited|credited)|to.be.(?:debited|credited)|not\s+(?:been\s+)?(?:debited|credited|paid|sent|received|successful|completed)|failed|declined|unsuccessful|cancelled|canceled|pending|processing)\b/i;
// Amazon's Indian shopping app also posts deliveries, refunds initiated, etc.
const AMAZON_PAYMENT = /\b(?:upi|amazon\s*pay)\b/i;
const RETAIL = /\b(?:order|parcel|package|shipment|delivery|shipped|delivered)\b/i;
const INCOMPLETE = /\b(?:awaiting|initiated|unsent|denied|timed out|did not go through|could(?:n.t| not) (?:be )?(?:send|sent|pay|complete)|not (?:yet )?(?:processed|completed)|request (?:sent|received)|money request|requested (?:rs\.?|inr|₹))\b/i;
const SUCCESS_TO = /\b(?:upi )?(?:payment|transfer) of (?:rs\.?|inr\.?|₹)\s*[\d,.]+ to [^\n.!?]{2,60}? (?:was |is |has been )?(?:successful|completed)\b/i;
const COMPLETED = /\b(?:debited|credited|paid|sent|received|spent|withdrawn|transferred|deducted|deposited|refunded|reversed)\b|\b(?:payment|transaction|refund|reversal)\s+(?:of\s+(?:rs\.?|inr\.?|₹)\s*[\d,.]+\s+)?(?:successful|completed|processed)\b|\bcredit\s+card\b.{0,80}\b(?:has been|was) used for a transaction\b/i;
const AMOUNT = /(?:rs\.?|inr\.?|₹|\$|usd|€|eur|£|gbp)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:rs\.?|inr|usd|eur|gbp)/i;

export function isCompletedPaymentText(text: string): boolean {
  const amount = AMOUNT.exec(text);
  const value = amount ? Number((amount[1] || amount[2]).replace(/,/g, '')) : 0;
  return Boolean(amount && Number.isFinite(value) && value > 0
    && (COMPLETED.test(text) || SUCCESS_TO.test(text)) && !NON_PAYMENT.test(text) && !INCOMPLETE.test(text));
}

export function isEligiblePaymentNotification(packageName: string, title: string, text: string): boolean {
  const combined = `${title} ${text}`;
  if (!isCompletedPaymentText(combined)) return false;
  if (packageName === 'in.amazon.mShop.android.shopping' && (!AMAZON_PAYMENT.test(combined) || RETAIL.test(combined))) return false;
  if (PAYMENT_PACKAGES.some(pkg => pkg === packageName)) return true;
  return (SMS_PACKAGES.some(pkg => pkg === packageName) || MAIL_PACKAGES.some(pkg => pkg === packageName))
    && BANK_SENDER.test(title);
}
