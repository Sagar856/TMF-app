import { useMoneyFormatter } from '../hooks/useMoneyFormatter';
import React, { useEffect, useRef, useState } from 'react';
import { ParsedNotification, type Category } from '../types/finance';
import { Check, Edit3, Pencil, X, MapPin, Smartphone, ChevronDown, ChevronUp, Radio, History, LoaderCircle } from 'lucide-react';
import { NOTIFICATION_HISTORY_LIMIT, type NotificationHistoryEntry } from '../utils/notificationHistory';
import type { AssistantCategoryReview } from '../utils/assistantCategory';

interface NotificationPromptModalProps {
  notifications: ParsedNotification[];
  onConfirmAdd: (notif: ParsedNotification) => void | Promise<void>;
  onConfirmEdit: (notif: ParsedNotification) => void;
  onIgnore: (notifId: string) => void;
  onClose: () => void;
  currencySymbol: string;
  history?: NotificationHistoryEntry[];
  onEditHistory?: (entry: NotificationHistoryEntry) => void;
  canEditHistory?: (entry: NotificationHistoryEntry) => boolean;
  onOpenHistoryTransaction?: (entry: NotificationHistoryEntry) => void;
  canOpenHistoryTransaction?: (entry: NotificationHistoryEntry) => boolean;
  hasUnmatchedAccount?: (notification: ParsedNotification) => boolean;
  onManageAccounts?: () => void;
  onAddDetectedAccount?: (notification: ParsedNotification) => void;
  onIgnoreDetectedAccount?: (notification: ParsedNotification) => void;
  showAccountSuggestion?: (notification: ParsedNotification) => boolean;
  categoryReviews?: AssistantCategoryReview[];
  categories?: Category[];
  existingUncategorizedCount?: number;
  onCategorizeExisting?: () => void;
  onApproveCategory?: (review: AssistantCategoryReview) => void | Promise<void>;
  onDismissCategory?: (review: AssistantCategoryReview) => void | Promise<void>;
  onReloadConflict?: (review: AssistantCategoryReview) => void | Promise<void>;
  onOpenReviewTransaction?: (review: AssistantCategoryReview) => void;
  initialReview?: boolean;
  reviewRequest?: string | null;
}

