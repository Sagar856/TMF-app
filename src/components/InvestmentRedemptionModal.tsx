import { useMoneyFormatter } from '../hooks/useMoneyFormatter';
import React, { useState, useMemo } from 'react';
import { InvestmentRecord, FinancialAccount, InvestmentRedemption } from '../types/finance';
import { calculateRedemption, roundCurrency } from '../services/financialCalculations';
import { newId } from '../utils/ids';
import { todayLocalISO } from '../utils/dates';
import { parseNumberInput } from '../utils/numberInput';
import { useDialog } from '../hooks/useDialog';
import { X, ArrowDownRight, CheckCircle2, AlertCircle, Building2, DollarSign, Percent, ShieldCheck } from 'lucide-react';

interface InvestmentRedemptionModalProps {
  investment: InvestmentRecord;
  accounts: FinancialAccount[];
  currencySymbol: string;
  onClose: () => void;
  onConfirmRedemption: (
    investmentId: string,
    redemption: InvestmentRedemption,
    updatedInvestment: InvestmentRecord,
    creditedAccountId: string,
    netProceeds: number
  ) => void;
}

export const InvestmentRedemptionModal: React.FC<InvestmentRedemptionModalProps> = ({
  investment,
  accounts,
  currencySymbol,
  onClose,
  onConfirmRedemption,
}) => {
  const formatAmount = useMoneyFormatter();
  const isFD = investment.type === 'Fixed Deposit';
  const isStock = investment.type === 'Stocks';
  const isMF = investment.type === 'Mutual Funds';
  // Physical metal is sold by weight; currentPrice holds the per-gram rate.
  const isMetal = (investment.type === 'Physical Gold' || investment.type === 'Physical Silver') && (investment.metalWeightGrams || 0) > 0;

  // Determine available units/shares/amount
  const availableQuantity = useMemo(() => {
    if (isStock) return investment.shares || (investment.amountInvested / (investment.purchasePrice || 100));
    if (isMF) return investment.units || (investment.amountInvested / (investment.purchaseNav || 100));
    if (isMetal) return investment.metalWeightGrams as number;
    return 1; // for FD or generic
  }, [investment, isStock, isMF, isMetal]);

  const defaultPrice = useMemo(() => {
    if (isStock) return investment.currentPrice || investment.purchasePrice || (investment.currentValue / (availableQuantity || 1));
    if (isMF) return investment.currentNav || investment.purchaseNav || (investment.currentValue / (availableQuantity || 1));
    if (isMetal) return investment.currentPrice || (investment.currentValue / (availableQuantity || 1));
    if (isFD) return investment.currentValue || investment.amountInvested;
    return investment.currentValue || investment.amountInvested;
  }, [investment, isStock, isMF, isMetal, isFD, availableQuantity]);

  const [isFull, setIsFull] = useState<boolean>(true);
  const [redeemQuantity, setRedeemQuantity] = useState<string>(String(roundCurrency(availableQuantity)));
  const [redemptionPrice, setRedemptionPrice] = useState<string>(String(roundCurrency(defaultPrice)));
  const [charges, setCharges] = useState<string>(() => {
    if (isMF && investment.exitLoadPercent) {
      return String(roundCurrency((availableQuantity * defaultPrice * investment.exitLoadPercent) / 100));
    }
    if (isFD && investment.prematurePenaltyPercent) {
      return String(roundCurrency((investment.amountInvested * (investment.prematurePenaltyPercent / 100))));
    }
    return '0';
  });
  const [taxPercent, setTaxPercent] = useState<string>('0');
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => {
    if (investment.linkedAccountId && accounts.some((a) => a.id === investment.linkedAccountId)) {
      return investment.linkedAccountId;
    }
    const defaultBank = accounts.find((a) => a.type === 'Bank');
    return defaultBank?.id || accounts[0]?.id || '';
  });
  const [redemptionDate, setRedemptionDate] = useState<string>(todayLocalISO());
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const dialogRef = useDialog<HTMLDivElement>({ isOpen: true, onClose, autoFocus: false });

  // Handle mode toggle
  const handleToggleFull = (full: boolean) => {
    setIsFull(full);
    if (full) {
      setRedeemQuantity(String(roundCurrency(availableQuantity)));
    } else {
      setRedeemQuantity(String(roundCurrency(availableQuantity / 2)));
    }
  };

  const qtyParse = parseNumberInput(redeemQuantity, { label: 'Quantity', min: 0 });
  const priceParse = parseNumberInput(redemptionPrice, { label: 'Redemption price', min: 0 });
  const chargesParse = parseNumberInput(charges, { label: 'Charges', min: 0, allowEmpty: true });
  const taxParse = parseNumberInput(taxPercent, { label: 'Tax rate', min: 0, max: 100, allowEmpty: true });

  const parsedQty = qtyParse.ok ? qtyParse.value ?? 0 : 0;
  const parsedPrice = priceParse.ok ? priceParse.value ?? 0 : 0;
  const parsedCharges = chargesParse.ok ? chargesParse.value ?? 0 : 0;
  const parsedTaxPercent = taxParse.ok ? taxParse.value ?? 0 : 0;

  // Current market price (not the sale price) values what is left after a partial sale.
  const marketPrice = isStock
    ? investment.currentPrice || investment.purchasePrice || 0
    : isMF
    ? investment.currentNav || investment.purchaseNav || 0
    : isMetal
    ? investment.currentPrice || 0
    : 0;

  // Real-time calculation using financial engine (FIFO lots for stocks when available)
  const calculationResult = useMemo(() => {
    return calculateRedemption({
      totalUnitsOrShares: availableQuantity,
      totalCostBasis: investment.amountInvested,
      unitsOrSharesToRedeem: isFull ? availableQuantity : parsedQty,
      redemptionPrice: parsedPrice,
      chargesAmount: parsedCharges,
      taxRatePercent: parsedTaxPercent,
      isFixedDeposit: isFD,
      lots: isStock ? investment.lots : undefined,
      redemptionDate,
    });
  }, [availableQuantity, investment.amountInvested, investment.lots, isStock, isFull, parsedQty, parsedPrice, parsedCharges, parsedTaxPercent, isFD, redemptionDate]);

  const handleExecuteRedemption = () => {
    setErrorMsg('');
    if (isSubmitting) return;
    const firstInputError = [qtyParse, priceParse, chargesParse, taxParse].find((r) => !r.ok) as { ok: false; error: string } | undefined;
    if (firstInputError && !(isFull && !qtyParse.ok)) {
      setErrorMsg(firstInputError.error);
      return;
    }
    if (!selectedAccountId) {
      setErrorMsg('Please select a bank account to receive the redemption funds.');
      return;
    }
    if (parsedQty <= 0 && !isFull) {
      setErrorMsg('Redemption quantity must be greater than zero.');
      return;
    }
    if (parsedQty > availableQuantity + 0.0001 && !isFull) {
      setErrorMsg(`Cannot redeem more than available holdings (${availableQuantity}).`);
      return;
    }
    if (parsedPrice <= 0) {
      setErrorMsg('Redemption price must be greater than zero.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(redemptionDate)) {
      setErrorMsg('Choose a valid redemption date.');
      return;
    }
    if (redemptionDate > todayLocalISO()) {
      setErrorMsg('Redemption date cannot be in the future.');
      return;
    }
    const purchaseDate = investment.depositDate || investment.date;
    if (purchaseDate && redemptionDate < purchaseDate) {
      setErrorMsg(`Redemption date cannot be before the purchase date (${purchaseDate}).`);
      return;
    }

    setIsSubmitting(true);

    const redemptionId = newId('red');
    const creditedAccount = accounts.find((a) => a.id === selectedAccountId);

    const redemptionRecord: InvestmentRedemption = {
      id: redemptionId,
      date: redemptionDate,
      unitsOrSharesRedeemed: calculationResult.unitsOrSharesRedeemed,
      redemptionPrice: parsedPrice,
      grossProceeds: calculationResult.grossProceeds,
      charges: calculationResult.charges,
      taxes: calculationResult.taxes,
      netCredited: calculationResult.netCreditedAmount,
      costBasis: calculationResult.allocatedCostBasis,
      realizedGainLoss: calculationResult.realizedProfitLoss,
      creditedAccountId: selectedAccountId,
      creditedAccountName: creditedAccount?.name || 'Selected Account',
      isFullRedemption: calculationResult.isFullRedemption,
      notes: notes.trim() || (calculationResult.isFullRedemption ? 'Full investment liquidation' : 'Partial redemption liquidation'),
    };

    // Calculate updated investment state
    const existingRedemptions = investment.redemptions || [];
    const updatedRedemptions = [...existingRedemptions, redemptionRecord];
    const totalRealizedPL = roundCurrency((investment.realizedProfitLoss || 0) + calculationResult.realizedProfitLoss);

    let updatedInvestment: InvestmentRecord;

    if (calculationResult.isFullRedemption) {
      updatedInvestment = {
        ...investment,
        status: 'redeemed',
        amountInvested: 0,
        currentValue: 0,
        units: 0,
        shares: 0,
        metalWeightGrams: isMetal ? 0 : investment.metalWeightGrams,
        lots: isStock ? [] : investment.lots,
        realizedProfitLoss: totalRealizedPL,
        redemptions: updatedRedemptions,
        notes: `${investment.notes ? investment.notes + ' | ' : ''}Liquidated on ${redemptionDate}`,
      };
    } else {
      // Partial redemption: remaining holding is valued at the *market* price,
      // falling back to the sale price only when no market price is known.
      const remainingCostBasis = calculationResult.remainingCostBasis;
      const remainingQty = calculationResult.remainingUnitsOrShares;
      const valuationPrice = marketPrice > 0 ? marketPrice : parsedPrice;
      const remainingCurrentValue = roundCurrency(remainingQty * valuationPrice);
      const remainingReturnPct = remainingCostBasis > 0 
        ? roundCurrency(((remainingCurrentValue - remainingCostBasis) / remainingCostBasis) * 100) 
        : 0;

      updatedInvestment = {
        ...investment,
        status: 'partially_redeemed',
        amountInvested: remainingCostBasis,
        currentValue: remainingCurrentValue,
        returnsPercent: remainingReturnPct,
        units: isMF ? remainingQty : investment.units,
        shares: isStock ? remainingQty : investment.shares,
        metalWeightGrams: isMetal ? remainingQty : investment.metalWeightGrams,
        lots: isStock && calculationResult.remainingLots ? calculationResult.remainingLots : investment.lots,
        realizedProfitLoss: totalRealizedPL,
        redemptions: updatedRedemptions,
      };
    }

    onConfirmRedemption(
      investment.id,
      redemptionRecord,
      updatedInvestment,
      selectedAccountId,
      calculationResult.netCreditedAmount
    );
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={`Redeem ${investment.name}`} className="fixed inset-0 z-modal flex items-center justify-center p-3 sm:p-4 font-mono">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-backdrop backdrop-blur-xs transition-opacity" onClick={onClose} />

      {/* Modal Container */}
      <div ref={dialogRef} tabIndex={-1} className="finance-dialog-glass relative z-10 bg-surface-1 border border-line rounded-3xl p-5 sm:p-6 max-w-lg w-full text-content-1 shadow-2xl max-h-[92vh] overflow-y-auto space-y-4 animate-in zoom-in-95 duration-150 outline-none">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#222]">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-red-950/70 border border-red-700/60 flex items-center justify-center text-red-400">
              <ArrowDownRight className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-white uppercase tracking-wider">
                {isFD ? 'Withdraw Fixed Deposit' : 'Redeem Investment'}
              </h3>
              <p className="text-[10px] text-[#888] truncate max-w-[280px]">
                {investment.name} ({investment.type})
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl bg-surface-2 border border-[#333] text-[#aaa] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="p-3 bg-red-950/60 border border-red-800 rounded-xl flex items-center gap-2 text-xs text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Full vs Partial Tabs */}
        {!isFD && (
          <div className="flex items-center p-1 bg-[#181820] border border-line rounded-2xl gap-1">
            <button
              type="button"
              onClick={() => handleToggleFull(true)}
              className={`flex-1 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                isFull
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-[#888] hover:text-white'
              }`}
            >
              Full Redemption (100%)
            </button>
            <button
              type="button"
              onClick={() => handleToggleFull(false)}
              className={`flex-1 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                !isFull
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-[#888] hover:text-white'
              }`}
            >
              Partial Redemption
            </button>
          </div>
        )}

        {/* Investment Current Position Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3 bg-[#16161c] border border-line rounded-2xl text-[11px]">
          <div>
            <span className="text-[#666] block text-[9px] uppercase">Total Cost Basis</span>
            <span className="font-bold text-[#ddd]">
              {currencySymbol}{formatAmount(investment.amountInvested)}
            </span>
          </div>
          <div>
            <span className="text-[#666] block text-[9px] uppercase">Market Value</span>
            <span className="font-bold text-emerald-400">
              {currencySymbol}{formatAmount(investment.currentValue)}
            </span>
          </div>
          <div>
            <span className="text-[#666] block text-[9px] uppercase">
              {isStock ? 'Total Shares' : isMF ? 'Total Units' : isMetal ? 'Total Grams' : 'Tenure'}
            </span>
            <span className="font-bold text-white">
              {isFD ? `${investment.tenureMonths || 12} Mos` : formatAmount(availableQuantity, { minimumFractionDigits: 0, maximumFractionDigits: 3 })}
            </span>
          </div>
        </div>

        {/* Input Fields */}
        <div className="space-y-3">
          {/* Quantity to Redeem */}
          {!isFull && !isFD && (
            <div>
              <label className="block text-[10px] text-[#aaa] uppercase mb-1">
                {isStock ? 'Shares to Sell' : isMF ? 'Units to Redeem' : isMetal ? 'Grams to Sell' : 'Amount to Redeem'}
              </label>
              <div className="relative">
                <input
                  type="number"
                  step="any"
                  max={availableQuantity}
                  value={redeemQuantity}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  onChange={(e) => setRedeemQuantity(e.target.value)}
                  className="w-full px-3 py-2 bg-[#181820] border border-[#333] rounded-xl text-xs text-white focus:outline-none focus:border-focus-accent"
                  placeholder="e.g. 50"
                />
                <button
                  type="button"
                  onClick={() => setRedeemQuantity(String(availableQuantity))}
                  className="absolute right-2 top-1.5 px-2 py-0.5 bg-surface-2 text-[9px] text-red-400 font-bold rounded hover:bg-surface-3"
                >
                  MAX
                </button>
              </div>
            </div>
          )}

          {/* Redemption Price / NAV */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] text-[#aaa] uppercase mb-1">
                {isStock ? 'Sale Price Per Share' : isMF ? 'Applicable NAV' : isMetal ? 'Sale Price Per Gram' : 'Gross Maturity / Value'}
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-xs text-[#666]">{currencySymbol}</span>
                <input
                  type="number"
                  step="any"
                  value={redemptionPrice}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  onChange={(e) => setRedemptionPrice(e.target.value)}
                  className="w-full pl-7 pr-3 py-2 bg-[#181820] border border-[#333] rounded-xl text-xs text-white focus:outline-none focus:border-focus-accent"
                />
              </div>
            </div>

            {/* Exit Load / Charges / Penalty */}
            <div>
              <label className="block text-[10px] text-[#aaa] uppercase mb-1">
                {isFD ? 'Premature Penalty' : 'Exit Load / Brokerage'}
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-xs text-[#666]">{currencySymbol}</span>
                <input
                  type="number"
                  step="any"
                  value={charges}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  onChange={(e) => setCharges(e.target.value)}
                  className="w-full pl-7 pr-3 py-2 bg-[#181820] border border-[#333] rounded-xl text-xs text-white focus:outline-none focus:border-focus-accent"
                  placeholder="0"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Taxes % (STCG / LTCG / TDS) */}
            <div>
              <label className="block text-[10px] text-[#aaa] uppercase mb-1">
                Tax / TDS Rate (%)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-xs text-[#666]">%</span>
                <input
                  type="number"
                  step="any"
                  value={taxPercent}
                  onWheel={(e) => (e.target as HTMLElement).blur()}
                  onChange={(e) => setTaxPercent(e.target.value)}
                  className="w-full pl-7 pr-3 py-2 bg-[#181820] border border-[#333] rounded-xl text-xs text-white focus:outline-none focus:border-focus-accent"
                  placeholder="0 (e.g. 15 for STCG)"
                />
              </div>
            </div>

            {/* Redemption Date */}
            <div>
              <label className="block text-[10px] text-[#aaa] uppercase mb-1">Redemption Date</label>
              <input
                type="date"
                value={redemptionDate}
                onChange={(e) => setRedemptionDate(e.target.value)}
                className="w-full px-3 py-2 bg-[#181820] border border-[#333] rounded-xl text-xs text-white focus:outline-none focus:border-focus-accent"
              />
            </div>
          </div>

          {/* Destination Account */}
          <div>
            <label className="block text-[10px] text-[#aaa] uppercase mb-1">
              Credit Proceeds To Account
            </label>
            <select
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="w-full px-3 py-2 bg-[#181820] border border-[#333] rounded-xl text-xs text-white focus:outline-none focus:border-focus-accent cursor-pointer"
            >
              {/* Proceeds land in cash accounts; cards are listed last and marked. */}
              {[...accounts]
                .sort((a, b) => Number(a.type === 'Credit Card') - Number(b.type === 'Credit Card'))
                .map((acc) => (
                  <option key={acc.id} value={acc.id} className="bg-[#181820] text-white">
                    {acc.type === 'Credit Card' ? '⚠ ' : ''}{acc.name} ({acc.bankName}) - Bal: {currencySymbol}{formatAmount(acc.balance)}
                    {acc.type === 'Credit Card' ? ' — card, not a cash account' : ''}
                  </option>
                ))}
            </select>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-[10px] text-[#aaa] uppercase mb-1">Notes / Audit Memo</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Rebalancing portfolio into debt"
              className="w-full px-3 py-2 bg-[#181820] border border-[#333] rounded-xl text-xs text-white focus:outline-none focus:border-focus-accent"
            />
          </div>
        </div>

        {/* Live Calculation Summary Breakdown Card */}
        <div className="p-4 bg-gradient-to-br from-[#181820] to-[#121217] border border-line rounded-2xl space-y-2">
          <div className="text-[10px] font-bold text-red-400 uppercase tracking-widest flex items-center justify-between pb-1 border-b border-line">
            <span>Financial Settlement Breakdown</span>
            <span className="text-[#888]">
              {calculationResult.isFullRedemption ? '100% Liquidation' : 'Partial Liquidation'}
            </span>
          </div>

          <div className="flex justify-between text-xs text-[#bbb]">
            <span>Gross Liquidation Value:</span>
            <span className="font-bold text-white">
              {currencySymbol}{formatAmount(calculationResult.grossProceeds)}
            </span>
          </div>

          {calculationResult.charges > 0 && (
            <div className="flex justify-between text-xs text-red-400">
              <span>Less Charges / Exit Load:</span>
              <span>-{currencySymbol}{formatAmount(calculationResult.charges)}</span>
            </div>
          )}

          {calculationResult.taxes > 0 && (
            <div className="flex justify-between text-xs text-red-400">
              <span>Less Estimated Taxes / TDS:</span>
              <span>-{currencySymbol}{formatAmount(calculationResult.taxes)}</span>
            </div>
          )}

          <div className="pt-2 border-t border-line flex justify-between items-baseline">
            <div>
              <span className="text-xs text-[#aaa] block">Net Credited to Bank Account</span>
              <span className="text-[9px] text-[#666]">
                Transfers directly into ledger
              </span>
            </div>
            <div className="text-base sm:text-lg font-bold text-emerald-400">
              {currencySymbol}{formatAmount(calculationResult.netCreditedAmount)}
            </div>
          </div>

          {/* Realized Profit or Loss vs Returned Principal */}
          <div className="pt-2 border-t border-line flex justify-between items-center text-xs">
            <span className="text-[#aaa]">Realized Profit / Loss:</span>
            <span
              className={`font-bold ${
                calculationResult.realizedProfitLoss >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {calculationResult.realizedProfitLoss >= 0 ? '+' : ''}
              {currencySymbol}{formatAmount(calculationResult.realizedProfitLoss)}
            </span>
          </div>

          {/* FIFO lot detail (stocks with purchase lots) */}
          {calculationResult.consumedLots && calculationResult.consumedLots.length > 0 && (
            <details className="pt-2 border-t border-line text-xs">
              <summary className="cursor-pointer text-[#aaa] flex items-center justify-between">
                <span>FIFO lots consumed ({calculationResult.consumedLots.length})</span>
                <span className="text-[10px]">
                  <span className="text-amber-400">STCG {calculationResult.shortTermGain! >= 0 ? '+' : ''}{currencySymbol}{formatAmount(calculationResult.shortTermGain || 0)}</span>
                  {' · '}
                  <span className="text-cyan-400">LTCG {calculationResult.longTermGain! >= 0 ? '+' : ''}{currencySymbol}{formatAmount(calculationResult.longTermGain || 0)}</span>
                </span>
              </summary>
              <ul className="mt-2 space-y-1">
                {calculationResult.consumedLots.map((lot) => (
                  <li key={lot.lotId} className="flex justify-between gap-2 text-[10px] text-[#bbb]">
                    <span>
                      {lot.date} · {lot.shares} @ {currencySymbol}{formatAmount(lot.purchasePrice)}
                      <span className={`ml-1 ${lot.isLongTerm ? 'text-cyan-400' : 'text-amber-400'}`}>{lot.isLongTerm ? 'LT' : 'ST'} {lot.holdingDays}d</span>
                    </span>
                    <span className={lot.gain >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                      {lot.gain >= 0 ? '+' : ''}{currencySymbol}{formatAmount(lot.gain)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 bg-surface-2 hover:bg-surface-2 border border-[#333] text-xs font-bold uppercase rounded-xl text-[#aaa] hover:text-white transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleExecuteRedemption}
            className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white text-xs font-bold uppercase rounded-xl transition-all cursor-pointer shadow-lg disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Confirm & Credit Account</span>
          </button>
        </div>
      </div>
    </div>
  );
};
