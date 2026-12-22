import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Transaction, Category, FinancialAccount, TransactionType, LoanRecord, InvestmentRecord, InvestmentType, LoanType,
} from '../types/finance';
import {
  ArrowLeftRight, Banknote, Bitcoin, Briefcase, Building2, Car, Code, Coffee, Coins, CreditCard,
  FileText, Gem, Hash, HeartPulse, Info, Landmark, Loader2, LocateFixed, MapPin, PieChart,
  QrCode, ShoppingBag, Sparkles, Store, Tag, TrendingUp, User, Wallet, X, Zap,
} from 'lucide-react';
import { suggestCategoryForTitle } from '../services/notification/CategoryClassifier';
import { getCurrentDeviceLocation, isDeviceLocationPermissionGranted, requestDeviceLocationPermission } from '../services/locationService';
import { PermissionDisclosureModal } from './PermissionDisclosureModal';
import { RecordAmount, RecordDate, RecordLedgerSwitch, RecordText, RecordTypeRow, RecordWheel, type RecordOption } from './QuickRecordFields';
import { newId } from '../utils/ids';
import { todayLocalISO, toLocalISODate, addDays, nowLocalTimeHHMM } from '../utils/dates';
import { resolveAccountId } from '../utils/accountResolver';
import { NEW_CASH_ACCOUNT_OPTION } from '../utils/cashAccount';
import { useDialog } from '../hooks/useDialog';
import { useMoneyFormatter } from '../hooks/useMoneyFormatter';
import './QuickRecordForm.css';

const recordTypes = ['Expense', 'Income', 'Transfer', 'Investment', 'Loan & Lend'] as const;
export type CategoryType = typeof recordTypes[number];

export interface TransferRequest {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  time: string;
  note?: string;
}

const assetOptions: RecordOption<InvestmentType>[] = [
  { value: 'Mutual Funds', label: 'Mutual Funds', icon: PieChart },
  { value: 'Stocks', label: 'Stocks', icon: TrendingUp },
  { value: 'FD/Bonds', label: 'FD/Bonds', icon: Landmark },
  { value: 'Gold', label: 'Gold', icon: Gem },
  { value: 'Crypto', label: 'Crypto', icon: Bitcoin },
  { value: 'Real Estate', label: 'Real Estate', icon: Building2 },
  { value: 'Other', label: 'Other', icon: Tag },
];

const categoryIcons: Record<string, typeof Tag> = {
  Coffee, Car, ShoppingBag, Zap, HeartPulse, Briefcase, TrendingUp, Coins, PieChart, Code, Tag, CreditCard,
};

const accountIcons: Record<FinancialAccount['type'], typeof Tag> = {
  Bank: Landmark, 'Credit Card': CreditCard, 'Debit Card': CreditCard, Cash: Banknote, 'Wallet/UPI': QrCode,
};

function parseNoteAndTags(rawNote?: string): { cleanNote: string; tagsSuffix: string } {
  if (!rawNote) return { cleanNote: '', tagsSuffix: '' };
  const match = rawNote.match(/\s*\[Tags:\s*#[^\]]+\]\s*$/i);
  return match
    ? { cleanNote: rawNote.slice(0, match.index).trim(), tagsSuffix: match[0].trim() }
    : { cleanNote: rawNote, tagsSuffix: '' };
}

function readAmount(value: string) {
  const decimal = value.trim().replace(/,/g, '');
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal) ? Number(decimal) : NaN;
}

function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && toLocalISODate(new Date(`${date}T00:00:00`)) === date;
}

interface EditTransactionModalProps {
  transaction?: Partial<Transaction> | null;
  categories: Category[];
  accounts?: FinancialAccount[];
  loans?: LoanRecord[];
  initialCategoryType?: CategoryType;
  onSave: (tx: Transaction) => void;
  onAddInvestment?: (inv: InvestmentRecord, accountId?: string, recordInLedger?: boolean) => void;
  onAddLoan?: (loan: LoanRecord, accountId?: string, recordInLedger?: boolean) => void;
  onAddTransfer?: (transfer: TransferRequest) => void;
  onClose: () => void;
  currencySymbol: string;
  locationTracking?: boolean;
}

