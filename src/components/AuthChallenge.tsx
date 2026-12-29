import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, RotateCw, ShieldCheck } from 'lucide-react';

const config = import.meta.env;
const siteKey = config?.VITE_TURNSTILE_SITE_KEY?.trim();

function challengePage(): URL | null {
  try {
    const url = new URL(config?.VITE_AUTH_CHALLENGE_URL);
    // Keep third-party JavaScript out of the origin that holds Auth and financial data.
    return url.protocol === 'https:' && url.origin !== window.location.origin &&
      !url.username && !url.password && !url.search && !url.hash ? url : null;
  } catch { return null; }
}

export function useAuthChallenge(scope: string) {
  const [generation, nextGeneration] = useState(0);
  const [solved, setSolved] = useState(false);
  const token = useRef({ key: '', value: '', expires: 0 });
  const key = `${generation}:${scope}`;
  const receive = (value: string) => {
    token.current = { key, value, expires: Date.now() + 285_000 };
    setSolved(Boolean(value));
  };
  const reset = () => { receive(''); nextGeneration(n => n + 1); };
  return {
    key, ready: solved && token.current.key === key && Date.now() < token.current.expires,
    receive, reset,
    take() {
      const { key: owner, value, expires } = token.current;
      reset();
      if (key !== owner || !value || expires <= Date.now()) throw new Error('Complete the security check and try again.');
      return value;
    },
  };
}

type Challenge = ReturnType<typeof useAuthChallenge>;
type FrameState = 'loading' | 'pending' | 'complete' | 'expired';

// Turnstile sizes: flexible is full width (minimum 300px) x 65px; compact is 150 x 140px.
const FLEXIBLE_MIN_WIDTH = 300;
const FLEXIBLE_HEIGHT = 65;
const COMPACT_HEIGHT = 140;
// Challenge workers deployed before the size message rendered compact widgets in a 150px frame.
const LEGACY_HEIGHT = 150;
const LEGACY_SIZE_TIMEOUT = 4_000;

const statusText: Record<FrameState, string> = {
  loading: 'Complete the security check to continue.',
  pending: 'Complete the security check to continue.',
  complete: 'Security check complete.',
  expired: 'Security check expired or unavailable.',
};

function ChallengeFrame({ challenge, url }: { key?: string; challenge: Challenge; url: URL }) {
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const legacyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(challenge);
  latest.current = challenge;
  const [state, setState] = useState<FrameState>('loading');
  const [compact, setCompact] = useState(false);
  const [height, setHeight] = useState(FLEXIBLE_HEIGHT);
  useLayoutEffect(() => {
    const narrow = (wrap.current?.clientWidth ?? FLEXIBLE_MIN_WIDTH) < FLEXIBLE_MIN_WIDTH;
    setCompact(narrow);
    setHeight(narrow ? COMPACT_HEIGHT : FLEXIBLE_HEIGHT);
  }, []);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== url.origin) return;
      const data = event.data;
      if (data?.type === 'minarth.challenge.size') {
        if (typeof data.height !== 'number' || !(data.height >= 40 && data.height <= 300)) return;
        clearTimeout(legacyTimer.current);
        setHeight(Math.round(data.height));
        setCompact(data.height > FLEXIBLE_HEIGHT);
        setState(current => current === 'loading' ? 'pending' : current);
        return;
      }
      if (data?.type !== 'minarth.challenge.result') return;
      const value = data.token;
      if (typeof value !== 'string' || value.length > 2048) return;
      latest.current.receive(value);
      setState(value ? 'complete' : 'expired');
    };
    window.addEventListener('message', receive);
    return () => {
      window.removeEventListener('message', receive);
      clearTimeout(legacyTimer.current);
      latest.current.receive('');
    };
  }, [url.origin]);
  const start = () => {
    const theme = document.documentElement.classList.contains('light') ? 'light' : 'dark';
    frame.current?.contentWindow?.postMessage({ type: 'minarth.challenge.start', siteKey, theme }, url.origin);
    clearTimeout(legacyTimer.current);
    legacyTimer.current = setTimeout(() => {
      setHeight(LEGACY_HEIGHT);
      setCompact(true);
      setState(current => current === 'loading' ? 'pending' : current);
    }, LEGACY_SIZE_TIMEOUT);
  };
  const waiting = state === 'loading' || state === 'pending';
  const StatusIcon = state === 'complete' ? CheckCircle2 : state === 'expired' ? AlertTriangle : ShieldCheck;
  return <div className="space-y-1.5">
    <div ref={wrap} className="relative w-full overflow-hidden transition-[height] duration-300 ease-out motion-reduce:transition-none" style={{ height }}>
      <div aria-hidden="true"
        className={`pointer-events-none absolute left-0 top-0 flex items-center rounded-lg border border-line bg-surface-2 text-[11px] font-medium text-content-3 transition-opacity duration-300 ${compact ? 'h-[140px] w-[150px] flex-col justify-center gap-2 px-3 text-center' : 'h-[65px] w-full gap-3 px-4'} ${waiting ? 'opacity-100' : 'opacity-0'}`}>
        <span className="h-6 w-6 shrink-0 rounded-md border-2 border-line-strong motion-safe:animate-pulse" />
        <span className="motion-safe:animate-pulse">Loading security check…</span>
        {!compact && <ShieldCheck className="ml-auto h-4 w-4 shrink-0 text-violet-400" />}
      </div>
      <iframe title="Security check" ref={frame} src={url.href} sandbox="allow-scripts allow-same-origin"
        referrerPolicy="no-referrer" className="relative block h-full w-full border-0 bg-transparent"
        // The challenge page uses the default light scheme; a different iframe scheme paints an opaque white backdrop.
        style={{ colorScheme: 'light' }} onLoad={start} />
    </div>
    <div className="flex items-center justify-between gap-2">
      <p role="status" className={`flex min-w-0 items-center gap-1.5 text-[11px] font-medium ${state === 'complete' ? 'text-emerald-600 dark:text-emerald-400' : state === 'expired' ? 'text-amber-600 dark:text-amber-400' : 'text-content-2'}`}>
        <StatusIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        <span>{statusText[state]}</span>
      </p>
      <button type="button" onClick={challenge.reset}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-violet-500 transition-colors hover:bg-violet-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/50 dark:text-violet-300">
        <RotateCw aria-hidden="true" className="h-3 w-3" /> Retry check
      </button>
    </div>
  </div>;
}

export function AuthChallenge({ challenge }: { challenge: Challenge }) {
  const url = challengePage();
  if (!url || !siteKey) return <p role="alert" className="text-xs text-amber-400">Security check unavailable. Password sign-in and email requests are disabled in this build.{config?.DEV && ' Set VITE_TURNSTILE_SITE_KEY and VITE_AUTH_CHALLENGE_URL in .env.local, then restart the dev server.'}</p>;
  return <ChallengeFrame key={challenge.key} challenge={challenge} url={url} />;
}
