// Deploy on the dedicated challenge origin, never on an origin holding user sessions.
let started = false;
window.addEventListener('message', event => {
  if (started || window.parent === window || event.source !== window.parent ||
      event.origin === 'null' || event.data?.type !== 'minarth.challenge.start' ||
      typeof event.data.siteKey !== 'string' || !/^[\w-]{1,128}$/.test(event.data.siteKey)) return;
  started = true;
  const result = token => window.parent.postMessage({ type: 'minarth.challenge.result', token }, event.origin);
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.onerror = () => result('');
  script.onload = () => {
    try {
      window.turnstile.render('#widget', {
        sitekey: event.data.siteKey, size: 'compact', theme: 'auto',
        callback: result, 'expired-callback': () => result(''), 'error-callback': () => result(''),
        'timeout-callback': () => result(''),
      });
    } catch { result(''); }
  };
  document.head.appendChild(script);
});