export const EditTransactionModal: React.FC<EditTransactionModalProps> = ({
  transaction, categories, accounts = [], initialCategoryType, onSave, onAddInvestment, onAddLoan, onAddTransfer, onClose,
  currencySymbol, locationTracking = false,
}) => {
  const isEditingExisting = Boolean(transaction?.id);
  const [categoryType, setCategoryType] = useState<CategoryType>(
    () => initialCategoryType || (transaction?.type === 'credit' ? 'Income' : 'Expense')
  );
  const isTransaction = categoryType === 'Expense' || categoryType === 'Income';
  const filteredCategories = useMemo(() => categories.filter(
    (category) => (category.type || 'expense').toLowerCase() === categoryType.toLowerCase()
  ), [categories, categoryType]);

  const [txDate, setTxDate] = useState(transaction?.date || todayLocalISO());
  const [txAmount, setTxAmount] = useState(transaction?.amount?.toString() || '');
  const initialCategory = filteredCategories.find((category) => category.name.toLowerCase() === transaction?.category?.toLowerCase())
    || filteredCategories[0];
  const [selectedCategory, setSelectedCategory] = useState(initialCategory?.name || '');
  const [txType, setTxType] = useState<TransactionType>(transaction?.type || (categoryType === 'Income' ? 'credit' : 'debit'));
  const [account, setAccount] = useState(() => {
    const raw = transaction?.paymentMethod;
    if (!raw) return accounts.find((item) => item.isDefault)?.id || accounts[0]?.id || 'Cash';
    if (raw === 'Cash') return accounts.find((item) => item.type === 'Cash')?.id || raw;
    if (raw === 'Other UPI') return raw;
    return resolveAccountId(accounts, raw) || raw;
  });
  const [payeeOrPayer, setPayeeOrPayer] = useState(transaction?.payeeOrPayer || '');
  const parsedNote = useMemo(() => parseNoteAndTags(transaction?.note), [transaction?.note]);
  const initialNotes = parsedNote.cleanNote || transaction?.title || '';
  const [notes, setNotes] = useState(initialNotes);
  const [autoMatchedCategory, setAutoMatchedCategory] = useState<string | null>(null);

  const [place, setPlace] = useState(transaction?.location?.name || '');
  const [coordinates, setCoordinates] = useState<{ lat: number; lng: number } | null>(
    transaction?.location ? { lat: transaction.location.lat, lng: transaction.location.lng } : null
  );
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [showLocationPermission, setShowLocationPermission] = useState(false);

  const [invName, setInvName] = useState('');
  const [invType, setInvType] = useState<InvestmentType>('Mutual Funds');
  const [invAmount, setInvAmount] = useState('');
  const [invMarketValue, setInvMarketValue] = useState('');
  const [invDate, setInvDate] = useState(todayLocalISO());
  const [invNotes, setInvNotes] = useState('');
  const [invAccountId, setInvAccountId] = useState(accounts[0]?.id || '');
  const [invRecordLedger, setInvRecordLedger] = useState(true);

  const [loanDate, setLoanDate] = useState(todayLocalISO());
  const [loanDueDate, setLoanDueDate] = useState(() => addDays(todayLocalISO(), 30));
  const [loanType, setLoanType] = useState<LoanType>('loan');
  const [loanPerson, setLoanPerson] = useState('');
  const [loanAmount, setLoanAmount] = useState('');
  const [loanAccountId, setLoanAccountId] = useState(accounts[0]?.id || '');
  const [loanRecordLedger, setLoanRecordLedger] = useState(true);
  const [loanNotes, setLoanNotes] = useState('');
  const [loanRefNum, setLoanRefNum] = useState('');

  const hasCash = accounts.some((item) => item.type === 'Cash');
  const [transferFrom, setTransferFrom] = useState(() =>
    accounts.find((item) => item.isDefault)?.id || accounts.find((item) => item.type !== 'Credit Card')?.id || accounts[0]?.id || ''
  );
  const [transferTo, setTransferTo] = useState(() =>
    accounts.find((item) => item.id !== transferFrom)?.id || (hasCash || !transferFrom ? '' : NEW_CASH_ACCOUNT_OPTION)
  );
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDate, setTransferDate] = useState(todayLocalISO());
  const [transferNote, setTransferNote] = useState('');

  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [activePicker, setActivePicker] = useState<string | null>(null);
  const picker = { activePicker, setActivePicker };
  const dialogRef = useDialog<HTMLDivElement>({
    isOpen: true,
    onClose: () => {
      if (activePicker) {
        dialogRef.current?.querySelector<HTMLButtonElement>('[data-record-picker-trigger][aria-expanded="true"]')?.focus();
        setActivePicker(null);
      } else if (calculatorOpen) {
        setCalculatorOpen(false);
        dialogRef.current?.querySelector<HTMLButtonElement>('.qr-calc-toggle')?.focus();
      } else onClose();
    },
  });

  useEffect(() => {
    if (isTransaction && !isEditingExisting && !transaction?.rawText && !coordinates && !place && locationTracking) {
      let isMounted = true;
      setIsLocating(true);
      isDeviceLocationPermissionGranted()
        .then((granted) => {
          if (!isMounted) return null;
          if (!granted) {
            setShowLocationPermission(true);
            return null;
          }
          return getCurrentDeviceLocation().then((loc) => {
            if (isMounted && !loc) setLocationError('Could not detect a location. Check device location services, or enter a place manually.');
            return loc;
          });
        })
        .then((loc) => {
          if (!isMounted) return;
          setIsLocating(false);
          if (loc?.formattedLocation) {
            setPlace((previous) => previous || loc.formattedLocation);
            setCoordinates({ lat: loc.lat, lng: loc.lng });
          }
        })
        .catch((error) => {
          console.warn('Could not automatically detect transaction location:', error);
          if (isMounted) {
            setIsLocating(false);
            setLocationError('Could not detect a location. Check device location services and permission, or enter a place manually.');
          }
        });
      return () => { isMounted = false; setIsLocating(false); };
    }
  }, [isTransaction, isEditingExisting, place, coordinates, locationTracking, transaction?.rawText]);

  async function handleFetchCurrentLocation() {
    setLocationError('');
    setIsLocating(true);
    try {
      const loc = await getCurrentDeviceLocation();
      if (loc?.formattedLocation) {
        setPlace(loc.formattedLocation);
        setCoordinates({ lat: loc.lat, lng: loc.lng });
      } else {
        setLocationError('Could not detect a location. Check device location services and permission, or enter a place manually.');
      }
    } catch (error) {
      console.warn('Could not detect transaction location:', error);
      setLocationError('Could not detect a location. Check device location services and permission, or enter a place manually.');
    } finally {
      setIsLocating(false);
    }
  }

  async function handleRequestLocation() {
    if (await isDeviceLocationPermissionGranted()) await handleFetchCurrentLocation();
    else setShowLocationPermission(true);
  }

  async function handleAllowLocation() {
    setLocationError('');
    setIsLocating(true);
    try {
      if (!(await requestDeviceLocationPermission())) {
        setLocationError('Location permission was not granted. Allow it in your device or browser settings, then try again.');
        return;
      }
      await handleFetchCurrentLocation();
    } catch (error) {
      console.warn('Could not request transaction location permission:', error);
      setLocationError('Could not request location permission. Please try again.');
    } finally {
      setIsLocating(false);
      setShowLocationPermission(false);
    }
  }

  function handleCategoryTypeChange(next: CategoryType) {
    if (next === categoryType) return;
    setCategoryType(next);
    setFormError('');
    setActivePicker(null);
    setCalculatorOpen(false);
    if (next === 'Income' || next === 'Expense') {
      setTxType(next === 'Income' ? 'credit' : 'debit');
      const first = categories.find((category) => (category.type || 'expense').toLowerCase() === next.toLowerCase());
      setSelectedCategory(first?.name || '');
      setAutoMatchedCategory(null);
    }
  }

  function chooseCategory(name: string) {
    setSelectedCategory(name);
    setAutoMatchedCategory(null);
  }

  function matchCategory(value: string) {
    if (isEditingExisting) return;
    const match = suggestCategoryForTitle(value, txType);
    if (!match) return;
    const category = categories.find((item) => item.name.toLowerCase() === match.category.toLowerCase() &&
      (item.type || 'expense').toLowerCase() === match.categoryType.toLowerCase());
    if (!category) return;
    if (match.categoryType !== categoryType) {
      setCategoryType(match.categoryType);
      if (match.categoryType === 'Income' || match.categoryType === 'Expense') {
        setTxType(match.categoryType === 'Income' ? 'credit' : 'debit');
      }
    }
    setSelectedCategory(category.name);
    setAutoMatchedCategory(category.name);
  }

  const isTransfer = categoryType === 'Transfer';
  const isInvestment = categoryType === 'Investment';
  const [amount, setAmount] = isTransaction ? [txAmount, setTxAmount]
    : isTransfer ? [transferAmount, setTransferAmount]
    : isInvestment ? [invAmount, setInvAmount] : [loanAmount, setLoanAmount];
  const [date, setDate] = isTransaction ? [txDate, setTxDate]
    : isTransfer ? [transferDate, setTransferDate]
    : isInvestment ? [invDate, setInvDate] : [loanDate, setLoanDate];
  const numericAmount = readAmount(amount);
  const money = useMoneyFormatter();
  const formatAmount = (value: number) => money(value, { symbol: currencySymbol, minimumFractionDigits: 0 });

  const transferAccounts = accounts.map((item) => ({
    value: item.id, label: item.name, detail: formatAmount(item.balance), icon: accountIcons[item.type] || Wallet,
  }));
  const destinationAccounts = transferAccounts
    .filter((option) => option.value !== transferFrom)
    .map((option) => accounts.find((item) => item.id === option.value)?.type === 'Credit Card'
      ? { ...option, detail: 'Card bill payment' } : option);
  if (!hasCash && accounts.length) destinationAccounts.push({
    value: NEW_CASH_ACCOUNT_OPTION, label: 'Cash in Hand', detail: 'Cash withdrawal', icon: Banknote,
  });

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (isSubmitting || calculatorOpen) return;
    setFormError('');
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError('Enter an amount greater than zero.');
      return;
    }
    if (!validDate(date)) {
      setFormError('Choose a valid date.');
      return;
    }
    if (isTransaction) {
      const time = transaction?.time || nowLocalTimeHHMM();
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
        setFormError('Time must be in HH:MM format.');
        return;
      }
      const savedCategory = filteredCategories.find((category) => category.name === selectedCategory) || filteredCategories[0];
      if (!savedCategory) {
        setFormError(`Create an ${categoryType.toLowerCase()} category first.`);
        return;
      }
      const sameCategory = savedCategory.name.toLowerCase() === transaction?.category?.toLowerCase()
        && (transaction?.type === 'credit' ? 'Income' : 'Expense') === categoryType;
      const notesChanged = notes.trim() !== initialNotes.trim();
      // Older records can have a description distinct from their note.
      const description = (notesChanged ? notes : transaction?.title || notes).trim();
      const savedNote = notesChanged ? notes.trim() : parsedNote.cleanNote.trim();
      setIsSubmitting(true);
      onSave({
        id: transaction?.id || newId('tx'), date, time, amount: numericAmount, type: txType,
        category: savedCategory.name, subcategory: (sameCategory && transaction?.subcategory) || savedCategory.subcategories?.[0] || 'General',
        title: description || payeeOrPayer.trim() || place.trim() || 'Transaction',
        payeeOrPayer: payeeOrPayer.trim() || description || place.trim() || 'Merchant',
        source: transaction?.source ?? (account === 'Other UPI' || account === 'UPI' ? 'UPI' : 'Manual'),
        paymentMethod: account, refNumber: transaction?.refNumber?.trim() || undefined,
        location: coordinates ? { ...coordinates, name: place.trim() || 'Location' } : undefined,
        rawText: transaction?.rawText,
        note: [savedNote, parsedNote.tagsSuffix].filter(Boolean).join(' ') || undefined,
      });
    } else if (isTransfer && onAddTransfer) {
      if (!transferAccounts.some((item) => item.value === transferFrom) ||
          !destinationAccounts.some((item) => item.value === transferTo)) {
        setFormError('Choose different source and destination accounts.');
        return;
      }
      setIsSubmitting(true);
      onAddTransfer({ fromAccountId: transferFrom, toAccountId: transferTo, amount: numericAmount,
        date, time: nowLocalTimeHHMM(), note: transferNote.trim() || undefined });
    } else if (isInvestment && onAddInvestment) {
      if (!invName.trim()) {
        setFormError('Enter an investment or asset name.');
        return;
      }
      const marketAmount = invMarketValue.trim() ? Number(invMarketValue) : numericAmount;
      if (!Number.isFinite(marketAmount)) {
        setFormError('Enter a valid current market value.');
        return;
      }
      const currentValue = marketAmount;
      setIsSubmitting(true);
      onAddInvestment({
        id: newId('inv'), name: invName.trim(), type: invType, amountInvested: numericAmount, currentValue,
        returnsPercent: Number((((currentValue - numericAmount) / numericAmount) * 100).toFixed(2)),
        date, linkedAccountId: invAccountId || undefined,
        monthlyContributions: [{ month: date.slice(0, 7), amount: numericAmount }], notes: invNotes.trim(),
      }, invAccountId || undefined, invRecordLedger);
    } else if (categoryType === 'Loan & Lend' && onAddLoan) {
      if (!loanPerson.trim() || !validDate(loanDueDate)) {
        setFormError(!loanPerson.trim() ? 'Enter a person name.' : 'Choose a valid due date.');
        return;
      }
      setIsSubmitting(true);
      onAddLoan({
        id: newId('loan'), title: `${loanType === 'loan' ? 'Borrowed from' : 'Lent to'} ${loanPerson.trim()}`,
        personOrBank: loanPerson.trim(), type: loanType, totalAmount: numericAmount, remainingAmount: numericAmount,
        startDate: date, dueDate: loanDueDate, linkedAccountId: loanAccountId || undefined,
        status: 'active', repayments: [],
        notes: `${loanNotes}${loanRefNum.trim() && loanRefNum.trim() !== 'NA' ? ` (Ref: ${loanRefNum.trim()})` : ''}`.trim(),
      }, loanAccountId || undefined, loanRecordLedger);
    } else {
      setFormError('This record type is not available here.');
      return;
    }
    onClose();
  }

  const accountOptions: RecordOption[] = accounts.map((item) => ({
    value: item.id, label: item.name,
    detail: [item.bankName !== item.name ? item.bankName : '', item.accountNumberLast4 ? `••${item.accountNumberLast4}` : ''].filter(Boolean).join(' '),
    icon: accountIcons[item.type] || Wallet,
  }));
  const paymentOptions = [...accountOptions];
  if (!hasCash) paymentOptions.push({ value: 'Cash', label: 'Cash', icon: Banknote });
  paymentOptions.push({ value: 'Other UPI', label: 'Other UPI', icon: QrCode });
  if (!paymentOptions.some((option) => option.value === account)) paymentOptions.unshift({ value: account, label: account, icon: Wallet });
  const linkOptions = [{ value: '', label: 'No linked account', icon: Wallet }, ...accountOptions];
  const categoryOptions = filteredCategories.map((item) => ({
    value: item.name, label: item.name, icon: Object.hasOwn(categoryIcons, item.iconName) ? categoryIcons[item.iconName] : Tag,
  }));
  const availableTypes = useMemo(() => recordTypes.filter((type) =>
    type === 'Transfer' ? onAddTransfer && !isEditingExisting : type === 'Investment' ? onAddInvestment : type === 'Loan & Lend' ? onAddLoan : true
  ), [onAddTransfer, isEditingExisting, onAddInvestment, onAddLoan]);
  const formRef = useRef<HTMLFormElement>(null);
  const shownType = useRef(categoryType);
  useEffect(() => {
    const previous = shownType.current;
    shownType.current = categoryType;
    const form = formRef.current;
    if (previous === categoryType || !form?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const count = availableTypes.length;
    const steps = (availableTypes.indexOf(categoryType) - availableTypes.indexOf(previous) + count) % count;
    // Follow the shortest way round the looping type bar.
    const direction = steps <= count / 2 ? 1 : -1;
    form.getAnimations().forEach((animation) => animation.cancel());
    form.animate([
      { opacity: 0, transform: `translateX(${direction * 28}px)` },
      { opacity: 1, transform: 'translateX(0)' },
    ], { duration: 300, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }, [categoryType, availableTypes]);
  const title = isTransaction ? (isEditingExisting ? 'Edit Transaction' : 'Add Transaction')
    : isTransfer ? 'Transfer' : isInvestment ? 'Log Investment' : 'Add Loan / Lend';
  const action = isTransaction ? (isEditingExisting ? 'Save Changes' : categoryType === 'Income' ? 'Log Income' : 'Save Expense')
    : isTransfer ? 'Record Transfer' : isInvestment ? 'Save Investment' : loanType === 'loan' ? 'Save Loan' : 'Save Lend';
  const needsTransferAccount = isTransfer && (!transferAccounts.length || !destinationAccounts.length);
  const canSwap = transferTo !== NEW_CASH_ACCOUNT_OPTION && transferTo !== transferFrom &&
    accounts.some((item) => item.id === transferTo) && accounts.some((item) => item.id === transferFrom);

  return (
    <div className="qr-backdrop fixed inset-0 bg-backdrop backdrop-blur-md z-modal">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="qr-dialog">
        <header className="qr-header">
          <h2>{title}</h2>
          <button type="button" className="qr-icon" onClick={onClose} aria-label="Close dialog"><X /></button>
        </header>
        <RecordTypeRow options={availableTypes} value={categoryType} onChange={handleCategoryTypeChange} />
        <form ref={formRef} className="qr-form" onSubmit={handleSave}>
          <div className="qr-meta">
            {!isTransaction && !isTransfer && !isInvestment && (
              <div role="group" aria-label="Loan or lend type" className="qr-types qr-loan-types" data-value={loanType}>
                <button type="button" aria-pressed={loanType === 'loan'} onClick={() => setLoanType('loan')}>Loan</button>
                <button type="button" aria-pressed={loanType === 'lend'} onClick={() => setLoanType('lend')}>Lend</button>
              </div>
            )}
            {isTransfer && <span className="qr-chip qr-mode"><ArrowLeftRight /> Between Accounts</span>}
            {isInvestment && <span className="qr-chip qr-mode"><TrendingUp /> Investment</span>}
            <div className="qr-dates">
              <RecordDate {...picker} label={isInvestment ? 'Purchase date' : categoryType === 'Loan & Lend' ? 'Start date' : 'Date'}
                value={date} onChange={(value) => {
                  setDate(value);
                  if (categoryType === 'Loan & Lend') setLoanDueDate(addDays(value, 30));
                  setFormError('');
                }} />
              {categoryType === 'Loan & Lend' && <>
                <span aria-hidden="true">→</span>
                <RecordDate {...picker} label="Due date" value={loanDueDate} onChange={(value) => { setLoanDueDate(value); setFormError(''); }} />
              </>}
            </div>
          </div>
          <RecordAmount
            label={isInvestment ? 'Amount invested' : isTransfer ? 'Transfer amount' : 'Amount'}
            badge={isTransaction ? (
              <select aria-label="Debit or credit" value={txType} onChange={(event) => setTxType(event.target.value === 'credit' ? 'credit' : 'debit')}>
                <option value="debit">DR (-)</option><option value="credit">CR (+)</option>
              </select>
            ) : isTransfer ? 'XFER' : isInvestment ? 'INVESTED' : loanType === 'loan' ? 'I BORROWED' : 'I LENT'}
            tone={isTransaction ? txType : isTransfer ? undefined : isInvestment || loanType === 'loan' ? 'credit' : 'debit'}
            currency={currencySymbol} value={amount} onChange={(value) => { setAmount(value); setFormError(''); }}
            calculatorOpen={calculatorOpen}
            setCalculatorOpen={(open) => { setActivePicker(null); setCalculatorOpen(open); }}
            extra={isInvestment && (
              <label className="qr-market qr-chip">Current value: <span aria-hidden="true">{currencySymbol}</span>
                <input type="number" step="0.01" inputMode="decimal" aria-label="Current market value"
                  placeholder="Same as invested" value={invMarketValue} onChange={(event) => setInvMarketValue(event.target.value)} />
              </label>
            )}>
            {isTransaction ? <>
              <div className="qr-route">
                <RecordWheel {...picker} label="Category" value={selectedCategory} options={categoryOptions}
                  onChange={chooseCategory} placeholder="No categories available" fallbackIcon={Tag} />
                <RecordWheel {...picker} label="Account" side="right" value={account} options={paymentOptions}
                  onChange={setAccount} placeholder="Choose account" fallbackIcon={Wallet} />
              </div>
              <div className="qr-secondary">
                {autoMatchedCategory === selectedCategory && <span className="qr-chip"><Sparkles /> Auto</span>}
                {!accounts.length && <small>Add an account to track balances.</small>}
              </div>
              <div className="qr-details">
                <RecordText label="Payee or merchant" icon={Store} value={payeeOrPayer} onChange={setPayeeOrPayer} />
                <RecordText label="Add a note" icon={FileText} value={notes}
                  onChange={(value) => { setNotes(value); matchCategory(value); }} />
                <RecordText label="Place" icon={MapPin} value={place} placeholder={isLocating ? 'Detecting location...' : 'Where?'}
                  onChange={(value) => { setPlace(value); if (!notes) matchCategory(value); }}
                  action={<button type="button" className="qr-locate qr-icon" disabled={isLocating}
                    aria-label="Detect current location" onClick={() => void handleRequestLocation()}>
                    {isLocating ? <Loader2 className="animate-spin" /> : <LocateFixed />}
                  </button>} />
              </div>
              {locationError && <p role="alert" className="qr-error">{locationError}</p>}
            </> : isTransfer ? <>
              <div className="qr-route">
                <RecordWheel {...picker} label="From" value={transferFrom} options={transferAccounts}
                  onChange={(value) => {
                    if (value === transferTo) setTransferTo(transferFrom);
                    setTransferFrom(value);
                    setFormError('');
                  }} placeholder="Choose source" fallbackIcon={Landmark} />
                <button type="button" className="qr-icon qr-swap" disabled={!canSwap} aria-label="Swap from and to accounts"
                  onClick={() => { setTransferFrom(transferTo); setTransferTo(transferFrom); setFormError(''); }}><ArrowLeftRight /></button>
                <RecordWheel {...picker} label="To" side="right" value={transferTo} options={destinationAccounts}
                  onChange={(value) => { setTransferTo(value); setFormError(''); }} placeholder="Choose destination" fallbackIcon={Landmark} />
              </div>
              <div className="qr-details">
                <RecordText label="Note (optional)" placeholder="Note (e.g. credit card bill)" icon={FileText}
                  value={transferNote} onChange={setTransferNote} />
              </div>
              <p className="qr-help"><Info aria-hidden="true" /> Adjusts both balances without counting as income or spending. Transfers to a credit card record a bill payment.</p>
            </> : isInvestment ? <>
              <div className="qr-route">
                <RecordWheel {...picker} label="Asset" value={invType} options={assetOptions}
                  onChange={setInvType} placeholder="Choose asset" fallbackIcon={PieChart} />
                <RecordWheel {...picker} label="Account" side="right" value={invAccountId} options={linkOptions}
                  onChange={setInvAccountId} placeholder="Choose account" fallbackIcon={Wallet} />
              </div>
              <div className="qr-details">
                <RecordText label="Investment or asset name" icon={Wallet} required value={invName} onChange={setInvName} />
                <RecordText label="Notes" icon={FileText} value={invNotes} onChange={setInvNotes} />
                <RecordLedgerSwitch checked={invRecordLedger} onChange={setInvRecordLedger} />
              </div>
            </> : <>
              <div className="qr-route">
                <RecordWheel {...picker} label="Account" value={loanAccountId} options={linkOptions}
                  onChange={setLoanAccountId} placeholder="Choose account" fallbackIcon={Wallet} />
              </div>
              <div className="qr-details">
                <RecordText label="Person name" icon={User} required value={loanPerson} onChange={setLoanPerson} />
                <RecordText label="Description or notes" icon={FileText} value={loanNotes} onChange={setLoanNotes} />
                <RecordText label="Reference # (optional)" icon={Hash} value={loanRefNum} onChange={setLoanRefNum} />
                <RecordLedgerSwitch checked={loanRecordLedger} onChange={setLoanRecordLedger} />
              </div>
            </>}
            {formError && <p role="alert" className="qr-error">{formError}</p>}
            <footer className="qr-actions">
              <button type="button" className="qr-cancel" onClick={onClose}>Cancel</button>
              <button type="submit" className="qr-save" disabled={isSubmitting || needsTransferAccount}>
                {needsTransferAccount ? 'Add an account first' : isSubmitting ? 'Saving…'
                  : `${action} · ${formatAmount(Number.isFinite(numericAmount) && numericAmount > 0 ? numericAmount : 0)}`}
              </button>
            </footer>
          </RecordAmount>
        </form>
      </div>
      {showLocationPermission && (
        <PermissionDisclosureModal permission="location" busy={isLocating}
          onAllow={() => void handleAllowLocation()} onCancel={() => { if (!isLocating) setShowLocationPermission(false); }} />
      )}
    </div>
  );
};
