import { ParsedNotification, Transaction, LocationTag } from '../../types/finance';
import { ParseResult } from './ParserTypes';
import { extractWithRegex } from './RegexParser';
import { extractWithKeywords } from './KeywordParser';
import { parseBankTemplate } from './BankTemplateParser';
import { parseUPIFormat } from './UPIParser';
import { parseWalletFormat } from './WalletParser';
import { classifyMerchant } from './CategoryClassifier';
import { isDuplicateNotification } from './DuplicateDetector';
import { computeConfidenceScore } from './ConfidenceScorer';
import { newId } from '../../utils/ids';
import { toLocalISODate } from '../../utils/dates';
import { isCompletedPaymentText } from './transactionEligibility';

export function parseNotification(
  text: string,
  userLocation?: LocationTag | null,
  existingTransactions: Transaction[] = [],
  pendingNotifications: ParsedNotification[] = [],
  rememberDuplicate = true,
  capture?: { packageName: string; postedAt: number }
): ParseResult | null {
  const rawText = text.trim();
  if (!isCompletedPaymentText(rawText)) return null;
  let date = new Date(capture?.postedAt ?? Date.now());
  if (!Number.isFinite(date.getTime())) return null;
  const stamp = /\bDt\s+(\d{2})-(\d{2})-(\d{4}|\d{2})\s+(\d{2}):(\d{2}):(\d{2})\b/i.exec(rawText);
  if (stamp) {
    const [, day, month, year, hour, minute, second] = stamp.map(Number);
    const smsDate = new Date(year < 100 ? 2000 + year : year, month - 1, day, hour, minute, second);
    if (smsDate.getMonth() === month - 1 && smsDate.getDate() === day && hour < 24 && minute < 60 && second < 60) date = smsDate;
  }

  // Step 1: Regex Extraction (amount, currency, accountLast4, refNumber, availableBalance)
  const regexResult = extractWithRegex(rawText);
  if (!Number.isFinite(regexResult.amount) || regexResult.amount <= 0) return null;

  // Step 2: Keyword Direction & Payment Method Extraction
  const keywordResult = extractWithKeywords(rawText);

  // Step 3: Bank Template Matching
  const bankResult = parseBankTemplate(rawText);

  // Step 4: UPI App Parsing
  const upiResult = parseUPIFormat(rawText, capture?.packageName);

  // Step 5: Wallet Parsing
  const walletResult = parseWalletFormat(rawText);

  // Determine Final App Source
  let appSource = 'SMS Interceptor';
  if (bankResult.matched && (!upiResult.matched || upiResult.appSource === 'UPI Transaction')) {
    appSource = bankResult.bankName;
  } else if (upiResult.matched) {
    appSource = upiResult.appSource;
  } else if (walletResult.isWallet && walletResult.walletName) {
    appSource = walletResult.walletName;
  }

  // Determine Payee / Merchant Name
  let payeeOrPayer = 'Unknown Merchant';
  if (bankResult.payeeOrPayer) {
    payeeOrPayer = bankResult.payeeOrPayer;
  } else if (upiResult.payeeOrPayer) {
    payeeOrPayer = upiResult.payeeOrPayer;
  } else if (walletResult.payeeOrPayer) {
    payeeOrPayer = walletResult.payeeOrPayer;
  }

  // Step 6: Categorization (maps keywords e.g., 'Zomato' -> 'Food & Dining')
  const categoryMatch = classifyMerchant(payeeOrPayer, rawText, keywordResult.type);

  // If payee/merchant was still unknown, use identified merchant from category match
  if (payeeOrPayer === 'Unknown Merchant' && categoryMatch.suggestedTitle) {
    payeeOrPayer = categoryMatch.suggestedTitle;
  }

  // Account last 4
  const accountLast4 = bankResult.accountLast4 || regexResult.accountLast4;

  // Reference Number / UTR
  const refNumber = regexResult.refNumber;

  // Step 7: Duplicate Check
  const isDuplicate = isDuplicateNotification(
    regexResult.amount,
    keywordResult.type,
    refNumber,
    existingTransactions,
    pendingNotifications,
    rememberDuplicate
  );

  // Step 8: Confidence Scoring
  const confidence = computeConfidenceScore(
    regexResult.amount,
    payeeOrPayer,
    keywordResult.type,
    accountLast4,
    refNumber
  );

  const parsed: ParsedNotification = {
    id: newId('notif'),
    rawText,
    amount: regexResult.amount,
    payeeOrPayer,
    type: keywordResult.type,
    date: toLocalISODate(date),
    time: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
    category: categoryMatch.category,
    categoryType: categoryMatch.categoryType,
    subcategory: categoryMatch.subcategory,
    location: userLocation ?? undefined,
    appSource,
    status: 'pending',
    accountLast4,
    refNumber,
    availableBalance: regexResult.availableBalance,
    paymentMethod: keywordResult.paymentMethod === 'UPI / Online' && upiResult.matched ? 'UPI' : keywordResult.paymentMethod,
    confidenceScore: confidence.score,
    requiresManualVerification: confidence.requiresManualVerification,
  };

  return {
    parsed,
    confidenceScore: confidence.score,
    isDuplicate,
    requiresManualVerification: confidence.requiresManualVerification,
  };
}
