import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Mail, CheckCircle2, Check, Loader2 } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { BrandMark } from './BrandMark';
import { PasswordField } from './PasswordField';
import { AuthChallenge, useAuthChallenge } from './AuthChallenge';
import { UserSettings } from '../types/finance';
import { useDialog } from '../hooks/useDialog';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { isStrongPassword } from '../utils/passwordPolicy';
import { isValidRegistrationEmail } from '../utils/authEmail';
import { isTotpCode, sanitizeTotpInput, sessionNeedsTwoStep } from '../utils/twoStep';
import { continueWithGoogle, googleSignInEnabled } from '../services/googleAuth';
import { cssVars, useIsoLayoutEffect } from './landing/landingMotion';
import {
  cancelTwoStepSignIn, createEmailRegistration, getSupabaseClient, isTwoStepPending, sendPasswordResetEmail, verifyPasswordRecoveryCode,
  signInUser, updatePassword, verifyTwoStepCode,
} from '../services/supabaseClient';
import './AuthModal.css';

type AuthMode = 'login' | 'register' | 'verify_email' | 'forgot_password' | 'set_new_password' | 'mfa';
type BusyAction = 'send' | 'verify' | 'submit' | 'recovery' | 'google' | null;
type OtpState = 'idle' | 'ready' | 'verifying' | 'error' | 'success';
/** Whether a password-recovery session must first pass the account's authenticator code. */
type RecoveryTwoStep = 'unknown' | 'required' | 'verified' | 'none';
interface AuthModalProps {
  initialMode?: AuthMode;
  onClose: () => void;
  onSuccess: (user: { name: string; emailOrPhone: string }) => void;
  settings?: UserSettings;
  canClose?: boolean;
  /** True while the exit animation plays; the dialog is already inert and detached from Back/Escape. */
  closing?: boolean;
  /** Viewport centre of the control that opened the form; the form grows from (and shrinks back to) it. */
  origin?: { x: number; y: number };
  /** Right-hand drawer on wide screens; top panel on phones. */
  layout?: 'side' | 'sheet';
  /** No landing page behind the form (mandatory password recovery), so keep a solid backdrop. */
  solo?: boolean;
}

const COLLAPSE_MS = 340;
const CELEBRATE_MS = 780;

/** Animates its content open and closed. Content stays mounted while it closes, then unmounts. */
function Collapse({ open, children }: { open: boolean; children?: ReactNode }) {
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(open);
  const last = useRef(children);
  if (open) last.current = children;
  useEffect(() => {
    if (open) { setMounted(true); return; }
    const timer = setTimeout(() => setMounted(false), reduced ? 0 : COLLAPSE_MS);
    return () => clearTimeout(timer);
  }, [open, reduced]);
  if (!open && !mounted) return null;
  return (
    <div className="auth-collapse" data-open={open} inert={!open}>
      <div>{open ? children : last.current}</div>
    </div>
  );
}

function Spinner() {
  return <Loader2 className="auth-spin h-3.5 w-3.5" aria-hidden="true" />;
}

interface OtpEntryProps {
  id: string; name: string; label: string; value: string; onChange: (value: string) => void; state: OtpState;
  shake: number; readOnly: boolean; strict?: boolean; buttonLabel: string; onVerify: () => void; buttonDisabled: boolean;
  inputClass: string; actionClass: string;
  /** Authenticator codes are exactly six digits; email codes may be 6-10. */
  totp?: boolean;
}

