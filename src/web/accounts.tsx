import { ArrowRight, Mail } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError, type Integrations, type Me, uiError } from './api';
import { accountDestination, Header, Notice, Page, useApi } from './ui';

const verificationCallback = '/login?verified=1';

export function Accounts({ mode }: { mode: 'signup' | 'login' | 'onboard' }) {
  const { data: integrations, error: integrationError } = useApi<Integrations>('/integrations');
  const account = useApi<Me>(mode === 'signup' ? null : '/me');
  const navigate = useNavigate();
  const { state } = useLocation();
  const loginEmail = mode === 'login' && typeof state?.email === 'string' ? state.email : '';
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const signup = mode === 'signup';
  const onboard = mode === 'onboard';
  const verifyFirst = signup && integrations?.supplierEmailVerification;
  const verificationReturn = mode === 'login' && params.get('verified') === '1';
  const verificationFailed = verificationReturn && params.has('error');
  const title = signup ? 'Create your storefront' : onboard ? 'Finish your business profile' : 'Login';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    setNotice('');
    if (verificationReturn) setParams({}, { replace: true });
    try {
      if (signup) {
        const result = await api<{ token: string | null }>('/auth/sign-up/email', 'POST', {
          name: fields.ownerName,
          email: fields.email,
          password: fields.password,
          callbackURL: verificationCallback,
        });
        if (result.token === null) {
          setPendingEmail(String(fields.email).trim());
          return;
        }
      }
      if (signup || onboard)
        await api('/seller/store', 'POST', {
          ownerName: fields.ownerName,
          name: fields.business,
          category: fields.category,
          phone: fields.phone,
          gstin: fields.gstin,
        });
      if (!signup && !onboard)
        await api('/auth/sign-in/email', 'POST', {
          email: fields.email,
          password: fields.password,
          callbackURL: verificationCallback,
        });
      const me = await api<Me>('/me');
      const destination = accountDestination(me);
      if (!destination)
        throw new Error('Your sign-in could not be restored. Check that this browser allows cookies.');
      navigate(destination, { replace: true });
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'EMAIL_NOT_VERIFIED') {
        setNotice(
          'Your email still needs verification. Look for a new verification email in your inbox or spam. Open the link, then log in again.',
        );
      } else {
        setError(uiError(failure));
      }
    } finally {
      setBusy(false);
    }
  }
  async function google() {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ url: string }>('/auth/sign-in/social', 'POST', {
        provider: 'google',
        disableRedirect: true,
        callbackURL: new URL('/login', window.location.origin).href,
      });
      window.location.assign(result.url);
    } catch (failure) {
      setError(uiError(failure));
      setBusy(false);
    }
  }
  if (!signup) {
    const destination = account.data && accountDestination(account.data);
    if (onboard && account.data && destination !== '/seller/onboard')
      return <Navigate to={destination ?? '/login'} replace />;
    if (!onboard && destination) return <Navigate to={destination} replace />;
    if (!account.data)
      return (
        <>
          <Header />
          <Page title={title}>
            <Notice error={Boolean(account.error)}>{account.error ?? 'Checking your session…'}</Notice>
          </Page>
        </>
      );
  }
  return (
    <>
      <Header />
      <Page
        title={title}
        className="account-page"
        description={
          verifyFirst
            ? 'Verify your email, then add your business details to open your storefront.'
            : signup
              ? 'Set up your business account and get a shareable catalogue link.'
              : undefined
        }
      >
        <div className="panel auth-panel">
          {integrations?.google && !onboard && !pendingEmail && (
            <button className="button outline full" type="button" onClick={google} disabled={busy}>
              Continue with Google
            </button>
          )}
          {pendingEmail ? (
            <Notice>
              <p>Check your inbox or spam for a CatalogMatchAI verification link.</p>
              <p>
                If you already signed up, log in with the password you originally chose to request a fresh link.
              </p>
              <Link to="/login" state={{ email: pendingEmail }}>
                Go to login
              </Link>
            </Notice>
          ) : signup && !integrations ? (
            <Notice error={Boolean(integrationError)}>{integrationError ?? 'Loading signup…'}</Notice>
          ) : verifyFirst && integrations?.email === 'disabled' ? (
            <Notice error>Signup is temporarily unavailable. Please try again later.</Notice>
          ) : (
            <form onSubmit={submit} className="form">
              {(signup || onboard) && (
                <div className="fields">
                  <label>
                    Owner’s full name
                    <input name="ownerName" autoComplete="name" required minLength={2} maxLength={120} />
                  </label>
                </div>
              )}
              {((signup && !verifyFirst) || onboard) && (
                <div className="fields">
                  <label>
                    Business name
                    <input name="business" autoComplete="organization" required minLength={2} maxLength={120} />
                  </label>
                  <label>
                    Business category
                    <input name="category" placeholder="e.g. Electronics" required minLength={2} maxLength={80} />
                  </label>
                  <label>
                    Phone number
                    <input name="phone" type="tel" autoComplete="tel" required />
                  </label>
                  <label>
                    GSTIN <small>Optional</small>
                    <input name="gstin" maxLength={15} />
                  </label>
                </div>
              )}
              {!onboard && (
                <div className="fields credentials-fields">
                  <label>
                    Email address
                    <input name="email" type="email" autoComplete="email" defaultValue={loginEmail} required />
                  </label>
                  <label>
                    Password
                    <input
                      name="password"
                      type="password"
                      autoComplete={signup ? 'new-password' : 'current-password'}
                      required
                      minLength={signup ? 12 : undefined}
                      maxLength={128}
                    />
                    {signup && <small>At least 12 characters.</small>}
                  </label>
                </div>
              )}
              {verificationReturn && !verificationFailed && <Notice>Email verified. Log in to continue.</Notice>}
              {verificationFailed && (
                <Notice error>This verification link is invalid or expired. Log in to request a new one.</Notice>
              )}
              <Notice>{notice}</Notice>
              <Notice error>{error}</Notice>
              <button type="submit" className="button" disabled={busy}>
                {busy ? 'Please wait…' : signup || onboard ? 'Create business account' : 'Log in'}{' '}
                <ArrowRight size={17} />
              </button>
            </form>
          )}
          {signup && !pendingEmail ? (
            <p>
              Already have a business account? <Link to="/login">Login</Link>
            </p>
          ) : (
            mode === 'login' && (
              <p>
                New supplier? <Link to="/register">Create a business account</Link>
              </p>
            )
          )}
        </div>
      </Page>
    </>
  );
}

