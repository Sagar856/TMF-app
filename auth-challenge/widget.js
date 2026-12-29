// Deploy on the dedicated challenge origin, never on an origin holding user sessions.
let started = false;
window.addEventListener('message', event => {
  if (started || window.parent === window || event.source !== window.parent ||
      event.origin === 'null' || event.data?.type !== 'minarth.challenge.start' ||
      typeof event.data.siteKey !== 'string' || !/^[\w-]{1,128}$/.test(event.data.siteKey)) return;
  started = true;
  const reply = message => window.parent.postMessage(message, event.origin);
  const result = token => reply({ type: 'minarth.challenge.result', token });
  const theme = ['light', 'dark'].includes(event.data.theme) ? event.data.theme : 'auto';
  // Turnstile's flexible size needs at least 300px; narrower frames use the compact layout.
  const compact = window.innerWidth < 300;
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.onerror = () => result('');
  script.onload = () => {
    try {
      window.turnstile.render('#widget', {
        sitekey: event.data.siteKey, size: compact ? 'compact' : 'flexible', theme,
        callback: result, 'expired-callback': () => result(''), 'error-callback': () => result(''),
        'timeout-callback': () => result(''),
      });
      reply({ type: 'minarth.challenge.size', height: compact ? 140 : 65 });
    } catch { result(''); }
  };
  document.head.appendChild(script);
});
