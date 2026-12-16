import React, {useCallback, useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {
  ArrowLeft, ArrowUpLeft, BookOpen, CheckCheck, Code2, ImagePlus, Info, Lightbulb, MessageCircle, MoreHorizontal,
  PanelRightClose, PenLine, Plus, Search, Settings2, ShieldCheck, Sparkles, Trash2, Wand2, X,
} from 'lucide-react';
import './style.css';
import SettingsPage from './Settings';
import OwnerPage from './Owner';
import {AccountBadge, GoogleSignIn, SignInPanel, type Profile, type Provider, type Session} from './Auth';
import {defaults, formatDate, type Settings} from '../shared/settings';

type Chat = {id: string; title: string; updatedAt: string};
type Msg = {id: string; role: string; content: string; createdAt?: string; imageMime?: string | null; imageData?: string | null};

type Picture = {mime: string; data: string; preview: string};

/* ---------- attached pictures: downscaled in the browser before they ever leave it ---------- */

const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const PICTURE_MAX_FILE = 12 * 1024 * 1024;
const PICTURE_SIDE = 1280;
// The server refuses anything over 320KB decoded, so aim comfortably under it.
const PICTURE_MAX_BASE64 = 300_000;

const readBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
  reader.onerror = () => reject(new Error('read'));
  reader.readAsDataURL(blob);
});

const encode = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.82));

/** Resizes and re-encodes a chosen file so one photo cannot bloat a conversation or a request. */
async function shrinkPicture(file: File): Promise<{mime: string; data: string}> {
  // EXIF rotation is applied here and the metadata itself is dropped by re-encoding,
  // so a phone photo arrives upright and without its GPS tags.
  const bitmap = await createImageBitmap(file, {imageOrientation: 'from-image'});
  try {
    let side = PICTURE_SIDE;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('canvas');
      // Transparent PNGs get a white bed so the picture stays readable in a bubble.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const type of ['image/webp', 'image/jpeg']) {
        const blob = await encode(canvas, type);
        if (!blob || !blob.type.startsWith('image/')) continue;
        const data = await readBase64(blob);
        if (data && data.length <= PICTURE_MAX_BASE64) return {mime: blob.type, data};
      }
      side = Math.round(side * 0.7);
    }
  } finally {
    bitmap.close();
  }
  throw new Error('large');
}

const starters = [
  {icon: PenLine, title: 'اكتبها بطريقتك', sub: 'من أول فكرة لآخر سطر', prompt: 'ساعدني أكتب محتوى إبداعي. اسألني أولًا عن الموضوع والجمهور.'},
  {icon: Lightbulb, title: 'فكرة تفتح فكرة', sub: 'نفكر سوا، ونوصل لأبعد', prompt: 'أحتاج أفكار جديدة لمشروع صغير. اسألني عن اهتماماتي وميزانيتي.'},
  {icon: BookOpen, title: 'خلّي الصعب بسيط', sub: 'شرح واضح، على مهلك', prompt: 'ساعدني أتعلم موضوع جديد خطوة بخطوة. اسألني عن الموضوع الذي أريد فهمه.'},
  {icon: Code2, title: 'سطر كود وحل', sub: 'مساعدك في عالم البرمجة', prompt: 'ساعدني في البرمجة. اسألني عن اللغة والمشكلة التي أعمل عليها.'},
];

const FALLBACK_ERROR = 'تعذّر الاتصال. حاول مرة أخرى.';

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, {
    ...options,
    headers: {'Content-Type': 'application/json', ...options?.headers},
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error((body as {error?: string} | null)?.error || FALLBACK_ERROR);
  }
  return (response.status === 204 ? null : await response.json()) as T;
}

function Logo({small = false}: {small?: boolean}) {
  return (
    <span className={'logo ' + (small ? 'small' : '')}>
      <MessageCircle/>
      <Sparkles className="logo-spark"/>
    </span>
  );
}

function Corner() {
  return <span>↵</span>;
}

