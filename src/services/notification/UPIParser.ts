import { sanitizeMerchantCandidate } from './merchantSanitizer';

const UPI_APPS: ReadonlyArray<[string, string, RegExp]> = [
  ['com.google.android.apps.nbu.paisa.user', 'Google Pay', /\b(?:gpay|google\s?pay|paisa)\b/i],
  ['com.phonepe.app', 'PhonePe', /\bphonepe\b/i],
  ['net.one97.paytm', 'Paytm UPI', /\bpaytm\b/i],
  ['in.amazon.mShop.android.shopping', 'Amazon Pay', /\bamazon\s?pay\b/i],
  ['com.dreamplug.androidapp', 'CRED UPI', /\bcred\b/i],
  ['in.org.npci.upiapp', 'BHIM UPI', /\bbhim\b/i],
  ['money.super.payments', 'super.money', /\bsuper\.money\b/i],
  ['com.naviapp', 'Navi', /\bnavi\b/i],
  ['com.mobikwik', 'MobiKwik', /\bmobikwik\b/i],
];

export function parseUPIFormat(text: string, packageName?: string) {
  const app = UPI_APPS.find(([pkg]) => packageName === pkg)
    ?? UPI_APPS.find(([, , pattern]) => pattern.test(text));
  const matched = Boolean(app || /\bupi\b|@|\bwhatsapp pay\b/i.test(text));
  if (!matched) return { matched, appSource: 'SMS / Alert' };

  const bankRoute = /\bUPI[/-](?:P2[AP][/-])?(\d{8,22})[/-]([^\n.;]+)/i.exec(text);
  const sender = /(?:^|\n)([^\n.;]{2,60}?)\s+(?:sent|paid)\s+you\s+(?:rs\.?|inr|₹)/i.exec(text);
  let merchant = sanitizeMerchantCandidate(bankRoute?.[2] ?? sender?.[1]);
  // Skip masked accounts before a later "to <merchant>" or "from <payer>".
  for (const match of text.matchAll(/\b(?:to|from|at)\s+([^\n,;.!?]+?)(?=\s+(?:to|from|at|was|is|successfully|thru|through|via|upi|ref|txn|utr|on|using|vpa)\b|[\n,;.!?]|$)/gi)) {
    merchant ??= sanitizeMerchantCandidate(match[1]);
  }
  return { matched, appSource: app?.[1] ?? 'UPI Transaction', payeeOrPayer: merchant };
}
