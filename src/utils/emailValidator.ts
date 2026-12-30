const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  '20minutemail.com',
  'burnermail.io',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'fakemailgenerator.com',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'inboxbear.com',
  'jetable.org',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailinator.net',
  'mailnesia.com',
  'mailnull.com',
  'mintemail.com',
  'mohmal.com',
  'mytemp.email',
  'mytrashmail.com',
  'nowmymail.com',
  'sharklasers.com',
  'spam4.me',
  'spamavert.com',
  'spambox.us',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'tempmail.net',
  'tempmailo.com',
  'tempomail.fr',
  'throwaway.email',
  'throwawaymail.com',
  'trashmail.com',
  'trashmail.me',
  'trashmail.net',
  'wegwerfmail.de',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

const FAKE_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'testing.com',
  'domain.com',
  'email.com',
  'sample.com',
  'invalid.com',
  'fake.com',
  'none.com',
  'localhost',
]);

const BLOCKED_LOCAL_PARTS = new Set([
  'test',
  'testing',
  'fake',
  'spam',
  'asdf',
  'asdfgh',
  'qwerty',
  'abc',
  'abcd',
  'xyz',
  'noreply',
  'no-reply',
  'admin',
  'root',
  'null',
  'none',
]);

const COMMON_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'hotmial.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
};

const SPAM_PHRASES = [
  'buy viagra',
  'free crypto',
  'guaranteed profit',
  'double your money',
  'casino bonus',
  'earn money fast',
  'click here now',
  'seo service',
  'backlinks package',
  'whatsapp me for loan',
];

export interface EmailCheckResult {
  valid: boolean;
  reason?: string;
  suggestion?: string;
}

export function validateEmailStrict(rawEmail: string): EmailCheckResult {
  const email = rawEmail.trim().toLowerCase();

  if (!email) {
    return { valid: false, reason: 'Please enter your email address.' };
  }

  if (email.length > 254 || email.includes(' ')) {
    return { valid: false, reason: 'Invalid email format. Spaces are not allowed.' };
  }

  const parts = email.split('@');
  if (parts.length !== 2) {
    return { valid: false, reason: 'Please enter a valid email address with one @ symbol.' };
  }

  const [local, domain] = parts;

  if (!local || local.length > 64) {
    return { valid: false, reason: 'Invalid email username before @.' };
  }

  if (
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !/^[a-z0-9._+-]+$/.test(local)
  ) {
    return { valid: false, reason: 'Invalid characters in email address.' };
  }

  if (
    !domain ||
    !domain.includes('.') ||
    domain.startsWith('.') ||
    domain.endsWith('.') ||
    domain.includes('..') ||
    !/^[a-z0-9.-]+$/.test(domain)
  ) {
    return { valid: false, reason: 'Please enter a valid email domain (e.g. gmail.com).' };
  }

  const tld = domain.split('.').pop() || '';
  if (tld.length < 2 || tld.length > 24 || !/^[a-z]+$/.test(tld)) {
    return { valid: false, reason: 'Email domain ending is invalid.' };
  }

  // Check common typos
  if (COMMON_TYPOS[domain]) {
    return {
      valid: false,
      reason: `Did you mean ${local}@${COMMON_TYPOS[domain]}?`,
      suggestion: `${local}@${COMMON_TYPOS[domain]}`,
    };
  }

  // Block fake/placeholder domains
  if (FAKE_DOMAINS.has(domain)) {
    return {
      valid: false,
      reason: 'Placeholder or test email domains are not allowed. Use a real email address.',
    };
  }

  // Block disposable / temporary spam email domains
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return {
      valid: false,
      reason: 'Temporary or disposable email addresses are blocked. Please use a valid email.',
    };
  }

  // Check parent domain too (e.g. foo.mailinator.com)
  const domainParts = domain.split('.');
  if (domainParts.length > 2) {
    const parentDomain = domainParts.slice(-2).join('.');
    if (DISPOSABLE_DOMAINS.has(parentDomain)) {
      return {
        valid: false,
        reason: 'Temporary or disposable email addresses are blocked. Please use a valid email.',
      };
    }
  }

  // Block obvious dummy local parts (e.g. test@gmail.com)
  if (BLOCKED_LOCAL_PARTS.has(local)) {
    return {
      valid: false,
      reason: 'Please enter your real email address instead of a placeholder or generic one.',
    };
  }

  return { valid: true };
}

export function validateMessageAntiSpam(name: string, message: string): string | null {
  const cleanName = name.trim();
  const cleanMsg = message.trim();

  if (cleanName.length < 2) {
    return 'Please enter your real name (at least 2 characters).';
  }
  if (/https?:\/\//i.test(cleanName)) {
    return 'Links are not allowed in the name field.';
  }

  if (cleanMsg.length < 10) {
    return 'Please describe your issue clearly (at least 10 characters).';
  }

  const lowerMsg = cleanMsg.toLowerCase();
  for (const phrase of SPAM_PHRASES) {
    if (lowerMsg.includes(phrase)) {
      return 'Your message was flagged as potential spam. Please remove promotional text.';
    }
  }

  const urlMatches = cleanMsg.match(/https?:\/\/\S+/gi) || [];
  if (urlMatches.length > 2) {
    return 'Too many links in your message. Please include at most 2 links.';
  }

  return null;
}

const COOLDOWN_KEY = 'pixweave_contact_last_sent';
const COOLDOWN_MS = 60 * 1000; // 1 minute

export function getCooldownSecondsRemaining(): number {
  try {
    const raw = localStorage.getItem(COOLDOWN_KEY);
    if (!raw) return 0;
    const lastSent = Number(raw);
    if (!Number.isFinite(lastSent)) return 0;
    const remaining = COOLDOWN_MS - (Date.now() - lastSent);
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
  } catch {
    return 0;
  }
}

export function markMessageSentTimestamp(): void {
  try {
    localStorage.setItem(COOLDOWN_KEY, String(Date.now()));
  } catch {
    // ignore storage restrictions
  }
}
