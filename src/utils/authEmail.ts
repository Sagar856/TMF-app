// Match the unquoted mailbox syntax supported by a web email input; require a public domain.
const MAILBOX = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function isValidRegistrationEmail(value: string): boolean {
  const email = value.trim();
  const [mailbox, domain, extra] = email.split('@');
  if (email.length > 254 || !domain || extra !== undefined || mailbox.length > 64 || !MAILBOX.test(mailbox)) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every(label => DOMAIN_LABEL.test(label));
}