export const CategoryReviewList: React.FC<Pick<NotificationPromptModalProps,
  'categoryReviews' | 'existingUncategorizedCount' | 'onCategorizeExisting' | 'onApproveCategory'
  | 'onDismissCategory' | 'onReloadConflict' | 'onOpenReviewTransaction' | 'categories'>> = ({
  categoryReviews = [], existingUncategorizedCount = 0, onCategorizeExisting, onApproveCategory,
  onDismissCategory, onReloadConflict, onOpenReviewTransaction, categories = [],
}) => {
  const formatAmount = useMoneyFormatter();
  const actionInFlight = useRef(false);
  const [busyReview, setBusyReview] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  const runAction = async (review: AssistantCategoryReview, action?: (review: AssistantCategoryReview) => void | Promise<void>) => {
    if (!action || actionInFlight.current) return;
    actionInFlight.current = true;
    setBusyReview(review.transactionId);
    setActionError(null);
    try {
      await action(review);
    } catch {
      setActionError({ id: review.transactionId, message: 'Could not complete this action. The transaction remains available for review.' });
    } finally {
      actionInFlight.current = false;
      setBusyReview(null);
    }
  };
  return (
  <section aria-label="MINA transaction categories" className="max-h-[65vh] overflow-y-auto space-y-3">
    {existingUncategorizedCount > 0 && <div className="space-y-2 text-xs">
      <p>Existing uncategorized records are left unchanged unless you explicitly request processing.</p>
      <button type="button" onClick={onCategorizeExisting} className="rounded-lg border border-violet-400 px-3 py-2">
        Categorize existing uncategorized ({existingUncategorizedCount})
      </button>
    </div>}
    {categoryReviews.length === 0 ? <p className="text-xs text-content-3">No category suggestions to review.</p>
      : categoryReviews.map(review => (
        <article key={review.transactionId} className="rounded-xl border border-line bg-surface-2 p-3 text-xs">
          <p className="font-semibold">{review.before.title} · {formatAmount(review.before.amount)} · {review.before.date}</p>
          <p className="mt-1 text-content-2">{review.before.category} / {review.before.subcategory}
            {!review.manualOnly && <> → {review.category} / {review.subcategory}</>}</p>
          <p className="mt-1 text-content-3">{review.reason}</p>
          {review.manualOnly && !review.cloudConflict && <SavedCategorySelector
            review={review} categories={categories} onSave={onApproveCategory} />}
          <div className="mt-2 flex flex-wrap gap-2">
            {review.cloudConflict ? <button type="button" disabled={busyReview !== null} onClick={() => void runAction(review, onReloadConflict)}
              className="rounded-lg bg-violet-700 px-3 py-2 font-bold text-white">Reload cloud version</button>
              : !review.manualOnly && <button type="button" disabled={busyReview !== null} onClick={() => void runAction(review, onApproveCategory)}
                className="rounded-lg bg-violet-700 px-3 py-2 font-bold text-white">{review.postSave ? 'Save' : 'Apply category'}</button>}
            {onOpenReviewTransaction && <button type="button" onClick={() => onOpenReviewTransaction(review)}
              className="rounded-lg border border-line px-3 py-2">View transaction</button>}
            <button type="button" disabled={busyReview !== null} onClick={() => void runAction(review, onDismissCategory)} className="rounded-lg border border-line px-3 py-2">
              {review.cloudConflict ? 'Keep local version' : 'Keep current'}
            </button>
          </div>
          {busyReview === review.transactionId && <p role="status" className="mt-2 text-content-3">Updating review...</p>}
          {actionError?.id === review.transactionId && <p role="alert" className="mt-2 text-red-600 dark:text-red-400">{actionError.message}</p>}
        </article>
      ))}
  </section>
  );
};

