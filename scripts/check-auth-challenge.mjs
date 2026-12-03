// Release jobs must not publish an app whose only public Auth paths are disabled.
const env = process.env;
try {
  const url = new URL(env.VITE_AUTH_CHALLENGE_URL);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.origin === new URL(env.VITE_PUBLIC_APP_URL).origin ||
      !/^[\w-]{1,128}$/.test(env.VITE_TURNSTILE_SITE_KEY?.trim() || '')) throw new Error();
} catch {
  console.error('Release blocked: configure VITE_TURNSTILE_SITE_KEY and a dedicated HTTPS VITE_AUTH_CHALLENGE_URL, separate from VITE_PUBLIC_APP_URL.');
  process.exitCode = 1;
}
