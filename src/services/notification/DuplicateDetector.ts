import type { Transaction, ParsedNotification } from '../../types/finance';
import { extractWithRegex } from './RegexParser';

const seen = new Map<string, number>();
const TTL_MS = 24 * 60 * 60 * 1000;

export function resetDuplicateMemory(): void {
  seen.clear();
}

// Android pairs no-reference bank/app deliveries before either can become a
// second actionable card. Do not guess again on replay: identical text or
// amount/payee (even within one minute) is not a transaction identifier.
export function isDuplicateNotification(
  amount: number, type: ParsedNotification['type'], ref: string | undefined,
  transactions: Transaction[], pending: ParsedNotification[], remember: boolean,
): boolean {
  if (!ref) return false;
  const normalized = ref.toLowerCase();
  const matches = (entry: Transaction | ParsedNotification) => entry.amount === amount && entry.type === type
    && (entry.refNumber || (entry.rawText && extractWithRegex(entry.rawText).refNumber))?.toLowerCase() === normalized;
  if (pending.some(matches) || transactions.some(matches)) return true;
  if (!remember) return false;
  const now = Date.now(), key = `${type}:${amount}:${normalized}`;
  if ((seen.get(key) ?? 0) > now - TTL_MS) return true;
  seen.delete(key);
  if (seen.size >= 500) seen.delete(seen.keys().next().value!);
  seen.set(key, now);
  return false;
}