function OtpEntry({ id, name, label, value, onChange, state, shake, readOnly, strict, buttonLabel, onVerify, buttonDisabled, inputClass, actionClass, totp }: OtpEntryProps) {
  return (
    <div className="auth-otp space-y-2" data-state={state} data-shake={shake ? (shake % 2 ? 'a' : 'b') : undefined}>
      <label htmlFor={id} className="block text-[10px] text-content-2 uppercase">{label}</label>
      <div className="flex gap-2">
        <input id={id} name={name} value={value} onChange={event => onChange(event.target.value)} inputMode="numeric"
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!buttonDisabled) onVerify();
          }}
          autoComplete="one-time-code" {...(totp ? { pattern: '[0-9]{6}', minLength: 6 } : strict ? { pattern: '[0-9]{6,10}', minLength: 6 } : {})} maxLength={10}
          readOnly={readOnly} aria-invalid={state === 'error' || undefined} aria-describedby={state === 'error' ? 'auth-error' : undefined}
          className={`${inputClass} auth-input min-w-0 flex-1 tracking-widest`} />
        <button type="button" onClick={onVerify} disabled={buttonDisabled} className={`${actionClass} auth-action`}>
          {state === 'verifying' && <Spinner />}{state === 'verifying' ? 'Checking…' : buttonLabel}
        </button>
      </div>
      <span className="auth-otp-dots" aria-hidden="true">
        {Array.from({ length: Math.max(6, value.length) }, (_, index) => <i key={index} style={cssVars({ '--digit': index })} data-on={index < value.length} />)}
      </span>
      <span className="auth-otp-check" aria-hidden="true"><Check className="h-6 w-6" /></span>
    </div>
  );
}

