import { completeGoogleWebReturn } from './services/googleAuth';

const url = new URL(window.location.href);
// Strip provider parameters before even initializing the persistent Supabase client.
history.replaceState(null, '', url.pathname);
completeGoogleWebReturn(url).then(
  destination => window.location.replace(destination),
  () => { document.getElementById('status')!.textContent = 'Google sign-in did not finish. Return to MINARTH to try again or sign in with email.'; },
);