const SavedCategorySelector: React.FC<{
  review: AssistantCategoryReview;
  categories: Category[];
  onSave?: (review: AssistantCategoryReview) => void | Promise<void>;
}> = ({ review, categories, onSave }) => {
  const [categoryId, setCategoryId] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const category = categories.find(item => item.id === categoryId
    && item.type === (review.before.type === 'credit' ? 'income' : 'expense'));
  return <div className="mt-2 space-y-2">
    <select aria-label="Saved transaction category" value={categoryId} disabled={saving}
      className="w-full rounded-lg border border-line bg-surface-1 p-2"
      onChange={event => {
        setCategoryId(event.target.value);
        setSubcategory(categories.find(item => item.id === event.target.value)?.subcategories[0] || '');
      }}>
      <option value="">Select category</option>
      {categories.filter(item => item.type === (review.before.type === 'credit' ? 'income' : 'expense'))
        .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    <select aria-label="Saved transaction subcategory" value={subcategory} disabled={saving || !category}
      className="w-full rounded-lg border border-line bg-surface-1 p-2"
      onChange={event => setSubcategory(event.target.value)}>
      {!category && <option value="">Select subcategory</option>}
      {category?.subcategories.map(item => <option key={item} value={item}>{item}</option>)}
    </select>
    <button type="button" disabled={saving || !category?.subcategories.includes(subcategory)} className="rounded-lg bg-violet-700 px-3 py-2 font-bold text-white disabled:opacity-50"
      onClick={async () => {
        if (!category || saving) return;
        setSaving(true);
        setError('');
        try {
          await onSave?.({ ...review, categoryId: category.id, category: category.name, subcategory, manualOnly: false });
        } catch {
          setError('Could not save this category. The transaction remains available for review.');
        } finally { setSaving(false); }
      }}>{saving ? 'Saving...' : 'Save'}</button>
    {error && <p role="alert">{error}</p>}
  </div>;
};

export const NotificationHistoryList: React.FC<{
  history: NotificationHistoryEntry[];
  onEditHistory?: (entry: NotificationHistoryEntry) => void;
  canEditHistory?: (entry: NotificationHistoryEntry) => boolean;
  onOpenHistoryTransaction?: (entry: NotificationHistoryEntry) => void;
  canOpenHistoryTransaction?: (entry: NotificationHistoryEntry) => boolean;
}> = ({ history, onEditHistory, canEditHistory, onOpenHistoryTransaction, canOpenHistoryTransaction }) => (
  <div className="max-h-[65vh] overflow-y-auto space-y-2">
    {history.length === 0 ? <p className="text-xs text-content-3">No notification history yet.</p>
      : history.slice(0, NOTIFICATION_HISTORY_LIMIT).map((entry) => {
        const canOpenTransaction = entry.status === 'added'
          && Boolean(onOpenHistoryTransaction && canOpenHistoryTransaction?.(entry));
        const openTransaction = () => onOpenHistoryTransaction?.(entry);
        return (
        <article key={entry.id}
          role={canOpenTransaction ? 'button' : undefined}
          tabIndex={canOpenTransaction ? 0 : undefined}
          aria-label={canOpenTransaction ? `Open transaction: ${entry.title}` : undefined}
          onClick={canOpenTransaction ? openTransaction : undefined}
          onKeyDown={canOpenTransaction ? (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              openTransaction();
            }
          } : undefined}
          className={`flex items-start gap-3 rounded-xl border border-line p-3 text-xs ${
            canOpenTransaction ? 'cursor-pointer hover:bg-surface-2 focus-visible:outline focus-visible:ring-2 focus-visible:ring-violet-500' : ''
          }`}>
          <div className="min-w-0 flex-1">
            <p className="font-bold">{entry.title}</p>
            <p className="text-content-3 break-words">{entry.message}</p>
            <p className="mt-1 text-[10px] text-content-3">
              {entry.kind === 'alert' ? 'Alert' : 'Extracted'} ·{' '}
              <span className={entry.status === 'added' ? 'text-green-600 dark:text-green-400' : entry.status === 'ignored' ? 'text-red-600 dark:text-red-400' : ''}>{entry.status}</span>
              {' '}· {new Date(entry.timestamp).toLocaleString()}
            </p>
          </div>
          {entry.status !== 'added' && onEditHistory && canEditHistory?.(entry) && (
            <button type="button" aria-label={`Edit transaction: ${entry.title}`} title="Edit transaction"
              className="shrink-0 rounded-lg border border-line p-2 text-content-2 hover:text-content-1"
              onClick={() => onEditHistory(entry)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </article>
      );
      })}
  </div>
);

export const NotificationPromptModal: React.FC<NotificationPromptModalProps> = ({
  notifications,
  onConfirmAdd,
  onConfirmEdit,
  onIgnore,
  onClose,
  currencySymbol,
  history = [],
  onEditHistory,
  canEditHistory,
  onOpenHistoryTransaction,
  canOpenHistoryTransaction,
  hasUnmatchedAccount,
  onManageAccounts,
  onAddDetectedAccount,
  onIgnoreDetectedAccount,
  showAccountSuggestion,
  categoryReviews = [], existingUncategorizedCount = 0, onCategorizeExisting, onApproveCategory,
  onDismissCategory, onReloadConflict, onOpenReviewTransaction, initialReview = false, reviewRequest, categories = [],
}) => {
  const formatAmount = useMoneyFormatter();
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [showRawText, setShowRawText] = useState<boolean>(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showReview, setShowReview] = useState(initialReview);
  useEffect(() => {
    if (initialReview) { setShowReview(true); setShowHistory(false); }
  }, [initialReview, reviewRequest]);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const addInFlight = useRef(false);
  const addPayment = async (notification: ParsedNotification) => {
    if (addInFlight.current) return;
    addInFlight.current = true;
    setAddError('');
    setAdding(true);
    try {
      await onConfirmAdd(notification);
    } catch {
      setAddError('Could not add this payment. Review its status before retrying.');
    } finally {
      addInFlight.current = false;
      setAdding(false);
    }
  };
  const historyButton = (
    <button type="button" onClick={() => setShowHistory(!showHistory)}
      aria-label={showHistory ? 'Back to pending notifications' : 'Notification history'}
      className="flex items-center gap-1 rounded-lg border border-line bg-surface-2/70 px-2 py-1 text-xs text-content-2 transition-colors hover:border-violet-500/50 hover:text-content-1">
      <History className="h-3.5 w-3.5" />{showHistory ? 'Pending' : 'History'}
    </button>
  );
  const reviewButton = (
    <button type="button" onClick={() => { setShowReview(true); setShowHistory(false); }}
      aria-label={`Pending review, ${categoryReviews.length} category suggestions`}
      className="flex items-center gap-1 rounded-lg border border-line bg-surface-2/70 px-2 py-1 text-xs text-content-2 transition-colors hover:border-violet-500/50 hover:text-content-1">
      Pending review{categoryReviews.length > 0 ? ` (${categoryReviews.length})` : ''}
    </button>
  );

  if (showReview) return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 font-mono">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-xs" onClick={onClose} />
      <section role="dialog" aria-modal="true" aria-label="Pending category reviews"
        className="finance-dialog-glass relative w-full max-w-md rounded-3xl border border-line bg-surface-1 p-4 text-content-1 shadow-2xl animate-in zoom-in-95 duration-150">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Pending review</h3>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setShowReview(false)} className="rounded-lg border border-line px-2 py-1 text-xs">Pending</button>
            <button type="button" onClick={() => { setShowReview(false); setShowHistory(true); }}
              className="rounded-lg border border-line px-2 py-1 text-xs">History</button>
            <button type="button" aria-label="Close pending reviews" onClick={onClose}><X className="h-4 w-4" /></button>
          </div>
        </header>
        <CategoryReviewList categories={categories} categoryReviews={categoryReviews} existingUncategorizedCount={existingUncategorizedCount}
          onCategorizeExisting={onCategorizeExisting} onApproveCategory={onApproveCategory}
          onDismissCategory={onDismissCategory} onReloadConflict={onReloadConflict} onOpenReviewTransaction={onOpenReviewTransaction} />
      </section>
    </div>
  );

  if (showHistory) return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 font-mono">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-xs" onClick={onClose} />
      <section role="dialog" aria-modal="true" aria-label="Notification history"
        className="finance-dialog-glass relative w-full max-w-md rounded-3xl border border-line bg-surface-1 p-4 text-content-1 shadow-2xl animate-in zoom-in-95 duration-150">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="min-w-0 text-sm font-bold">History · Last {NOTIFICATION_HISTORY_LIMIT} notifications</h3>
          <div className="flex flex-wrap items-center gap-2">{reviewButton}{historyButton}<button type="button" aria-label="Close notification history" onClick={onClose}><X className="h-4 w-4" /></button></div>
        </header>
        <NotificationHistoryList history={history} canEditHistory={canEditHistory} onEditHistory={onEditHistory}
          canOpenHistoryTransaction={canOpenHistoryTransaction} onOpenHistoryTransaction={onOpenHistoryTransaction} />
      </section>
    </div>
  );

  if (notifications.length === 0) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 font-mono">
        <div className="fixed inset-0 bg-black/30 backdrop-blur-xs transition-opacity" onClick={onClose} />
        <div className="finance-dialog-glass relative z-10 my-auto w-full max-w-sm rounded-3xl border border-line bg-surface-1 p-6 text-center text-content-1 shadow-2xl animate-in zoom-in-95 duration-150">
          <div className="mb-3 flex justify-end gap-2">{reviewButton}{historyButton}</div>
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-300">
            <Smartphone className="w-6 h-6" />
          </div>
          <h3 className="mb-1 text-base font-bold uppercase text-content-1">No Pending Notifications</h3>
          <p className="mb-4 text-xs text-content-2">You have reviewed all detected UPI & Bank SMS transactions.</p>
          <button
            onClick={onClose}
            aria-label="Close notifications"
            className="min-h-11 w-full rounded-xl bg-gradient-to-r from-violet-500 to-indigo-600 py-2 text-xs font-bold uppercase text-white shadow-lg shadow-violet-500/25 transition hover:brightness-110 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  const safeIndex = Math.min(currentIndex, Math.max(0, notifications.length - 1));
  const activeNotif = notifications[safeIndex];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 font-mono">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-xs transition-opacity" onClick={onClose} />

      <div className="finance-dialog-glass relative z-10 my-auto w-full max-w-md overflow-hidden rounded-3xl border border-line bg-surface-1 p-4 text-content-1 shadow-2xl animate-in zoom-in-95 duration-150 sm:p-5">
        <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${
          activeNotif.type === 'debit' ? 'from-rose-500 via-violet-500 to-indigo-500' : 'from-emerald-500 via-violet-500 to-indigo-500'
        }`} />

        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
          <div className="flex items-center gap-2 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-1">
            <span className="h-2 w-2 rounded-full bg-violet-500 animate-pulse" />
            <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-violet-700 dark:text-violet-300">
              UPI / SMS Detected ({safeIndex + 1}/{notifications.length})
            </span>
          </div>
          <div className="flex items-center gap-2">{reviewButton}{historyButton}<button
            onClick={onClose}
            aria-label="Close notifications"
            className="rounded-lg border border-line bg-surface-2/70 p-1 text-content-2 transition-colors hover:text-content-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button></div>
        </div>

        <div className="mb-4 rounded-2xl border border-line bg-surface-2/70 p-4">
          <div className="mb-2 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-content-3">
                <Radio className="w-3 h-3 text-violet-500" />
                {activeNotif.appSource}
              </div>
              <div className="mt-0.5 break-words text-lg font-bold text-content-1">{activeNotif.payeeOrPayer}</div>
            </div>
            <div className={`shrink-0 text-2xl font-bold ${
              activeNotif.type === 'debit' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
            }`}>
              {activeNotif.type === 'debit' ? '-' : '+'}{currencySymbol}{formatAmount(activeNotif.amount)}
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-2 text-[10px] text-content-3">
            <span className="font-semibold text-content-2">{activeNotif.date} · {activeNotif.time}</span>
            <span aria-hidden="true">•</span>
            <span className="flex items-center gap-1">
              <MapPin className="w-3 h-3 text-violet-500" />
              {activeNotif.location?.name || (activeNotif.location
                ? 'Location name unavailable' : 'Location not captured')}
            </span>
          </div>
          {activeNotif.description && (
            <p className="mt-2 text-xs text-violet-700 dark:text-violet-200">{activeNotif.description}</p>
          )}
          {activeNotif.categoryOverride && (
            <p className="mt-2 text-xs text-violet-700 dark:text-violet-200">Notification category: {activeNotif.categoryOverride} (validated when added)</p>
          )}
          {hasUnmatchedAccount?.(activeNotif) && (
            <div role="alert" className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-300">
              Account ending {activeNotif.accountLast4} was not uniquely matched.
              {' '}<button type="button" className="font-semibold underline" onClick={onManageAccounts}>Manage accounts</button>
              {' '}or use Edit to choose an account.
              {onAddDetectedAccount && showAccountSuggestion?.(activeNotif) && (
                <div className="mt-2 flex flex-wrap gap-3">
                  <button type="button" className="font-semibold underline" onClick={() => onAddDetectedAccount(activeNotif)}>Add / edit account details</button>
                  <button type="button" className="underline" onClick={() => onIgnoreDetectedAccount?.(activeNotif)}>Ignore account suggestion</button>
                </div>
              )}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[10px] text-content-3">
              {activeNotif.categoryType || (activeNotif.type === 'credit' ? 'Income' : 'Expense')} / {activeNotif.type === 'credit' ? 'Credit' : 'Debit'}
            </span>
            <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
              #{activeNotif.category.toUpperCase().replace(/\s+/g, '_')}
            </span>
            <span className="rounded-full border border-line bg-surface-1 px-2.5 py-0.5 text-[10px] text-content-2">
              {activeNotif.subcategory}
            </span>
            <button type="button" className="text-[10px] font-semibold text-violet-700 underline underline-offset-2 hover:text-violet-900 dark:text-violet-300 dark:hover:text-violet-100"
              disabled={adding} onClick={() => onConfirmEdit(activeNotif)}>Change category</button>
          </div>
        </div>

        <div className="mb-5">
          <button
            type="button"
            onClick={() => setShowRawText(!showRawText)}
            aria-expanded={showRawText}
            className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-content-3 transition-colors hover:text-content-1"
          >
            {showRawText ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            {showRawText ? 'Hide Raw Intercepted SMS' : 'View Intercepted SMS Text'}
          </button>
          {showRawText && (
            <div className="mt-2 break-words rounded-xl border border-line bg-surface-2/60 p-3 text-[10px] leading-relaxed text-content-2">
              "{activeNotif.rawText}"
            </div>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => void addPayment(activeNotif)}
            disabled={adding}
            aria-busy={adding}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 to-indigo-600 py-2.5 text-[11px] font-bold uppercase tracking-wider text-white shadow-lg shadow-violet-500/25 transition hover:brightness-110 active:scale-[0.97] disabled:opacity-50"
          >
            {adding ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Check className="w-3.5 h-3.5" aria-hidden="true" />}
            <span role={adding ? 'status' : undefined}>{adding ? 'Saving...' : 'Add'}</span>
          </button>

          <button
            type="button"
            disabled={adding}
            onClick={() => onConfirmEdit(activeNotif)}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/10 py-2.5 text-[11px] font-bold uppercase tracking-wider text-violet-700 transition hover:bg-violet-500/20 active:scale-[0.97] disabled:opacity-50 dark:text-violet-200"
          >
            <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
            Edit
          </button>

          <button
            type="button"
            disabled={adding}
            onClick={() => onIgnore(activeNotif.id)}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-2/60 py-2.5 text-[11px] font-bold uppercase tracking-wider text-content-2 transition hover:bg-surface-3 hover:text-content-1 active:scale-[0.97] disabled:opacity-50"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            Ignore
          </button>
        </div>
        {addError && <p role="alert" className="mt-2 text-xs text-rose-600 dark:text-rose-400">{addError}</p>}

        {notifications.length > 1 && (
          <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-[10px] text-content-3">
            <button
              type="button"
              disabled={adding}
              onClick={() => setCurrentIndex((prev) => (prev > 0 ? prev - 1 : notifications.length - 1))}
              className="rounded-lg px-2 py-1 font-semibold text-content-2 transition-colors hover:bg-surface-2 hover:text-content-1 disabled:opacity-50"
            >
              ← Previous
            </button>
            <span>Notification {safeIndex + 1} of {notifications.length}</span>
            <button
              type="button"
              disabled={adding}
              onClick={() => setCurrentIndex((prev) => (prev < notifications.length - 1 ? prev + 1 : 0))}
              className="rounded-lg px-2 py-1 font-semibold text-content-2 transition-colors hover:bg-surface-2 hover:text-content-1 disabled:opacity-50"
            >
              Next →
            </button>
          </div>
        )}

      </div>
    </div>
  );
};