export const AuthModal: React.FC<AuthModalProps> = ({
  initialMode = 'login', onClose, onSuccess, canClose = true, closing = false, origin, layout = 'side', solo = false,
}) => {
  const reduced = useReducedMotion();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const challenge = useAuthChallenge(mode);
  const [direction, setDirection] = useState<'forward' | 'back'>('forward');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [otpInvalid, setOtpInvalid] = useState(false);
  const [otpShake, setOtpShake] = useState(0);
  const [celebrating, setCelebrating] = useState(false);
  const [entered, setEntered] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [resendAfter, setResendAfter] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState('');
  const [errorSeq, setErrorSeq] = useState(0);
  const [success, setSuccess] = useState('');
  const [recoveryTwoStep, setRecoveryTwoStep] = useState<RecoveryTwoStep>('unknown');
  const registration = useRef<ReturnType<typeof createEmailRegistration> | null>(null);
  const emailRevision = useRef(0);
  const googlePending = useRef(false);
  const busy = busyAction !== null;
  const dialogRef = useDialog({ isOpen: !closing, onClose: () => dismiss() });
  const configured = Boolean(getSupabaseClient());
  const registering = mode === 'register' || mode === 'verify_email';
  const offerGoogle = googleSignInEnabled && (mode === 'login' || (registering && !codeSent));
  const normalizedEmail = email.trim().toLowerCase();
  const emailVerified = Boolean(verifiedEmail && verifiedEmail === normalizedEmail);
  const validEmail = isValidRegistrationEmail(normalizedEmail);
  const canSend = validEmail && !busy && !emailVerified && configured && challenge.ready;
  // 'unknown' lasts only for a local session read; GoTrue still rejects an aal1 change (handled in submit).
  const recoveryReady = recoveryTwoStep !== 'required';
  const showPassword = mode === 'login' || (mode === 'set_new_password' && recoveryReady) || (registering && emailVerified);
  const needsChallenge = mode === 'login' || mode === 'forgot_password' || (registering && !emailVerified);
  const strong = isStrongPassword(password);
  const passwordsMatch = Boolean(confirmPassword && password === confirmPassword);
  const cooldown = Math.max(0, Math.ceil((resendAfter - now) / 1000));
  const nativeRecovery = Capacitor.isNativePlatform() && mode === 'forgot_password';
  const otpReady = /^\d{6,10}$/.test(otp);
  const totpReady = isTotpCode(otp);
  const twoStepEntry = mode === 'mfa' || (mode === 'set_new_password' && recoveryTwoStep === 'required');
  const otpState: OtpState = celebrating ? 'success' : busyAction === 'verify' || busyAction === 'recovery' ? 'verifying'
    : otpInvalid ? 'error' : otpReady ? 'ready' : 'idle';

  useEffect(() => {
    if (!resendAfter) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAfter]);

  useEffect(() => {
    if (!celebrating) return;
    const timer = setTimeout(() => setCelebrating(false), CELEBRATE_MS);
    return () => clearTimeout(timer);
  }, [celebrating]);

  // After the opening sequence, later form changes (mode switches) use a shorter stagger.
  useEffect(() => {
    const timer = setTimeout(() => setEntered(true), 1400);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => () => { registration.current?.reset(); }, []);

  // GoTrue requires an aal2 session to change the password of a two-step account.
  useEffect(() => {
    if (mode !== 'set_new_password') return;
    let active = true;
    isTwoStepPending().then(
      pending => { if (active) setRecoveryTwoStep(pending ? 'required' : 'none'); },
      () => { if (active) setRecoveryTwoStep('none'); },
    );
    return () => { active = false; };
  }, [mode]);

  // Keep the keyboard in the current step when its previous control is disabled or removed.
  useEffect(() => {
    if (emailVerified && registering) dialogRef.current?.querySelector<HTMLInputElement>('input[autocomplete="new-password"]')?.focus();
    else if (codeSent || twoStepEntry) dialogRef.current?.querySelector<HTMLInputElement>('.auth-otp input')?.focus();
  }, [codeSent, emailVerified, registering, twoStepEntry, otpShake, dialogRef]);

  // The form grows from the control that opened it, so measure where that point sits inside the panel.
  useIsoLayoutEffect(() => {
    const panel = dialogRef.current;
    if (!panel) return;
    const x = origin?.x ?? (solo ? window.innerWidth / 2 : window.innerWidth - 64);
    const y = origin?.y ?? (solo ? window.innerHeight / 2 : 36);
    const cx = Math.min(panel.offsetWidth, Math.max(0, x - panel.offsetLeft));
    const cy = Math.min(panel.offsetHeight, Math.max(0, y - panel.offsetTop));
    const radius = Math.hypot(Math.max(cx, panel.offsetWidth - cx), Math.max(cy, panel.offsetHeight - cy)) + 32;
    panel.style.setProperty('--cx', `${cx}px`);
    panel.style.setProperty('--cy', `${cy}px`);
    panel.style.setProperty('--cr', `${radius}px`);
  }, [dialogRef, origin?.x, origin?.y, layout, solo]);

  const clearFeedback = () => { setError(''); setSuccess(''); setOtpInvalid(false); };
  const fail = (message: string) => { setError(message); setErrorSeq(count => count + 1); };
  const changeMode = (next: AuthMode) => {
    emailRevision.current++;
    registration.current?.reset();
    registration.current = null;
    setDirection(next === 'login' ? 'back' : 'forward');
    setMode(next);
    // Login/autofill values must never become signup or recovery password values.
    setPassword('');
    setConfirmPassword('');
    setOtp('');
    setCodeSent(false);
    setCelebrating(false);
    setVerifiedEmail('');
    setRecoveryTwoStep('unknown');
    clearFeedback();
  };
  const changeEmail = (value: string) => {
    emailRevision.current++;
    registration.current?.reset();
    setEmail(value);
    setVerifiedEmail('');
    setCodeSent(false);
    setCelebrating(false);
    setOtp('');
    if (registering) {
      setPassword('');
      setConfirmPassword('');
    }
    clearFeedback();
  };
  const changeOtp = (value: string) => { setOtp(value); if (otpInvalid) setError(''); setOtpInvalid(false); };
  const reportError = (reason: unknown, fallback: string) => {
    fail(reason instanceof Error ? reason.message : fallback);
  };
  const failOtp = (reason: unknown, fallback: string) => {
    reportError(reason, fallback);
    setOtpInvalid(true);
    setOtpShake(count => count + 1);
  };

  const sendCode = async () => {
    clearFeedback();
    if (!validEmail) {
      fail('Enter a valid email address first.');
      return;
    }
    if (Date.now() < resendAfter) {
      fail('Please wait before requesting another code.');
      return;
    }
    const revision = emailRevision.current;
    setBusyAction('send');
    setVerifiedEmail('');
    setOtp('');
    try {
      registration.current ??= createEmailRegistration();
      await registration.current.sendCode(normalizedEmail, challenge.take());
      if (revision !== emailRevision.current) return;
      setCodeSent(true);
      setResendAfter(Date.now() + 60_000);
      setNow(Date.now());
      setSuccess('If this address is eligible, check your inbox or spam folder for a verification code.');
    } catch (reason) {
      if (revision !== emailRevision.current) return;
      reportError(reason, 'Could not request a code. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };
  const verifyCode = async () => {
    clearFeedback();
    const revision = emailRevision.current;
    setBusyAction('verify');
    try {
      if (!registration.current) throw new Error('Request a code first.');
      await registration.current.verifyCode(normalizedEmail, otp.trim());
      if (revision !== emailRevision.current) return;
      setVerifiedEmail(normalizedEmail);
      setCelebrating(!reduced);
      setSuccess('Email verified. Set your password, then create your account.');
    } catch (reason) {
      if (revision === emailRevision.current) failOtp(reason, 'Verification failed. Request a new code.');
    } finally {
      setBusyAction(null);
    }
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || googlePending.current) return;
    if (mode === 'mfa') {
      if (totpReady && !busy) void confirmTwoStep();
      return;
    }
    clearFeedback();
    if (!configured) { fail('Cloud backend is not configured for this build.'); return; }
    if (registering && !emailVerified) { fail('Verify your email before creating an account.'); return; }
    if (mode === 'set_new_password' && !recoveryReady) { fail('Enter your authenticator code first.'); return; }
    if ((registering || mode === 'set_new_password') && (!strong || !passwordsMatch)) {
      fail('Complete the password requirements and make both passwords match.');
      return;
    }
    if (nativeRecovery && Date.now() < resendAfter) {
      fail('Please wait before requesting another recovery email.');
      return;
    }
    setBusyAction('submit');
    try {
      if (mode === 'forgot_password') {
        await sendPasswordResetEmail(normalizedEmail, challenge.take());
        if (nativeRecovery) {
          setCodeSent(true);
          setResendAfter(Date.now() + 60_000);
          setNow(Date.now());
          setSuccess('If this address is eligible, check your inbox for a recovery code. Enter it below to continue.');
        } else {
          setSuccess('If this address is eligible, check your inbox for a password reset link.');
        }
      } else if (mode === 'set_new_password') {
        try {
          await updatePassword(password);
        } catch (reason) {
          if ((reason as { code?: string } | null)?.code !== 'insufficient_aal') throw reason;
          setRecoveryTwoStep('required');
          throw new Error('Enter your authenticator code first.');
        }
        changeMode('login');
        setSuccess('Password updated. Sign in with your new password.');
      } else {
        if (registering && !registration.current) throw new Error('Request and verify a code first.');
        const data = registering
          ? await registration.current?.complete(normalizedEmail, password, name.trim() || normalizedEmail.split('@')[0])
          : await signInUser(normalizedEmail, password, challenge.take());
        if (!data?.user) throw new Error('Sign-in did not return a user.');
        // The password was right, but the account also needs its authenticator code.
        if (!registering && sessionNeedsTwoStep(data.session)) {
          changeMode('mfa');
          return;
        }
        onSuccess({ name: data.user.user_metadata?.full_name || normalizedEmail.split('@')[0], emailOrPhone: data.user.email || normalizedEmail });
        onClose();
      }
    } catch (reason) {
      reportError(reason, 'Authentication failed. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };
  const chooseGoogle = async () => {
    if (busy || googlePending.current || !offerGoogle) return;
    googlePending.current = true;
    clearFeedback();
    setBusyAction('google');
    try {
      const data = await continueWithGoogle();
      if (!data) return; // Web continues in the same tab.
      if (sessionNeedsTwoStep(data.session)) {
        setEmail(data.user.email || '');
        changeMode('mfa');
        return;
      }
      onSuccess({ name: data.user.user_metadata?.full_name || data.user.email?.split('@')[0] || 'User', emailOrPhone: data.user.email || '' });
      onClose();
    } catch (reason) {
      reportError(reason, 'Google sign-in did not finish. Try again or use email.');
    } finally {
      googlePending.current = false;
      setBusyAction(null);
    }
  };
  const confirmTwoStep = async (code = otp) => {
    clearFeedback();
    setBusyAction('verify');
    try {
      const user = await verifyTwoStepCode(code);
      setCelebrating(!reduced);
      if (mode === 'set_new_password') {
        setRecoveryTwoStep('verified');
        setSuccess('Authenticator code accepted. Choose your new password.');
        return;
      }
      onSuccess({ name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User', emailOrPhone: user.email || normalizedEmail });
      onClose();
    } catch (reason) {
      failOtp(reason, 'Two-step verification failed. Try the newest code.');
    } finally {
      setBusyAction(null);
    }
  };
  // Codes are checked as soon as the sixth digit arrives, like most authenticator prompts.
  const changeTotp = (value: string) => {
    const code = sanitizeTotpInput(value);
    if (code === otp) return;
    changeOtp(code);
    if (isTotpCode(code) && !busy) void confirmTwoStep(code);
  };
  // Leaving the code step abandons the half-finished sign-in on this device.
  const dismiss = () => {
    if (!canClose || busy || closing) return;
    if (mode !== 'mfa') { onClose(); return; }
    setBusyAction('submit');
    cancelTwoStepSignIn().then(() => { setBusyAction(null); onClose(); }, reason => {
      setBusyAction(null);
      reportError(reason, 'Could not sign out. Try again.');
    });
  };
  const verifyRecovery = async () => {
    clearFeedback();
    setBusyAction('recovery');
    try {
      await verifyPasswordRecoveryCode(normalizedEmail, otp.trim());
      changeMode('set_new_password');
    } catch (reason) {
      failOtp(reason, 'Recovery code verification failed. Request a new code.');
    } finally {
      setBusyAction(null);
    }
  };
  const heading = registering ? 'Create your account' : mode === 'login' ? 'Welcome back' : mode === 'mfa' ? 'Two-step verification'
    : mode === 'set_new_password' ? 'Set New Password' : 'Reset Password';
  const inputClass = 'w-full px-3 py-2 bg-surface-2 border border-line rounded-xl text-xs text-content-1 focus:outline-none focus:border-violet-500';
  const actionClass = 'rounded-xl bg-violet-600 hover:bg-violet-500 px-3 py-2 text-xs font-bold text-white disabled:opacity-50 disabled:cursor-not-allowed';
  const rise = (index: number) => cssVars({ '--i': index });

  return (
    <div className="identity-glass identity-login auth-stage fixed inset-0 z-modal" data-layout={layout}
      data-state={closing ? 'closing' : 'open'} data-entered={entered || undefined} data-solo={solo || undefined} inert={closing}>
      <div className="auth-scrim" onClick={canClose && !busy && !closing ? dismiss : undefined} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="auth-heading" tabIndex={-1}
        className="identity-glass-panel auth-panel text-content-1">
        <span className="auth-progress" data-on={busy} aria-hidden="true" />
        <div className="auth-scroll">
          <div className="auth-body space-y-5">
            <div className="auth-rise" style={rise(0)}>
              <div className="auth-masthead">
                <div className="auth-brand">
                  <BrandMark />
                  MINARTH
                </div>
                {canClose && <button type="button" disabled={busy} onClick={dismiss} aria-label="Close account form"
                  className="auth-close grid h-11 w-11 shrink-0 place-items-center rounded-full"><X className="w-4 h-4" /></button>}
              </div>
              <h2 id="auth-heading" key={heading} className="auth-heading auth-swap">{heading}</h2>
              <p className="auth-description">
                {registering ? offerGoogle ? 'Use your Google Account, or verify your email and choose a password.' : 'Verify your email, then choose a password for your workspace.' : mode === 'login' ? 'Sign in to your personal finance workspace.'
                  : mode === 'mfa' ? `Open your authenticator app and enter the 6-digit code for MINARTH${normalizedEmail ? ` (${normalizedEmail})` : ''}.`
                  : mode === 'set_new_password' ? recoveryTwoStep === 'required' ? 'Enter your authenticator code, then choose a new password.' : 'Choose and confirm a strong password.'
                  : nativeRecovery ? 'Request a recovery code by email.' : 'Request a password reset link by email.'}
              </p>
            </div>
            {!configured && <p role="alert" className="text-xs text-amber-400">Cloud backend is not configured for this build. Sign-in is unavailable.</p>}
            <Collapse open={Boolean(error)}>
              <p id="auth-error" role="alert" key={errorSeq} className="auth-banner auth-banner-error rounded-xl border border-red-500/40 bg-red-950/30 p-3 text-xs text-red-400">{error}</p>
            </Collapse>
            <Collapse open={Boolean(success)}>
              <p role="status" className="auth-banner flex gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-xs text-emerald-400"><CheckCircle2 className="auth-pop w-4 h-4 shrink-0" />{success}</p>
            </Collapse>
            <form key={mode} data-direction={direction} onSubmit={submit} className="space-y-3.5" autoComplete={registering ? 'off' : 'on'}>
              {offerGoogle && <>
                <button type="button" className="auth-google" disabled={busy || !configured} aria-busy={busyAction === 'google' || undefined} onClick={chooseGoogle}>
                  {busyAction === 'google' ? <Spinner /> : <img alt="" width="18" height="18" src="./icons/google-g.svg" />}
                  Continue with Google
                </button>
                <p className="auth-divider">or continue with email</p>
              </>}
              {registering && <ol className="auth-steps" aria-label="Registration steps">
                <li aria-current={!emailVerified ? 'step' : undefined}>{emailVerified ? <Check size={14} aria-hidden="true" /> : '01'} Email</li>
                <li aria-current={emailVerified ? 'step' : undefined}>02 Password</li>
              </ol>}
              {registering && (
                <label style={rise(1)} className="auth-rise block text-[10px] text-content-2 uppercase">Full name
                  <input name="name" autoComplete="name" value={name} onChange={event => setName(event.target.value)} placeholder="John Doe" disabled={busy} className={`${inputClass} auth-input mt-1`} />
                </label>
              )}
              {mode !== 'set_new_password' && mode !== 'mfa' && (
                <div className="auth-rise" style={rise(2)}>
                  <label htmlFor="auth-email" className="flex items-center gap-1 text-[10px] text-content-2 uppercase mb-1"><Mail className="w-3 h-3" />{mode === 'forgot_password' ? 'Registered email address' : 'Email address'}</label>
                  <div className="flex gap-2">
                    <input id="auth-email" name="email" type="email" value={email} onChange={event => changeEmail(event.target.value)}
                      onKeyDown={event => {
                        if (!registering || emailVerified || event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                        event.preventDefault();
                        if (canSend && cooldown === 0) void sendCode();
                      }}
                      autoComplete={registering ? 'email' : 'username'} placeholder="user@example.com" required disabled={busy} className={`${inputClass} auth-input min-w-0 flex-1`} />
                    {registering && <button type="button" onClick={sendCode} disabled={!canSend || cooldown > 0}
                      className={`${actionClass} auth-action ${cooldown > 0 && !emailVerified ? 'auth-cooldown' : ''}`}
                      style={cooldown > 0 ? cssVars({ '--cool': Math.min(1, cooldown / 60) }) : undefined}>
                      {busyAction === 'send' && <Spinner />}
                      {emailVerified ? 'Verified' : cooldown > 0 ? `Wait ${cooldown}s` : codeSent ? 'Resend code' : 'Verify'}
                    </button>}
                  </div>
                  <Collapse open={registering && codeSent && (!emailVerified || celebrating)}>
                    <div className="mt-3">
                      <OtpEntry id="auth-otp" name="otp" label="Email verification code" value={otp} onChange={changeOtp} state={otpState}
                        shake={otpShake} readOnly={busy || celebrating} strict buttonLabel="Verify code" onVerify={verifyCode}
                        buttonDisabled={busy || celebrating || !otpReady} inputClass={inputClass} actionClass={actionClass} />
                    </div>
                  </Collapse>
                  {emailVerified && <p role="status" className="auth-verified mt-2 flex items-center gap-1.5 text-xs text-emerald-500"><CheckCircle2 className="auth-pop h-3.5 w-3.5" />Email verified</p>}
                </div>
              )}
              {mode === 'mfa' && (
                <div className="auth-rise" style={rise(2)}>
                  <OtpEntry id="auth-totp" name="totp" label="Authenticator code" value={otp} onChange={changeTotp} state={otpState}
                    shake={otpShake} readOnly={busy || celebrating} totp buttonLabel="Verify" onVerify={() => void confirmTwoStep()}
                    buttonDisabled={busy || celebrating || !totpReady} inputClass={inputClass} actionClass={actionClass} />
                </div>
              )}
              {mode === 'set_new_password' && <Collapse open={recoveryTwoStep === 'required' || (recoveryTwoStep === 'verified' && celebrating)}>
                <div className="pb-1">
                  <OtpEntry id="recovery-totp" name="totp" label="Authenticator code" value={otp} onChange={changeTotp} state={otpState}
                    shake={otpShake} readOnly={busy || celebrating} totp buttonLabel="Verify" onVerify={() => void confirmTwoStep()}
                    buttonDisabled={busy || celebrating || !totpReady} inputClass={inputClass} actionClass={actionClass} />
                </div>
              </Collapse>}
              {showPassword && (
                <div className="auth-rise" style={rise(3)}>
                  <PasswordField key={`${mode}-password`} label={mode === 'set_new_password' ? 'New password' : 'Password'}
                    value={password} onChange={setPassword} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    showRequirements={registering ? password.length > 0 : mode === 'set_new_password'} />
                </div>
              )}
              <Collapse open={nativeRecovery && codeSent}>
                <div className="pb-3.5">
                  <OtpEntry id="recovery-otp" name="recovery-otp" label="Password recovery code" value={otp} onChange={changeOtp} state={otpState}
                    shake={otpShake} readOnly={busy} buttonLabel="Verify recovery code" onVerify={verifyRecovery}
                    buttonDisabled={busy || !otpReady} inputClass={inputClass} actionClass={actionClass} />
                </div>
              </Collapse>
              {showPassword && mode !== 'login' && (
                <div className="auth-rise" style={rise(4)}>
                  <PasswordField key={`${mode}-confirm`} label="Confirm password" value={confirmPassword} onChange={setConfirmPassword}
                    autoComplete="new-password" matches={passwordsMatch} />
                </div>
              )}
              {mode === 'login' && <button type="button" style={rise(4)} disabled={busy} onClick={() => changeMode('forgot_password')} className="auth-rise auth-link text-xs text-violet-300">Forgot Password?</button>}
              {needsChallenge && <AuthChallenge challenge={challenge} />}
              {mode !== 'mfa' && <button type="submit" style={rise(5)} aria-busy={busyAction === 'submit' || undefined}
                disabled={busy || !configured || (needsChallenge && !challenge.ready) || (nativeRecovery && cooldown > 0) || (mode === 'set_new_password' && !recoveryReady) || ((registering || mode === 'set_new_password') && (!strong || !passwordsMatch || (registering && !emailVerified)))}
                className={`${actionClass} auth-action auth-submit auth-rise w-full py-3 uppercase`}>
                {busyAction === 'submit' && <Spinner />}
                {busyAction === 'submit' ? 'Please wait...' : registering ? 'Create account' : mode === 'login' ? 'Sign in' : mode === 'set_new_password' ? 'Update password' : nativeRecovery ? cooldown > 0 ? `Resend in ${cooldown}s` : 'Send recovery code' : 'Send reset link'}
              </button>}
            </form>
            {mode === 'mfa' && (
              <div className="auth-rise space-y-1.5 text-center pt-2 border-t border-line text-[10px] text-content-2" style={rise(6)}>
                <p>Lost your authenticator? Email <a href="mailto:minarth.co@gmail.com" className="auth-link font-bold text-violet-300">minarth.co@gmail.com</a> from your account email.</p>
                <p>Not your account?{' '}
                  <button type="button" disabled={busy} onClick={dismiss} className="auth-link font-bold text-violet-300">Sign out</button>
                </p>
              </div>
            )}
            {mode !== 'set_new_password' && mode !== 'mfa' && (
              <div className="auth-rise text-center pt-2 border-t border-line text-[10px] text-content-2" style={rise(6)}>
                {mode === 'login' ? "Don't have an account? " : registering ? 'Already have an account? ' : 'Remembered your password? '}
                <button type="button" disabled={busy} onClick={() => changeMode(mode === 'login' ? 'register' : 'login')} className="auth-link font-bold text-violet-300">
                  {mode === 'login' ? 'Register Now' : 'Back to Sign In'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