function App() {
  const [chats, setChats] = useState<Chat[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mobile, setMobile] = useState(false);
  const [menu, setMenu] = useState(false);
  const [info, setInfo] = useState(false);
  const [filter, setFilter] = useState('all');
  const [session, setSession] = useState<Session | null>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [pictureBusy, setPictureBusy] = useState(false);
  // Off by default: a picture is only generated when he asks for one, never because the model
  // decided a message looked like a prompt.
  const [imageMode, setImageMode] = useState(false);

  const [settings, setSettings] = useState<Settings>({...defaults});
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState('');
  const [settingsPage, setSettingsPage] = useState(location.hash === '#settings');
  const [ownerPage, setOwnerPage] = useState(location.hash === '#owner');
  const [systemDark, setSystemDark] = useState(false);

  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const loadVersion = useRef(0);

  const dark = settings.theme === 'dark' || (settings.theme === 'system' && systemDark);
  const profile: Profile | null = session?.profile ?? null;

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsError('');
    try {
      setSettings(await api<Settings>('/settings'));
    } catch {
      setSettingsError('تعذّر تحميل الإعدادات. حاول تاني.');
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    setChats(await api<Chat[]>('/conversations'));
  }, []);

  const loadSession = useCallback(async () => {
    try {
      setSession(await api<Session>('/auth/session'));
    } catch {
      setSession({googleClientId: null, signedIn: false, owner: false, provider: null, profile: null});
    }
  }, []);

  useEffect(() => {
    loadSettings()
      .then(() => refresh())
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
    void loadSession();

    const route = () => {
      setSettingsPage(location.hash === '#settings');
      setOwnerPage(location.hash === '#owner');
      setMobile(false);
      setMenu(false);
    };
    window.addEventListener('hashchange', route);

    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    update();
    media.addEventListener('change', update);
    return () => {
      window.removeEventListener('hashchange', route);
      media.removeEventListener('change', update);
    };
  }, [loadSession, loadSettings, refresh]);

  useEffect(() => {
    bottom.current?.scrollIntoView({behavior: 'smooth', block: 'end'});
  }, [msgs, busy]);

  const goSettings = () => {
    location.hash = 'settings';
    setMobile(false);
    setMenu(false);
  };

  /** The dashboard is server-guarded; this only moves the hash so the page can ask for it. */
  const goOwner = () => {
    location.hash = 'owner';
    setMobile(false);
    setMenu(false);
  };

  const back = () => {
    location.hash = '';
  };

  const open = async (chat: Chat) => {
    if (busy) return;
    const version = ++loadVersion.current;
    back();
    setActive(chat.id);
    setMobile(false);
    setLoading(true);
    setError('');
    setMsgs([]);
    try {
      const data = await api<Msg[]>('/conversations/' + chat.id);
      if (version === loadVersion.current) setMsgs(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  };

  const fresh = () => {
    if (busy) return;
    ++loadVersion.current;
    back();
    setActive(null);
    setMsgs([]);
    setDraft('');
    setPicture(null);
    setImageMode(false);
    setError('');
    setMobile(false);
    setLoading(false);
    input.current?.focus();
  };

  const attach = async (chosen: File | undefined) => {
    if (!chosen) return;
    if (!PICTURE_TYPES.includes(chosen.type)) { setError('اختار صورة PNG أو JPG أو WebP.'); return; }
    if (chosen.size > PICTURE_MAX_FILE) { setError('الصورة كبيرة أوي. جرّب صورة أصغر من ١٢ ميجابايت.'); return; }
    setPictureBusy(true);
    setError('');
    try {
      const image = await shrinkPicture(chosen);
      setPicture({...image, preview: `data:${image.mime};base64,${image.data}`});
    } catch {
      setError('تعذّر تجهيز الصورة دي. جرّب صورة تانية.');
    } finally {
      setPictureBusy(false);
      if (file.current) file.current.value = '';
    }
  };

  /** One message becomes a picture prompt: the same composer, one explicit mode, one billed call. */
  const draw = async (value = draft) => {
    const prompt = value.trim();
    if (!prompt || busy || loading) return;
    setBusy(true);
    setError('');
    setDraft('');
    setPicture(null);
    let id = active;
    const pending: Msg = {id: 'pending-user', role: 'user', content: prompt, createdAt: new Date().toISOString()};
    setMsgs(m => [...m, pending]);
    try {
      if (!id) {
        const created = await api<Chat>('/conversations', {method: 'POST'});
        id = created.id;
        setActive(id);
      }
      const result = await api<{user: Msg; assistant: Msg}>(`/conversations/${id}/images`, {
        method: 'POST',
        body: JSON.stringify({prompt}),
      });
      setMsgs(m => m.flatMap(x => (x.id === 'pending-user' ? [result.user, result.assistant] : [x])));
      setImageMode(false);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      setDraft(prompt);
      setMsgs(m => m.filter(x => x.id !== 'pending-user'));
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  const send = async (value = draft) => {
    if (imageMode) { await draw(value); return; }
    if ((!value.trim() && !picture) || busy || loading || pictureBusy) return;
    const attached = picture;
    setBusy(true);
    setError('');
    setDraft('');
    setPicture(null);
    let id = active;
    const optimistic: Msg = {
      id: 'pending-user', role: 'user', content: value, createdAt: new Date().toISOString(),
      imageMime: attached?.mime ?? null, imageData: attached?.data ?? null,
    };
    setMsgs(m => [...m, optimistic]);
    try {
      if (!id) {
        const created = await api<Chat>('/conversations', {method: 'POST'});
        id = created.id;
        setActive(id);
      }
      const response = await fetch(`/api/conversations/${id}/messages`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(attached ? {content: value, image: {mime: attached.mime, data: attached.data}} : {content: value}),
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => null);
        throw new Error((body as {error?: string} | null)?.error || 'تعذّر إرسال الرسالة. حاول مرة أخرى.');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      let received = false;
      while (true) {
        const {value: chunk, done} = await reader.read();
        pending += decoder.decode(chunk, {stream: !done});
        const lines = pending.split('\n');
        pending = lines.pop() || '';
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.user) setMsgs(m => m.map(x => (x.id === 'pending-user' ? event.user : x)));
          if (event.delta) {
            if (!received) {
              received = true;
              setMsgs(m => [...m, {id: 'stream', role: 'assistant', content: event.delta}]);
            } else {
              setMsgs(m => m.map(x => (x.id === 'stream' ? {...x, content: x.content + event.delta} : x)));
            }
          }
          if (event.done) setMsgs(m => m.map(x => (x.id === 'stream' ? event.done : x)));
          if (event.error) throw new Error(event.error);
        }
        if (done) break;
      }
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      setDraft(value);
      setPicture(attached);
      setMsgs(m => m.filter(x => x.id !== 'pending-user' && x.id !== 'stream'));
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  const remove = async () => {
    if (!active || busy) return;
    setMenu(false);
    try {
      await api('/conversations/' + active, {method: 'DELETE'});
      fresh();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const signedIn = async (next: Profile, provider: Provider) => {
    setSession(current => ({googleClientId: current?.googleClientId ?? null, signedIn: true, owner: current?.owner ?? false, provider, profile: next}));
    fresh();
    try {
      // The session is re-read after signing in: a brand new first account is the owner, and the
      // entry point only appears once the server says so.
      await Promise.all([refresh(), loadSettings(), loadSession()]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const signedOut = () => {
    setSession(current => ({googleClientId: current?.googleClientId ?? null, signedIn: false, owner: false, provider: null, profile: null}));
    fresh();
    refresh().catch((e: Error) => setError(e.message));
    loadSettings().catch(() => undefined);
  };

  const shown = chats.filter(c => c.title.includes(query) && (filter === 'all' || formatDate(c.updatedAt, settings) === formatDate(new Date().toISOString(), settings)));
  const today = formatDate(new Date().toISOString(), settings);

  return (
    <div className={'app ' + (dark ? 'dark ' : '') + 'font-' + settings.fontSize}>
      <aside className="rail">
        <a className="brand-mark" href="/" aria-label="وَنس"><Logo small/></a>
        <button className="rail-active" onClick={() => setMobile(!mobile)} aria-label="المحادثات" title="المحادثات"><MessageCircle/></button>
        <button onClick={fresh} aria-label="محادثة جديدة" title="محادثة جديدة"><PenLine/></button>
        <div className="rail-bottom">
          <button onClick={goSettings} aria-label="الإعدادات" title="الإعدادات"><Settings2/></button>
          <button onClick={() => setInfo(true)} aria-label="عن وَنس" title="عن وَنس"><Info/></button>
          <span className={'profile ' + (profile?.picture ? 'photo' : '')}>
            {profile?.picture ? <img src={profile.picture} alt="" referrerPolicy="no-referrer"/> : (profile?.name?.trim()?.[0] || 'أ')}
          </span>
        </div>
      </aside>

      <aside className={'sidebar ' + (mobile ? 'show' : '')}>
        <header className="side-head">
          <div>
            <h1>وَنس<span>AI</span></h1>
            <p>{profile ? `أهلًا ${profile.name || ''}` : 'كل فكرة تستاهل محادثة.'}</p>
          </div>
          <button className="icon mobile-close" onClick={() => setMobile(false)} aria-label="إغلاق"><X/></button>
          <span className="side-decoration"><Sparkles size={20}/></span>
        </header>

        <button className="new-chat" onClick={fresh} disabled={busy}><Plus size={20}/>محادثة جديدة<kbd>＋</kbd></button>

        <div className="search">
          <Search size={18}/>
          <input placeholder="ابحث في محادثاتك" value={query} onChange={e => setQuery(e.target.value)} aria-label="ابحث في محادثاتك"/>
        </div>

        <div className="filters">
          <button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>الكل</button>
          <button className={filter === 'today' ? 'selected' : ''} onClick={() => setFilter('today')}>اليوم</button>
          <span>{chats.length} محادثة</span>
        </div>

        <div className="chat-list">
          {loading && !active ? (
            <div className="skeleton"><i/><i/><i/></div>
          ) : shown.length ? (
            shown.map(chat => (
              <button key={chat.id} className={'chat-item ' + (active === chat.id ? 'active' : '')} onClick={() => open(chat)} disabled={busy}>
                <span className="chat-icon"><MessageCircle size={20}/></span>
                <span className="chat-copy"><b>{chat.title}</b><small>اضغط لتكمل المحادثة</small></span>
                <span className="chat-date">{settings.showDate ? formatDate(chat.updatedAt, settings) : ''}</span>
              </button>
            ))
          ) : (
            <div className="side-empty">
              <span><MessageCircle size={26}/></span>
              <b>{query ? 'مفيش نتائج هنا' : 'حكايتك تبدأ من هنا'}</b>
              <p>{query ? 'جرّب كلمة بحث تانية' : 'ابدأ أول محادثة، وهتلاقيها هنا وقت ما تحب ترجع لها.'}</p>
            </div>
          )}
        </div>

        <div className="sidebar-tip">
          <span className="tip-icon"><Sparkles size={18}/></span>
          <div><b>مساحة صغيرة، احتمالات كبيرة</b><p>اسأل براحتك. مفيش سؤال صغير.</p></div>
        </div>

        <footer className="side-footer">
          <AccountBadge
            profile={profile}
            provider={session?.provider ?? null}
            clientId={session?.googleClientId ?? null}
            owner={session?.owner === true}
            onOpenOwner={goOwner}
            onSignedOut={signedOut}
          />
        </footer>
      </aside>

      {settingsPage ? (
        <SettingsPage
          value={settings}
          loading={settingsLoading}
          loadError={settingsError}
          retry={loadSettings}
          save={async value => {
            setSettings(await api<Settings>('/settings', {method: 'PUT', body: JSON.stringify(value)}));
          }}
          back={back}
        />
      ) : ownerPage ? (
        <OwnerPage settings={settings} back={back}/>
      ) : (
        <main>
          <header className="chat-header">
            <button className="icon mobile-toggle" onClick={() => setMobile(true)} aria-label="عرض المحادثات"><PanelRightClose/></button>
            <Logo small/>
            <div className="assistant-title">
              <b>وَنس <span>مساعدك الذكي</span></b>
              <small><i/> {busy ? (imageMode ? 'بيرسم الصورة…' : 'بيكتب لك…') : 'موجود، وقت ما تحتاجه'}</small>
            </div>
            <div className="header-actions">
              <span className="model"><Sparkles size={14}/>ذكاء يفهمك</span>
              <button className="icon" onClick={goSettings} aria-label="الإعدادات"><Settings2/></button>
              <button className="icon" onClick={() => setMenu(!menu)} aria-label="خيارات المحادثة"><MoreHorizontal/></button>
              {menu && (
                <div className="dropdown">
                  <button onClick={() => { setInfo(true); setMenu(false); }}><Info size={16}/>عن المساعد</button>
                  <button onClick={remove} disabled={!active || busy}><Trash2 size={16}/>حذف المحادثة</button>
                </div>
              )}
            </div>
          </header>

          <div className="conversation">
            {!msgs.length && !loading ? (
              <section className="welcome">
                <div className="welcome-emblem">
                  <span className="orbit one"/><span className="orbit two"/>
                  <Logo/>
                  <span className="tiny-star"><Sparkles size={17}/></span>
                </div>
                <div className="eyebrow"><span/> مساحة لأفكارك</div>
                <h2>{profile ? `أهلًا ${profile.name || 'بيك'}` : 'أهلًا بيك، أنا وَنس'}<span>.</span></h2>
                <p className="intro">فكرة في بالك؟ سؤال محيّرك؟ أو محتاج حد يفكر معاك؟<br/>أنا هنا نبدأها سوا، رسالة برسالة.</p>

                {!session?.signedIn && (
                  <SignInPanel clientId={session?.googleClientId ?? null} dark={dark} onSignedIn={signedIn}/>
                )}

                <div className="starters">
                  {starters.map(({icon: Icon, title, sub, prompt}, index) => (
                    <button key={title} onClick={() => send(prompt)} style={{animationDelay: `${index * 70}ms`}}>
                      <span className={'starter-icon color' + index}><Icon size={21}/></span>
                      <div><b>{title}</b><small>{sub}</small></div>
                      <ArrowUpLeft size={17}/>
                    </button>
                  ))}
                </div>
                <p className="try">أو اكتب أي حاجة في بالك تحت <ArrowLeft size={14}/></p>
              </section>
            ) : (
              <div className="messages">
                {loading ? (
                  <div className="skeleton"><i/><i/><i/></div>
                ) : (
                  <>
                    {settings.showDate && <span className="day-label">{msgs[0]?.createdAt ? formatDate(msgs[0].createdAt, settings) : today}</span>}
                    {msgs.map(message => (
                      <div key={message.id} className={'message ' + message.role}>
                        {message.role === 'assistant' && <Logo small/>}
                        <div className="bubble">
                          {message.imageMime && message.imageData && (
                            <img
                              className="bubble-picture"
                              src={`data:${message.imageMime};base64,${message.imageData}`}
                              alt={message.role === 'assistant' ? 'صورة مولّدة' : 'صورة مرفقة'}
                            />
                          )}
                          {message.imageMime && !message.imageData && (
                            <span className="bubble-picture-missing"><ImagePlus size={15}/>صورة قديمة مش محمّلة</span>
                          )}
                          {message.content && <div dir="auto">{message.content}</div>}
                          <div className="message-meta">
                            {settings.showTime && (message.createdAt ? formatDate(message.createdAt, settings, true) : 'الآن')}
                            {message.role === 'user' && <CheckCheck size={14}/>}
                          </div>
                        </div>
                      </div>
                    ))}
                    {busy && msgs.at(-1)?.role !== 'assistant' && (
                      <div className="message assistant">
                        <Logo small/>
                        <div className="bubble typing">
                          <i/><i/><i/>{imageMode && <span className="typing-label">بترسم الصورة…</span>}
                        </div>
                      </div>
                    )}
                    <div ref={bottom}/>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="composer-area">
            {error && (
              <div className="error" role="alert">
                <span>{error}</span>
                <button onClick={() => { setError(''); refresh().catch(e => setError((e as Error).message)); }}>إعادة المحاولة</button>
                <button onClick={() => setError('')} aria-label="إغلاق الخطأ"><X size={14}/></button>
              </div>
            )}
            {picture && (
              <div className="picture-preview">
                <img src={picture.preview} alt="معاينة الصورة المرفقة"/>
                <button type="button" className="picture-remove" onClick={() => setPicture(null)} aria-label="إزالة الصورة">
                  <X size={14}/>
                </button>
              </div>
            )}
            {imageMode && (
              <div className="imagine-bar">
                <Wand2 size={14}/>
                <span>وضع الصورة شغال: اكتب وصف الصورة وهتتولّد هنا</span>
                <button type="button" onClick={() => setImageMode(false)}>إلغاء</button>
              </div>
            )}
            <form className={'composer' + (imageMode ? ' image-mode' : '')} onSubmit={e => { e.preventDefault(); void send(); }}>
              <span className="composer-spark"><Sparkles size={21}/></span>
              <input
                ref={file}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={e => void attach(e.target.files?.[0])}
              />
              <button
                type="button"
                className="attach"
                onClick={() => file.current?.click()}
                disabled={busy || loading || pictureBusy || imageMode}
                aria-label="إرفاق صورة"
                title="إرفاق صورة"
              >
                {pictureBusy ? <span className="sending"/> : <ImagePlus size={20}/>}
              </button>
              <button
                type="button"
                className={'imagine' + (imageMode ? ' on' : '')}
                onClick={() => {
                  setImageMode(!imageMode);
                  if (!imageMode) setPicture(null);
                  input.current?.focus();
                }}
                disabled={busy || loading || pictureBusy}
                aria-pressed={imageMode}
                aria-label="توليد صورة من وصف"
                title="توليد صورة من وصف"
              >
                <Wand2 size={20}/>
              </button>
              <textarea
                ref={input}
                rows={1}
                placeholder={imageMode
                  ? 'اوصف الصورة اللي عايزها…'
                  : picture ? 'اكتب سؤالك عن الصورة… (اختياري)' : 'اكتب اللي في بالك…'}
                value={draft}
                maxLength={4000}
                aria-label="رسالتك"
                disabled={busy}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => {
                  if (settings.enterToSend && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <button type="submit" className="send" disabled={(!draft.trim() && !picture) || busy || loading || pictureBusy} aria-label={imageMode ? 'توليد الصورة' : 'إرسال الرسالة'}>
                {busy ? <span className="sending"/> : <ArrowLeft size={23}/>}
              </button>
            </form>
            <div className="composer-note">
              <span>
                <ShieldCheck size={13}/>
                {session?.signedIn ? 'محادثاتك محفوظة على حسابك، وعلى أي جهاز.' : 'محادثاتك محفوظة على المتصفح ده بس.'}
              </span>
              <span>وَنس ممكن يغلط. راجع المعلومات المهمة.</span>
              <span className="enter-hint">{settings.enterToSend ? 'Enter للإرسال' : 'Enter لسطر جديد'} <Corner/></span>
            </div>
          </div>
        </main>
      )}

      {info && (
        <div className="modal-backdrop" onClick={() => setInfo(false)}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="about-title" onClick={e => e.stopPropagation()}>
            <button className="icon" onClick={() => setInfo(false)} aria-label="إغلاق"><X/></button>
            <Logo/>
            <h2 id="about-title">أهلًا، أنا وَنس.</h2>
            <p>مساعد ذكاء اصطناعي للكتابة والتعلّم والبرمجة والتفكير معاك. اختار فكرة من البداية، أو اكتب سؤالك مباشرة.</p>
            <p>سجّل بحسابك (إيميل وكلمة مرور) ومحادثاتك تفضل معاك على أي جهاز. لو لسه مسجّلتش، محادثاتك محفوظة على المتصفح ده بس، ومسح ملفات تعريف الارتباط يفقدك الوصول إليها. المساعد لا يتصفح الإنترنت وقد يخطئ في بعض المعلومات.</p>
            {!session?.signedIn && session?.googleClientId && (
              <div className="modal-signin">
                <GoogleSignIn clientId={session.googleClientId} dark={dark} onSignedIn={async (next, provider) => { await signedIn(next, provider); setInfo(false); }}/>
              </div>
            )}
            <button className="new-chat" onClick={() => setInfo(false)}>يلا نبدأ<ArrowLeft size={18}/></button>
          </section>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App/>);
