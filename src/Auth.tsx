import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import {LogOut, ShieldCheck, UserRound, Users} from 'lucide-react';

export type Profile = {name: string; email: string; picture: string};
export type Provider = 'google' | 'password';
export type Session = {googleClientId: string | null; signedIn: boolean; owner: boolean; provider: Provider | null; profile: Profile | null};

type SignedIn = (profile: Profile, provider: Provider) => void;

type GoogleAccounts = {
  accounts: {
    id: {
      initialize: (options: Record<string, unknown>) => void;
      renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
    };
  };
};

declare global {
  interface Window {
    google?: GoogleAccounts;
  }
}

const SCRIPT_ID = 'wanas-gsi';

/** Loads Google Identity Services once and renders the official sign-in button. */
export function GoogleSignIn({clientId, dark, onSignedIn, label = 'متابعة بجوجل'}: {
  clientId: string;
  dark: boolean;
  onSignedIn: SignedIn;
  label?: string;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const exchange = useCallback(async (credential: string) => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/google', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({credential}),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error((body as {error?: string} | null)?.error || 'تعذّر تسجيل الدخول.');
      onSignedIn((body as {profile: Profile}).profile, 'google');
    } catch (e) {
      setError((e as Error).message || 'تعذّر تسجيل الدخول. جرّب تاني.');
    } finally {
      setBusy(false);
    }
  }, [onSignedIn]);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;

    const render = () => {
      if (cancelled || !window.google || !holder.current) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true,
        callback: (response: {credential?: string}) => {
          if (response.credential) void exchange(response.credential);
        },
      });
      holder.current.replaceChildren();
      window.google.accounts.id.renderButton(holder.current, {
        type: 'standard',
        theme: dark ? 'filled_black' : 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'pill',
        logo_alignment: 'center',
        locale: 'ar',
        width: 280,
      });
      setReady(true);
    };

    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (window.google?.accounts?.id) {
      render();
    } else if (existing) {
      existing.addEventListener('load', render, {once: true});
      existing.addEventListener('error', () => setFailed(true), {once: true});
    } else {
      const script = document.createElement('script');
      script.id = SCRIPT_ID;
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.addEventListener('load', render, {once: true});
      script.addEventListener('error', () => setFailed(true), {once: true});
      document.head.appendChild(script);
    }
    return () => { cancelled = true; };
  }, [clientId, dark, exchange]);

  if (failed) {
    return <p className="auth-note">تعذّر تحميل تسجيل الدخول بجوجل. جرّب تحديث الصفحة أو افتحها من متصفح تاني.</p>;
  }

  return (
    <div className="google-signin">
      <div className="google-slot" ref={holder} aria-label={label} />
      {!ready && !failed && <span className="auth-note">بنحمّل تسجيل الدخول…</span>}
      {busy && <span className="auth-note">بنتحقق من حسابك…</span>}
      {error && <span className="auth-error" role="alert">{error}</span>}
    </div>
  );
}