export function EmailCode({
  onVerified,
  initialEmail = '',
}: {
  onVerified: (email: string) => void;
  initialEmail?: string;
}) {
  const integration = useApi<Integrations>('/integrations').data;
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (stage === 'email') {
        await api('/auth/email-otp/send-verification-otp', 'POST', { email, type: 'sign-in' });
        setStage('code');
      } else {
        await api('/auth/sign-in/email-otp', 'POST', { email, otp: code });
        onVerified(email);
      }
    } catch (failure) {
      setError(uiError(failure));
    } finally {
      setBusy(false);
    }
  }
  async function localCode() {
    setError('');
    try {
      setCode((await api<{ code: string }>('/local/inbox', 'POST', { email })).code);
    } catch (failure) {
      setError(uiError(failure));
    }
  }
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label>
        Email address
        <input
          type="email"
          required
          value={email}
          autoComplete="email"
          disabled={busy}
          onChange={(event) => {
            setEmail(event.target.value);
            setStage('email');
            setCode('');
          }}
        />
      </label>
      {stage === 'code' && (
        <>
          <div className="notice verification-notice" role="status">
            {integration?.email === 'local-inbox' ? (
              <>
                <strong>Check the local test inbox</strong>
                <span>Use the button below to retrieve your verification code.</span>
              </>
            ) : (
              <>
                <strong>Check your email inbox</strong>
                <span>
                  Enter the 6-digit code sent to <strong>{email}</strong>. If you don’t see it, check your spam
                  folder.
                </span>
              </>
            )}
          </div>
          <label>
            Verification code
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </label>
          {integration?.email === 'local-inbox' && (
            <button className="button outline small" type="button" onClick={localCode}>
              Read code from local test inbox
            </button>
          )}
        </>
      )}
      {integration?.email === 'local-inbox' && <small>Local test inbox · simulated email delivery</small>}
      <Notice error>{error}</Notice>
      <button type="submit" className="button small" disabled={busy || integration?.email === 'disabled'}>
        {stage === 'email' ? 'Send verification code' : 'Verify email'} <Mail size={16} />
      </button>
    </form>
  );
}

export function SignOut({ onDone }: { onDone: () => void }) {
  return (
    <button
      className="button ghost small"
      type="button"
      onClick={async () => {
        await api('/auth/sign-out', 'POST', {});
        onDone();
      }}
    >
      Sign out
    </button>
  );
}
