/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, Suspense, useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style as StatusBarStyle } from '@capacitor/status-bar';
import {
  safeGetItem,
  safeGetJson,
  safeGetStringArray,
  safeSetItem,
  removeDeletedIds,
  consumePendingStorageReadFailure,
  STORAGE_READ_FAILED_EVENT,
  STORAGE_WRITE_FAILED_EVENT,
  PREFERENCES_CHANGED_EVENT,
} from './utils/storage';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { prefersReducedMotion, useReducedMotion } from './hooks/useReducedMotion';
import { applyThemeClass, transitionTheme } from './utils/themeTransition';
import { updateNotificationHistory, isNotificationHistory, type NotificationHistoryEntry } from './utils/notificationHistory';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { AppLaunchLoader } from './components/AppLaunchLoader';
import { AppUpdatePrompt } from './components/AppUpdatePrompt';
import { FirstLoginSetup, isOnboardingComplete } from './components/FirstLoginSetup';
import { useResolvedTheme } from './hooks/useResolvedTheme';
import { useActivityState } from './hooks/useActivityState';
import { activityHistory, attachActivityHistory, resetActivityHistory } from './utils/activityHistory';
import type { CategoryType, TransferRequest } from './components/EditTransactionModal';
import { FloatingActionButton } from './components/FloatingActionButton';
import { AssistantShortcut } from './components/AssistantShortcut';
import { useAssistantModel } from './hooks/useAssistantModel';
import { useAssistantCategorization } from './hooks/useAssistantCategorization';
import { changeActivity } from './utils/activityHistory';
import { applyUiPalette } from './utils/uiPalette';
import { BottomNav } from './components/BottomNav';
import { TopBarToast, ToastMessage } from './components/TopBarToast';
import type { ConfirmDialogConfig } from './components/ConfirmationModal';
import { BudgetAlertPayload, checkBudgetThresholds } from './services/budgetAlertService';
import { configureDailyReviewReminder } from './services/dailyReviewReminder';
import { clearGoogleCredentialState } from './services/googleAuth';

import {
  Transaction,
  TransactionType,
  Category,
  FinancialAccount,
  InvestmentRecord,
  LoanRecord,
  ParsedNotification,
  UserSettings,
  Repayment,
  InvestmentRedemption,
  EmiConfirmationRequest,
  PaymentSource,
  SavingsGoal,
  TransactionKind,
} from './types/finance';

import {
  INITIAL_CATEGORIES,
  INITIAL_TRANSACTIONS,
  INITIAL_INVESTMENTS,
  INITIAL_LOANS,
  INITIAL_ACCOUNTS,
  SAMPLE_ACCOUNT_IDS,
  SAMPLE_TRANSACTION_IDS,
  SAMPLE_INVESTMENT_IDS,
  SAMPLE_LOAN_IDS,
  createSampleData,
  isSampleRecordId,
} from './data/initialData';

import {
  syncFinancialStateToSupabase,
  fetchFinancialStateFromSupabase,
  syncCategoriesToSupabase,
  syncSettingsToSupabase,
  fetchSettingsFromSupabase,
  fetchCategoriesFromSupabase,
  syncInvestmentsToSupabase,
  fetchInvestmentsFromSupabase,
  syncLoansToSupabase,
  fetchLoansFromSupabase,
  subscribeToAuthChanges,
  getCurrentUserSession,
  isCloudBackendConfigured,
  isConfirmedEmailUser,
  signOutUser,
  deleteUserAccount,
  deleteAccountFromSupabase,
  deleteCategoryFromSupabase,
  deleteInvestmentFromSupabase,
  deleteLoanFromSupabase,
  deleteMultipleTransactionsFromSupabase,
  deleteMultipleAccountsFromSupabase,
  deleteMultipleInvestmentsFromSupabase,
  deleteMultipleLoansFromSupabase,
  deleteAllUserDataFromSupabase,
  fetchCloudTombstones,
  SyncResult,
} from './services/supabaseClient';
import { sessionNeedsTwoStep } from './utils/twoStep';
import { checkIsAdmin, recordActivity } from './services/adminService';

import { startNotificationListener, startAccountSuggestionListener, isAccountSuggestionAction, acknowledgeAccountSuggestion, configureNotificationInterceptor, resolveInterceptedPayment, acknowledgePaymentAction, acknowledgeSavedPayment, getSavedPayments, clearInterceptedPayments, persistInterceptedLocation, type InterceptedPayment, type AccountSuggestionAction } from './services/notificationListener';
import {
  enqueueNotificationUpsert,
  enqueueNotificationResolution,
  flushNotificationSync,
  mergePendingNotifications,
  getQueuedNotificationOps,
  clearNotificationSyncQueue,
  type CloudNotificationState,
  type NotificationResolutionStatus,
  type NotificationSyncFlushResult,
} from './services/notificationSync';
import { adjustPaymentAccountBalance, applyNotificationCategoryOverride, applyNotificationEditOnce, applyTransactionToAccounts, hasUnmatchedPaymentAccount } from './utils/paymentTransaction';
import { NEW_CASH_ACCOUNT_OPTION, ensureCashAccount } from './utils/cashAccount';
import { reconcileSavedPayments } from './utils/savedPaymentReconciliation';
import { useMarketSnapshot } from './hooks/useMarketSnapshot';
import { loadMarketSnapshot, refreshIntradayQuotes, refreshMutualFundNavs } from './services/marketDataService';
import { loadStockDirectory } from './services/stockDirectoryService';
import { revalueInvestments, type MutualFundNavEntry } from './utils/marketData';
import { resetDuplicateMemory } from './services/notification/DuplicateDetector';
import { newId } from './utils/ids';
import { todayLocalISO, nowLocalTimeHHMM } from './utils/dates';
import { resolveAccountId } from './utils/accountResolver';
import { inferTransactionKind, normalizeTransactions } from './utils/transactionKind';
import { applyAccountSyncRevisions, applyTransactionSyncRevisions, pendingDeletionsToRestore } from './utils/transactionSync';
import { persistFinancialState, readFinancialEpoch, readFinancialState } from './utils/financialState';
import type { AssistantCategoryReview } from './utils/assistantCategory';
import { MoneyLocaleContext } from './hooks/useMoneyFormatter';
import { BackupRestoreData, isFinancialAccount, isTransaction } from './utils/backup';
import { parseCloudSettings, portableSettings } from './utils/cloudSettings';
import { isSavingsGoalArray } from './utils/savingsGoals';
import { formatMoney, getCurrencyLocale } from './utils/money';
import { prepareNotificationAdd } from './services/notificationCategorization';
import { notificationCategoryConfirmation } from './utils/notificationCategoryFeedback';
import { clearCategoryJobs, enqueueCategoryJob } from './utils/notificationCategoryJobs';
import { acknowledgeCategoryReview } from './services/notificationListener';
import { applyCategoryAction, type CategoryAction } from './utils/assistantCategoryActions';
import { deleteMinaChats } from './utils/assistantChatHistory';
import { createPasscodeCredentials, isLegacyPasscodeHash, PasscodeCredentials, verifyPasscode } from './utils/passcode';
import { isBiometricAvailable, isBiometricEnrolled, verifyBiometric } from './services/biometric';
import { deleteAllReceiptAttachments, deleteReceiptAttachmentsForTransaction } from './utils/receiptStorage';
import { 
  LayoutDashboard, 
  ReceiptText, 
  TrendingUp, 
  HandCoins, 
  Building2,
  Sliders, 
  Settings, 
  Lock, 
  Key, 
  Smartphone,
  Bell,
  Fingerprint
} from 'lucide-react';

