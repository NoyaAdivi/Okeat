'use client';

import { useL } from './LangProvider';
import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import Modal from './Modal';
import { friendly } from '@/lib/errors';
import GoogleButton, { GOOGLE_CLIENT_ID, goToGoogle } from './GoogleButton';
import { announceSignedIn } from './SignedInNote';
import { hereForReturn, rememberReturn } from '@/lib/returnTo';

interface Props {
  sb: SupabaseClient;
  /** Why we're asking, e.g. "כדי לאשר מידע צריך להתחבר." */
  reason?: string;
  /** Open on the step for typing the code from the email. */
  startWithCode?: boolean;
  onClose: () => void;
}

const callbackUrl = () =>
  `${window.location.origin}/auth/callback?next=${encodeURIComponent(hereForReturn())}`;

const LAST_EMAIL = 'okeat-last-email';

export default function AuthDialog({ sb, reason, startWithCode, onClose }: Props) {
  const L = useL();
  const [email, setEmail] = useState(() => { try { return localStorage.getItem(LAST_EMAIL) ?? ''; } catch { return ''; } });
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>(startWithCode ? 'sent' : 'idle');
  const [needEmail, setNeedEmail] = useState(false);
  // True only after a real send: the code step can also open with no new email.
  const [justSent, setJustSent] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);
  const [googleOld, setGoogleOld] = useState(false);
  // On a phone Google's button opens a small window that browsers often block. The full page always works.
  const touchPhone = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  const [mailBusy, setMailBusy] = useState<'hour' | 'day' | null>(null);

  // The shared email service allows only a few messages an hour.
  const authMessage = (e: Error) => {
    if (/only request this after/i.test(e.message)) return L('כבר שלחנו לכם מייל. בדקו בתיבה ובספאם, או נסו שוב בעוד דקה.', 'We already sent you an email. Check your inbox and spam, or try again in a minute.');
    if (/not authorized/i.test(e.message)) return L('כניסה במייל לא זמינה כרגע. אפשר להמשיך עם Google.', "Email sign-in isn't available right now. Please continue with Google.");
    return friendly(e, L.lang);
  };

  // The link in the email often opens in a new tab. When that tab signs in, this one notices
  // (the sign-in is shared by every tab of the site) and continues here, signed in.
  const startUser = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (state !== 'sent') return;
    let live = true;
    const check = async () => {
      const { data } = await sb.auth.getSession();
      const u = data.session?.user;
      if (startUser.current === undefined) { startUser.current = u && !u.is_anonymous ? u.id : null; return; }
      if (live && u && !u.is_anonymous && u.id !== startUser.current) {
        // back to the same page and the same open place, signed in
        const url = new URL(hereForReturn(), window.location.origin);
        url.searchParams.set('signed_in', '1');
        window.location.replace(url.toString());
      }
    };
    check();
    const timer = setInterval(() => { if (!document.hidden) check(); }, 2500);
    const back = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, [state, sb]);

  // A code works in any browser, unlike a link that opens somewhere else.
  const checkCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setChecking(true);
    const { error } = await sb.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
    setChecking(false);
    if (error) setError(L('הקוד לא נכון או שפג תוקפו. אפשר לבקש קוד חדש.', 'That code is wrong or has expired. You can ask for a new one.'));
    else { announceSignedIn(); onClose(); }
  };

  const google = async () => {
    setError('');
    if (GOOGLE_CLIENT_ID) {
      goToGoogle(hereForReturn()).catch((e) => setError(friendly(e, L.lang)));
      return;
    }
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callbackUrl() } });
    if (error) setError(friendly(error, L.lang));
  };

  const sendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMailBusy(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError(L('כתובת המייל לא נראית תקינה.', "That email address doesn't look right."));
      return;
    }
    setState('sending');
    rememberReturn();
    const { error } = await sb.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: callbackUrl() } });
    if (error) {
      setState('idle');
      // The hourly limit, or sending failed on the mail side (a used-up daily quota looks the same as other failures).
      const hourly = /rate limit|over_email/i.test(error.message) && !/only request this after/i.test(error.message);
      const daily = /error sending|smtp|unexpected/i.test(error.message) || (error as Error & { status?: number }).status === 500;
      if (hourly || daily) setMailBusy(hourly ? 'hour' : 'day');
      else setError(authMessage(error));
    } else {
      sb.rpc('log_mail_sent').then(() => undefined, () => undefined);
      try { localStorage.setItem(LAST_EMAIL, email.trim()); } catch { /* private window */ }
      setCode('');
      setJustSent(true);
      setState('sent');
    }
  };

  // Stays on this step: the address is already known, so asking for it again would only slow people down.
  const resend = async () => {
    setError('');
    setResent(false);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setNeedEmail(true);
      setError(L('כתובת המייל לא נראית תקינה.', "That email address doesn't look right."));
      return;
    }
    setResending(true);
    rememberReturn();
    const { error } = await sb.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: callbackUrl() } });
    setResending(false);
    if (error) { setError(authMessage(error)); return; }
    sb.rpc('log_mail_sent').then(() => undefined, () => undefined);
    try { localStorage.setItem(LAST_EMAIL, email.trim()); } catch { /* private window */ }
    setCode('');
    setJustSent(true);
    setResent(true);
  };

  if (state === 'sent') {
    return (
      <Modal title={justSent ? L('שלחנו לך מייל', 'We sent you an email') : L('כתיבת הקוד מהמייל', 'Enter the code from the email')} onClose={onClose}>
        <div className="mail-step">
          <span className="mail-seal" aria-hidden="true">💌</span>
          {email.trim() && !needEmail ? (
            <p className="mail-to">
              <span dir="ltr">{email.trim()}</span>
              <button type="button" className="link" onClick={() => setNeedEmail(true)}>{L('שינוי', 'Change')}</button>
            </p>
          ) : (
            <div className="field mail-to-field">
              <label htmlFor="auth-email-code">{L('המייל שאליו נשלח הקוד', 'The email the code was sent to')}</label>
              <input id="auth-email-code" type="email" dir="ltr" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          )}
          {justSent && (
            <>
              <p className="mail-tap"><span aria-hidden="true">👆</span> {L('לוחצים על הכפתור במייל ונכנסים', 'Press the button in the email to sign in')}</p>
              <div className="or"><span>{L('או', 'or')}</span></div>
            </>
          )}
          <form onSubmit={checkCode} className="mail-code-form" noValidate>
            <label htmlFor="auth-code">{L('כותבים את הקוד מהמייל', 'Enter the code from the email')}</label>
            <input id="auth-code" className="mail-code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            {error && <div className="err" role="alert">{error}</div>}
            <button type="submit" className="btn primary" disabled={checking || code.length < 6 || !email.trim()}>{checking ? L('בודק…', 'Checking…') : L('כניסה עם הקוד', 'Sign in with the code')}</button>
          </form>
          <p className="mail-help">
            {justSent ? L('לא הגיע? בדקו בספאם, או', 'Not there? Check spam, or') : L('אין לך קוד?', 'No code?')}{' '}
            <button type="button" className="link" disabled={resending} onClick={resend}>{resending ? L('שולח…', 'Sending…') : justSent ? L('שלחו שוב', 'send again') : L('שליחת מייל חדש', 'Send a new email')}</button>
          </p>
          {resent && <p className="mail-resent" role="status">{L('שלחנו מייל חדש. בדקו בתיבה.', 'We sent a new email. Check your inbox.')}</p>}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={L('התחברות', 'Sign in')} subtitle={reason ?? L('כדי להוסיף, לאשר או לדווח צריך חשבון. ההתחברות גם שומרת את מה שעשית, בכל מכשיר.', 'You need an account to add, confirm or report. It also keeps what you did, on any device.')} onClose={onClose}>
      {GOOGLE_CLIENT_ID && !googleOld && !touchPhone ? (
        <GoogleButton sb={sb} onDone={() => { announceSignedIn(); onClose(); }} onError={(e) => setError(friendly(e, L.lang))} onUnavailable={() => setGoogleOld(true)} />
      ) : (
        <button type="button" className="btn google" onClick={google}>
          <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
            <path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h6a5.1 5.1 0 0 1-2.2 3.4v2.8h3.6c2.1-1.9 3.2-4.8 3.2-8.2z" />
            <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.9A11 11 0 0 0 12 23z" />
            <path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7H2.1a11 11 0 0 0 0 10l3.7-2.9z" />
            <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7l3.7 2.9C6.7 7.3 9.1 5.4 12 5.4z" />
          </svg>
          {L('המשך עם Google', 'Continue with Google')}
        </button>
      )}
      <div className="or"><span>{L('או', 'or')}</span></div>
      <form onSubmit={sendLink} className="field" noValidate>
        <label htmlFor="auth-email">{L('קישור התחברות למייל', 'Sign-in link by email')}</label>
        <input id="auth-email" type="email" dir="ltr" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        {error && <div className="err" role="alert">{error}</div>}
        {mailBusy && (
          <div className="mail-busy" role="status">
            <span className="mail-busy-emoji" aria-hidden="true">💌</span>
            <div>
              <b>{mailBusy === 'hour' ? L('איזה ביקוש! תיבת המיילים שלנו מלאה', 'So many of you! Our mailbox is full') : L('המייל שלנו לוקח הפסקה קצרה', 'Our email is taking a short break')}</b>
              <p>{mailBusy === 'hour'
                ? L('נשלחו המון מיילים בשעה האחרונה. אפשר להיכנס עכשיו עם Google, או לנסות שוב בעוד שעה.', 'We sent a lot of emails in the last hour. You can continue with Google now, or try again in an hour.')
                : L('לא הצלחנו לשלוח מייל כרגע. אפשר להיכנס עכשיו עם Google, או לנסות שוב מאוחר יותר. נשמח לראות אתכם!', "We couldn't send an email right now. You can continue with Google now, or try again later. We'd love to see you!")}</p>
            </div>
          </div>
        )}
        <div className="modal-acts">
          <button type="button" className="btn" onClick={onClose}>{L('ביטול', 'Cancel')}</button>
          <button type="submit" className="btn primary" disabled={state === 'sending'}>
            {state === 'sending' ? L('שולח…', 'Sending…') : L('שליחת קישור', 'Send link')}
          </button>
        </div>
        <button type="button" className="link have-code" onClick={() => { setError(''); setCode(''); setState('sent'); }}>{L('כבר קיבלתם קוד במייל? כתבו אותו כאן', 'Already got a code by email? Enter it here')}</button>
      </form>
    </Modal>
  );
}
