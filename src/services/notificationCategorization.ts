import type { Category, FinancialAccount, ParsedNotification, Transaction } from '../types/finance';
import { createPaymentTransaction, isCashWithdrawalNotification, matchNotificationCategoryText } from '../utils/paymentTransaction';

/** Make one decision for the ledger, receipt and review queue, without model inference. */
export function prepareNotificationAdd(notification: ParsedNotification, accounts: FinancialAccount[], categories: Category[]) {
  const withdrawal = isCashWithdrawalNotification(notification);
  const text = notification.categoryOverride?.trim() || notification.description?.trim();
  const match = text && !withdrawal ? matchNotificationCategoryText(text, notification.type, categories) : undefined;
  const categorized: ParsedNotification = match?.status === 'match' ? {
    ...notification, category: match.category.name, subcategory: match.subcategory,
    categoryType: notification.type === 'credit' ? 'Income' : 'Expense',
  } : notification;
  const payment = createPaymentTransaction(categorized, accounts, categories);
  const categoryReviewText = match && match.status !== 'match' ? text : undefined;
  // Add accepts the displayed suggestion unless it couldn't be used. Don't send
  // that decision (or a clear Description reply) back through merchant inference.
  const accepted = withdrawal || match?.status === 'match' || (!text
    && payment.transaction.category.toLowerCase() === notification.category.toLowerCase()
    && payment.transaction.category.toLowerCase() !== 'uncategorized');
  const transaction: Transaction = { ...payment.transaction, categoryOrigin: accepted ? 'user-edited' : 'eligible' };
  return { ...payment, transaction, categorized, categoryReviewText };
}