const DashboardView = lazy(() => import('./components/DashboardView').then((module) => ({ default: module.DashboardView })));
const TransactionsView = lazy(() => import('./components/TransactionsView').then((module) => ({ default: module.TransactionsView })));
const InvestmentsView = lazy(() => import('./components/InvestmentsView').then((module) => ({ default: module.InvestmentsView })));
const LoansView = lazy(() => import('./components/LoansView').then((module) => ({ default: module.LoansView })));
const AccountsView = lazy(() => import('./components/AccountsView').then((module) => ({ default: module.AccountsView })));
const CustomisationsView = lazy(() => import('./components/CustomisationsView').then((module) => ({ default: module.CustomisationsView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((module) => ({ default: module.SettingsView })));
const AdminView = lazy(() => import('./components/AdminView').then((module) => ({ default: module.AdminView })));
const NotificationPromptModal = lazy(() => import('./components/NotificationPromptModal').then((module) => ({ default: module.NotificationPromptModal })));
const SmsSimulatorWidget = lazy(() => import('./components/SmsSimulatorWidget').then((module) => ({ default: module.SmsSimulatorWidget })));
const EditTransactionModal = lazy(() => import('./components/EditTransactionModal').then((module) => ({ default: module.EditTransactionModal })));
const LandingPage = lazy(() => import('./components/LandingPage'));
const ConfirmationModal = lazy(() => import('./components/ConfirmationModal').then((module) => ({ default: module.ConfirmationModal })));
const BudgetPushNotificationBanner = lazy(() => import('./components/BudgetPushNotificationBanner').then((module) => ({ default: module.BudgetPushNotificationBanner })));
const EmiConfirmationPromptModal = lazy(() => import('./components/EmiConfirmationPromptModal').then((module) => ({ default: module.EmiConfirmationPromptModal })));
const AssistantChatModal = lazy(() => import('./components/AssistantChatModal').then((module) => ({ default: module.AssistantChatModal })));

// Max wrong passcode attempts before a cooldown lockout kicks in.
const MAX_PASSCODE_ATTEMPTS = 5;
const PASSCODE_LOCKOUT_MS = 30_000;

function dismissTopDialog(): boolean {
  if (!document.querySelector('[role="dialog"][aria-modal="true"]')) return false;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
}

function ensureMandatoryCategories(cats: Category[]): Category[] {
  let updated = [...cats];
  let changed = false;
  if (!updated.some((c) => c.name.toLowerCase() === 'loans & lends')) {
    updated.push({
      id: 'cat_loans',
      name: 'Loans & Lends',
      type: 'expense',
      iconName: 'HandCoins',
      subcategories: ['EMI Repayment', 'Loan Received', 'Lent Out', 'Repayment Received'],
    });
    changed = true;
  }
  if (!updated.some((c) => c.name.toLowerCase() === 'investment')) {
    updated.push({
      id: 'cat_investment',
      name: 'Investment',
      type: 'investment',
      iconName: 'TrendingUp',
      subcategories: ['Purchase', 'Redemption', 'SIP'],
    });
    changed = true;
  }
  return changed ? updated : cats;
}

export default function App() {
  const reduceMotion = useReducedMotion();
  const assistantModel = useAssistantModel();
  const [assistantOpen, setAssistantOpen] = useState(false);
  // Navigation Tab
  const [activeTab, setActiveTab] = useActivityState<string>('app.tab', () => new URLSearchParams(window.location.search).has('delete-account') ? 'settings' : 'dashboard');
  const [transactionFocusId, setTransactionFocusId] = useState<string | null>(null);
  const [openAssetRequest, setOpenAssetRequest] = useState(0);
  const [openLoanRequest, setOpenLoanRequest] = useState(0);
  const [openProfileRequest, setOpenProfileRequest] = useState(0);
  const [resetSettingsRequest, setResetSettingsRequest] = useState(0);
  const navigateMainTab = (tab: string) => {
    if (tab === 'settings') {
      changeActivity('settings.group', null);
      changeActivity('settings.colorPickerOpen', false);
      changeActivity('settings.customisationOpen', false);
      changeActivity('customisations.menu', true);
      setResetSettingsRequest(request => request + 1);
    }
    setActiveTab(tab);
  };
  const openProfileSettings = () => {
    setOpenProfileRequest(request => request + 1);
    setActiveTab('settings');
  };
  useEffect(attachActivityHistory, []);

  useEffect(() => {
    if (activeTab !== 'loans') setOpenLoanRequest(0);
    if (activeTab !== 'investments') setOpenAssetRequest(0);
    if (activeTab !== 'settings') setOpenProfileRequest(0);
  }, [activeTab]);

  const legacyPasscodeRef = useRef<string | null>(null);
  const migrationRef = useRef<Promise<PasscodeCredentials> | null>(null);
  // App Data with LocalStorage Persistence
  const [settings, setSettings] = useState<UserSettings>(() => {
    const parsed = safeGetJson<(UserSettings & { passcode?: unknown }) | null>(
      'tmf_settings',
      null,
      (value): value is UserSettings & { passcode?: unknown } =>
        typeof value === 'object' && value !== null && !Array.isArray(value)
    );
    if (parsed) {
      const { passcode: legacyPasscode, ...savedSettings } = parsed;
      legacyPasscodeRef.current = typeof legacyPasscode === 'string' ? legacyPasscode : null;
      return {
        ...savedSettings,
        locale: parsed.locale || getCurrencyLocale(parsed.currencyCode),
        sampleDataLoaded: parsed.sampleDataLoaded !== undefined ? parsed.sampleDataLoaded : true,
        skipDeleteConfirmation: parsed.skipDeleteConfirmation !== undefined ? parsed.skipDeleteConfirmation : false,
        skipInvestmentDeleteConfirmation: parsed.skipInvestmentDeleteConfirmation !== undefined ? parsed.skipInvestmentDeleteConfirmation : false,
        skipLoanDeleteConfirmation: parsed.skipLoanDeleteConfirmation !== undefined ? parsed.skipLoanDeleteConfirmation : false,
        autoCollapseExpandOnScroll: parsed.autoCollapseExpandOnScroll !== undefined ? parsed.autoCollapseExpandOnScroll : true,
      };
    }
    return {
      userName: '',
      userEmail: '',
      userPhoto: '',
      currencySymbol: '₹',
      currencyCode: 'INR',
      locale: ['en', 'IN'].join('-'),
      theme: 'dark',
      passcodeEnabled: false,
      locationTracking: false,
      autoExtractSms: false,
      notificationsEnabled: false,
      budgetAlertsEnabled: true,
      sampleDataLoaded: true,
      skipDeleteConfirmation: false,
      skipInvestmentDeleteConfirmation: false,
      skipLoanDeleteConfirmation: false,
      autoCollapseExpandOnScroll: true,
    };
  });

  const resolvedTheme = useResolvedTheme(settings.theme);
  const [financialEpoch, setFinancialEpoch] = useState(() => readFinancialState()?.epoch ?? readFinancialEpoch());

  const [categories, setCategories] = useState<Category[]>(() => {
    const parsed = safeGetJson<Category[]>('tmf_categories', INITIAL_CATEGORIES, Array.isArray);
    const ensured = ensureMandatoryCategories(parsed);
    return ensured;
  });
  const minaCategoriesRef = useRef(categories);
  minaCategoriesRef.current = categories;

  const [accounts, setAccounts] = useState<FinancialAccount[]>(() => {
    const deletedIds = new Set(safeGetStringArray('tmf_deleted_account_ids'));
    const parsed = readFinancialState()?.accounts ?? safeGetJson<FinancialAccount[] | null>('tmf_accounts', null, Array.isArray);
    if (parsed !== null) {
      return parsed.filter((a) => !deletedIds.has(a.id));
    }
    const parsedSettings = safeGetJson<UserSettings | null>(
      'tmf_settings',
      null,
      (value): value is UserSettings => typeof value === 'object' && value !== null && !Array.isArray(value)
    );
    const isLoaded = parsedSettings ? parsedSettings.sampleDataLoaded !== false : true;
    return isLoaded ? INITIAL_ACCOUNTS.filter((a) => !deletedIds.has(a.id)) : [];
  });

  const [transactions, setTransactions] = useState<Transaction[]>(() => {
    const deletedIds = new Set(safeGetStringArray('tmf_deleted_tx_ids'));
    const parsed = readFinancialState()?.transactions ?? safeGetJson<Transaction[] | null>('tmf_transactions', null, Array.isArray);
    if (parsed !== null) {
      return parsed.filter((t) => !deletedIds.has(t.id));
    }
    const parsedSettings = safeGetJson<UserSettings | null>(
      'tmf_settings',
      null,
      (value): value is UserSettings => typeof value === 'object' && value !== null && !Array.isArray(value)
    );
    const isLoaded = parsedSettings ? parsedSettings.sampleDataLoaded !== false : true;
    return isLoaded ? INITIAL_TRANSACTIONS.filter((t) => !deletedIds.has(t.id)) : [];
  });

  const [investments, setInvestments] = useState<InvestmentRecord[]>(() => {
    const deletedIds = new Set(safeGetStringArray('tmf_deleted_investment_ids'));
    const parsed = safeGetJson<InvestmentRecord[] | null>('tmf_investments', null, Array.isArray);
    if (parsed !== null) {
      return parsed.filter((i) => !deletedIds.has(i.id));
    }
    const parsedSettings = safeGetJson<UserSettings | null>(
      'tmf_settings',
      null,
      (value): value is UserSettings => typeof value === 'object' && value !== null && !Array.isArray(value)
    );
    const isLoaded = parsedSettings ? parsedSettings.sampleDataLoaded !== false : true;
    return isLoaded ? INITIAL_INVESTMENTS.filter((i) => !deletedIds.has(i.id)) : [];
  });

  // Daily market valuations: stock closes + IBJA metal rates (published snapshot) and AMFI NAVs.
  const marketSnapshot = useMarketSnapshot();
  const [mutualFundNavs, setMutualFundNavs] = useState<Record<string, MutualFundNavEntry>>({});
  const [marketRefreshing, setMarketRefreshing] = useState(false);
  const [marketRefreshMessage, setMarketRefreshMessage] = useState<string | null>(null);
  const manualMarketRefresh = useRef(false);
  const [nextMarketRefreshAt, setNextMarketRefreshAt] = useState(() => Date.now() + 60 * 60 * 1000);
  const mutualFundSchemeKey = useMemo(
    () =>
      Array.from(
        new Set(
          investments
            .filter((inv) => inv.type === 'Mutual Funds' && inv.status !== 'redeemed' && inv.schemeCode?.trim())
            .map((inv) => inv.schemeCode!.trim())
        )
      )
        .sort()
        .join(','),
    [investments]
  );
  const stockHoldingKey = useMemo(
    () =>
      Array.from(
        new Set(
          investments
            .filter((inv) => inv.type === 'Stocks' && inv.status !== 'redeemed' && inv.symbol?.trim())
            .map((inv) => `${inv.symbol!.trim().toUpperCase()}|${inv.exchange || 'NSE'}`)
        )
      )
        .sort()
        .join(','),
    [investments]
  );

  const refreshMarketData = async () => {
    if (manualMarketRefresh.current) return;
    manualMarketRefresh.current = true;
    setMarketRefreshing(true);
    setMarketRefreshMessage(null);
    const unavailable: string[] = [];
    try {
      const results = await Promise.allSettled([
        loadMarketSnapshot({ force: true }),
        loadStockDirectory({ force: true }),
        refreshIntradayQuotes(stockHoldingKey ? stockHoldingKey.split(',').map((entry) => {
          const [symbol, exchange] = entry.split('|');
          return { symbol, exchange };
        }) : [], { force: true }),
        refreshMutualFundNavs(mutualFundSchemeKey ? mutualFundSchemeKey.split(',') : [], {
          force: true,
          onUnavailable: (code) => unavailable.push(code),
        }).then(setMutualFundNavs),
      ]);
      const failed = results.some((result) => result.status === 'rejected') || unavailable.length > 0;
      setMarketRefreshMessage(failed
        ? 'Some sources could not be refreshed. Last known prices are retained; try again later.'
        : 'Refresh finished. Showing the latest available published prices; intraday quotes are best effort.');
    } finally {
      manualMarketRefresh.current = false;
      setMarketRefreshing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      setNextMarketRefreshAt(Date.now() + 60 * 60 * 1000);
      timer = setTimeout(() => {
        if (document.visibilityState === 'visible') refresh();
      }, 60 * 60 * 1000);
      void loadMarketSnapshot();
      // Full stock list and daily closes: used for stock search and to value holdings.
      void loadStockDirectory();
      if (stockHoldingKey) {
        // Intraday prices via the Supabase function; quietly falls back to the daily snapshot.
        void refreshIntradayQuotes(
          stockHoldingKey.split(',').map((entry) => {
            const [symbol, exchange] = entry.split('|');
            return { symbol, exchange };
          })
        );
      }
      if (mutualFundSchemeKey) {
        void refreshMutualFundNavs(mutualFundSchemeKey.split(',')).then((navs) => {
          if (!cancelled) setMutualFundNavs(navs);
        });
      }
    };
    refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [mutualFundSchemeKey, stockHoldingKey]);

  useEffect(() => {
    // revalueInvestments returns the same array when nothing is newer, so this settles after one pass.
    setInvestments((prev) => revalueInvestments(prev, marketSnapshot, mutualFundNavs).investments);
  }, [marketSnapshot, mutualFundNavs, investments]);

  const [loans, setLoans] = useState<LoanRecord[]>(() => {
    const deletedIds = new Set(safeGetStringArray('tmf_deleted_loan_ids'));
    const parsed = safeGetJson<LoanRecord[] | null>('tmf_loans', null, Array.isArray);
    if (parsed !== null) {
      return parsed.filter((l) => !deletedIds.has(l.id));
    }
    const parsedSettings = safeGetJson<UserSettings | null>(
      'tmf_settings',
      null,
      (value): value is UserSettings => typeof value === 'object' && value !== null && !Array.isArray(value)
    );
    const isLoaded = parsedSettings ? parsedSettings.sampleDataLoaded !== false : true;
    return isLoaded ? INITIAL_LOANS.filter((l) => !deletedIds.has(l.id)) : [];
  });

  const [savingsGoals, setSavingsGoals] = useState<SavingsGoal[]>(() =>
    safeGetJson<SavingsGoal[]>('tmf_savings_goals', [], isSavingsGoalArray)
  );

  // Pending SMS / UPI Intercepted Notifications Queue
  const [pendingNotifications, setPendingNotifications] = useState<ParsedNotification[]>(() => {
    return safeGetJson<ParsedNotification[]>('tmf_pending_notifications', [], Array.isArray);
  });
  const [notificationHistory, setNotificationHistory] = useState(() =>
    safeGetJson<NotificationHistoryEntry[]>('tmf_notification_history', [], isNotificationHistory));
  const notificationHistoryRef = useRef(notificationHistory);
  const recordNotificationHistory = (entry: NotificationHistoryEntry) => {
    const next = updateNotificationHistory(notificationHistoryRef.current, entry);
    if (!safeSetItem('tmf_notification_history', JSON.stringify(next))) return;
    notificationHistoryRef.current = next;
    setNotificationHistory(next);
  };
  const recordExtractedHistory = (notification: ParsedNotification, status: 'pending' | 'added' | 'ignored' = 'pending', transactionId?: string) => {
    recordNotificationHistory({
      id: notification.id, kind: 'extracted', title: notification.payeeOrPayer,
      message: `${notification.type === 'credit' ? 'Credit' : 'Debit'} ${notification.amount} · ${notification.category} · ${notification.date} ${notification.time}`,
      timestamp: Date.parse(`${notification.date}T${notification.time}`) || Date.now(), status,
      notification, ...(transactionId ? { transactionId } : {}),
    });
  };
  const interceptorState = useRef({ transactions, pendingNotifications, settings });
  interceptorState.current = { transactions, pendingNotifications, settings };
  const [paymentActions, setPaymentActions] = useState<InterceptedPayment[]>([]);
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [accountSuggestion, setAccountSuggestion] = useState<{ id: string; last4: string; bankName: string; type: FinancialAccount['type'] } | null>(null);
  const [ignoredAccountSuggestions, setIgnoredAccountSuggestions] = useState(() => safeGetStringArray('tmf_ignored_account_suggestions'));
  const [accountActions, setAccountActions] = useState<AccountSuggestionAction[]>([]);

  // Modals & UI States
  const mainScrollRef = useRef<HTMLElement>(null);
  const [isAppLoading, setIsAppLoading] = useState<boolean>(true);

  // Real Supabase Auth session state. This — not a locally-forgeable
  // localStorage flag — is what actually gates access to the app. Every user
  // shares one Supabase backend (see services/supabaseClient.ts); RLS keeps
  // their data private based on this session's real JWT.
  const [authUser, setAuthUser] = useState<{ id: string; name: string; email: string } | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [publicAuthMode, setPublicAuthMode] = useState<'login' | 'register' | 'mfa' | null>(() =>
    new URLSearchParams(window.location.search).has('delete-account') ? 'login' : null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(false);
  const passwordRecoveryRef = useRef(false);
  const isAuthenticated = Boolean(authUser);
  const [isAdmin, setIsAdmin] = useState(false);
  const authUserId = authUser?.id ?? null;
  // In-app prompts and alerts wait until this device's first-login setup and walkthrough finish.
  const [onboardedOwner, setOnboardedOwner] = useState<string | null>(null);
  const onboardingComplete = Boolean(authUserId)
    && (onboardedOwner === authUserId || isOnboardingComplete(authUserId as string));
  // Admin UI visibility only; every admin RPC re-checks authorization server-side.
  useEffect(() => {
    setIsAdmin(false);
    if (!authUserId) return;
    let active = true;
    void checkIsAdmin().then((admin) => { if (active) setIsAdmin(admin); }).catch(() => undefined);
    const beat = (newSession: boolean) => {
      void recordActivity(Capacitor.getPlatform(), __APP_VERSION__, newSession).catch(() => undefined);
    };
    beat(true);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') beat(false); }, 5 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [authUserId]);
  const historyUserRef = useRef<string | null>(null);
  useEffect(() => {
    const userId = authUser?.id || null;
    if (historyUserRef.current && historyUserRef.current !== userId) resetActivityHistory();
    historyUserRef.current = userId;
  }, [authUser?.id]);

  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState<boolean>(false);
  const [openCategoryReview, setOpenCategoryReview] = useState(false);
  const [categoryReviewOpenRequest, setCategoryReviewOpenRequest] = useState<string | null>(null);
  const [isSimulatorOpen, setIsSimulatorOpen] = useState<boolean>(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [editingTransaction, setEditingTransaction] = useState<Partial<Transaction> | null>(null);
  const [modalInitialCategoryType, setModalInitialCategoryType] = useState<CategoryType>('Expense');
  const [topBarToast, setTopBarToast] = useState<ToastMessage | null>(null);
  const [activeBudgetPushAlert, setActiveBudgetPushAlert] = useState<BudgetAlertPayload | null>(null);
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);
  const [isEmiModalOpen, setIsEmiModalOpen] = useState<boolean>(false);

  const pendingEmiRequests: EmiConfirmationRequest[] = useMemo(() => {
    const today = todayLocalISO();
    const reqs: EmiConfirmationRequest[] = [];
    loans.forEach((loan) => {
      if (loan.status === 'repaid' || loan.remainingAmount <= 0 || !loan.schedule) return;
      loan.schedule.forEach((inst) => {
        if (inst.status === 'pending_confirmation' || (inst.status === 'scheduled' && inst.dueDate <= today)) {
          reqs.push({
            id: `emi_req_${loan.id}_${inst.installmentNumber}`,
            loanId: loan.id,
            installmentNumber: inst.installmentNumber,
            loanTitle: loan.title || loan.personOrBank,
            lenderOrBank: loan.personOrBank,
            amount: inst.emiAmount,
            dueDate: inst.dueDate,
            linkedAccountId: inst.paymentAccountId || loan.linkedAccountId,
            status: 'pending',
            createdAt: new Date().toISOString(),
          });
        }
      });
    });
    return reqs.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [loans]);

  const showToast = (
    text: string,
    type: 'success' | 'info' | 'warning' | 'error' = 'success',
    duration = 3200
  ) => {
    setTopBarToast({
      id: newId('toast'),
      text,
      type,
      duration,
    });
  };

  const requireOnlineForTransactionChange = () => {
    if (navigator.onLine !== false) return true;
    showToast('Connect to the internet to edit or delete transactions.', 'warning');
    return false;
  };

  const [isUnlocked, setIsUnlocked] = useState<boolean>(() => {
    return !settings.passcodeEnabled;
  });
  const [passcodeMigrationPending, setPasscodeMigrationPending] = useState(legacyPasscodeRef.current !== null);
  const [passcodeMigrationError, setPasscodeMigrationError] = useState(false);
  const [migrationRetry, setMigrationRetry] = useState(0);
  const [passcodeBusy, setPasscodeBusy] = useState(false);
  const passcodeBusyRef = useRef(false);
  const [passcodeOperationError, setPasscodeOperationError] = useState('');
  const previouslyEnabledRef = useRef(settings.passcodeEnabled);
  const storageWarningTimeRef = useRef(0);
  const [inputPasscode, setInputPasscode] = useState<string>('');
  const [passcodeError, setPasscodeError] = useState<boolean>(false);
  const [passcodeAttempts, setPasscodeAttempts] = useState<number>(0);
  const [passcodeLockedUntil, setPasscodeLockedUntil] = useState<number>(() => {
    const saved = safeGetItem('tmf_passcode_lock_until');
    const until = saved ? parseInt(saved, 10) : 0;
    return until > Date.now() ? until : 0;
  });
  const [passcodeLockRemaining, setPasscodeLockRemaining] = useState<number>(0);
  // Guards against duplicate concurrent cloud-data fetches (initial mount + auth success can both fire)
  const cloudLoadInFlightRef = useRef<boolean>(false);
  const cloudGenerationRef = useRef(0);
  const [cloudHydrated, setCloudHydrated] = useState<boolean>(false);
  const transactionDeletesInFlight = useRef(new Set<string>());
  const accountDeletesInFlight = useRef(new Set<string>());
  const lastPushedRef = useRef<Record<string, string>>({});
  // Surfaces the most recent backend sync outcome (success or a real error
  // message) so failures are visible instead of vanishing into the console.
  const [syncStatus, setSyncStatus] = useState<{ collection: string; success: boolean; error?: string; warning?: string; schemaOutdated?: boolean; timestamp: number } | null>(null);
  // Schema-outdated warnings are shown once per session so a stale cloud schema
  // doesn't nag on every debounced sync.
  const schemaWarningShownRef = useRef(false);
  // Set when a sync failed because we were offline; cleared by the online retry.
  const pendingRetryRef = useRef(false);
  const [lastSettingsSyncAt, setLastSettingsSyncAt] = useState<number | null>(null);
  const [preferencesRevision, setPreferencesRevision] = useState(0);
  const preferencesSyncInFlight = useRef<Promise<SyncResult> | null>(null);

  const acknowledgeCloudDeletion = (key: string, ids: string[], result: SyncResult): boolean => {
    if (!result.success) {
      setSyncStatus({ collection: 'cloud-delete', ...result, timestamp: Date.now() });
      return false;
    }
    removeDeletedIds(key, ids);
    return true;
  };

  const trackDeletedIds = (key: string, ids: string[]): string[] => {
    const pending = new Set(safeGetStringArray(key));
    ids.forEach(id => pending.add(id));
    const result = Array.from(pending);
    safeSetItem(key, JSON.stringify(result));
    return result;
  };

  // Helper to open modal with contextual Category Type based on active tab
  const handleOpenAddModal = (overrideCategoryType?: CategoryType) => {
    let catType: CategoryType = 'Expense';
    if (overrideCategoryType) {
      catType = overrideCategoryType;
    } else if (activeTab === 'investments') {
      catType = 'Investment';
    } else if (activeTab === 'loans') {
      catType = 'Loan & Lend';
    } else {
      catType = 'Expense';
    }
    setModalInitialCategoryType(catType);
    setEditingTransaction(null);
    setIsAddModalOpen(true);
  };

  const handleEditTransaction = (tx: Transaction) => {
    if (!requireOnlineForTransactionChange()) return;
    if (transactionDeletesInFlight.current.has(tx.id)) {
      showToast('Wait for this transaction deletion to finish.', 'warning');
      return;
    }
    setModalInitialCategoryType(tx.type === 'credit' ? 'Income' : 'Expense');
    setEditingTransaction(tx);
    setIsAddModalOpen(true);
  };

  useEffect(() => {
    const handleStorageFailure = (event: Event) => {
      if (Date.now() - storageWarningTimeRef.current < 5000) return;
      storageWarningTimeRef.current = Date.now();
      const message = event.type === STORAGE_READ_FAILED_EVENT
        ? 'Saved local data could not be read. A recovery copy was attempted; export your backup before resetting data.'
        : 'Local storage is full — changes may not persist';
      queueMicrotask(() => showToast(message, 'warning'));
    };
    window.addEventListener(STORAGE_WRITE_FAILED_EVENT, handleStorageFailure);
    window.addEventListener(STORAGE_READ_FAILED_EVENT, handleStorageFailure);
    if (consumePendingStorageReadFailure()) {
      handleStorageFailure(new Event(STORAGE_READ_FAILED_EVENT));
    }
    return () => {
      window.removeEventListener(STORAGE_WRITE_FAILED_EVENT, handleStorageFailure);
      window.removeEventListener(STORAGE_READ_FAILED_EVENT, handleStorageFailure);
    };
  }, []);

  useEffect(() => {
    if (legacyPasscodeRef.current === null) return;
    let active = true;
    migrationRef.current ??= createPasscodeCredentials(legacyPasscodeRef.current);
    migrationRef.current.then(credentials => {
      if (!active) return;
      legacyPasscodeRef.current = null;
      setSettings(previous => ({ ...previous, ...credentials }));
      setPasscodeMigrationPending(false);
    }).catch(error => {
      if (!active) return;
      console.warn('Could not migrate legacy passcode:', error);
      migrationRef.current = null;
      setPasscodeMigrationError(true);
    });
    return () => { active = false; };
  }, [migrationRetry]);

  useEffect(() => {
    if (!settings.passcodeEnabled || !previouslyEnabledRef.current) {
      setIsUnlocked(true);
    }
    previouslyEnabledRef.current = settings.passcodeEnabled;
  }, [settings.passcodeEnabled]);

  // Sync state changes to local storage
  useEffect(() => {
    if (passcodeMigrationPending) return;
    safeSetItem('tmf_settings', JSON.stringify(settings));
  }, [settings, passcodeMigrationPending]);

  // Each tab is a separate page: start it at the top instead of inheriting the
  // previous tab's scroll offset.
  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeTab]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    void Promise.all([
      StatusBar.setOverlaysWebView({ overlay: false }),
      StatusBar.setBackgroundColor({ color: resolvedTheme === 'light' ? '#f4f4f6' : '#09090c' }),
      StatusBar.setStyle({ style: resolvedTheme === 'light' ? StatusBarStyle.Dark : StatusBarStyle.Light }),
    ]).catch((error) => console.warn('Could not configure the native status bar:', error));
  }, [resolvedTheme]);

  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return;
    let active = true;
    let removeListener: (() => void) | undefined;

    void CapacitorApp.addListener('backButton', () => {
      if (!active) return;
      if (activityHistory.canGoBack && !(settings.passcodeEnabled && !isUnlocked)) {
        window.history.back();
      } else if (confirmConfig) {
        setConfirmConfig(null);
      } else if (activeBudgetPushAlert) {
        setActiveBudgetPushAlert(null);
      } else if (isSimulatorOpen) {
        setIsSimulatorOpen(false);
      } else if (isEmiModalOpen) {
        setIsEmiModalOpen(false);
      } else if (isNotificationModalOpen) {
        setOpenCategoryReview(false);
        setIsNotificationModalOpen(false);
      } else if (isAddModalOpen || editingTransaction) {
        setIsAddModalOpen(false);
        setEditingTransaction(null);
        setEditingPaymentId(null);
      } else if (dismissTopDialog()) {
        return;
      } else if (settings.passcodeEnabled && !isUnlocked) {
        void CapacitorApp.exitApp();
      } else {
        void CapacitorApp.exitApp();
      }
    }).then((listener) => {
      if (active) removeListener = () => { void listener.remove(); };
      else void listener.remove();
    }).catch((error) => console.warn('Could not register Android back navigation:', error));

    return () => {
      active = false;
      removeListener?.();
    };
  }, [
    activeBudgetPushAlert,
    confirmConfig,
    editingTransaction,
    isAddModalOpen,
    isEmiModalOpen,
    isNotificationModalOpen,
    isSimulatorOpen,
    isUnlocked,
    settings.passcodeEnabled,
  ]);

  // One-time local migration: back-fill `kind` and canonical `accountId` on
  // records created before those fields existed.
  useEffect(() => {
    setTransactions((prev) => normalizeTransactions(prev, accounts));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme sync to HTML element; user-visible switches spread from the pressed control.
  const appliedThemeRef = useRef<'light' | 'dark' | null>(null);
  useLayoutEffect(() => {
    const next = resolvedTheme === 'light' ? 'light' : 'dark';
    const previous = appliedThemeRef.current;
    appliedThemeRef.current = next;
    if (previous === null || previous === next) applyThemeClass(document.documentElement, next);
    else transitionTheme(document, next, prefersReducedMotion());
  }, [resolvedTheme]);

  useEffect(() => {
    applyUiPalette(document.documentElement, settings.colorPalette);
  }, [settings.colorPalette]);

  const handleToggleTheme = () => {
    setSettings((prev) => ({
      ...prev,
      theme: resolvedTheme === 'light' ? 'dark' : 'light',
    }));
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsAppLoading(false);
    }, 1100);
    return () => clearTimeout(timer);
  }, []);

  // Cloud sync only ever runs for a real, signed-in user against the shared
  // backend — there is no per-user Supabase URL/Key to "connect" anymore.
  const cloudReady = isCloudBackendConfigured() && isAuthenticated;
  const promptsReady = onboardingComplete && isUnlocked && !isAppLoading && !authLoading
    && (!cloudReady || cloudHydrated);
  const assistantCategorization = useAssistantCategorization({
    runtime: assistantModel.runtime,
    enabled: assistantModel.enabled,
    installed: assistantModel.installed,
    supported: assistantModel.supported,
    canProcess: isUnlocked && !isAppLoading && !authLoading && onboardingComplete
      && Boolean(authUser?.id) && safeGetItem('tmf_cache_owner') === authUser?.id,
    owner: authUser?.id,
    financialEpoch,
    transactions,
    categories,
    cloudReady,
    cloudHydrated,
    setTransactions,
    notify: (text, type) => setTopBarToast({
      id: newId('toast'), text, type, duration: 5000,
      ...(type !== 'success' ? { action: { label: 'Pending review', onClick: () => {
        setAssistantOpen(false);
        setOpenCategoryReview(true);
        setIsNotificationModalOpen(true);
      } } } : {}),
    }),
    moneyOptions: { symbol: settings.currencySymbol, locale: settings.locale },
  });

  useEffect(() => {
    if (!categoryReviewOpenRequest || !promptsReady) return;
    setOpenCategoryReview(true);
    setIsNotificationModalOpen(true);
    void acknowledgeCategoryReview(categoryReviewOpenRequest).then(() => setCategoryReviewOpenRequest(null))
      .catch(() => showToast('Could not acknowledge category review. It remains available in the notification bell.', 'error'));
  }, [categoryReviewOpenRequest, promptsReady]);

  useEffect(() => {
    const changed = () => setPreferencesRevision(value => value + 1);
    window.addEventListener(PREFERENCES_CHANGED_EVENT, changed);
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener(PREFERENCES_CHANGED_EVENT, changed);
      window.removeEventListener('storage', changed);
    };
  }, []);

  const recordSettingsSync = (userId: string) => {
    const timestamp = Date.now();
    safeSetItem(`tmf_settings_last_sync_${userId}`, String(timestamp));
    setLastSettingsSyncAt(timestamp);
  };

  useEffect(() => {
    if (!cloudReady || !cloudHydrated || !authUser) return;
    let preferences;
    try {
      preferences = parseCloudSettings({
        settings: portableSettings(settings),
        smartRules: safeGetJson<unknown>('tmf_smart_rules', null),
      });
    } catch (error) {
      reportSyncResult('settings', { success: false, error: error instanceof Error ? error.message : 'Invalid preferences.' });
      return;
    }
    const snapshot = JSON.stringify(preferences);
    const generation = cloudGenerationRef.current;
    const pendingKey = `tmf_settings_pending_${authUser.id}`;
    if (lastPushedRef.current.preferences === snapshot && !preferencesSyncInFlight.current && !safeGetItem(pendingKey)) return;
    if (!safeSetItem(pendingKey, snapshot)) {
      reportSyncResult('settings', { success: false, error: 'Could not save pending settings on this device. Please retry.' });
      return;
    }
    let active = true;
    let retryCount = 0;
    let timer: ReturnType<typeof setTimeout>;
    const pushPreferences = async () => {
      if (!active || generation !== cloudGenerationRef.current) return;
      if (!navigator.onLine) {
        reportSyncResult('settings', { success: false, error: 'Offline — settings saved on this device and will sync when you reconnect.' });
        return;
      }
      if (preferencesSyncInFlight.current) {
        timer = setTimeout(() => { void pushPreferences(); }, 600);
        return;
      }
      const upload = syncSettingsToSupabase(preferences);
      preferencesSyncInFlight.current = upload;
      try {
        const result = await upload;
        if (generation !== cloudGenerationRef.current) return;
        reportSyncResult('settings', result);
        if (result.success) {
          lastPushedRef.current.preferences = snapshot;
          if (safeGetItem(pendingKey) === snapshot) safeSetItem(pendingKey, '');
          recordSettingsSync(authUser.id);
        } else if (active && retryCount < 3) {
          retryCount++;
          timer = setTimeout(() => { void pushPreferences(); }, 5000 * retryCount);
        }
      } finally {
        preferencesSyncInFlight.current = null;
        // A newer edit may have arrived while this upload was in flight.
        if (generation === cloudGenerationRef.current && safeGetItem(pendingKey) && safeGetItem(pendingKey) !== snapshot) {
          setPreferencesRevision(value => value + 1);
        }
      }
    };
    timer = setTimeout(() => { void pushPreferences(); }, 600);
    return () => { active = false; clearTimeout(timer); };
  }, [settings, cloudReady, cloudHydrated, authUser?.id, preferencesRevision]);

  const reportSyncResult = (collection: string, result: SyncResult) => {
    const timestamp = Date.now();
    if (!result.success) {
      // Remember that something failed so we can retry as soon as connectivity returns.
      if (/offline|unreachable/i.test(result.error || '')) pendingRetryRef.current = true;
      setSyncStatus({ collection, ...result, timestamp });
      return;
    }
    if (result.warning && !schemaWarningShownRef.current) {
      schemaWarningShownRef.current = true;
      setSyncStatus({ collection, success: true, warning: result.warning, schemaOutdated: result.schemaOutdated, timestamp });
      return;
    }
    // Keep a visible schema warning on screen until the user dismisses it.
    setSyncStatus((prev) => ((prev?.success && prev.warning)
      || (prev?.collection === 'financial records' && !prev.success && collection !== 'financial records')
      ? prev : { collection, success: true, timestamp }));
  };

  // Applies the authoritative cloud snapshot of SMS-parser payment reviews:
  // entries resolved on another device disappear here (so they can never be
  // re-added and double-apply balances), and entries parsed on another device
  // become reviewable on this one.
  const applyCloudNotificationState = (state: CloudNotificationState, knownTransactionIds?: ReadonlySet<string>) => {
    const local = interceptorState.current.pendingNotifications;
    const merge = mergePendingNotifications(local, state, getQueuedNotificationOps(), (transactionId) =>
      (knownTransactionIds?.has(transactionId) ?? false)
      || interceptorState.current.transactions.some((tx) => tx.id === transactionId));
    // Payments already recorded locally: tombstone them so no device re-adds them.
    merge.selfHealed.forEach((id) => enqueueNotificationResolution(id, 'added'));
    // Reviews only this device knows (e.g. parsed before cross-device sync
    // shipped): upload them so every other signed-in device can review them.
    merge.toUpload.forEach((notification) => enqueueNotificationUpsert(notification));
    if (merge.selfHealed.length > 0 || merge.toUpload.length > 0) void flushNotificationSync();
    if (!merge.changed) return;
    if (!safeSetItem('tmf_pending_notifications', JSON.stringify(merge.next))) return;
    interceptorState.current.pendingNotifications = merge.next;
    setPendingNotifications(merge.next);
    merge.removed.forEach(({ notification, status }) => {
      recordExtractedHistory(notification, status);
      void resolveInterceptedPayment(notification.id).catch((error) =>
        console.warn('Could not dismiss payment resolved on another device:', error));
    });
  };

  const handleNotificationFlushResult = (result: NotificationSyncFlushResult, generation: number, knownTransactionIds?: ReadonlySet<string>) => {
    if (generation !== cloudGenerationRef.current) return;
    if (result.success && result.state) applyCloudNotificationState(result.state, knownTransactionIds);
    if (result.conflicts && result.conflicts.length > 0) {
      showToast('A payment review was already handled on another device. Check Transactions for duplicates.', 'warning');
    }
    if (!result.success && result.schemaOutdated) {
      reportSyncResult('payment reviews', { success: false, error: result.error, schemaOutdated: true });
    }
  };

  /** Queues a review resolution for the cloud and pushes it in the background. */
  const queueNotificationResolution = (id: string, status: NotificationResolutionStatus, notification?: ParsedNotification) => {
    enqueueNotificationResolution(id, status, notification);
    const generation = cloudGenerationRef.current;
    void flushNotificationSync().then((result) => handleNotificationFlushResult(result, generation));
  };

  /** Queues a new/updated pending review for the cloud and pushes it in the background. */
  const queueNotificationUpsert = (notification: ParsedNotification) => {
    enqueueNotificationUpsert(notification);
    const generation = cloudGenerationRef.current;
    void flushNotificationSync().then((result) => handleNotificationFlushResult(result, generation));
  };

  useEffect(() => {
    safeSetItem('tmf_categories', JSON.stringify(categories));
    if (!cloudReady || !cloudHydrated) return;
    const snapshot = JSON.stringify(categories);
    if (lastPushedRef.current['categories'] === snapshot) return;

    const timer = setTimeout(() => {
      lastPushedRef.current['categories'] = snapshot;
      syncCategoriesToSupabase(categories).then((result) => reportSyncResult('categories', result));
    }, 400);

    return () => clearTimeout(timer);
  }, [categories, cloudReady, cloudHydrated]);

  const syncFinancialStateAndApplyRevisions = async (records: Transaction[], accountRecords: FinancialAccount[]): Promise<SyncResult> => {
    const generation = cloudGenerationRef.current;
    const result = await syncFinancialStateToSupabase(records, accountRecords, [], financialEpoch, authUser?.id);
    if (generation !== cloudGenerationRef.current) return { success: false, error: 'Account changed during financial sync. Retry after signing in.' };
    if (result.success && result.transactionRevisions && result.accountRevisions) {
      const { transactionRevisions, accountRevisions } = result;
      lastPushedRef.current.transactions = JSON.stringify(applyTransactionSyncRevisions(records, transactionRevisions));
      lastPushedRef.current.accounts = JSON.stringify(applyAccountSyncRevisions(accountRecords, accountRevisions));
      setTransactions(current => applyTransactionSyncRevisions(current, transactionRevisions));
      setAccounts(current => applyAccountSyncRevisions(current, accountRevisions));
    }
    return result;
  };

  useEffect(() => {
    if (isCloudBackendConfigured() && (!cloudReady || !cloudHydrated)) return;
    const pending = lastPushedRef.current.transactions !== JSON.stringify(transactions)
      || lastPushedRef.current.accounts !== JSON.stringify(accounts);
    if (!persistFinancialState({ owner: authUser?.id || '', accounts, transactions, pending, epoch: financialEpoch })) {
      showToast('Financial changes could not be saved on this device. Keep the app open; check storage or reload if the account was reset.', 'error');
      return;
    }
    if (!cloudReady || !cloudHydrated) return;
    if (!pending) return;
    const timer = setTimeout(() => {
      void syncFinancialStateAndApplyRevisions(transactions, accounts).then((result) => reportSyncResult('financial records', result));
    }, 400);
    return () => clearTimeout(timer);
  }, [transactions, accounts, cloudReady, cloudHydrated, financialEpoch, authUser?.id]);

  useEffect(() => {
    safeSetItem('tmf_investments', JSON.stringify(investments));
    if (!cloudReady || !cloudHydrated) return;
    const snapshot = JSON.stringify(investments);
    if (lastPushedRef.current['investments'] === snapshot) return;

    const timer = setTimeout(() => {
      lastPushedRef.current['investments'] = snapshot;
      syncInvestmentsToSupabase(investments).then((result) => reportSyncResult('investments', result));
    }, 400);

    return () => clearTimeout(timer);
  }, [investments, cloudReady, cloudHydrated]);

  useEffect(() => {
    safeSetItem('tmf_loans', JSON.stringify(loans));
    if (!cloudReady || !cloudHydrated) return;
    const snapshot = JSON.stringify(loans);
    if (lastPushedRef.current['loans'] === snapshot) return;

    const timer = setTimeout(() => {
      lastPushedRef.current['loans'] = snapshot;
      syncLoansToSupabase(loans).then((result) => reportSyncResult('loans', result));
    }, 400);

    return () => clearTimeout(timer);
  }, [loans, cloudReady, cloudHydrated]);

  useEffect(() => {
    safeSetItem('tmf_savings_goals', JSON.stringify(savingsGoals));
  }, [savingsGoals]);

  // Manually re-runs every sync call immediately and reports aggregated result
  // — lets the user verify right now whether the backend connection actually
  // works, instead of waiting for the next silent background attempt.
  const handleForceSyncNow = async (): Promise<{ success: boolean; error?: string; warning?: string }> => {
    if (!cloudReady) return { success: false, error: 'Sign in to sync settings to cloud.' };
    if (!cloudHydrated) return { success: false, error: 'Wait for cloud data to finish loading before syncing.' };
    const generation = cloudGenerationRef.current;
    let preferences;
    try {
      preferences = parseCloudSettings({
        settings: portableSettings(settings),
        smartRules: safeGetJson<unknown>('tmf_smart_rules', null),
      });
    } catch (error) {
      console.error('Could not prepare settings for sync:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Could not prepare settings for sync.' };
    }
    const syncManualPreferences = async (): Promise<SyncResult> => {
      while (preferencesSyncInFlight.current) await preferencesSyncInFlight.current;
      if (generation !== cloudGenerationRef.current) {
        return { success: false, error: 'Account changed during sync. Sign in and retry.' };
      }
      const upload = syncSettingsToSupabase(preferences);
      preferencesSyncInFlight.current = upload;
      try {
        return await upload;
      } finally {
        preferencesSyncInFlight.current = null;
      }
    };
    const results = await Promise.all([
      syncManualPreferences(),
      syncCategoriesToSupabase(categories),
      syncFinancialStateAndApplyRevisions(transactions, accounts),
      syncInvestmentsToSupabase(investments),
      syncLoansToSupabase(loans),
      flushNotificationSync(true).then((result): SyncResult => {
        handleNotificationFlushResult(result, generation);
        return { success: result.success, error: result.error, schemaOutdated: result.schemaOutdated };
      }),
    ]);
    const failed = results.find((r) => !r.success);
    if (generation !== cloudGenerationRef.current) return { success: false, error: 'Account changed during sync. Sign in and retry.' };
    if (results[0].success && authUser) {
      lastPushedRef.current.preferences = JSON.stringify(preferences);
      const pendingKey = `tmf_settings_pending_${authUser.id}`;
      if (safeGetItem(pendingKey) === JSON.stringify(preferences)) safeSetItem(pendingKey, '');
      recordSettingsSync(authUser.id);
    }
    if (authUser && safeGetItem(`tmf_settings_pending_${authUser.id}`)) {
      setPreferencesRevision(value => value + 1);
    }
    if (failed) {
      setSyncStatus({ collection: 'manual sync', success: false, error: failed.error, timestamp: Date.now() });
      return { success: false, error: failed.error };
    }
    const warning = results.map((result) => result.warning).filter(Boolean).join(' ') || undefined;
    setSyncStatus({ collection: 'manual sync', success: true, warning, timestamp: Date.now() });
    return { success: true, warning };
  };

  // When connectivity returns after an offline failure, push everything once
  // so changes made offline aren't stranded until the next edit.
  useEffect(() => {
    if (!cloudReady) return;
    const handleOnline = () => {
      setPreferencesRevision(value => value + 1);
      if (!cloudHydrated) {
        void loadCloudData();
        return;
      }
      pendingRetryRef.current = false;
      handleForceSyncNow().then((result) => {
        if (result.success) showToast('Back online — changes synced to cloud.', 'success');
      });
    };
    window.addEventListener('online', handleOnline);
    const handleResume = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        setPreferencesRevision(value => value + 1);
        if (cloudHydrated) {
          // Pick up reviews parsed or resolved on other devices while backgrounded.
          const generation = cloudGenerationRef.current;
          void flushNotificationSync(true).then((result) => handleNotificationFlushResult(result, generation));
        }
      }
    };
    document.addEventListener('visibilitychange', handleResume);
    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleResume);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudReady, cloudHydrated, settings, categories, accounts, transactions, investments, loans]);

  // Shared cloud data loader. Guarded by a ref so the initial-mount fetch and
  // the post-auth fetch can never run concurrently and race/overwrite each other.
  const loadCloudData = async () => {
    const generation = cloudGenerationRef.current;
    const load = async () => {
      if (generation !== cloudGenerationRef.current) return;
      await loadCloudDataWithLock();
    };
    if (navigator.locks) return navigator.locks.request('minarth-account-cloud-write', load);
    return load();
  };

  const loadCloudDataWithLock = async () => {
    if (cloudLoadInFlightRef.current) return;
    cloudLoadInFlightRef.current = true;
    const generation = cloudGenerationRef.current;
    setCloudHydrated(false);
    let fetchThrewError = false;
    try {
      const local = readFinancialState();
      if (local?.pending && local.owner === authUser?.id) {
        if (!local.epoch) throw new Error('Pending records predate the financial sync generation. Export a backup before loading cloud records.');
        const recovery = await syncFinancialStateToSupabase(local.transactions, local.accounts, [], local.epoch, local.owner);
        if (generation !== cloudGenerationRef.current) return;
        if (!recovery.success || !recovery.transactionRevisions || !recovery.accountRevisions) {
          throw new Error(recovery.error || 'Could not recover pending financial changes. Your local records were kept.');
        }
        if (!persistFinancialState({
          ...local, pending: false,
          transactions: applyTransactionSyncRevisions(local.transactions, recovery.transactionRevisions),
          accounts: applyAccountSyncRevisions(local.accounts, recovery.accountRevisions),
        })) throw new Error('Could not persist recovered financial changes.');
      }
      const [financialState, cloudCat, cloudInv, cloudLoans, tombstones] = await Promise.all([
        fetchFinancialStateFromSupabase(),
        fetchCategoriesFromSupabase(),
        fetchInvestmentsFromSupabase(),
        fetchLoansFromSupabase(),
        fetchCloudTombstones(),
      ]);
      const { transactions: cloudTx, accounts: cloudAcc } = financialState;
      tombstones.transactions = financialState.deletedTransactions;
      tombstones.accounts = financialState.deletedAccounts;
      if (generation !== cloudGenerationRef.current) return;
      if (!safeSetItem('tmf_financial_epoch', JSON.stringify(financialState.epoch))) {
        throw new Error('Could not save the financial sync generation on this device.');
      }
      setFinancialEpoch(financialState.epoch);

      try {
        const cloudPreferences = await fetchSettingsFromSupabase();
        if (generation !== cloudGenerationRef.current) return;
        const pending = authUser ? safeGetItem(`tmf_settings_pending_${authUser.id}`) : null;
        const preferences = pending ? parseCloudSettings(JSON.parse(pending)) : cloudPreferences;
        if (preferences) {
          if (!pending) lastPushedRef.current.preferences = JSON.stringify(preferences);
          setSettings((previous) => ({
            ...previous,
            userName: authUser?.name || '',
            userPhoto: '',
            ...preferences.settings,
            userEmail: authUser?.email || '',
          }));
          safeSetItem('tmf_smart_rules', JSON.stringify(preferences.smartRules ?? []));
        } else {
          setSettings(previous => ({ ...previous, userName: authUser?.name || '', userEmail: authUser?.email || '', userPhoto: '' }));
        }
      } catch (error) {
        fetchThrewError = true;
        console.error('Could not restore cloud settings:', error);
        setSyncStatus({ collection: 'settings', success: false, error: 'Could not load your private settings. Retry or sign out.', timestamp: Date.now() });
        showToast(error instanceof Error ? error.message : 'Could not restore cloud settings.', 'error');
      }

      if (cloudTx === null || cloudAcc === null || cloudCat === null || cloudInv === null || cloudLoans === null) {
        throw new Error('Could not load cloud data — local changes are not being pushed');
      }

      // Rows deleted on another device arrive as tombstones: remember them
      // locally so this device drops its copy and never re-uploads it.
      const mergeTombstones = (key: string, ids: string[]) => {
        if (ids.length === 0) return;
        const merged = new Set([...safeGetStringArray(key), ...ids]);
        safeSetItem(key, JSON.stringify(Array.from(merged)));
      };
      mergeTombstones('tmf_deleted_tx_ids', tombstones.transactions);
      mergeTombstones('tmf_deleted_account_ids', tombstones.accounts);
      mergeTombstones('tmf_deleted_investment_ids', tombstones.investments);
      mergeTombstones('tmf_deleted_loan_ids', tombstones.loans);

      const isSampleLoaded = cloudTx.some(transaction => isSampleRecordId(transaction.id, SAMPLE_TRANSACTION_IDS))
        || cloudAcc.some(account => isSampleRecordId(account.id, SAMPLE_ACCOUNT_IDS))
        || cloudInv.some(investment => isSampleRecordId(investment.id, SAMPLE_INVESTMENT_IDS))
        || cloudLoans.some(loan => isSampleRecordId(loan.id, SAMPLE_LOAN_IDS));
      setSettings(previous => ({ ...previous, sampleDataLoaded: isSampleLoaded }));

      const pendingTxIds = safeGetStringArray('tmf_deleted_tx_ids');
      const restoredTxIds = pendingDeletionsToRestore(pendingTxIds, cloudTx, tombstones.transactions);
      if (restoredTxIds.length > 0) {
        if (!removeDeletedIds('tmf_deleted_tx_ids', restoredTxIds)) {
          throw new Error('Could not restore pending transaction deletions on this device.');
        }
        showToast('Some pending transaction deletions were restored from the cloud. Review and delete them again online if needed.', 'warning', 8000);
      }
      const deletedTxIds = new Set(pendingTxIds.filter(id => !restoredTxIds.includes(id)));
      const pendingAccIds = safeGetStringArray('tmf_deleted_account_ids');
      const restoredAccIds = pendingDeletionsToRestore(pendingAccIds, cloudAcc, tombstones.accounts);
      if (restoredAccIds.length > 0) {
        if (!removeDeletedIds('tmf_deleted_account_ids', restoredAccIds)) {
          throw new Error('Could not restore pending account deletions on this device.');
        }
        showToast('Pending account deletions were restored. Review and delete them again online if needed.', 'warning', 8000);
      }
      const deletedAccIds = new Set(pendingAccIds.filter(id => !restoredAccIds.includes(id)));
      const deletedInvIds = new Set(safeGetStringArray('tmf_deleted_investment_ids'));
      const deletedLoanIds = new Set(safeGetStringArray('tmf_deleted_loan_ids'));

      if (cloudTx) {
        const filteredTx = cloudTx.filter((t) => !deletedTxIds.has(t.id));
        // Snapshot the raw cloud rows so that any back-filled kind/accountId
        // fields are pushed back to the cloud on the next sync pass.
        lastPushedRef.current['transactions'] = JSON.stringify(filteredTx);
        const accountsForResolution = cloudAcc && cloudAcc.length > 0 ? cloudAcc : accounts;
        const normalizedTx = normalizeTransactions(filteredTx, accountsForResolution);
        setTransactions(normalizedTx);
        safeSetItem('tmf_transactions', JSON.stringify(normalizedTx));
      }
      if (cloudAcc) {
        const filteredAcc = cloudAcc.filter((a) => !deletedAccIds.has(a.id));
        lastPushedRef.current['accounts'] = JSON.stringify(filteredAcc);
        setAccounts(filteredAcc);
        safeSetItem('tmf_accounts', JSON.stringify(filteredAcc));
      }
      if (cloudCat && cloudCat.length > 0) {
        const ensuredCat = ensureMandatoryCategories(cloudCat);
        lastPushedRef.current['categories'] = JSON.stringify(ensuredCat);
        setCategories(ensuredCat);
        safeSetItem('tmf_categories', JSON.stringify(ensuredCat));
      }
      if (cloudInv) {
        const localInvMap = new Map<string, InvestmentRecord>();
        const parsedLocalInvestments = safeGetJson<InvestmentRecord[]>('tmf_investments', [], Array.isArray);
        parsedLocalInvestments.forEach((inv) => localInvMap.set(inv.id, inv));

        const mergedInv = cloudInv.map((cloudRecord) => {
          const localRecord = localInvMap.get(cloudRecord.id);
          const cloudHasDetails = Boolean(
            cloudRecord.lots?.length ||
            cloudRecord.units !== undefined ||
            cloudRecord.shares !== undefined ||
            cloudRecord.symbol ||
            cloudRecord.bankName ||
            cloudRecord.dematAccount ||
            cloudRecord.purchaseNav !== undefined ||
            cloudRecord.redemptions?.length
          );
          const localHasDetails = localRecord && Boolean(
            localRecord.lots?.length ||
            localRecord.units !== undefined ||
            localRecord.shares !== undefined ||
            localRecord.symbol ||
            localRecord.bankName ||
            localRecord.dematAccount ||
            localRecord.purchaseNav !== undefined ||
            localRecord.redemptions?.length
          );
          if (!cloudHasDetails && localRecord && localHasDetails) {
            return { ...localRecord, ...cloudRecord };
          }
          return cloudRecord;
        });

        const filteredInv = mergedInv.filter((i) => !deletedInvIds.has(i.id));
        lastPushedRef.current['investments'] = JSON.stringify(filteredInv);
        setInvestments(filteredInv);
        safeSetItem('tmf_investments', JSON.stringify(filteredInv));
      }
      if (cloudLoans) {
        const localLoansMap = new Map<string, LoanRecord>();
        const parsedLocalLoans = safeGetJson<LoanRecord[]>('tmf_loans', [], Array.isArray);
        parsedLocalLoans.forEach((loan) => localLoansMap.set(loan.id, loan));

        const mergedLoans = cloudLoans.map((cloudRecord) => {
          const localRecord = localLoansMap.get(cloudRecord.id);
          const cloudHasDetails = Boolean(
            cloudRecord.schedule?.length ||
            cloudRecord.loanStructure ||
            cloudRecord.monthlyEmi !== undefined ||
            cloudRecord.expectedEmi !== undefined ||
            cloudRecord.financedPrincipal !== undefined ||
            cloudRecord.totalPurchasePrice !== undefined
          );
          const localHasDetails = localRecord && Boolean(
            localRecord.schedule?.length ||
            localRecord.loanStructure ||
            localRecord.monthlyEmi !== undefined ||
            localRecord.expectedEmi !== undefined ||
            localRecord.financedPrincipal !== undefined ||
            localRecord.totalPurchasePrice !== undefined
          );
          if (!cloudHasDetails && localRecord && localHasDetails) {
            return { ...localRecord, ...cloudRecord };
          }
          return cloudRecord;
        });

        const filteredLoans = mergedLoans.filter((l) => !deletedLoanIds.has(l.id));
        lastPushedRef.current['loans'] = JSON.stringify(filteredLoans);
        setLoans(filteredLoans);
        safeSetItem('tmf_loans', JSON.stringify(filteredLoans));
      }

      // Only acknowledge the snapshot sent to the server; newer offline deletions must survive.
      const cleanup = [
        { key: 'tmf_deleted_investment_ids', ids: Array.from(deletedInvIds), remove: deleteMultipleInvestmentsFromSupabase },
        { key: 'tmf_deleted_loan_ids', ids: Array.from(deletedLoanIds), remove: deleteMultipleLoansFromSupabase },
      ];
      const results = await Promise.all(cleanup.filter(item => item.ids.length > 0).map(async item =>
        acknowledgeCloudDeletion(item.key, item.ids, await item.remove(item.ids))
      ));
      if (results.some(success => !success)) fetchThrewError = true;

      // Cross-device SMS-parser reviews: push this device's queued operations
      // as one atomic batch, then merge the authoritative cloud snapshot
      // (resolutions made on other devices always win). Non-fatal: a missing
      // migration must not block the rest of cloud sync.
      const notificationSync = await flushNotificationSync(true);
      handleNotificationFlushResult(notificationSync, generation, new Set(cloudTx.map((t) => t.id)));
      if (generation !== cloudGenerationRef.current) return;
    } catch (err) {
      if (generation !== cloudGenerationRef.current) return;
      fetchThrewError = true;
      console.warn('Cloud data fetch failed:', err);
      setSyncStatus({
        collection: 'cloud-load',
        success: false,
        error: err instanceof Error ? err.message : 'Could not load cloud data — local changes are not being pushed',
        timestamp: Date.now(),
      });
    } finally {
      if (generation === cloudGenerationRef.current) {
        cloudLoadInFlightRef.current = false;
        if (!fetchThrewError) setCloudHydrated(true);
      }
    }
  };

  // Initial Supabase Data Fetch on launch, once we know who's signed in
  useEffect(() => {
    if (!cloudReady) return;
    loadCloudData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudReady, authUser?.id]);

  // Clears all locally-cached financial data. Used on sign-out so the next
  // person to use this device/browser never sees the previous account's data
  // before their own cloud data has loaded.
  const clearLocalDataOnSignOut = (preserveNativePayments = false) => {
    cloudGenerationRef.current++;
    cloudLoadInFlightRef.current = false;
    setCloudHydrated(false);
    setAssistantOpen(false);
    setCategoryReviewOpenRequest(null);
    lastPushedRef.current = {};
    setTransactions([]);
    setAccounts([]);
    setInvestments([]);
    setLoans([]);
    setCategories(INITIAL_CATEGORIES);
    setPendingNotifications([]);
    notificationHistoryRef.current = [];
    setNotificationHistory([]);
    setSavingsGoals([]);
    setSettings({
      userName: '', userEmail: '', userPhoto: '',
      currencySymbol: '₹', currencyCode: 'INR', locale: 'en-IN', theme: 'dark',
      passcodeEnabled: false, biometricUnlockEnabled: false, locationTracking: false,
      autoExtractSms: false, notificationsEnabled: false, budgetAlertsEnabled: true,
      connectedDematAccounts: [], sampleDataLoaded: false,
    });
    setLastSettingsSyncAt(null);
    setSyncStatus(null);
    setConfirmConfig(null);
    setFinancialEpoch(undefined);
    // Remove private caches, rules, tombstones and pending sync state, not the Supabase session key.
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('tmf_')) localStorage.removeItem(key);
    }
    void deleteAllReceiptAttachments().catch(error => console.error('Could not clear receipts:', error));
    safeSetItem('tmf_transactions', '[]');
    safeSetItem('tmf_accounts', '[]');
    safeSetItem('tmf_investments', '[]');
    safeSetItem('tmf_loans', '[]');
    safeSetItem('tmf_pending_notifications', '[]');
    sessionStorage.removeItem('tmf_session_unlocked');
    resetDuplicateMemory();
    setPaymentActions([]);
    setAccountSuggestion(null);
    setIgnoredAccountSuggestions([]);
    setAccountActions([]);
    setEditingPaymentId(null);
    setOpenProfileRequest(0);
    setIsAddModalOpen(false);
    setIsNotificationModalOpen(false);
    setEditingTransaction(null);
    if (!preserveNativePayments) {
      void clearInterceptedPayments().catch(error => console.warn('Could not clear native payment queue:', error));
    }
  };

  const prepareUserCache = (userId: string) => {
    const owner = safeGetItem('tmf_cache_owner');
    // Unknown legacy caches must never be assigned to whichever user signs in next.
    if (owner !== userId) clearLocalDataOnSignOut(true);
    safeSetItem('tmf_cache_owner', userId);
  };

  // Bootstraps the real auth session on launch, and reacts to sign-in /
  // sign-out / password-recovery in real time. This — not a locally-editable
  // flag — is the actual gate between the public entry and the private app.
  useEffect(() => {
    let active = true;
    let authEventReceived = false;
    getCurrentUserSession().then((session) => {
      if (!active || authEventReceived || passwordRecoveryRef.current) return;
      if (session?.user && sessionNeedsTwoStep(session)) {
        // Signed in with a password but not yet with the authenticator code: keep the
        // device cache (it belongs to this user) and ask for the code on the landing page.
        setAuthUser(null);
        setPublicAuthMode('mfa');
      } else if (session?.user) {
        prepareUserCache(session.user.id);
        const savedSync = Number(safeGetItem(`tmf_settings_last_sync_${session.user.id}`));
        setLastSettingsSyncAt(savedSync > 0 ? savedSync : null);
        setAuthUser({
          id: session.user.id,
          name: session.user.user_metadata?.full_name || session.user.email?.split('@')[0] || 'User',
          email: session.user.email || '',
        });
      } else {
        setAuthUser(null);
        clearLocalDataOnSignOut(true);
      }
      setAuthLoading(false);
    }).catch(error => {
      if (!active) return;
      console.error('Could not restore sign-in:', error);
      setAuthUser(null);
      setAuthLoading(false);
      showToast('Could not restore sign-in. Please sign in again.', 'error');
    });

    const unsubscribe = subscribeToAuthChanges((event, session) => {
      authEventReceived = true;
      setAuthLoading(false);
      if (event === 'PASSWORD_RECOVERY') {
        passwordRecoveryRef.current = true;
        clearLocalDataOnSignOut();
        setAuthUser(null);
        setIsPasswordRecovery(true);
        return;
      }

      if (event === 'SIGNED_OUT') {
        void clearGoogleCredentialState().catch(() => showToast('Signed out. Android could not reset the Google account chooser.', 'warning'));
        setPublicAuthMode(passwordRecoveryRef.current ? 'login' : null);
        passwordRecoveryRef.current = false;
        setAuthUser(null);
        setIsPasswordRecovery(false);
        clearLocalDataOnSignOut(true);
        return;
      }
      if (passwordRecoveryRef.current) return;

      // Lock-free check: awaiting supabase auth calls inside this callback would deadlock.
      if (session?.user && isConfirmedEmailUser(session.user) && sessionNeedsTwoStep(session)) {
        setAuthUser(null);
        // An open sign-in form shows its own code step; otherwise prompt on the landing page.
        setPublicAuthMode(mode => mode === 'login' ? mode : 'mfa');
        return;
      }
      if (session?.user && isConfirmedEmailUser(session.user)) {
        prepareUserCache(session.user.id);
        setAuthUser({
          id: session.user.id,
          name: session.user.user_metadata?.full_name || session.user.email?.split('@')[0] || 'User',
          email: session.user.email || '',
        });
      } else {
        setAuthUser(null);
        clearLocalDataOnSignOut(true);
      }
    });
    return () => { active = false; unsubscribe(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (authLoading) return;
    return configureDailyReviewReminder(authUserId, onboardingComplete && settings.notificationsEnabled && settings.dailyReviewReminder !== false, error => {
      console.warn('Could not configure daily review reminder:', error);
      showToast('Could not update the daily reminder. Check notification settings.', 'error');
    });
  }, [authLoading, authUserId, onboardingComplete, settings.notificationsEnabled, settings.dailyReviewReminder]);

  useEffect(() => {
    if (authLoading || (isCloudBackendConfigured() && (!isAuthenticated || !cloudHydrated)) || (isAuthenticated && !onboardingComplete)) return;
    void configureNotificationInterceptor(settings.autoExtractSms && (!isCloudBackendConfigured() || isAuthenticated), settings.notificationsEnabled, Boolean(settings.locationTracking), authUser?.id || '', Boolean(settings.autoExtractEmailNotifications), accounts.map(account => account.accountNumberLast4).filter(value => /^\d{4}$/.test(value)), ignoredAccountSuggestions)
      .catch(error => {
        console.warn('Could not configure background payment tracking:', error);
        showToast('Could not configure background payment tracking. Please retry.', 'error');
      });
  }, [settings.autoExtractSms, settings.notificationsEnabled, settings.locationTracking, settings.autoExtractEmailNotifications, authUser?.id, isAuthenticated, authLoading, cloudHydrated, onboardingComplete, accounts, ignoredAccountSuggestions]);

  useEffect(() => {
    if (!authUser) return;
    return startAccountSuggestionListener(action => {
      if (!isAccountSuggestionAction(action) || action.owner !== authUser.id) return;
      setAccountActions(previous => [...previous.filter(item => item.id !== action.id), action]);
    });
  }, [authUser?.id]);

  useEffect(() => {
    if (!promptsReady || editingTransaction || accountActions.length === 0) return;
    const action = accountActions[0];
    if (action.owner !== authUser?.id) {
      setAccountActions(previous => previous.slice(1));
      return;
    }
    if (action.action === 'ignored') {
      const next = Array.from(new Set([...safeGetStringArray('tmf_ignored_account_suggestions'), action.last4]));
      if (!safeSetItem('tmf_ignored_account_suggestions', JSON.stringify(next))) return;
      setIgnoredAccountSuggestions(next);
    } else {
      if (!accounts.some(account => account.accountNumberLast4 === action.last4)) {
        setAccountSuggestion({ id: action.id, last4: action.last4, bankName: '', type: action.type });
      }
      setIsNotificationModalOpen(false);
      setActiveTab('accounts');
    }
    setAccountActions(previous => previous.slice(1));
    void acknowledgeAccountSuggestion(action.id).catch(error => {
      console.warn('Could not acknowledge account suggestion:', error);
      showToast('Could not acknowledge account suggestion. It may be shown again.', 'error');
    });
  }, [accountActions, accounts, authUser?.id, editingTransaction, promptsReady]);

  useEffect(() => {
    if (isCloudBackendConfigured() && !isAuthenticated) return;
    const stopListening = startNotificationListener(async (payment, isActive) => {
      const id = `native_${payment.id}`;
      const generation = cloudGenerationRef.current;
      if (payment.owner && payment.owner !== authUser?.id) return;
      if (payment.action.startsWith('category-review')) {
        if (payment.action === 'category-review-open') {
          setCategoryReviewOpenRequest(payment.id);
        }
        return;
      }
      if (payment.action === 'saved') {
        if (!navigator.locks) throw new Error('Update Android System WebView to restore background payment saves');
        return navigator.locks.request('minarth-account-cloud-write', async () => {
          const receipts = (await getSavedPayments()).filter(receipt => receipt.owner === authUser?.id);
          if (!isActive() || generation !== cloudGenerationRef.current || safeGetItem('tmf_cache_owner') !== authUser?.id) return;
          const cachedFinancialState = readFinancialState();
          const latestTransactions = cachedFinancialState?.transactions ?? safeGetJson<Transaction[] | null>('tmf_transactions', null,
            (value): value is Transaction[] => Array.isArray(value) && value.every(isTransaction));
          const latestAccounts = cachedFinancialState?.accounts ?? safeGetJson<FinancialAccount[] | null>('tmf_accounts', null,
            (value): value is FinancialAccount[] => Array.isArray(value) && value.every(isFinancialAccount));
          if (!latestTransactions || !latestAccounts) throw new Error('Could not read financial data to restore saved payments');
          const projection = reconcileSavedPayments(receipts, latestTransactions, latestAccounts);
          if (!persistPaymentTransaction(projection.transactions, projection.accounts)) {
            throw new Error('Could not restore background transactions to the device');
          }
          for (const receipt of receipts) {
            if (receipt.transaction && receipt.categoryReviewText) {
              enqueueCategoryJob(authUser!.id, receipt.transaction, receipt.categoryReviewText);
            }
          }
          setAccounts(projection.accounts);
          setTransactions(projection.transactions);
          const uncategorizedTypes = new Set(projection.transactions
            .filter(transaction => transaction.category === 'Uncategorized')
            .map(transaction => transaction.type === 'credit' ? 'income' as const : 'expense' as const));
          if (uncategorizedTypes.size > 0) {
            setCategories(previous => {
              const missing = [...uncategorizedTypes].filter(type => !previous.some(category =>
                category.name.toLowerCase() === 'uncategorized' && category.type === type));
              return missing.length === 0 ? previous : [...previous, ...missing.map(type => ({
                id: `cat_uncategorized_${type}`, name: 'Uncategorized', type,
                iconName: 'Tag', subcategories: ['General'],
              }))];
            });
          }
          const ids = new Set([id, ...receipts.map(receipt => `native_${receipt.id}`)]);
          const remaining = interceptorState.current.pendingNotifications.filter(notification => !ids.has(notification.id));
          if (!safeSetItem('tmf_pending_notifications', JSON.stringify(remaining))) {
            throw new Error('Could not dismiss saved payment reviews');
          }
          interceptorState.current.pendingNotifications = remaining;
          setPendingNotifications(remaining);
          setPaymentActions(previous => previous.filter(action => !ids.has(`native_${action.id}`)));
          // Tombstone the background-saved reviews so other devices drop them too.
          ids.forEach(reviewId => enqueueNotificationResolution(reviewId, 'added'));
          void flushNotificationSync();
          for (const receipt of receipts) {
            if (!isActive() || generation !== cloudGenerationRef.current) return;
            recordNotificationHistory({
              id: `native_${receipt.id}`, kind: 'extracted', title: receipt.transaction?.title || receipt.title,
              message: receipt.transaction ? `${receipt.transaction.type} ${receipt.transaction.amount} · ${receipt.transaction.category}` : receipt.text,
              timestamp: receipt.postedAt, status: 'added', transactionId: receipt.transaction?.id || `tx_native_${receipt.id}`,
            });
            await acknowledgeSavedPayment(receipt.id);
          }
        });
      }
      const current = interceptorState.current;
      if (payment.action === 'ignore' || current.transactions.some(tx => tx.id === `tx_${id}`)) {
        const notification = current.pendingNotifications.find((item) => item.id === id);
        if (notification) recordExtractedHistory(notification, payment.action === 'ignore' ? 'ignored' : 'added');
        else recordNotificationHistory({
          id, kind: 'extracted', title: payment.title, message: payment.text,
          timestamp: payment.postedAt, status: payment.action === 'ignore' ? 'ignored' : 'added',
        });
        const remaining = current.pendingNotifications.filter(n => n.id !== id);
        if (!safeSetItem('tmf_pending_notifications', JSON.stringify(remaining))) return;
        interceptorState.current.pendingNotifications = remaining;
        setPendingNotifications(remaining);
        setPaymentActions(previous => previous.filter(p => p.id !== payment.id));
        queueNotificationResolution(id, payment.action === 'ignore' ? 'ignored' : 'added', notification);
        await resolveInterceptedPayment(id);
        return;
      }
      const { parseNotification } = await import('./services/notification/ParserManager');
      if (!isActive()) return;
      const pendingBeforeLookup = interceptorState.current.pendingNotifications.find(n => n.id === id);
      const { resolvePaymentLocation } = await import('./services/paymentLocation');
      const detectedLocation = await resolvePaymentLocation(payment, Boolean(interceptorState.current.settings.locationTracking), pendingBeforeLookup?.location);
      if (!isActive()) return;
      if (detectedLocation && !payment.location) {
        await persistInterceptedLocation(payment, detectedLocation).catch(error =>
          console.warn('Could not retain payment location in the native queue; local review still retains it:', error));
      }
      const latest = interceptorState.current;
      if (latest.transactions.some(tx => tx.id === `tx_${id}`)) {
        await resolveInterceptedPayment(id);
        return;
      }
      const existing = latest.pendingNotifications.find(n => n.id === id);
      if (pendingBeforeLookup && !existing) {
        await resolveInterceptedPayment(id);
        return;
      }
      const locationTag = detectedLocation || existing?.location;
      if (!existing) {
        const result = parseNotification(`${payment.title}\n${payment.text}`, locationTag || null, latest.transactions, latest.pendingNotifications, false, payment);
        if (!result || result.isDuplicate) {
          await resolveInterceptedPayment(id);
          return;
        }
        const parsed = {
          ...result.parsed, id,
          description: payment.description, categoryOverride: payment.categoryOverride,
        };
        const next = [parsed, ...latest.pendingNotifications];
        if (!safeSetItem('tmf_pending_notifications', JSON.stringify(next))) return;
        interceptorState.current.pendingNotifications = next;
        setPendingNotifications(next);
        recordExtractedHistory(parsed);
        queueNotificationUpsert(parsed);
      } else if (existing && (payment.description !== undefined || payment.categoryOverride !== undefined || locationTag)) {
        const next = latest.pendingNotifications.map(n => n.id === id ? {
          ...n, description: payment.description ?? n.description,
          categoryOverride: payment.categoryOverride ?? n.categoryOverride, location: locationTag ?? n.location,
        } : n);
        if (!safeSetItem('tmf_pending_notifications', JSON.stringify(next))) return;
        interceptorState.current.pendingNotifications = next;
        setPendingNotifications(next);
        const updated = next.find(n => n.id === id);
        if (updated) queueNotificationUpsert(updated);
      }
      if (payment.action === 'add' || payment.action === 'edit' || payment.action === 'open') {
        setPaymentActions(previous => [...previous.filter(p => p.id !== payment.id), payment]);
      }
    });
    return stopListening;
  }, [isAuthenticated, authUser?.id, cloudReady]);


  // Passcode lockout cooldown ticker
  useEffect(() => {
    if (!passcodeLockedUntil) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((passcodeLockedUntil - Date.now()) / 1000));
      setPasscodeLockRemaining(remaining);
      if (remaining <= 0) {
        setPasscodeLockedUntil(0);
        setPasscodeAttempts(0);
        localStorage.removeItem('tmf_passcode_lock_until');
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [passcodeLockedUntil]);

  // Auto-lock: when the app has been hidden/backgrounded for longer than the
  // configured grace period, require the PIN/biometric again on return.
  const hiddenAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (!settings.passcodeEnabled || settings.autoLockMinutes === undefined) return;
    const graceMs = Math.max(0, settings.autoLockMinutes) * 60_000;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        if (graceMs === 0) setIsUnlocked(false);
        return;
      }
      if (hiddenAtRef.current !== null && Date.now() - hiddenAtRef.current >= graceMs) {
        setIsUnlocked(false);
      }
      hiddenAtRef.current = null;
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [settings.passcodeEnabled, settings.autoLockMinutes]);

  // Biometric unlock (WebAuthn platform authenticator), offered when enabled & enrolled on this device.
  const [biometricReady, setBiometricReady] = useState(false);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const biometricAttemptedRef = useRef(false);
  useEffect(() => {
    if (!settings.passcodeEnabled || !settings.biometricUnlockEnabled || isUnlocked) {
      setBiometricReady(false);
      return;
    }
    let active = true;
    isBiometricAvailable().then((available) => {
      if (active) setBiometricReady(available && isBiometricEnrolled());
    });
    return () => { active = false; };
  }, [settings.passcodeEnabled, settings.biometricUnlockEnabled, isUnlocked]);

  const handleBiometricUnlock = async () => {
    if (biometricBusy || passcodeLockedUntil > Date.now()) return;
    setBiometricBusy(true);
    setPasscodeOperationError('');
    try {
      if (await verifyBiometric()) {
        setIsUnlocked(true);
        setPasscodeError(false);
        setPasscodeAttempts(0);
        setInputPasscode('');
      } else {
        setPasscodeOperationError('Biometric check did not complete. Use your PIN instead.');
      }
    } finally {
      setBiometricBusy(false);
    }
  };

  useEffect(() => {
    if (isUnlocked) {
      biometricAttemptedRef.current = false;
      return;
    }
    if (Capacitor.getPlatform() !== 'android' || !biometricReady || isAppLoading || authLoading
      || (cloudReady && !cloudHydrated) || passcodeLockedUntil > Date.now()) return;
    const timer = setTimeout(() => {
      if (biometricAttemptedRef.current) return;
      biometricAttemptedRef.current = true;
      void handleBiometricUnlock();
    }, 200);
    return () => clearTimeout(timer);
  }, [isUnlocked, biometricReady, isAppLoading, authLoading, cloudReady, cloudHydrated, passcodeLockedUntil]);

  useEffect(() => {
    safeSetItem('tmf_pending_notifications', JSON.stringify(pendingNotifications));
    pendingNotifications.forEach((notification) => recordExtractedHistory(notification));
  }, [pendingNotifications]);

  // Real-time Push-Style Budget Notification Monitor (80% and 100% Thresholds)
  useEffect(() => {
    if (!promptsReady || !settings.notificationsEnabled || settings.budgetAlertsEnabled === false) return;
    const newAlerts = checkBudgetThresholds(transactions, categories, settings.currencySymbol, undefined, settings.locale);
    if (newAlerts && newAlerts.length > 0) {
      newAlerts.forEach((alert) => recordNotificationHistory({
        id: alert.id, kind: 'alert', title: `${alert.categoryName} budget alert`,
        message: `${Math.round(alert.percent)}% of budget used · ${alert.monthLabel}`,
        timestamp: alert.timestamp, status: 'alert',
      }));
      setActiveBudgetPushAlert(newAlerts[0]);
    }
  }, [promptsReady, transactions, categories, settings.currencySymbol, settings.locale, settings.notificationsEnabled, settings.budgetAlertsEnabled]);

  // Passcode verification with brute-force lockout protection
  const handlePasscodeUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcodeLockedUntil > Date.now() || passcodeBusyRef.current) return;
    passcodeBusyRef.current = true;
    setPasscodeBusy(true);
    setPasscodeOperationError('');

    try {
      if (await verifyPasscode(inputPasscode, settings)) {
        setIsUnlocked(true);
        localStorage.removeItem('tmf_passcode_lock_until');
        setPasscodeError(false);
        setPasscodeAttempts(0);
        // Transparently upgrade legacy SHA-256 credentials to PBKDF2 now that
        // we hold the correct PIN in memory.
        if (isLegacyPasscodeHash(settings.passcodeHash)) {
          try {
            const upgraded = await createPasscodeCredentials(inputPasscode);
            setSettings((previous) => ({ ...previous, ...upgraded }));
          } catch (upgradeError) {
            console.warn('Could not upgrade passcode hash:', upgradeError);
          }
        }
        setInputPasscode('');
      } else {
        const nextAttempts = passcodeAttempts + 1;
        setPasscodeAttempts(nextAttempts);
        setPasscodeError(true);
        setInputPasscode('');
        if (nextAttempts >= MAX_PASSCODE_ATTEMPTS) {
          const lockUntil = Date.now() + PASSCODE_LOCKOUT_MS;
          setPasscodeLockedUntil(lockUntil);
          safeSetItem('tmf_passcode_lock_until', lockUntil.toString());
        }
      }
    } catch (error) {
      console.warn('Could not verify passcode:', error);
      setPasscodeOperationError('Could not verify your PIN. Please try again on a secure connection.');
    } finally {
      passcodeBusyRef.current = false;
      setPasscodeBusy(false);
    }
  };

  // Helper to adjust financial account balance atomically with floating-point safety
  const adjustAccountBalance = (
    accountsList: FinancialAccount[],
    methodOrName: string | undefined,
    delta: number
  ): FinancialAccount[] => {
    return adjustPaymentAccountBalance(accountsList, methodOrName, delta);
  };

  // Helper to resolve notification category against current categories, falling back to matching type or Uncategorized
  const resolveNotificationCategory = (
    categoryName: string,
    subcategoryName: string,
    transactionType: TransactionType
  ): { category: string; subcategory: string } => {
    const targetType: 'expense' | 'income' = transactionType === 'credit' ? 'income' : 'expense';
    const matchedCat = categories.find((c) => c.name.toLowerCase() === (categoryName || '').toLowerCase());
    if (matchedCat) {
      return {
        category: matchedCat.name,
        subcategory: matchedCat.subcategories.includes(subcategoryName)
          ? subcategoryName
          : (matchedCat.subcategories[0] || 'General'),
      };
    }

    // Category was renamed or does not exist: fall back to first category of matching type or 'Uncategorized'
    const firstMatching = categories.find((c) => c.type === targetType);
    if (firstMatching) {
      return {
        category: firstMatching.name,
        subcategory: firstMatching.subcategories[0] || 'General',
      };
    }

    // Fall back to Uncategorized and create category if missing
    const hasUncat = categories.some((c) => c.name.toLowerCase() === 'uncategorized' && c.type === targetType);
    if (!hasUncat) {
      const newUncat: Category = {
        id: `cat_uncategorized_${targetType}`,
        name: 'Uncategorized',
        type: targetType,
        iconName: 'Tag',
        subcategories: ['General'],
      };
      setCategories(previous => [...previous, newUncat]);
    }

    return {
      category: 'Uncategorized',
      subcategory: 'General',
    };
  };

  // Notification Handlers (The requested feature: ADD, EDIT, IGNORE)
  const persistPaymentTransaction = (nextTransactions: Transaction[], nextAccounts: FinancialAccount[]) => {
    if (!persistFinancialState({
      owner: authUser?.id || '', accounts: nextAccounts, transactions: nextTransactions, pending: true, epoch: financialEpoch,
    })) {
      showToast('Could not save this payment on this device. Please retry.', 'error');
      return false;
    }
    return true;
  };

  const notificationCategoryStateRef = useRef({ transactions, accounts, categories, pendingNotifications, isUnlocked });
  notificationCategoryStateRef.current = { transactions, accounts, categories, pendingNotifications, isUnlocked };
  const notificationAddsInFlight = useRef(new Set<string>());

  const handleConfirmAddNotification = async (notif: ParsedNotification) => {
    if (notificationAddsInFlight.current.has(notif.id)) return;
    notificationAddsInFlight.current.add(notif.id);
    try {
      const snapshot = notificationCategoryStateRef.current;
      const alreadyAdded = snapshot.transactions.find(tx => tx.id === `tx_${notif.id}`);
      if (alreadyAdded) {
        recordExtractedHistory(notif, 'added', alreadyAdded.id);
        queueNotificationResolution(notif.id, 'added', notif);
        void resolveInterceptedPayment(notif.id).catch(error => console.warn('Could not dismiss payment alert:', error));
        setPendingNotifications(previous => previous.filter(item => item.id !== notif.id));
        showToast('This payment was already added on this device.', 'info');
        return;
      }
      if (hasUnmatchedPaymentAccount(notif, snapshot.accounts)) {
        showToast('Account not found or ambiguous. Add it in Accounts or use Edit to choose an account.', 'error');
        return;
      }
      let prepared: ReturnType<typeof prepareNotificationAdd>;
      const generation = cloudGenerationRef.current;
      try {
        prepared = await prepareNotificationAdd(notif, snapshot.accounts, snapshot.categories);
      } catch (error) {
        if (generation === cloudGenerationRef.current) {
          showToast(error instanceof Error ? error.message : 'Invalid category. Edit the payment in the app.', 'error');
        }
        return;
      }
      if (generation !== cloudGenerationRef.current) return;
      const current = notificationCategoryStateRef.current;
      if (snapshot.transactions !== current.transactions || snapshot.accounts !== current.accounts
        || snapshot.categories !== current.categories || snapshot.pendingNotifications !== current.pendingNotifications
        || !current.isUnlocked) {
        showToast('Payment details changed during categorisation. Nothing was added; please retry.', 'warning');
        return;
      }
      const { transaction: newTx, accounts: nextAccounts, categories: nextCategories, categorized, categoryReviewText } = prepared;
      const nextTransactions = [newTx, ...snapshot.transactions];
      if (categoryReviewText) {
        try {
          if (!authUser?.id) throw new Error('Sign in before saving a category review.');
          enqueueCategoryJob(authUser.id, newTx, categoryReviewText);
        } catch (error) {
          showToast(error instanceof Error ? error.message : 'Could not retain category review.', 'error');
          return;
        }
      }
      if (!persistPaymentTransaction(nextTransactions, nextAccounts)) return;
      notificationCategoryStateRef.current = { ...current, transactions: nextTransactions, accounts: nextAccounts, categories: nextCategories };
      recordExtractedHistory(categorized, 'added', newTx.id);
      if (nextCategories !== snapshot.categories) setCategories(nextCategories);
      setAccounts(nextAccounts);
      setTransactions(nextTransactions);
      queueNotificationResolution(notif.id, 'added', categorized);
      void resolveInterceptedPayment(notif.id).catch(error => console.warn('Could not dismiss payment alert:', error));
      setPendingNotifications((prev) => {
        const remaining = prev.filter((n) => n.id !== notif.id);
        if (remaining.length === 0) setIsNotificationModalOpen(false);
        return remaining;
      });
      showToast(`${notificationCategoryConfirmation(newTx, { symbol: settings.currencySymbol, locale: settings.locale })} Added on this device. Cloud sync is separate.${categoryReviewText ? ' Category review queued in the notification bell.' : ''}`, 'success');
    } finally {
      notificationAddsInFlight.current.delete(notif.id);
    }
  };

  const handleConfirmEditNotification = (notif: ParsedNotification) => {
    // 3. Resolve account by notif.accountLast4 first, then appSource/paymentMethod, then default
    let resolvedAccId: string | null = null;
    if (notif.accountLast4 && !hasUnmatchedPaymentAccount(notif, accounts)) {
      const byLast4 = accounts.find((a) => a.accountNumberLast4 === notif.accountLast4);
      if (byLast4) resolvedAccId = byLast4.id;
    }
    if (!notif.accountLast4 && !resolvedAccId && notif.appSource) {
      resolvedAccId = resolveAccountId(accounts, notif.appSource);
    }
    if (!notif.accountLast4 && !resolvedAccId && notif.paymentMethod) {
      resolvedAccId = resolveAccountId(accounts, notif.paymentMethod);
    }
    if (!notif.accountLast4 && !resolvedAccId) {
      const defaultAcc = accounts.find((a) => a.isDefault);
      if (defaultAcc) resolvedAccId = defaultAcc.id;
    }

    const finalPaymentMethod = resolvedAccId || (notif.accountLast4 ? 'Other UPI' : notif.appSource || notif.paymentMethod || 'Other UPI');
    let categorized = notif;
    try {
      categorized = applyNotificationCategoryOverride(notif, categories);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Select a category in the editor.', 'warning');
    }
    const { category: resolvedCat, subcategory: resolvedSubcat } = resolveNotificationCategory(
      categorized.category,
      categorized.subcategory,
      notif.type
    );

    // Open transaction editor with pre-filled details from notification
    setModalInitialCategoryType(notif.type === 'credit' ? 'Income' : 'Expense');
    setEditingTransaction({
      title: notif.description?.trim() || notif.payeeOrPayer,
      amount: notif.amount,
      type: notif.type,
      category: resolvedCat,
      subcategory: resolvedSubcat,
      date: notif.date,
      time: notif.time,
      location: notif.location,
      source: 'UPI',
      payeeOrPayer: notif.payeeOrPayer,
      paymentMethod: finalPaymentMethod,
      rawText: notif.rawText,
      refNumber: notif.refNumber,
    });

    // Keep captures pending until the edited transaction is saved.
    setEditingPaymentId(notif.id);
    setIsNotificationModalOpen(false);
  };

  const handleIgnoreNotification = (notifId: string) => {
    const remaining = pendingNotifications.filter(n => n.id !== notifId);
    if (!safeSetItem('tmf_pending_notifications', JSON.stringify(remaining))) {
      showToast('Could not ignore this notification. Please retry.', 'error');
      return;
    }
    const ignored = pendingNotifications.find((item) => item.id === notifId);
    if (ignored) recordExtractedHistory(ignored, 'ignored');
    queueNotificationResolution(notifId, 'ignored', ignored);
    void resolveInterceptedPayment(notifId).catch(error => console.warn('Could not dismiss ignored payment:', error));
    setPendingNotifications((prev) => {
      const remaining = prev.filter((n) => n.id !== notifId);
      if (remaining.length === 0) setIsNotificationModalOpen(false);
      return remaining;
    });
    if (ignored) showToast('Notification ignored on this device.', 'success');
  };

  const historyTransaction = (entry: NotificationHistoryEntry) =>
    transactions.find(tx => tx.id === (entry.transactionId || `tx_${entry.id}`));

  const canEditHistory = (entry: NotificationHistoryEntry) => entry.kind === 'extracted'
    && entry.status !== 'added'
    && Boolean(pendingNotifications.find(item => item.id === entry.id) || entry.notification);

  const handleOpenHistoryTransaction = (entry: NotificationHistoryEntry) => {
    const transaction = historyTransaction(entry);
    if (!transaction) return;
    setTransactionFocusId(transaction.id);
    setIsNotificationModalOpen(false);
    setActiveTab('transactions');
  };

  const handleEditHistory = (entry: NotificationHistoryEntry) => {
    if (entry.status === 'added') return;
    const notification = pendingNotifications.find(item => item.id === entry.id) || entry.notification;
    if (!notification) return;
    if (!pendingNotifications.some(item => item.id === entry.id)) {
      const next = [notification, ...pendingNotifications];
      if (!safeSetItem('tmf_pending_notifications', JSON.stringify(next))) return;
      interceptorState.current.pendingNotifications = next;
      setPendingNotifications(next);
    }
    handleConfirmEditNotification(notification);
  };

  useEffect(() => {
    if (!promptsReady || editingTransaction || paymentActions.length === 0) return;
    const payment = paymentActions[0];
    const notification = pendingNotifications.find(n => n.id === `native_${payment.id}`);
    if (!notification) {
      setPaymentActions(previous => previous.slice(1));
      return;
    }
    setPaymentActions(previous => previous.slice(1));
    // Native actions wait for authentication/unlock before touching financial records.
    if (payment.action === 'edit') handleConfirmEditNotification(notification);
    else if (payment.action === 'add') handleConfirmAddNotification(notification);
    else setIsNotificationModalOpen(true);
    void acknowledgePaymentAction(payment.id).catch(error => console.warn('Could not acknowledge payment action:', error));
  }, [paymentActions, pendingNotifications, promptsReady, editingTransaction]);

  const handleInterceptedFromSimulator = (notif: ParsedNotification) => {
    recordExtractedHistory(notif);
    queueNotificationUpsert(notif);
    setPendingNotifications((prev) => [notif, ...prev]);
    setIsNotificationModalOpen(true);
  };

  // Transaction Actions
  const handleSaveTransaction = (incoming: Transaction) => {
    const oldTx = transactions.find(t => t.id === incoming.id);
    if (oldTx && !requireOnlineForTransactionChange()) return;
    if (oldTx && transactionDeletesInFlight.current.has(oldTx.id)) {
      showToast('Wait for this transaction deletion to finish.', 'warning');
      return;
    }
    const resolvedAccountId = resolveAccountId(accounts, incoming.accountId || incoming.paymentMethod) || undefined;
    // Re-derive the semantic kind unless the editor set one explicitly, so a
    // category change (e.g. to Investment) is reflected in dashboard metrics.
    const tx: Transaction = {
      ...incoming,
      syncRevision: oldTx?.syncRevision ?? incoming.syncRevision,
      categoryOrigin: 'user-edited',
      accountId: resolvedAccountId,
      kind: incoming.kind ?? inferTransactionKind(incoming),
    };
    if (editingPaymentId) {
      const reviewed = pendingNotifications.find((notification) => notification.id === editingPaymentId);
      const result = applyNotificationEditOnce(editingPaymentId, tx, transactions, accounts);
      if (result.added && reviewed && hasUnmatchedPaymentAccount(reviewed, accounts) && !resolvedAccountId) {
        showToast('Select an account before saving this payment.', 'error');
        return;
      }
      if (result.added && !persistPaymentTransaction(result.transactions, result.accounts)) return;
      if (reviewed) recordExtractedHistory({ ...reviewed, category: result.transaction.category, subcategory: result.transaction.subcategory, type: result.transaction.type }, 'added', result.transaction.id);
      if (result.added) {
        setAccounts(result.accounts);
        setTransactions(result.transactions);
        showToast('Payment added on this device. Cloud sync is separate.', 'success');
      } else {
        showToast('This payment was already added. Its existing transaction was kept.', 'warning');
      }
      setPendingNotifications(previous => previous.filter(n => n.id !== editingPaymentId));
      queueNotificationResolution(editingPaymentId, 'added', reviewed);
      void resolveInterceptedPayment(editingPaymentId).catch(error => console.warn('Could not dismiss edited payment:', error));
      setEditingPaymentId(null);
      setEditingTransaction(null);
      return;
    }
    setAccounts(previous => {
      const reverted = oldTx ? applyTransactionToAccounts(previous, oldTx, -1) : previous;
      return applyTransactionToAccounts(reverted, tx, 1);
    });
    setTransactions(previous => previous.some(t => t.id === tx.id)
      ? previous.map(t => t.id === tx.id ? tx : t)
      : [tx, ...previous]);
    setEditingTransaction(null);
  };

  const handleDeleteTransaction = async (id: string) => {
    if (!requireOnlineForTransactionChange()) return;
    const primary = transactions.find(t => t.id === id);
    if (!primary || transactionDeletesInFlight.current.has(id)) return;
    // A transfer is two linked legs sharing a refNumber; removing one must remove both.
    const idsToDelete =
      primary && primary.kind === 'transfer' && primary.refNumber
        ? transactions.filter((t) => t.kind === 'transfer' && t.refNumber === primary.refNumber).map((t) => t.id)
        : [id];
    if (idsToDelete.some(txId => transactionDeletesInFlight.current.has(txId))) return;
    const deletedTransactions = transactions.filter(transaction => idsToDelete.includes(transaction.id));
    if (isCloudBackendConfigured()) {
      if (!cloudReady || !cloudHydrated || deletedTransactions.some(transaction => transaction.syncRevision === undefined)) {
        showToast('Wait for transaction cloud sync to finish before deleting.', 'warning');
        return;
      }
      const generation = cloudGenerationRef.current;
      idsToDelete.forEach(txId => transactionDeletesInFlight.current.add(txId));
      try {
        const result = await deleteMultipleTransactionsFromSupabase(
          deletedTransactions, accounts, transactions.filter(transaction => !idsToDelete.includes(transaction.id)), financialEpoch, authUser?.id,
        );
        if (generation !== cloudGenerationRef.current) return;
        if (!result.success) {
          setSyncStatus({ collection: 'cloud-delete', ...result, timestamp: Date.now() });
          showToast(result.error || 'The transaction could not be deleted. Nothing was changed.', 'error');
          return;
        }
        if (result.accountRevisions) {
          const revisions = result.accountRevisions;
          setAccounts(current => applyAccountSyncRevisions(current, revisions));
        }
        if (result.transactionRevisions) {
          const revisions = result.transactionRevisions;
          setTransactions(current => applyTransactionSyncRevisions(current, revisions));
        }
      } catch (error) {
        if (generation === cloudGenerationRef.current) {
          showToast(error instanceof Error ? error.message : 'The transaction could not be deleted. Please retry.', 'error');
        }
        return;
      } finally {
        idsToDelete.forEach(txId => transactionDeletesInFlight.current.delete(txId));
      }
    }

    // Record locally deleted IDs so they are never reloaded from cloud or initial state
    const deletedIds = new Set(safeGetStringArray('tmf_deleted_tx_ids'));
    idsToDelete.forEach((txId) => deletedIds.add(txId));
    safeSetItem('tmf_deleted_tx_ids', JSON.stringify(Array.from(deletedIds)));

    setAccounts((previous) =>
      idsToDelete.reduce((accs, txId) => {
        const tx = transactions.find((t) => t.id === txId);
        return tx ? applyTransactionToAccounts(accs, tx, -1) : accs;
      }, previous)
    );
    setTransactions(previous => previous.filter(t => !idsToDelete.includes(t.id)));
    idsToDelete.forEach((txId) =>
      deleteReceiptAttachmentsForTransaction(txId).catch((error: unknown) => {
        showToast(
          `Transaction deleted, but its local receipt image could not be removed: ${error instanceof Error ? error.message : 'Unknown storage error'}`,
          'warning'
        );
      })
    );

  };

  // Account Actions
  const handleAddAccount = (acc: FinancialAccount) => {
    setAccounts((prev) => {
      const sanitized = acc.isDefault ? prev.map((a) => ({ ...a, isDefault: false })) : prev;
      return [acc, ...sanitized];
    });
    showToast(`Account "${acc.name}" added`, 'success');
  };

  const handleUpdateAccount = (updatedAcc: FinancialAccount) => {
    setAccounts((prev) =>
      prev.map((a) => {
        if (a.id === updatedAcc.id) return { ...updatedAcc, syncRevision: a.syncRevision };
        if (updatedAcc.isDefault) return { ...a, isDefault: false };
        return a;
      })
    );
    showToast(`Account "${updatedAcc.name}" updated`, 'info');
  };

  const handleDeleteAccount = async (id: string) => {
    if (!requireOnlineForTransactionChange() || accountDeletesInFlight.current.has(id)) return;
    const account = accounts.find(item => item.id === id);
    if (!account) {
      showToast('Account was not found. Reload before deleting it.', 'error');
      return;
    }
    const generation = cloudGenerationRef.current;
    if (isCloudBackendConfigured()) {
      accountDeletesInFlight.current.add(id);
      try {
        const sync = await syncFinancialStateAndApplyRevisions(transactions, accounts);
        if (generation !== cloudGenerationRef.current) return;
        if (!sync.success || !sync.accountRevisions) {
          reportSyncResult('delete-account', sync);
          showToast(sync.error || 'Could not save pending records before account deletion.', 'error');
          return;
        }
        const result = await deleteAccountFromSupabase({ ...account, syncRevision: sync.accountRevisions[id] }, financialEpoch, authUser?.id);
        if (generation !== cloudGenerationRef.current) return;
        if (!result.success) {
          reportSyncResult('delete-account', result);
          showToast(result.error || 'Could not delete the account. Nothing was changed locally.', 'error');
          return;
        }
      } finally {
        accountDeletesInFlight.current.delete(id);
      }
    }
    const deletedIds = new Set(safeGetStringArray('tmf_deleted_account_ids'));
    deletedIds.add(id);
    safeSetItem('tmf_deleted_account_ids', JSON.stringify(Array.from(deletedIds)));

    const accName = accounts.find(a => a.id === id)?.name || 'Account';
    setAccounts(previous => previous.filter(a => a.id !== id));
    showToast(`${accName} deleted`, 'warning');

  };

  // Category Actions
  // Category names are the join key for transactions and budgets, so they
  // must be unique (case-insensitive) within a type.
  const findDuplicateCategory = (name: string, type: Category['type'], excludeId?: string) =>
    categories.find((c) => c.id !== excludeId && c.type === type && c.name.trim().toLowerCase() === name.trim().toLowerCase());

  const handleAddCategory = (cat: Category) => {
    const duplicate = findDuplicateCategory(cat.name, cat.type);
    if (duplicate) {
      showToast(`A ${cat.type} category named "${duplicate.name}" already exists.`, 'error');
      return;
    }
    setCategories((prev) => [...prev, cat]);
  };

  const handleMinaCategoryAction = (action: CategoryAction) => {
    if (!authUser || !isUnlocked || safeGetItem('tmf_cache_owner') !== authUser.id) {
      throw new Error('Your account or lock state changed. Nothing was changed; unlock and retry.');
    }
    if (navigator.onLine === false || (cloudReady && !cloudHydrated)) {
      throw new Error('Connect and wait for your account data to load before changing categories.');
    }
    const updated = applyCategoryAction(action, minaCategoriesRef.current);
    if (!safeSetItem('tmf_categories', JSON.stringify(updated))) {
      throw new Error('Could not save this category change on this device. Nothing was changed.');
    }
    minaCategoriesRef.current = updated;
    setCategories(updated);
  };

  const handleUpdateCategory = (cat: Category) => {
    const duplicate = findDuplicateCategory(cat.name, cat.type, cat.id);
    if (duplicate) {
      showToast(`A ${cat.type} category named "${duplicate.name}" already exists.`, 'error');
      return;
    }
    const prevCat = categories.find((c) => c.id === cat.id);
    const oldName = prevCat?.name;
    const nameChanged = Boolean(oldName && oldName !== cat.name);

    // Identify any subcategories removed in this update
    const oldSubs = prevCat?.subcategories || [];
    const newSubsSet = new Set(cat.subcategories || []);
    const removedSubs = new Set(oldSubs.filter((s) => !newSubsSet.has(s)));
    if ((nameChanged || removedSubs.size > 0) && transactions.some(tx =>
      (nameChanged && tx.category === oldName)
      || ((tx.category === cat.name || tx.category === oldName) && removedSubs.has(tx.subcategory)))
      && !requireOnlineForTransactionChange()) return;

    // Cascade name changes and removed subcategories to transactions in one setTransactions call
    if (nameChanged || removedSubs.size > 0) {
      setTransactions((prevTx) => {
        let hasChanges = false;
        const updated = prevTx.map((tx) => {
          let updatedCategory = tx.category;
          let updatedSubcategory = tx.subcategory;
          let modified = false;

          // 1. Category name rename
          if (nameChanged && tx.category === oldName) {
            updatedCategory = cat.name;
            modified = true;
          }

          // 2. Removed subcategory reassignment to 'General'
          const belongsToCategory = tx.category === cat.name || (oldName && tx.category === oldName);
          if (belongsToCategory && removedSubs.has(tx.subcategory)) {
            updatedSubcategory = 'General';
            modified = true;
          }

          if (modified) {
            hasChanges = true;
            return {
              ...tx,
              category: updatedCategory,
              subcategory: updatedSubcategory,
            };
          }
          return tx;
        });

        if (hasChanges) {
          return updated;
        }
        return prevTx;
      });
    }

    setCategories(previous => previous.map(c => c.id === cat.id ? cat : c));
  };

  const handleDeleteCategory = (id: string) => {
    const catToDelete = categories.find((c) => c.id === id);
    if (!catToDelete) return;

    // Prevent deleting the Uncategorized category while it is in use
    if (catToDelete.name.toLowerCase() === 'uncategorized') {
      const inUseCount = transactions.filter((t) => t.category.toLowerCase() === 'uncategorized').length;
      if (inUseCount > 0) {
        showToast(
          `Cannot delete 'Uncategorized' while ${inUseCount} transaction${inUseCount === 1 ? '' : 's'} are using it.`,
          'error'
        );
        return;
      }
    }

    const affectedCount = transactions.filter((t) => t.category === catToDelete.name).length;
    const description = affectedCount > 0
      ? `${affectedCount} ${affectedCount === 1 ? 'transaction uses' : 'transactions use'} this category. They will be moved to 'Uncategorized'.`
      : `Are you sure you want to delete category "${catToDelete.name}"?`;

    setConfirmConfig({
      title: `Delete "${catToDelete.name}"?`,
      description,
      confirmLabel: affectedCount > 0 ? 'Move & Delete' : 'Delete',
      intent: 'danger',
      icon: 'trash',
      onConfirm: () => {
        if (affectedCount > 0 && !requireOnlineForTransactionChange()) return;
        const targetType = catToDelete.type;

        // Reassign affected transactions to Uncategorized in one batch
        if (affectedCount > 0) {
          setTransactions((prevTx) => {
            const updated = prevTx.map((tx) => {
              if (tx.category === catToDelete.name) {
                return {
                  ...tx,
                  category: 'Uncategorized',
                  subcategory: 'General',
                };
              }
              return tx;
            });
            return updated;
          });
        }

        // Remove category, and create Uncategorized if missing
        setCategories((prev) => {
          const filtered = prev.filter((c) => c.id !== id);
          const hasUncat = filtered.some(
            (c) => c.name.toLowerCase() === 'uncategorized' && c.type === targetType
          );

          if (affectedCount > 0 && !hasUncat) {
            const uncategorizedCategory: Category = {
              id: `cat_uncategorized_${targetType}`,
              name: 'Uncategorized',
              type: targetType,
              iconName: 'Tag',
              subcategories: ['General'],
            };
            const updated = [...filtered, uncategorizedCategory];
            return updated;
          }

          return filtered;
        });

        if (isCloudBackendConfigured()) {
          deleteCategoryFromSupabase(id).then((result) => {
            if (!result.success) {
              setSyncStatus({ collection: 'delete-category', ...result, timestamp: Date.now() });
            }
          });
        }

        showToast(
          affectedCount > 0
            ? `Deleted "${catToDelete.name}". ${affectedCount} transaction${affectedCount === 1 ? '' : 's'} moved to Uncategorized.`
            : `Deleted category "${catToDelete.name}".`,
          'warning'
        );
      },
    });
  };

  // Shared helper to record ledger transaction and adjust account balance synchronously
  const postLedgerEntry = ({
    title,
    amount,
    type,
    kind,
    category,
    subcategory,
    accountId,
    toAccountId,
    date,
    note,
    source = 'Manual',
  }: {
    title: string;
    amount: number;
    type: TransactionType;
    kind?: TransactionKind;
    category: string;
    subcategory: string;
    accountId?: string;
    toAccountId?: string;
    date?: string;
    note?: string;
    source?: PaymentSource;
  }) => {
    const finalAccountId = accountId || '';
    const newTx: Transaction = {
      id: newId('tx'),
      title,
      amount,
      type,
      kind: kind ?? inferTransactionKind({ type, category, subcategory, title, note }),
      category,
      subcategory,
      date: date || todayLocalISO(),
      time: nowLocalTimeHHMM(),
      source,
      accountId: finalAccountId || undefined,
      toAccountId,
      paymentMethod: finalAccountId,
      note,
    };

    setTransactions(previous => [newTx, ...previous]);

    if (finalAccountId) {
      const delta = type === 'credit' ? amount : -amount;
      setAccounts(previous => adjustAccountBalance(previous, finalAccountId, delta));
    }
  };

  // Account-to-account transfer: two linked ledger legs with kind='transfer'.
  // Both balances move; neither leg counts as income or spend anywhere.
  // adjustAccountBalance already inverts the sign for credit cards, so
  // "transfer to card" naturally reduces the card's outstanding balance.
  const handleAddTransfer = ({ fromAccountId, toAccountId, amount, date, time, note }: TransferRequest) => {
    const from = accounts.find((a) => a.id === fromAccountId);
    const cashSetup = toAccountId === NEW_CASH_ACCOUNT_OPTION ? ensureCashAccount(accounts) : null;
    const to = cashSetup ? cashSetup.cashAccount : accounts.find((a) => a.id === toAccountId);
    if (!from || !to || from.id === to.id || !(amount > 0)) return;

    const transferId = newId('xfer');
    const isCardPayment = to.type === 'Credit Card';
    const isCashWithdrawal = to.type === 'Cash' && from.type !== 'Cash';
    const title = isCardPayment ? `Card payment: ${to.name}` : isCashWithdrawal ? `Cash withdrawal from ${from.name}` : `Transfer to ${to.name}`;
    const baseNote = note || `${from.name} → ${to.name}`;

    const outLeg: Transaction = {
      id: `${transferId}_out`,
      title,
      amount,
      type: 'debit',
      kind: 'transfer',
      category: 'Transfer',
      subcategory: isCardPayment ? 'Card Payment' : 'Self Transfer',
      date,
      time,
      source: 'Manual',
      accountId: from.id,
      toAccountId: to.id,
      paymentMethod: from.id,
      payeeOrPayer: to.name,
      note: baseNote,
      refNumber: transferId,
    };
    const inLeg: Transaction = {
      id: `${transferId}_in`,
      title: isCardPayment ? `Card payment from ${from.name}` : `Transfer from ${from.name}`,
      amount,
      type: 'credit',
      kind: 'transfer',
      category: 'Transfer',
      subcategory: isCardPayment ? 'Card Payment' : 'Self Transfer',
      date,
      time,
      source: 'Manual',
      accountId: to.id,
      toAccountId: from.id,
      paymentMethod: to.id,
      payeeOrPayer: from.name,
      note: baseNote,
      refNumber: transferId,
    };

    setTransactions((previous) => [outLeg, inLeg, ...previous]);
    setAccounts((previous) => {
      // A newly created Cash in Hand account is added before the balance moves into it.
      const withTarget = cashSetup && !previous.some((a) => a.id === to.id) ? [...previous, to] : previous;
      return adjustAccountBalance(adjustAccountBalance(withTarget, from.id, -amount), to.id, amount);
    });
    showToast(
      `${formatMoney(amount, { symbol: settings.currencySymbol, locale: settings.locale })} moved ${from.name} → ${to.name}.`,
      'success'
    );
  };

  // Investment Actions
  const handleAddInvestment = (
    inv: InvestmentRecord,
    accountId?: string,
    recordInLedger: boolean = true
  ) => {
    setInvestments((prev) => [...prev, inv]);

    const targetAccId = accountId || inv.linkedAccountId;
    if (recordInLedger && targetAccId && inv.amountInvested > 0) {
      const subcat = inv.investmentPlan === 'sip' ? 'SIP' : 'Purchase';
      postLedgerEntry({
        title: `Investment: ${inv.name}`,
        amount: inv.amountInvested,
        type: 'debit',
        category: 'Investment',
        subcategory: subcat,
        accountId: targetAccId,
        date: inv.date || todayLocalISO(),
        note: inv.notes || `Invested in ${inv.name} (${inv.type})`,
        source: 'Manual',
      });
    }
  };

  const handleUpdateInvestment = (updatedInv: InvestmentRecord) => {
    setInvestments((prev) => prev.map((inv) => (inv.id === updatedInv.id ? updatedInv : inv)));
  };

  const handleDeleteInvestment = (id: string) => {
    const deletedIds = new Set(safeGetStringArray('tmf_deleted_investment_ids'));
    deletedIds.add(id);
    safeSetItem('tmf_deleted_investment_ids', JSON.stringify(Array.from(deletedIds)));

    setInvestments(previous => previous.filter(inv => inv.id !== id));

    if (isCloudBackendConfigured()) {
      deleteInvestmentFromSupabase(id).then((result) => {
        acknowledgeCloudDeletion('tmf_deleted_investment_ids', [id], result);
      });
    }
  };

  // Loan Actions
  const handleAddLoan = (
    loan: LoanRecord,
    accountId?: string,
    recordInLedger: boolean = true
  ) => {
    setLoans((prev) => [...prev, loan]);

    const targetAccId = accountId || loan.linkedAccountId;
    if (recordInLedger && targetAccId) {
      if (loan.type === 'loan') {
        const creditAmt = loan.financedPrincipal || loan.totalAmount;
        if (creditAmt > 0) {
          postLedgerEntry({
            title: `Loan Received: ${loan.title || loan.personOrBank}`,
            amount: creditAmt,
            type: 'credit',
            category: 'Loans & Lends',
            subcategory: 'Loan Received',
            accountId: targetAccId,
            date: loan.startDate || todayLocalISO(),
            note: loan.notes || `Disbursed loan from ${loan.personOrBank}`,
            source: 'Manual',
          });
        }
      } else {
        const debitAmt = loan.totalAmount;
        if (debitAmt > 0) {
          postLedgerEntry({
            title: `Lent to ${loan.personOrBank}`,
            amount: debitAmt,
            type: 'debit',
            category: 'Loans & Lends',
            subcategory: 'Lent Out',
            accountId: targetAccId,
            date: loan.startDate || todayLocalISO(),
            note: loan.notes || `Lent to ${loan.personOrBank}`,
            source: 'Manual',
          });
        }
      }
    }
  };

  const handleRecordRepayment = (
    loanId: string,
    repayment: Repayment,
    accountId?: string,
    recordInLedger: boolean = true
  ) => {
    let targetLoan: LoanRecord | null = null;
    setLoans((prev) =>
      prev.map((l) => {
        if (l.id !== loanId) return l;

        const newRemaining = Math.max(0, l.remainingAmount - repayment.amount);
        const newRepayments = [repayment, ...l.repayments];
        const newStatus = newRemaining === 0 ? 'repaid' : 'active';

        const updated: LoanRecord = {
          ...l,
          remainingAmount: newRemaining,
          status: newStatus,
          repayments: newRepayments,
        };
        targetLoan = updated;
        return updated;
      })
    );

    const loan = targetLoan || loans.find((l) => l.id === loanId);
    if (!loan) return;

    const targetAccId = accountId || loan.linkedAccountId;
    if (recordInLedger && targetAccId && repayment.amount > 0) {
      if (loan.type === 'loan') {
        postLedgerEntry({
          title: `Loan Repayment: ${loan.title || loan.personOrBank}`,
          amount: repayment.amount,
          type: 'debit',
          category: 'Loans & Lends',
          subcategory: 'EMI Repayment',
          accountId: targetAccId,
          date: repayment.date || todayLocalISO(),
          note: repayment.note || `Repayment for ${loan.personOrBank}`,
          source: 'Manual',
        });
      } else {
        postLedgerEntry({
          title: `Repayment Received: ${loan.personOrBank}`,
          amount: repayment.amount,
          type: 'credit',
          category: 'Loans & Lends',
          subcategory: 'Repayment Received',
          accountId: targetAccId,
          date: repayment.date || todayLocalISO(),
          note: repayment.note || `Repayment received from ${loan.personOrBank}`,
          source: 'Manual',
        });
      }
    }
  };

  const handleSettleLoan = (
    loanId: string,
    accountId?: string,
    recordInLedger: boolean = true
  ) => {
    const loan = loans.find((l) => l.id === loanId);
    if (!loan) return;

    const remaining = loan.remainingAmount;
    const targetAccId = accountId || loan.linkedAccountId;

    if (recordInLedger && targetAccId && remaining > 0) {
      if (loan.type === 'loan') {
        postLedgerEntry({
          title: `Settled Loan: ${loan.title || loan.personOrBank}`,
          amount: remaining,
          type: 'debit',
          category: 'Loans & Lends',
          subcategory: 'EMI Repayment',
          accountId: targetAccId,
          date: todayLocalISO(),
          note: `Full settlement of ${loan.title || loan.personOrBank}`,
          source: 'Manual',
        });
      } else {
        postLedgerEntry({
          title: `Settled Lend: ${loan.personOrBank}`,
          amount: remaining,
          type: 'credit',
          category: 'Loans & Lends',
          subcategory: 'Repayment Received',
          accountId: targetAccId,
          date: todayLocalISO(),
          note: `Full settlement received from ${loan.personOrBank}`,
          source: 'Manual',
        });
      }
    }

    const settleRepayment: Repayment = {
      id: newId('rep'),
      amount: remaining,
      date: todayLocalISO(),
      note: 'Full settlement',
    };

    setLoans((prev) =>
      prev.map((l) =>
        l.id === loanId
          ? {
              ...l,
              remainingAmount: 0,
              status: 'repaid',
              repayments: remaining > 0 ? [settleRepayment, ...(l.repayments || [])] : l.repayments,
            }
          : l
      )
    );
  };

  const handleDeleteLoan = (loanId: string) => {
    const deletedIds = new Set(safeGetStringArray('tmf_deleted_loan_ids'));
    deletedIds.add(loanId);
    safeSetItem('tmf_deleted_loan_ids', JSON.stringify(Array.from(deletedIds)));

    setLoans(previous => previous.filter(loan => loan.id !== loanId));

    if (isCloudBackendConfigured()) {
      deleteLoanFromSupabase(loanId).then((result) => {
        acknowledgeCloudDeletion('tmf_deleted_loan_ids', [loanId], result);
      });
    }
  };

  const handleUpdateLoan = (updatedLoan: LoanRecord) => {
    setLoans((prev) => prev.map((l) => (l.id === updatedLoan.id ? updatedLoan : l)));
  };

  // Automated & Scheduled EMI Installment Payment Confirmation
  const handleConfirmInstallmentPayment = (
    loanId: string,
    installmentNumber: number,
    paymentAccountId: string,
    amount: number,
    paidDate: string,
    notes?: string
  ) => {
    let updatedTargetLoan: LoanRecord | null = null;
    let isAlreadyPaid = false;

    setLoans((prev) => {
      const currentLoan = prev.find((l) => l.id === loanId);
      if (!currentLoan) return prev;

      const inst = currentLoan.schedule?.find((s) => s.installmentNumber === installmentNumber);
      if (inst && inst.status === 'paid') {
        isAlreadyPaid = true;
        return prev;
      }

      return prev.map((l) => {
        if (l.id !== loanId) return l;
        const newSchedule = (l.schedule || []).map((s) => {
          if (s.installmentNumber === installmentNumber) {
            return {
              ...s,
              status: 'paid' as const,
              paidDate,
              paymentAccountId,
              notes: notes || s.notes,
            };
          }
          return s;
        });

        const paidInst = (l.schedule || []).find((s) => s.installmentNumber === installmentNumber);
        const newRepayment: Repayment = {
          id: newId('rep'),
          amount,
          date: paidDate,
          note: notes || `EMI Installment #${installmentNumber}`,
          installmentNumber,
          principalComponent: paidInst?.principalComponent,
          interestComponent: paidInst?.interestComponent,
        };
        const newRepayments = [newRepayment, ...(l.repayments || [])];
        // remainingAmount tracks outstanding principal, so only the principal
        // part of an amortised installment reduces it (interest is a cost).
        const principalPaid = paidInst && paidInst.principalComponent > 0 ? paidInst.principalComponent : amount;
        const newRemaining = Math.max(0, Math.round((l.remainingAmount - principalPaid) * 100) / 100);
        const isFullyPaid = newRemaining === 0 || newSchedule.every((s) => s.status === 'paid');

        const updated: LoanRecord = {
          ...l,
          remainingAmount: newRemaining,
          schedule: newSchedule,
          repayments: newRepayments,
          status: isFullyPaid ? ('repaid' as const) : ('active' as const),
        };
        updatedTargetLoan = updated;
        return updated;
      });
    });

    if (isAlreadyPaid) {
      showToast('This installment is already recorded as paid.', 'info');
      return;
    }

    if (!updatedTargetLoan) return;
    const targetLoan: LoanRecord = updatedTargetLoan;

    // Use unified postLedgerEntry to adjust account and post transaction
    postLedgerEntry({
      title: `EMI Payment: ${targetLoan.title || targetLoan.personOrBank} (#${installmentNumber})`,
      amount,
      type: 'debit',
      category: 'Loans & Lends',
      subcategory: 'EMI Repayment',
      accountId: paymentAccountId,
      date: paidDate,
      note: notes || `Scheduled installment #${installmentNumber} of ${targetLoan.personOrBank}`,
      source: 'Manual',
    });

    showToast(`EMI payment of ${formatMoney(amount, { symbol: settings.currencySymbol, locale: settings.locale })} confirmed and recorded!`, 'success');
  };

  const handleSkipInstallment = (loanId: string, installmentNumber: number) => {
    setLoans((prev) =>
      prev.map((l) => {
        if (l.id !== loanId) return l;
        const newSchedule = (l.schedule || []).map((s) => {
          if (s.installmentNumber === installmentNumber) {
            return {
              ...s,
              status: 'skipped' as const,
              skippedAt: new Date().toISOString(),
            };
          }
          return s;
        });
        return { ...l, schedule: newSchedule };
      })
    );
    showToast(`Installment #${installmentNumber} marked as skipped.`, 'info');
  };

  // Investment Redemption Handler (Full & Partial Liquidation)
  const handleConfirmRedemption = (
    investmentId: string,
    redemption: InvestmentRedemption,
    updatedInvestment: InvestmentRecord
  ) => {
    // 1. Update investment holding state
    setInvestments((prev) =>
      prev.map((inv) => (inv.id === investmentId ? updatedInvestment : inv))
    );

    // 2. Use unified postLedgerEntry to credit account and post transaction
    if (redemption.creditedAccountId) {
      postLedgerEntry({
        title: `Redemption: ${updatedInvestment.name} (${redemption.isFullRedemption ? 'Full' : `${redemption.unitsOrSharesRedeemed} units`})`,
        amount: redemption.netCredited,
        type: 'credit',
        category: 'Investment',
        subcategory: 'Redemption',
        accountId: redemption.creditedAccountId,
        date: redemption.date,
        note: `Gross proceeds: ${formatMoney(redemption.grossProceeds, { symbol: settings.currencySymbol, locale: settings.locale })}, Fees: ${formatMoney(redemption.charges || 0, { symbol: settings.currencySymbol, locale: settings.locale })}, Tax: ${formatMoney(redemption.taxes || 0, { symbol: settings.currencySymbol, locale: settings.locale })}, Realized P&L: ${redemption.realizedGainLoss >= 0 ? '+' : ''}${formatMoney(redemption.realizedGainLoss, { symbol: settings.currencySymbol, locale: settings.locale })}`,
        source: 'Manual',
      });
    }

    showToast(
      `Redeemed successfully! ${formatMoney(redemption.netCredited, { symbol: settings.currencySymbol, locale: settings.locale })} credited to account.`,
      'success'
    );
  };

  // Auth & Data Handlers. The real session/user comes from the
  // onAuthStateChange listener above — this just updates the display name/
  // email and triggers an immediate cloud fetch so the user doesn't have to
  // wait for the next render cycle.
  const handleAuthSuccess = (user: { name: string; emailOrPhone: string }) => {
    setSettings(previous => ({
      ...previous,
      userName: user.name,
      userEmail: user.emailOrPhone,
    }));
    setIsPasswordRecovery(false);
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Sign out failed. Please retry.', 'error');
      return;
    }
    try {
      await configureNotificationInterceptor(false, false, false, '');
      await clearInterceptedPayments();
    } catch (error) {
      console.error('Signed out, but device payment notification cleanup failed:', error);
      showToast('Signed out, but device payment notifications could not be cleared.', 'error');
    }
    // clearLocalDataOnSignOut() + setAuthUser(null) happen automatically via
    // the SIGNED_OUT event from subscribeToAuthChanges above.
  };

  const handleRequestDeleteAccount = () => {
    setConfirmConfig({
      title: 'Permanently delete your account?',
      description: 'This deletes your sign-in account and all associated cloud financial data and preferences. An internet connection is required. Export a backup first. This cannot be undone.',
      confirmLabel: 'Delete my account',
      intent: 'danger',
      icon: 'trash',
      onConfirm: async () => {
        if (navigator.onLine === false) {
          showToast('Connect to the internet to delete your account, then retry.', 'error', 8000);
          return;
        }
        const deletingOwner = authUser?.id;
        setAssistantOpen(false);
        let warning: string | undefined;
        try {
          ({ warning } = await deleteUserAccount());
        } catch (error) {
          showToast(error instanceof Error ? error.message : 'Account deletion failed. Please retry.', 'error', 8000);
          return;
        }
        if (warning) {
          setAuthUser(null);
          clearLocalDataOnSignOut(true);
          showToast(warning, 'warning', 8000);
        }
        if (deletingOwner) {
          try {
            await deleteMinaChats(deletingOwner);
          } catch {
            showToast('Account deleted, but saved MINA chats could not be removed from this device. Clear this app/browser storage to remove them.', 'warning', 8000);
          }
        }
        try {
          await configureNotificationInterceptor(false, false, false, '');
          await clearInterceptedPayments();
        } catch (error) {
          console.error('Account deleted, but device payment notification cleanup failed:', error);
          showToast('Account deleted, but device payment notifications could not be cleared.', 'error', 8000);
        }
      },
    });
  };

  // Demo Sample Data & Reset Handlers with in-app Confirmation Dialogs
  const handleRequestLoadSampleData = () => {
    setConfirmConfig({
      title: 'Load Sample Demo Data?',
      description: 'This will populate your app with sample bank accounts, credit cards, transactions, mutual fund investments, and loans for previewing analytics.',
      confirmLabel: 'Load Demo Data',
      cancelLabel: 'Cancel',
      intent: 'primary',
      icon: 'refresh',
      onConfirm: () => {
        if (transactions.length > 0 && !requireOnlineForTransactionChange()) return;
        if (accounts.some(account => isSampleRecordId(account.id, SAMPLE_ACCOUNT_IDS))
          || transactions.some(transaction => isSampleRecordId(transaction.id, SAMPLE_TRANSACTION_IDS))
          || investments.some(investment => isSampleRecordId(investment.id, SAMPLE_INVESTMENT_IDS))
          || loans.some(loan => isSampleRecordId(loan.id, SAMPLE_LOAN_IDS))) {
          showToast('Sample data is already loaded. Remove it before loading a fresh set.', 'warning');
          return;
        }
        const sample = createSampleData();
        const nextAccounts = [...accounts, ...sample.accounts.map(account => ({
          ...account, isDefault: accounts.some(existing => existing.isDefault) ? false : account.isDefault,
        }))];
        const nextTransactions = [...transactions, ...sample.transactions];
        const nextInvestments = [...investments, ...sample.investments];
        const nextLoans = [...loans, ...sample.loans];
        if (!persistFinancialState({
          owner: authUser?.id || '', accounts: nextAccounts, transactions: nextTransactions,
          pending: true, epoch: financialEpoch,
        })) {
          showToast('Sample data could not be saved on this device. Free storage and retry.', 'error');
          return;
        }
        setAccounts(nextAccounts);
        setTransactions(nextTransactions);
        setInvestments(nextInvestments);
        setLoans(nextLoans);
        setCategories(previous => [...previous, ...INITIAL_CATEGORIES.filter(category =>
          !previous.some(existing => existing.id === category.id
            || (existing.type === category.type && existing.name.toLowerCase() === category.name.toLowerCase()))
        )]);

        const newSettings = { ...settings, sampleDataLoaded: true };
        setSettings(newSettings);

        safeSetItem('tmf_settings', JSON.stringify(newSettings));
        safeSetItem('tmf_investments', JSON.stringify(nextInvestments));
        safeSetItem('tmf_loans', JSON.stringify(nextLoans));

        if (isCloudBackendConfigured()) {
          void syncFinancialStateAndApplyRevisions(nextTransactions, nextAccounts).then(result => reportSyncResult('financial records', result));
          syncInvestmentsToSupabase(nextInvestments);
          syncLoansToSupabase(nextLoans);
        }

        showToast('Sample demo data loaded locally', 'success');
      },
    });
  };

  const handleRequestRemoveSampleData = () => {
    setConfirmConfig({
      title: 'Remove Sample Data?',
      description: 'This will remove all preset demo transactions, bank accounts, investments, and loans from your app and cloud storage. Any custom entries you added will remain untouched.',
      confirmLabel: 'Remove Demo Data',
      cancelLabel: 'Cancel',
      intent: 'warning',
      icon: 'trash',
      onConfirm: async () => {
        const generation = cloudGenerationRef.current;
        if (transactions.some(transaction => isSampleRecordId(transaction.id, SAMPLE_TRANSACTION_IDS))
          && !requireOnlineForTransactionChange()) return;
        const sampleTransactions = transactions.filter(transaction => isSampleRecordId(transaction.id, SAMPLE_TRANSACTION_IDS));
        const sampleAccounts = accounts.filter(account => isSampleRecordId(account.id, SAMPLE_ACCOUNT_IDS));
        const sampleInvestments = investments.filter(investment => isSampleRecordId(investment.id, SAMPLE_INVESTMENT_IDS));
        const sampleLoans = loans.filter(loan => isSampleRecordId(loan.id, SAMPLE_LOAN_IDS));
        let accountRevisions: Record<string, number> = {};
        if (isCloudBackendConfigured()) {
          const deletion = await deleteMultipleTransactionsFromSupabase(
            sampleTransactions, accounts, transactions.filter(transaction => !isSampleRecordId(transaction.id, SAMPLE_TRANSACTION_IDS)), financialEpoch, authUser?.id,
          );
          if (generation !== cloudGenerationRef.current) return;
          if (!deletion.success) {
            reportSyncResult('remove-demo', deletion);
            showToast(deletion.error || 'Could not remove demo transactions.', 'error');
            return;
          }
          accountRevisions = deletion.accountRevisions || {};
          const accountDeletion = await deleteMultipleAccountsFromSupabase(
            applyAccountSyncRevisions(sampleAccounts, accountRevisions), financialEpoch, authUser?.id,
          );
          if (generation !== cloudGenerationRef.current) return;
          if (!accountDeletion.success) {
            reportSyncResult('remove-demo', accountDeletion);
            showToast('Demo transactions were removed, but account removal failed. Reload the cloud data before retrying.', 'error');
            return;
          }
        }
        const removals = [
          { key: 'tmf_deleted_investment_ids', ids: sampleInvestments.map(item => item.id), remove: deleteMultipleInvestmentsFromSupabase },
          { key: 'tmf_deleted_loan_ids', ids: sampleLoans.map(item => item.id), remove: deleteMultipleLoansFromSupabase },
        ];
        trackDeletedIds('tmf_deleted_tx_ids', sampleTransactions.map(item => item.id));
        trackDeletedIds('tmf_deleted_account_ids', sampleAccounts.map(item => item.id));
        removals.forEach(item => trackDeletedIds(item.key, item.ids));
        const nextTx = transactions.filter((t) => !isSampleRecordId(t.id, SAMPLE_TRANSACTION_IDS));
        const reverted = sampleTransactions.reduce((current, transaction) => applyTransactionToAccounts(current, transaction, -1), accounts);
        const nextAcc = applyAccountSyncRevisions(reverted, accountRevisions).filter((a) => !isSampleRecordId(a.id, SAMPLE_ACCOUNT_IDS));
        const nextInv = investments.filter((i) => !isSampleRecordId(i.id, SAMPLE_INVESTMENT_IDS));
        const nextLoans = loans.filter((l) => !isSampleRecordId(l.id, SAMPLE_LOAN_IDS));

        setTransactions(nextTx);
        setAccounts(nextAcc);
        setInvestments(nextInv);
        setLoans(nextLoans);

        const newSettings = { ...settings, sampleDataLoaded: false };
        setSettings(newSettings);

        safeSetItem('tmf_settings', JSON.stringify(newSettings));
        safeSetItem('tmf_transactions', JSON.stringify(nextTx));
        safeSetItem('tmf_accounts', JSON.stringify(nextAcc));
        safeSetItem('tmf_investments', JSON.stringify(nextInv));
        safeSetItem('tmf_loans', JSON.stringify(nextLoans));

        if (isCloudBackendConfigured()) {
          await Promise.all(removals.map(async item =>
            acknowledgeCloudDeletion(item.key, item.ids, await item.remove(item.ids))
          ));
        }

        showToast('Sample demo data removed', 'warning');
      },
    });
  };

  // Data Reset & Export Backup
  const handleExportBackupJSON = () => {
    // Device security material never leaves the device: the backup carries
    // preferences only, not the PIN hash/salt.
    const { passcodeHash: _hash, passcodeSalt: _salt, ...exportableSettings } = settings;
    const backupData = {
      formatVersion: 1,
      settings: { ...exportableSettings, passcodeEnabled: false },
      categories,
      accounts,
      transactions,
      investments,
      loans,
      savingsGoals,
      exportDate: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', url);
    downloadAnchor.setAttribute('download', `MINARTH_Backup_${todayLocalISO()}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Financial backup downloaded (JSON)', 'info');
  };

  const handleRestoreBackupJSON = (backup: BackupRestoreData) => {
    const restoredCategories = ensureMandatoryCategories(backup.categories);
    const restoredAccounts = (backup.accounts ?? accounts).map(({ syncRevision: _revision, ...account }) => account);
    const restoredSavingsGoals = backup.savingsGoals ?? savingsGoals;
    const legacyAccountNote = backup.accounts === undefined
      ? ' This older backup does not include accounts, so current accounts will be kept.'
      : '';
    const legacyGoalsNote = backup.savingsGoals === undefined
      ? ' This backup does not include savings goals, so current goals will be kept.'
      : '';

    setConfirmConfig({
      title: 'Replace Data With This Backup?',
      description: `This will replace ${transactions.length} transactions, ${accounts.length} accounts, ${investments.length} investments, ${loans.length} loans, ${savingsGoals.length} savings goals, and ${categories.length} categories with ${backup.transactions.length} transactions, ${restoredAccounts.length} accounts, ${backup.investments.length} investments, ${backup.loans.length} loans, ${restoredSavingsGoals.length} savings goals, and ${restoredCategories.length} categories from the selected backup. This action cannot be undone.${legacyAccountNote}${legacyGoalsNote}${cloudReady ? ' Your signed-in cloud data will also be replaced.' : ''}`,
      confirmLabel: 'Replace With Backup',
      cancelLabel: 'Cancel',
      intent: 'danger',
      icon: 'warning',
      onConfirm: async () => {
        const generation = cloudGenerationRef.current;
        if (transactions.length > 0 && !requireOnlineForTransactionChange()) return;
        if (cloudReady) {
          const deletion = await deleteAllUserDataFromSupabase(authUser?.id);
          if (generation !== cloudGenerationRef.current) return;
          if (!deletion.success) {
            setSyncStatus({ collection: 'backup-restore', ...deletion, timestamp: Date.now() });
            showToast(`Could not restore backup because cloud data could not be cleared: ${deletion.error || 'Unknown error'}`, 'error');
            return;
          }
          if (!deletion.financialEpoch || !safeSetItem('tmf_financial_epoch', JSON.stringify(deletion.financialEpoch))) {
            showToast('Cloud data was cleared, but the new sync generation could not be saved. Reload before restoring.', 'error');
            return;
          }
          cloudGenerationRef.current++;
          setFinancialEpoch(deletion.financialEpoch);
        }

        const tombstoneKeys = [
          'tmf_deleted_tx_ids',
          'tmf_deleted_account_ids',
          'tmf_deleted_investment_ids',
          'tmf_deleted_loan_ids',
        ];
        tombstoneKeys.forEach((key) => safeSetItem(key, JSON.stringify([])));
        lastPushedRef.current = {};

        // Keep this device's lock configuration; a backup never carries PIN material.
        setSettings({
          ...backup.settings,
          passcodeEnabled: settings.passcodeEnabled,
          passcodeHash: settings.passcodeHash,
          passcodeSalt: settings.passcodeSalt,
        });
        setCategories(restoredCategories);
        setAccounts(restoredAccounts);
        setTransactions(backup.transactions.map(({ syncRevision: _revision, ...transaction }) => transaction));
        setInvestments(backup.investments);
        setLoans(backup.loans);
        setSavingsGoals(restoredSavingsGoals);
        setPendingNotifications([]);

        showToast('Backup restored successfully.', 'success');
      },
    });
  };

  const handleImportTransactions = (imported: Transaction[]) => {
    const existingIds = new Set(transactions.map((transaction) => transaction.id));
    const importedIds = new Set<string>();
    const added = imported.filter((transaction) => {
      if (existingIds.has(transaction.id) || importedIds.has(transaction.id)) return false;
      importedIds.add(transaction.id);
      return true;
    }).map(transaction => ({
      ...transaction,
      categoryOrigin: transaction.category.toLowerCase() === 'uncategorized' ? 'eligible' as const : 'imported' as const,
    }));

    if (added.length > 0) {
      removeDeletedIds('tmf_deleted_tx_ids', added.map((transaction) => transaction.id));
      setTransactions((current) => [...added.filter((transaction) => !current.some((item) => item.id === transaction.id)), ...current]);
    }

    return { added: added.length, duplicates: imported.length - added.length };
  };

  const handleRequestResetAllData = () => {
    setConfirmConfig({
      title: 'Reset All Financial Records?',
      description: 'Are you sure you want to delete all financial records? All transactions, accounts, investments, loans, savings goals, and notifications will be permanently erased.',
      confirmLabel: 'Clear Everything',
      cancelLabel: 'Keep Data',
      intent: 'danger',
      icon: 'warning',
      onConfirm: async () => {
        const generation = cloudGenerationRef.current;
        if (transactions.length > 0 && !requireOnlineForTransactionChange()) return;
        if (isCloudBackendConfigured()) {
          const result = await deleteAllUserDataFromSupabase(authUser?.id);
          if (generation !== cloudGenerationRef.current) return;
          if (!result.success) {
            setSyncStatus({ collection: 'delete-all-data', ...result, timestamp: Date.now() });
            showToast(result.error || 'Cloud reset failed. Your local records were kept.', 'error');
            return;
          }
          if (!result.financialEpoch || !safeSetItem('tmf_financial_epoch', JSON.stringify(result.financialEpoch))
            || !persistFinancialState({
              owner: authUser?.id || '', accounts: [], transactions: [], pending: false, epoch: result.financialEpoch,
            })) {
            showToast('Cloud records were reset, but this device could not save the new state. Export a backup and reload.', 'error');
            return;
          }
          cloudGenerationRef.current++;
          setFinancialEpoch(result.financialEpoch);
        }
        const resetGeneration = cloudGenerationRef.current;
        for (const key of ['tmf_deleted_tx_ids', 'tmf_deleted_account_ids', 'tmf_deleted_investment_ids', 'tmf_deleted_loan_ids']) {
          safeSetItem(key, '[]');
        }
        const newSettings = { ...settings, sampleDataLoaded: false };
        setSettings(newSettings);

        safeSetItem('tmf_settings', JSON.stringify(newSettings));
        safeSetItem('tmf_transactions', '[]');
        safeSetItem('tmf_accounts', '[]');
        safeSetItem('tmf_investments', '[]');
        safeSetItem('tmf_loans', '[]');
        safeSetItem('tmf_savings_goals', '[]');
        safeSetItem('tmf_pending_notifications', '[]');
        clearNotificationSyncQueue();
        safeSetItem('tmf_notification_history', '[]');
        safeSetItem('tmf_ignored_account_suggestions', '[]');

        setTransactions([]);
        setAccounts([]);
        setInvestments([]);
        setLoans([]);
        setSavingsGoals([]);
        setPendingNotifications([]);
        notificationHistoryRef.current = [];
        setNotificationHistory([]);
        setIgnoredAccountSuggestions([]);
        setAccountSuggestion(null);
        setAccountActions([]);
        resetDuplicateMemory();
        setPaymentActions([]);
        setEditingPaymentId(null);
        let receiptCleanupError: string | null = null;
        try {
          if (authUser?.id) clearCategoryJobs(authUser.id);
        } catch {
          receiptCleanupError = 'Could not clear local category requests.';
        }
        try {
          await deleteAllReceiptAttachments();
        } catch (error) {
          receiptCleanupError = error instanceof Error ? error.message : 'Unknown storage error';
        }
        if (resetGeneration !== cloudGenerationRef.current) return;
        try {
          await clearInterceptedPayments();
        } catch (error) {
          receiptCleanupError = `Notification cleanup failed: ${error instanceof Error ? error.message : 'Unknown storage error'}`;
        }
        if (resetGeneration !== cloudGenerationRef.current) return;

        showToast(
          receiptCleanupError
            ? `Financial records were cleared, but some local cleanup failed: ${receiptCleanupError}`
            : 'All local financial records cleared',
          receiptCleanupError ? 'warning' : 'error'
        );
      },
    });
  };

  if (passcodeMigrationError) {
    return (
      <div className="min-h-screen bg-obsidian text-white font-mono flex flex-col items-center justify-center gap-4 p-6">
        <p role="alert">Could not secure your existing passcode. Your app remains locked.</p>
        <button type="button" className="bg-red-600 rounded-xl px-4 py-2" onClick={() => {
          setPasscodeMigrationError(false);
          setMigrationRetry(previous => previous + 1);
        }}>Retry</button>
      </div>
    );
  }

  const waitingForPrivateAccount = Boolean(authUser) && !isPasswordRecovery && cloudReady && !cloudHydrated;
  if (isAppLoading || passcodeMigrationPending || authLoading
    || (waitingForPrivateAccount && (!settings.passcodeEnabled || isUnlocked))) {
    const pendingFinancialState = waitingForPrivateAccount && readFinancialState()?.pending;
    return (
      <>
      <AppLaunchLoader
        reduceMotion={reduceMotion}
        error={waitingForPrivateAccount && syncStatus?.success === false ? syncStatus.error : undefined}
        onRetry={() => void loadCloudData()}
        onSignOut={handleSignOut}
        onExportLocal={pendingFinancialState ? handleExportBackupJSON : undefined}
        onDiscardLocal={pendingFinancialState ? () => setConfirmConfig({
          title: 'Discard pending local financial changes?',
          description: 'Export a local backup first if you need these changes. This loads the cloud accounts and transactions instead of retrying the pending local batch.',
          confirmLabel: 'Discard & load cloud',
          intent: 'danger',
          icon: 'warning',
          onConfirm: async () => {
            if (!persistFinancialState({
              owner: authUser?.id || '', accounts: [], transactions: [], pending: false, epoch: readFinancialEpoch(),
            })) {
              showToast('Could not discard the local snapshot. Check storage and retry.', 'error');
              return;
            }
            await loadCloudData();
          },
        }) : undefined}
      />
      {confirmConfig && <Suspense fallback={null}><ConfirmationModal config={confirmConfig} onClose={() => setConfirmConfig(null)} /></Suspense>}
      </>
    );
  }

  // Dismissing ordinary authentication only returns to the public introduction.
  if (!authUser || isPasswordRecovery) {
    return (
      <Suspense fallback={<AppLaunchLoader reduceMotion={reduceMotion} />}>
        <LandingPage mode={isPasswordRecovery ? 'set_new_password' : publicAuthMode}
          onModeChange={setPublicAuthMode} onSuccess={handleAuthSuccess} />
        {!isPasswordRecovery && <AppUpdatePrompt />}
      </Suspense>
    );
  }

  // Security Passcode Lock Screen
  if (settings.passcodeEnabled && !isUnlocked) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
          className="bg-carbon border border-nothing p-8 rounded-3xl max-w-sm w-full text-center shadow-2xl"
        >
          <div className="w-12 h-12 bg-obsidian border border-nothing rounded-full flex items-center justify-center mx-auto mb-4 text-red-500">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-mono font-bold uppercase mb-1">MINARTH Passcode Lock</h2>
          <p className="text-xs text-[#777] font-mono mb-6">Enter your security PIN to access MINARTH</p>

          <form onSubmit={handlePasscodeUnlock} className="space-y-4">
            <input
              type="password"
              maxLength={6}
              autoFocus
              disabled={passcodeBusy || passcodeLockedUntil > Date.now()}
              value={inputPasscode}
              onChange={(e) => setInputPasscode(e.target.value)}
              placeholder="••••"
              className="w-full text-center tracking-[0.5em] text-2xl py-3 bg-obsidian border border-nothing rounded-2xl font-mono text-white focus:outline-none focus:border-focus-accent disabled:opacity-40"
            />

            {passcodeOperationError && <p role="alert" className="text-xs text-red-400">{passcodeOperationError}</p>}
            {passcodeLockedUntil > Date.now() ? (
              <div className="text-xs font-mono text-red-500">
                Too many incorrect attempts. Try again in {passcodeLockRemaining}s.
              </div>
            ) : (
              passcodeError && (
                <div className="text-xs font-mono text-red-500">
                  Incorrect passcode ({MAX_PASSCODE_ATTEMPTS - passcodeAttempts} attempt(s) left).
                </div>
              )
            )}

            <button
              type="submit"
              disabled={passcodeBusy || passcodeLockedUntil > Date.now()}
              className="w-full py-3 bg-white text-black font-mono font-bold text-xs uppercase rounded-xl hover:bg-neutral-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Unlock Application
            </button>

            {biometricReady && (
              <button
                type="button"
                onClick={handleBiometricUnlock}
                disabled={biometricBusy || passcodeLockedUntil > Date.now()}
                className="w-full py-3 bg-obsidian border border-nothing text-white font-mono font-bold text-xs uppercase rounded-xl hover:border-red-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
              >
                <Fingerprint className="w-4 h-4 text-red-500" />
                {biometricBusy ? 'Checking…' : 'Unlock with device biometrics'}
              </button>
            )}
          </form>
        </motion.div>
      </div>
    );
  }


  return (
    <MoneyLocaleContext.Provider value={settings.locale}>
    <MotionConfig reducedMotion="user">
    <div className="app-viewport flex bg-obsidian text-[#f0f0f0] font-sans overflow-hidden">
      <FirstLoginSetup key={authUser.id} userId={authUser.id} settings={settings}
        onUpdate={patch => setSettings(prev => ({ ...prev, ...patch }))} onNavigate={setActiveTab}
        onComplete={() => setOnboardedOwner(authUser.id)} />
      <a className="skip-link" href="#main-content">Skip to main content</a>
      {/* Nothing Desktop Navigation Sidebar */}
      <div className="hidden lg:block h-full shrink-0">
        <Sidebar
          activeTab={activeTab}
          setActiveTab={navigateMainTab}
          pendingNotificationsCount={pendingNotifications.length}
          pendingEmiCount={pendingEmiRequests.length}
          currencySymbol={settings.currencySymbol}
          locationTrackingEnabled={settings.locationTracking}
          isAdmin={isAdmin}
        />
      </div>

      {/* Main Content View Container */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-obsidian">
        {/* Header */}
        <AppUpdatePrompt enabled={promptsReady} backgroundEnabled={onboardingComplete && settings.notificationsEnabled} />
        <Header
          title={
            activeTab === 'dashboard'
              ? 'Dashboard'
              : activeTab === 'transactions'
              ? 'Transactions'
              : activeTab === 'accounts'
              ? 'Accounts'
              : activeTab === 'investments'
              ? 'Investments'
              : activeTab === 'loans'
              ? 'Loans & Lends'
              : activeTab === 'customisations'
              ? 'Customisations'
              : activeTab === 'admin'
              ? 'Admin'
              : 'Settings'
          }
          subtitle={
            activeTab === 'dashboard'
              ? 'Overview & Flow'
              : activeTab === 'transactions'
              ? 'Logs & Interceptions'
              : activeTab === 'accounts'
              ? 'Bank Balances & Cards'
              : activeTab === 'investments'
              ? 'Portfolio Growth'
              : activeTab === 'loans'
              ? 'Repayments & Liability'
              : activeTab === 'customisations'
              ? 'Categories & Budgets'
              : activeTab === 'admin'
              ? 'Users & Subscriptions'
              : 'Account Controls'
          }
          userName={settings.userName || 'User'}
          userPhoto={settings.userPhoto || ''}
          pendingNotificationsCount={pendingNotifications.length}
          pendingEmiCount={pendingEmiRequests.length}
          onOpenNotifications={() => setIsNotificationModalOpen(true)}
          onOpenEmiConfirmations={() => setIsEmiModalOpen(true)}
          onOpenAddTransaction={() => handleOpenAddModal()}
          onOpenProfile={openProfileSettings}
          currencySymbol={settings.currencySymbol}
          currencyCode={settings.currencyCode}
          locationTracking={settings.locationTracking}
          theme={resolvedTheme}
          onToggleTheme={handleToggleTheme}
        />

        {/* Backend Sync Banner — surfaces real Supabase errors (red) and
            non-fatal schema warnings (amber) instead of failing silently. */}
        {syncStatus && (!syncStatus.success || syncStatus.warning) && (
          <div
            role={syncStatus.success ? 'status' : 'alert'}
            className={`mx-4 sm:mx-6 lg:mx-8 mt-3 p-3 border rounded-xl text-xs font-mono flex items-start justify-between gap-3 ${
              syncStatus.success
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800/80 text-amber-800 dark:text-amber-300'
                : 'bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-800/80 text-red-700 dark:text-red-400'
            }`}
          >
            <span>
              {syncStatus.success
                ? `Cloud sync warning (${syncStatus.collection}): ${syncStatus.warning}`
                : `Backend sync failed (${syncStatus.collection}): ${syncStatus.error || 'Unknown error'}`}
            </span>
            {!syncStatus.success && syncStatus.collection === 'financial records' && (
              <button type="button" onClick={() => void loadCloudData()} className="shrink-0 text-xs underline">
                Review financial sync
              </button>
            )}
            <button
              type="button"
              onClick={() => setSyncStatus((prev) => (prev ? { ...prev, success: true, warning: undefined } : null))}
              aria-label="Dismiss sync message"
              className="shrink-0 font-bold hover:opacity-70 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Scrollable View Content */}
        <main id="main-content" ref={mainScrollRef} tabIndex={-1} aria-label="Main content" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 relative">
          <Suspense
            fallback={
              <div role="status" className="py-8 text-center text-xs font-mono text-[#888]">
                Loading section…
              </div>
            }
          >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduceMotion ? 0 : -8 }}
              transition={{ duration: reduceMotion ? 0 : 0.28, ease: [0.16, 1, 0.3, 1] }}
            >
          {activeTab === 'dashboard' && (
            <DashboardView
              transactions={transactions}
              categories={categories}
              investments={investments}
              loans={loans}
              accounts={accounts}
              savingsGoals={savingsGoals}
              onSavingsGoalsChange={setSavingsGoals}
              pendingNotifications={pendingNotifications}
              onOpenNotifications={() => setIsNotificationModalOpen(true)}
              onOpenAddTransaction={() => handleOpenAddModal()}
              onQuickLogTransaction={(tx) => {
                handleSaveTransaction(tx);
                showToast(`Logged recurring payment for ${tx.title}`, 'success');
              }}
              onNavigateToTransactions={() => setActiveTab('transactions')}
              onNavigateToInvestments={() => setActiveTab('investments')}
              onNavigateToLoans={() => setActiveTab('loans')}
              onNavigateToCustomisations={() => setActiveTab('customisations')}
              onTriggerBudgetAlert={(alert) => setActiveBudgetPushAlert(alert)}
              currencySymbol={settings.currencySymbol}
              defaultNetWorthMasked={settings.defaultNetWorthMasked}
              autoCollapseExpandOnScroll={settings.autoCollapseExpandOnScroll !== false}
              isCloudSynced={isAuthenticated && (!syncStatus || syncStatus.success)}
              onOpenCloudSyncStatus={() => setActiveTab('settings')}
            />
          )}

          {activeTab === 'transactions' && (
            <TransactionsView
              transactions={transactions}
              categories={categories}
              accounts={accounts}
              focusTransactionId={transactionFocusId}
              onTransactionFocusComplete={(id) => setTransactionFocusId(current => current === id ? null : current)}
              onAddTransaction={() => handleOpenAddModal('Expense')}
              onEditTransaction={handleEditTransaction}
              onDeleteTransaction={handleDeleteTransaction}
              onImportTransactions={handleImportTransactions}
              currencySymbol={settings.currencySymbol}
              settings={settings}
              onUpdateSettings={setSettings}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsView
              accounts={accounts}
              suggestedAccount={accountSuggestion}
              onSuggestionOpened={() => setAccountSuggestion(null)}
              transactions={transactions}
              currencySymbol={settings.currencySymbol}
              settings={settings}
              onAddAccount={handleAddAccount}
              onUpdateAccount={handleUpdateAccount}
              onDeleteAccount={handleDeleteAccount}
            />
          )}

          {activeTab === 'investments' && (
            <InvestmentsView
              nextMarketRefreshAt={nextMarketRefreshAt}
              onRefreshMarketData={refreshMarketData}
              marketRefreshing={marketRefreshing}
              marketRefreshMessage={marketRefreshMessage}
              openAddAssetRequest={openAssetRequest}
              investments={investments}
              transactions={transactions}
              accounts={accounts}
              onAddInvestment={handleAddInvestment}
              onUpdateInvestment={handleUpdateInvestment}
              onDeleteInvestment={handleDeleteInvestment}
              onEditTransaction={handleEditTransaction}
              onDeleteTransaction={handleDeleteTransaction}
              onConfirmRedemption={handleConfirmRedemption}
              currencySymbol={settings.currencySymbol}
              settings={settings}
              onUpdateSettings={setSettings}
            />
          )}

          {activeTab === 'loans' && (
            <LoansView
              loans={loans}
              accounts={accounts}
              openAddLoanRequest={openLoanRequest}
              onAddLoan={handleAddLoan}
              onRecordRepayment={handleRecordRepayment}
              onSettleLoan={handleSettleLoan}
              onDeleteLoan={handleDeleteLoan}
              onUpdateLoan={handleUpdateLoan}
              onConfirmInstallmentPayment={handleConfirmInstallmentPayment}
              onSkipInstallment={handleSkipInstallment}
              currencySymbol={settings.currencySymbol}
              settings={settings}
              onUpdateSettings={setSettings}
            />
          )}

          {activeTab === 'customisations' && (
            <CustomisationsView
              categories={categories}
              accounts={accounts}
              transactions={transactions}
              onAddCategory={handleAddCategory}
              onUpdateCategory={handleUpdateCategory}
              onDeleteCategory={handleDeleteCategory}
              onAddAccount={handleAddAccount}
              onUpdateAccount={handleUpdateAccount}
              onDeleteAccount={handleDeleteAccount}
              currencySymbol={settings.currencySymbol}
            />
          )}

          {activeTab === 'admin' && isAdmin && (
            <AdminView currentUserId={authUser?.id} />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              categories={categories}
              accounts={accounts}
              transactions={transactions}
              investments={investments}
              onUpdateSettings={setSettings}
              onAddCategory={handleAddCategory}
              onUpdateCategory={handleUpdateCategory}
              onDeleteCategory={handleDeleteCategory}
              onAddAccount={handleAddAccount}
              onUpdateAccount={handleUpdateAccount}
              onDeleteAccount={handleDeleteAccount}
              onExportBackupJSON={handleExportBackupJSON}
              onRestoreBackupJSON={handleRestoreBackupJSON}
              onResetAllData={handleRequestResetAllData}
              onLoadSampleData={handleRequestLoadSampleData}
              onRemoveSampleData={handleRequestRemoveSampleData}
              syncStatus={syncStatus}
              onForceSyncNow={handleForceSyncNow}
              isAuthenticated={isAuthenticated}
              authUserEmail={authUser?.email || null}
              lastSettingsSyncAt={lastSettingsSyncAt}
              onDeleteUserAccount={handleRequestDeleteAccount}
              onSignOut={handleSignOut}
              openProfileRequest={openProfileRequest}
              resetToMenuRequest={resetSettingsRequest}
              assistant={assistantModel}
            />
          )}
            </motion.div>
          </AnimatePresence>
          </Suspense>
        </main>

        {/* Global Floating Action Button for Home, Txns, Invest, Loans */}
        <AssistantShortcut
          visible={assistantModel.ready && assistantModel.enabled && assistantModel.installed
            && ['dashboard', 'transactions', 'investments', 'loans'].includes(activeTab)}
          onClick={() => setAssistantOpen(true)}
          scrollContainerRef={mainScrollRef}
        />
        <FloatingActionButton
          onClick={() => {
            if (activeTab === 'investments') setOpenAssetRequest((request) => request + 1);
            else if (activeTab === 'loans') setOpenLoanRequest((request) => request + 1);
            else if (activeTab === 'transactions') handleOpenAddModal('Expense');
            else handleOpenAddModal();
          }}
          scrollContainerRef={mainScrollRef}
          visible={['dashboard', 'transactions', 'investments', 'loans'].includes(activeTab)}
          label={activeTab === 'transactions'
            ? 'Add transaction'
            : activeTab === 'loans'
              ? 'Add loan or lend'
              : activeTab === 'investments'
                ? 'Add asset'
                : 'Add record'}
        />

        {/* Mobile Bottom Navigation Bar - Fixed/Sticky with Safe Area Inset Support */}
        <BottomNav
          activeTab={activeTab}
          setActiveTab={navigateMainTab}
          pendingNotificationsCount={pendingNotifications.length}
          pendingEmiCount={pendingEmiRequests.length}
          isAdmin={isAdmin}
        />
      </div>

      {/* Top Bar Auto-Vanishing Pop-up Notification */}
      {assistantOpen && authUser && isUnlocked && assistantModel.enabled && assistantModel.installed && (
        <Suspense fallback={<div role="status" className="fixed inset-0 z-modal flex items-center justify-center bg-backdrop/80 text-xs text-white">Loading MINA…</div>}>
          <AssistantChatModal
            key={authUser.id}
            ownerId={authUser.id}
            runtime={assistantModel.runtime}
            transactions={transactions}
            categories={categories}
            accounts={accounts}
            investments={investments}
            loans={loans}
            savingsGoals={savingsGoals}
            currencyCode={settings.currencyCode}
            marketSnapshot={marketSnapshot}
            onApplyCategoryAction={handleMinaCategoryAction}
            onClose={() => setAssistantOpen(false)}
          />
        </Suspense>
      )}
      <AnimatePresence>
        {topBarToast && (
          <TopBarToast
            toast={topBarToast}
            onDismiss={() => setTopBarToast(null)}
          />
        )}
      </AnimatePresence>

      {/* Real-time Push-Style Budget Notification Banner (80% / 100% Thresholds) */}
      <AnimatePresence>
        {activeBudgetPushAlert && (
          <Suspense fallback={null}>
            <BudgetPushNotificationBanner
              alert={activeBudgetPushAlert}
              currencySymbol={settings.currencySymbol}
              onDismiss={() => setActiveBudgetPushAlert(null)}
              onNavigateToCustomisations={() => {
                setActiveBudgetPushAlert(null);
                setActiveTab('customisations');
              }}
            />
          </Suspense>
        )}
      </AnimatePresence>

      {/* Confirmation Modal Dialog for Destructive / Data Actions */}
      <AnimatePresence>
        {confirmConfig && (
          <Suspense fallback={null}>
            <ConfirmationModal
              config={confirmConfig}
              onClose={() => setConfirmConfig(null)}
            />
          </Suspense>
        )}
      </AnimatePresence>

      {/* Global Modals */}

      {/* 2. UPI/SMS Intercept Notification Prompt Modal (The core requested feature!) */}
      {isNotificationModalOpen && (
        <Suspense fallback={null}>
          <NotificationPromptModal
            categories={categories}
            initialReview={openCategoryReview}
            reviewRequest={categoryReviewOpenRequest}
            categoryReviews={assistantCategorization.reviews}
            existingUncategorizedCount={assistantCategorization.existingUncategorizedCount}
            onCategorizeExisting={assistantCategorization.categorizeExisting}
            onApproveCategory={assistantCategorization.approveReview}
            onDismissCategory={assistantCategorization.dismissReview}
            onReloadConflict={assistantCategorization.reloadConflict}
            onOpenReviewTransaction={review => {
              setTransactionFocusId(review.transactionId);
              setOpenCategoryReview(false);
              setIsNotificationModalOpen(false);
              setActiveTab('transactions');
            }}
            history={notificationHistory.map(entry => historyTransaction(entry) ? { ...entry, status: 'added' as const } : entry)}
            canEditHistory={canEditHistory}
            onEditHistory={handleEditHistory}
            canOpenHistoryTransaction={(entry) => Boolean(historyTransaction(entry))}
            onOpenHistoryTransaction={handleOpenHistoryTransaction}
            hasUnmatchedAccount={(notification) => hasUnmatchedPaymentAccount(notification, accounts)}
            onManageAccounts={() => { setIsNotificationModalOpen(false); setActiveTab('accounts'); }}
            showAccountSuggestion={(notification) => Boolean(notification.accountLast4 && /^\d{4}$/.test(notification.accountLast4)
              && !accounts.some(account => account.accountNumberLast4 === notification.accountLast4)
              && !ignoredAccountSuggestions.includes(notification.accountLast4))}
            onAddDetectedAccount={(notification) => {
              if (!notification.accountLast4) return;
              setAccountSuggestion({
                id: notification.id, last4: notification.accountLast4, bankName: '',
                type: /credit card/i.test(notification.rawText) ? 'Credit Card' : 'Bank',
              });
              setIsNotificationModalOpen(false);
              setActiveTab('accounts');
            }}
            onIgnoreDetectedAccount={(notification) => {
              if (!notification.accountLast4) return;
              const next = Array.from(new Set([...ignoredAccountSuggestions, notification.accountLast4]));
              if (safeSetItem('tmf_ignored_account_suggestions', JSON.stringify(next))) setIgnoredAccountSuggestions(next);
            }}
            notifications={pendingNotifications}
            onConfirmAdd={handleConfirmAddNotification}
            onConfirmEdit={handleConfirmEditNotification}
            onIgnore={handleIgnoreNotification}
            onClose={() => { setOpenCategoryReview(false); setIsNotificationModalOpen(false); }}
            currencySymbol={settings.currencySymbol}
          />
        </Suspense>
      )}

      {/* 2.5 EMI Repayment Installment Confirmation Prompt Modal */}
      {isEmiModalOpen && pendingEmiRequests.length > 0 && (
        <Suspense fallback={null}>
          <EmiConfirmationPromptModal
            requests={pendingEmiRequests}
            accounts={accounts}
            currencySymbol={settings.currencySymbol}
            onConfirm={(reqId, accountId, notes) => {
              const req = pendingEmiRequests.find((r) => r.id === reqId);
              if (req) {
                handleConfirmInstallmentPayment(
                  req.loanId,
                  req.installmentNumber,
                  accountId,
                  req.amount,
                  todayLocalISO(),
                  notes
                );
              }
              if (pendingEmiRequests.length <= 1) {
                setIsEmiModalOpen(false);
              }
            }}
            onSkip={(reqId) => {
              const req = pendingEmiRequests.find((r) => r.id === reqId);
              if (req) {
                handleSkipInstallment(req.loanId, req.installmentNumber);
              }
              if (pendingEmiRequests.length <= 1) {
                setIsEmiModalOpen(false);
              }
            }}
            onRemindLater={() => {
              setIsEmiModalOpen(false);
              showToast('EMI payment confirmation deferred.', 'info');
            }}
            onClose={() => setIsEmiModalOpen(false)}
          />
        </Suspense>
      )}

      {/* 3. Simulator Widget for testing notifications */}
      {isSimulatorOpen && (
        <Suspense fallback={null}>
          <SmsSimulatorWidget
            transactions={transactions}
            pendingNotifications={pendingNotifications}
            onInterceptNotification={handleInterceptedFromSimulator}
            onClose={() => setIsSimulatorOpen(false)}
            currencySymbol={settings.currencySymbol}
            locationTracking={Boolean(settings.locationTracking)}
          />
        </Suspense>
      )}

      {/* 4. Add / Edit Record Modal — keyed so switching between add/edit or
          between two transactions always starts from fresh form state. */}
      {(isAddModalOpen || Boolean(editingTransaction)) && (
        <Suspense fallback={<div role="status" className="fixed inset-0 z-modal flex items-center justify-center bg-backdrop/80 text-content-1">Opening transaction form…</div>}>
          <EditTransactionModal
            key={
              editingTransaction
                ? editingTransaction.id || `prefill-${editingTransaction.refNumber || ''}-${editingTransaction.amount}-${editingTransaction.date}-${editingTransaction.time}`
                : `new-${modalInitialCategoryType}`
            }
            transaction={editingTransaction}
            categories={categories}
            accounts={accounts}
            loans={loans}
            initialCategoryType={modalInitialCategoryType}
            onSave={handleSaveTransaction}
            onAddInvestment={handleAddInvestment}
            onAddLoan={handleAddLoan}
            onAddTransfer={handleAddTransfer}
            onClose={() => {
              setIsAddModalOpen(false);
              setEditingTransaction(null);
              setEditingPaymentId(null);
            }}
            currencySymbol={settings.currencySymbol}
            locationTracking={Boolean(settings.locationTracking)}
          />
        </Suspense>
      )}
    </div>
    </MotionConfig>
    </MoneyLocaleContext.Provider>
  );
}
