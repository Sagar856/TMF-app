import React, { useEffect, useRef, useState } from 'react';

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

function ChallengeFrame({ challenge, url }: { key?: string; challenge: Challenge; url: URL }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef(challenge);
  latest.current = challenge;
  const [status, setStatus] = useState('Complete the security check before continuing.');
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== url.origin ||
          event.data?.type !== 'minarth.challenge.result') return;
      const value = event.data.token;
      if (typeof value !== 'string' || value.length > 2048) return;
      latest.current.receive(value);
      setStatus(value ? 'Security check complete.' : 'Security check expired or unavailable. Retry if needed.');
    };
    window.addEventListener('message', receive);
    return () => {
      window.removeEventListener('message', receive);
      latest.current.receive('');
    };
  }, [url.origin]);
  return <div className="space-y-1">
    <iframe title="Security check" ref={frame} src={url.href} sandbox="allow-scripts allow-same-origin"
      referrerPolicy="no-referrer" className="block h-[150px] w-full border-0"
      onLoad={() => frame.current?.contentWindow?.postMessage({ type: 'minarth.challenge.start', siteKey }, url.origin)} />
    <p role="status" className="text-xs text-content-2">{status} <button type="button" className="underline" onClick={challenge.reset}>Retry check</button></p>
  </div>;
}

export function AuthChallenge({ challenge }: { challenge: Challenge }) {
  const url = challengePage();
  if (!url || !siteKey) return <p role="alert" className="text-xs text-amber-400">Security check unavailable. Password sign-in and email requests are disabled in this build.{config?.DEV && ' Set VITE_TURNSTILE_SITE_KEY and VITE_AUTH_CHALLENGE_URL in .env.local, then restart the dev server.'}</p>;
  return <ChallengeFrame key={challenge.key} challenge={challenge} url={url} />;
}
