import React, { useEffect, useState } from 'react';
import { Copy, ExternalLink, ShieldCheck } from 'lucide-react';
import { useBackActivity } from '../../hooks/useActivityState';
import { formatTotpSecret, isTotpCode, sanitizeTotpInput } from '../../utils/twoStep';
import {
  cancelTotpEnrollment, confirmTotpEnrollment, disableTwoStep, getTwoStepStatus, startTotpEnrollment, type TotpEnrollment,
} from '../../services/supabaseClient';
import { SettingButton, SettingSection, StatusPill } from './SettingsPrimitives';

type Status = 'loading' | 'on' | 'off' | 'unavailable';
const SUPPORT_EMAIL = 'minarth.co@gmail.com';
const inputClass = 'mt-2 w-full max-w-[12rem] rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-center text-base tracking-[0.4em] text-content-1 focus:outline-none focus:border-violet-400';
const primaryClass = 'min-h-11 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white enabled:hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed';

function canOpenAuthenticatorLink() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);
}

export function TwoStepSettings() {
  const [status, setStatus] = useState<Status>('loading');
  const [reload, setReload] = useState(0);
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    setStatus('loading');
    getTwoStepStatus().then(
      result => { if (active) setStatus(result.enabled ? 'on' : 'off'); },
      () => { if (active) setStatus('unavailable'); },
    );
    return () => { active = false; };
  }, [reload]);

  const reset = () => { setCode(''); setError(''); setDisabling(false); };
  const abandonSetup = () => {
    // The unverified factor is harmless and is replaced on the next setup, so cleanup is best-effort.
    if (enrollment) void cancelTotpEnrollment(enrollment.factorId).catch(() => undefined);
    setEnrollment(null);
    reset();
  };
  useBackActivity(Boolean(enrollment) || disabling, () => (enrollment ? abandonSetup() : reset()));

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Two-step verification is unavailable right now.');
    } finally {
      setBusy(false);
    }
  };
  const startSetup = () => run(async () => {
    setEnrollment(await startTotpEnrollment());
    setCode('');
  });
  const confirmSetup = (event: React.FormEvent) => {
    event.preventDefault();
    if (!enrollment || !isTotpCode(code)) { setError('Enter the 6-digit code shown in your authenticator app.'); return; }
    void run(async () => {
      await confirmTotpEnrollment(enrollment.factorId, code);
      setEnrollment(null);
      setCode('');
      setStatus('on');
      setNotice('Two-step verification is on. You will need your authenticator code when you sign in.');
    });
  };
  const confirmDisable = (event: React.FormEvent) => {
    event.preventDefault();
    if (!isTotpCode(code)) { setError('Enter the 6-digit code shown in your authenticator app.'); return; }
    void run(async () => {
      await disableTwoStep(code);
      reset();
      setStatus('off');
      setNotice('Two-step verification is off. MINARTH will no longer ask for an authenticator code at sign-in.');
    });
  };
  const copySecret = async () => {
    if (!enrollment) return;
    try {
      await navigator.clipboard.writeText(enrollment.secret);
      setNotice('Setup key copied.');
    } catch {
      setError('Could not copy the setup key. Select it and copy it manually.');
    }
  };

  const codeField = (id: string) => (
    <label htmlFor={id} className="block text-xs font-medium text-content-2">Authenticator code
      <input id={id} value={code} onChange={event => { setCode(sanitizeTotpInput(event.target.value)); setError(''); }}
        inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="000000" required
        aria-invalid={Boolean(error) || undefined} aria-describedby={error ? `${id}-error` : undefined} className={`${inputClass} block`} />
    </label>
  );
  const feedback = (id: string) => (
    <>
      {error && <p id={`${id}-error`} role="alert" className="text-xs text-red-500">{error}</p>}
      {notice && <p role="status" className="text-xs text-emerald-500">{notice}</p>}
    </>
  );

  return (
    <SettingSection id="settings-two-step" title="Two-step verification" icon={ShieldCheck} iconClassName="text-emerald-500"
      description="Ask for a code from an authenticator app every time you sign in."
      badge={status === 'loading' ? <StatusPill tone="neutral">Checking</StatusPill> : status === 'on'
        ? <StatusPill tone="emerald">On</StatusPill> : status === 'off' ? <StatusPill tone="neutral">Off</StatusPill> : undefined}>
      <div className="space-y-4 py-3">
        {status === 'unavailable' && <div className="space-y-2">
          <p role="alert" className="text-xs text-content-2">Could not check two-step verification. Check your connection.</p>
          <SettingButton onClick={() => setReload(value => value + 1)}>Retry</SettingButton>
        </div>}

        {status === 'off' && !enrollment && <div className="space-y-3">
          <p className="text-xs leading-relaxed text-content-2">Use Google Authenticator, Microsoft Authenticator, Authy, 1Password or any TOTP app. Even if someone learns your password, they cannot sign in without your phone.</p>
          <button type="button" disabled={busy} onClick={() => void startSetup()} className={primaryClass}>{busy ? 'Preparing…' : 'Set up authenticator app'}</button>
        </div>}

        {enrollment && <form id="settings-two-step-setup" onSubmit={confirmSetup} className="space-y-4">
          <ol className="space-y-4 text-xs text-content-2">
            <li className="space-y-3">
              <p><strong className="text-content-1">1. Add MINARTH to your authenticator.</strong> Scan the QR code, or enter the setup key.</p>
              <div className="flex flex-wrap items-center gap-4">
                <img src={enrollment.qrCode} alt="QR code for adding MINARTH to an authenticator app" width={160} height={160}
                  className="h-40 w-40 rounded-2xl border border-line bg-white p-2" />
                <div className="min-w-0 space-y-2">
                  <p className="text-[11px] uppercase tracking-wide text-content-3">Setup key</p>
                  <code className="block break-all rounded-xl border border-line bg-surface-2 px-3 py-2 font-mono text-sm text-content-1 select-all">{formatTotpSecret(enrollment.secret)}</code>
                  <div className="flex flex-wrap gap-2">
                    <SettingButton icon={Copy} onClick={() => void copySecret()}>Copy key</SettingButton>
                    {canOpenAuthenticatorLink() && <a href={enrollment.uri} className="flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-3.5 py-1.5 text-xs font-mono font-bold text-content-1 hover:bg-surface-3">
                      <ExternalLink className="h-3.5 w-3.5" />Open in app</a>}
                  </div>
                </div>
              </div>
            </li>
            <li className="space-y-1">
              <p><strong className="text-content-1">2. Enter the 6-digit code</strong> your app shows for MINARTH.</p>
              {codeField('settings-two-step-code')}
            </li>
          </ol>
          {feedback('settings-two-step-code')}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy || !isTotpCode(code)} className={primaryClass}>{busy ? 'Checking…' : 'Verify and turn on'}</button>
            <SettingButton variant="ghost" disabled={busy} onClick={abandonSetup}>Cancel</SettingButton>
          </div>
        </form>}

        {status === 'on' && !disabling && <div className="space-y-3">
          <p className="text-xs leading-relaxed text-content-2">Signing in asks for a code from your authenticator app. Devices that are already signed in ask for it within about an hour.</p>
          <SettingButton disabled={busy} onClick={() => { reset(); setNotice(''); setDisabling(true); }}>Turn off</SettingButton>
        </div>}

        {status === 'on' && disabling && <form id="settings-two-step-disable" onSubmit={confirmDisable} className="space-y-3">
          <p className="text-xs leading-relaxed text-content-2">Confirm with a current code to turn off two-step verification.</p>
          {codeField('settings-two-step-disable-code')}
          {feedback('settings-two-step-disable-code')}
          <div className="flex flex-wrap gap-2">
            <SettingButton type="submit" variant="danger" disabled={busy || !isTotpCode(code)}>{busy ? 'Checking…' : 'Turn off two-step'}</SettingButton>
            <SettingButton variant="ghost" disabled={busy} onClick={reset}>Cancel</SettingButton>
          </div>
        </form>}

        {!enrollment && !disabling && feedback('settings-two-step')}
        {status !== 'unavailable' && <p className="text-[11px] leading-relaxed text-content-3">
          There are no backup codes. If you lose your authenticator, email <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from your account email to reset it after an identity check.
        </p>}
      </div>
    </SettingSection>
  );
}
