import { authEmailHandler } from './hook.ts';

const setting = (name: string) => Deno.env.get(name) ?? '';
Deno.serve(authEmailHandler({
  secret: setting('SEND_EMAIL_HOOK_SECRET'), digestSecret: setting('AUTH_QUOTA_HMAC_SECRET'),
  supabaseUrl: setting('SUPABASE_URL'), serviceKey: setting('SUPABASE_SERVICE_ROLE_KEY'),
  webRedirect: setting('AUTH_WEB_REDIRECT_URL'), mailKey: setting('RESEND_API_KEY'), from: setting('AUTH_MAIL_FROM'),
}));
