import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Mail,
  MessageSquare,
  CheckCircle2,
  Send,
  Clock,
  ShieldCheck,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import {
  getCooldownSecondsRemaining,
  markMessageSentTimestamp,
  validateEmailStrict,
  validateMessageAntiSpam,
} from '../utils/emailValidator';

// FormSubmit AJAX endpoint — delivers form messages without displaying the address in the UI.
// Tip: After activating the first email from FormSubmit, replace this with the anonymous hash ID they email you.
const CONTACT_ENDPOINT = 'https://formsubmit.co/ajax/mirajmiah964@gmail.com';

export function ContactPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('Bug Report');
  const [message, setMessage] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [cooldownSec, setCooldownSec] = useState(() => getCooldownSecondsRemaining());
  const loadedAtRef = useRef<number>(Date.now());

  // Tick cooldown timer if user recently submitted a message
  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setInterval(() => {
      setCooldownSec(getCooldownSecondsRemaining());
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  // Live email check once user types something
  const emailCheck = useMemo(() => {
    if (!email.trim()) return null;
    return validateEmailStrict(email);
  }, [email]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (honeypot) return; // basic spam bot trap

    // Reject automated bots submitting instantaneously (< 3 seconds)
    if (Date.now() - loadedAtRef.current < 3000) {
      setError('Submission was too fast. Please wait a moment and try again.');
      return;
    }

    const wait = getCooldownSecondsRemaining();
    if (wait > 0) {
      setCooldownSec(wait);
      setError(`Please wait ${wait} seconds before sending another message.`);
      return;
    }

    const check = validateEmailStrict(email);
    if (!check.valid) {
      setError(check.reason || 'Please enter a valid email address.');
      return;
    }

    const spamError = validateMessageAntiSpam(name, message);
    if (spamError) {
      setError(spamError);
      return;
    }

    setError('');
    setIsSending(true);

    try {
      const formData = new FormData();
      formData.append('name', name.trim());
      formData.append('email', email.trim());
      formData.append('topic', subject);
      formData.append('message', message.trim());
      formData.append('_subject', `[PixWeave] ${subject} from ${name.trim()}`);
      formData.append('_replyto', email.trim());
      formData.append('_template', 'table');
      formData.append('_captcha', 'false');

      // Using FormData avoids CORS preflight OPTIONS requests that fail with some networks/ad blockers
      const response = await fetch(CONTACT_ENDPOINT, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
        },
        body: formData,
      });

      const data = await response.json().catch(() => null);
      if (!response.ok || data?.success === 'false') {
        throw new Error(
          data?.message || 'Could not send your message right now. Please try again later.'
        );
      }

      markMessageSentTimestamp();
      setCooldownSec(getCooldownSecondsRemaining());
      setSubmitted(true);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      if (rawMsg === 'Failed to fetch' || rawMsg.toLowerCase().includes('networkerror')) {
        setError(
          'Could not reach the mail service. Please check your internet connection (or temporarily pause any ad blocker) and try again.'
        );
      } else {
        setError(
          rawMsg || 'Could not send your message right now. Please try again in a moment.'
        );
      }
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <span className="inline-flex items-center rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            Contact Us
          </span>
          <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900">
            Get in touch
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            Have an issue, feedback, or a feature suggestion for PixWeave? Fill out the form and
            your message will be sent directly to us.
          </p>

          <div className="mt-8 space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <Mail className="h-4.5 w-4.5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">Direct Support</p>
                <p className="text-sm font-medium text-slate-900">
                  Sent privately through the form
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                <ShieldCheck className="h-4.5 w-4.5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">Privacy</p>
                <p className="text-sm font-medium text-slate-900">
                  Please do not share sensitive documents
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
                <Clock className="h-4.5 w-4.5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">Response Time</p>
                <p className="text-sm font-medium text-slate-900">Usually within 1–2 business days</p>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            {submitted ? (
              <div className="flex flex-col items-center py-8 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <h2 className="mt-4 text-xl font-bold text-slate-900">Message sent</h2>
                <p className="mt-2 max-w-sm text-sm text-slate-600">
                  Thank you, <span className="font-semibold">{name}</span>. Your message regarding{' '}
                  <span className="font-semibold">{subject}</span> has been delivered to our team.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSubmitted(false);
                    setName('');
                    setEmail('');
                    setMessage('');
                  }}
                  className="mt-6 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Send another message
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <MessageSquare className="h-5 w-5 text-indigo-600" />
                  Send a Message
                </div>

                {/* Hidden honeypot field for spam protection */}
                <input
                  type="text"
                  name="_honey"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                  className="hidden"
                  tabIndex={-1}
                  autoComplete="off"
                />

                {error && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
                    {error}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="contact-name"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      Your Name
                    </label>
                    <input
                      id="contact-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Johnson"
                      disabled={isSending}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="contact-email"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      Your Email Address
                    </label>
                    <input
                      id="contact-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@gmail.com"
                      disabled={isSending}
                      className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:ring-2 disabled:opacity-60 ${
                        emailCheck && !emailCheck.valid
                          ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                          : emailCheck && emailCheck.valid
                          ? 'border-emerald-400 focus:border-emerald-500 focus:ring-emerald-500/20'
                          : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-500/20'
                      }`}
                    />
                    {emailCheck && !emailCheck.valid && (
                      <div className="mt-1.5 flex items-start gap-1 text-[11px] font-medium text-rose-600">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          {emailCheck.reason}
                          {emailCheck.suggestion && (
                            <>
                              {' '}
                              <button
                                type="button"
                                onClick={() => setEmail(emailCheck.suggestion!)}
                                className="font-bold underline hover:text-rose-800"
                              >
                                Use it
                              </button>
                            </>
                          )}
                        </span>
                      </div>
                    )}
                    {emailCheck && emailCheck.valid && (
                      <p className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-emerald-600">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        Valid email verified
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="contact-subject"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    Topic
                  </label>
                  <select
                    id="contact-subject"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    disabled={isSending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                  >
                    <option>Bug Report</option>
                    <option>General Question</option>
                    <option>Feature Request</option>
                    <option>Feedback</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="contact-message"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    Describe your issue or message
                  </label>
                  <textarea
                    id="contact-message"
                    rows={5}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Tell us what happened or how we can help..."
                    disabled={isSending}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSending || cooldownSec > 0 || (emailCheck !== null && !emailCheck.valid)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm shadow-indigo-600/20 transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {isSending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Sending...
                    </>
                  ) : cooldownSec > 0 ? (
                    <>
                      <Clock className="h-4 w-4" />
                      Wait {cooldownSec}s to send again
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      Send Message
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