/** Email and password: one form that signs in, and creates the account when it does not exist yet. */
export function EmailAuth({onSignedIn}: {onSignedIn: SignedIn}) {
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const switchTo = (next: 'signin' | 'register') => {
    setMode(next);
    setError('');
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!email.trim() || !password) {
      setError('اكتب الإيميل وكلمة المرور.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(mode === 'register' ? '/api/auth/register' : '/api/auth/signin', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({email: email.trim(), password}),
      });
      const body = await response.json().catch(() => null) as {profile?: Profile; error?: string} | null;
      if (!response.ok || !body?.profile) throw new Error(body?.error || 'تعذّر إكمال العملية. جرّب تاني.');
      setPassword('');
      onSignedIn(body.profile, 'password');
    } catch (e) {
      setError((e as Error).message || 'تعذّر إكمال العملية. جرّب تاني.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="email-auth" onSubmit={submit} noValidate>
      <div className="email-tabs" role="tablist" aria-label="تسجيل الدخول أو إنشاء حساب">
        <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'selected' : ''} onClick={() => switchTo('signin')}>تسجيل الدخول</button>
        <button type="button" role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'selected' : ''} onClick={() => switchTo('register')}>حساب جديد</button>
      </div>
      <label className="email-field">
        <span>الإيميل</span>
        <input
          type="email"
          dir="ltr"
          inputMode="email"
          autoComplete="email"
          maxLength={160}
          value={email}
          onChange={e => setEmail(e.target.value)}
          placeholder="name@example.com"
        />
      </label>
      <label className="email-field">
        <span>كلمة المرور</span>
        <input
          type="password"
          dir="ltr"
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          maxLength={200}
          value={password}
          onChange={e => setPassword(e.target.value)}
          placeholder={mode === 'register' ? '٨ حروف على الأقل' : 'كلمة المرور'}
        />
      </label>
      {mode === 'register' && <p className="auth-note">٨ حروف على الأقل، وكلمة مرور مش سهلة التخمين.</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="email-submit" type="submit" disabled={busy}>
        {busy ? 'لحظة…' : mode === 'register' ? 'إنشاء الحساب' : 'تسجيل الدخول'}
      </button>
    </form>
  );
}

export function AccountBadge({profile, provider, clientId, owner, onOpenOwner, onSignedOut}: {
  profile: Profile | null;
  provider: Provider | null;
  clientId: string | null;
  owner: boolean;
  onOpenOwner: () => void;
  onSignedOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const signOut = async () => {
    setBusy(true);
    try {
      await fetch('/api/auth/logout', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
      onSignedOut();
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  if (!profile) {
    return (
      <div className="account guest">
        <span className="avatar"><UserRound size={17}/></span>
        <span className="account-copy"><b>زائر</b><small>محادثاتك على الجهاز ده</small></span>
        {!clientId && <span className="account-hint">سجّل تحتفظ بمحادثاتك</span>}
      </div>
    );
  }

  return (
    <div className="account signed">
      <button className="account-button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="حسابك">
        <span className="avatar photo">{profile.picture ? <img src={profile.picture} alt="" referrerPolicy="no-referrer"/> : <UserRound size={17}/>}</span>
        <span className="account-copy"><b>{profile.name || 'حسابك'}</b><small>{profile.email}</small></span>
      </button>
      {open && (
        <div className="account-menu" role="menu">
          <span className="account-menu-head"><ShieldCheck size={15}/> {provider === 'google' ? 'مسجّل الدخول بجوجل' : 'مسجّل الدخول بحسابك'}</span>
          {/* Discreet on purpose: only the owner's session is told about the dashboard. */}
          {owner && <button onClick={() => { setOpen(false); onOpenOwner(); }} role="menuitem"><Users size={15}/>الحسابات</button>}
          <button onClick={signOut} disabled={busy} role="menuitem"><LogOut size={15}/>{busy ? 'بنخرج…' : 'تسجيل الخروج'}</button>
        </div>
      )}
    </div>
  );
}

export function SignInPanel({clientId, dark, onSignedIn}: {
  clientId: string | null;
  dark: boolean;
  onSignedIn: SignedIn;
}) {
  return (
    <div className="signin-panel">
      <div className="signin-copy">
        <ShieldCheck size={17}/>
        <div>
          <b>سجّل تحتفظ بمحادثاتك</b>
          <p>دخول بالإيميل وكلمة المرور: محادثاتك وإعداداتك تفضل معاك على أي جهاز تدخل منه.</p>
        </div>
      </div>
      <div className="signin-forms">
        <EmailAuth onSignedIn={onSignedIn}/>
        {clientId && (
          <>
            <span className="auth-divider">أو</span>
            <GoogleSignIn clientId={clientId} dark={dark} onSignedIn={onSignedIn}/>
          </>
        )}
      </div>
    </div>
  );
}
