import React, {useCallback, useEffect, useState} from 'react';
import {ArrowRight, ChevronLeft, ChevronRight, Crown, Eye, MessageSquare, RefreshCw, ShieldAlert, Users} from 'lucide-react';
import {apiFetch} from './api';
import {formatDate, type Settings} from '../shared/settings';

type Account = {
  email: string;
  name: string;
  provider: 'google' | 'password';
  createdAt: number;
  lastSignInAt: number;
  conversations: number;
  isOwner: boolean;
};

type Summary = {accounts: number; newThisWeek: number; activeThisWeek: number; conversations: number};

/** A conversation title, as the owner list shows it. No messages here, only the label. */
type ChatRow = {id: string; title: string; updatedAt: string};

/** A message as the read-only peek shows it: the words, and the picture when there is one. */
type PeekMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
  imageMime?: string | null;
  imageData?: string | null;
};

type Page = {
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  summary: Summary;
  accounts: Account[];
};

const FAILED = 'تعذّر تحميل الحسابات. حاول تاني.';
const DENIED = 'الصفحة دي للمالك بس.';
const SIGNED_OUT = 'سجّل الدخول بحسابك عشان تشوف الحسابات.';
const CHATS_FAILED = 'تعذّر تحميل محادثات الحساب. حاول تاني.';
const CHAT_FAILED = 'تعذّر تحميل المحادثة. حاول تاني.';

/** Arabic-Indic digits when the reader asked for them, plain ones otherwise. */
const count = (value: number, settings: Settings) =>
  new Intl.NumberFormat('ar-EG', {numberingSystem: settings.numbers}).format(value);

const moment = (value: number, settings: Settings) => formatDate(new Date(value).toISOString(), settings);

export default function OwnerPage({settings, back}: {settings: Settings; back: () => void}) {
  const [data, setData] = useState<Page | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState('');
  // The account being peeked at, its conversation titles, and the one conversation open.
  const [peek, setPeek] = useState<{email: string; name: string} | null>(null);
  const [chats, setChats] = useState<ChatRow[] | null>(null);
  const [chatsError, setChatsError] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [open, setOpen] = useState<ChatRow | null>(null);
  const [msgs, setMsgs] = useState<PeekMessage[] | null>(null);
  const [msgsError, setMsgsError] = useState('');

  const load = useCallback(async (next: number) => {
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch('/owner/accounts?page=' + next, {headers: {Accept: 'application/json'}});
      const body = await response.json().catch(() => null) as Page & {error?: string} | null;
      if (response.status === 401) { setBlocked(SIGNED_OUT); setData(null); return; }
      if (response.status === 403) { setBlocked(DENIED); setData(null); return; }
      if (!response.ok || !body) throw new Error(body?.error || FAILED);
      setBlocked('');
      setData(body);
      setPage(body.page);
    } catch (e) {
      setError((e as Error).message || FAILED);
    } finally {
      setLoading(false);
    }
  }, []);

  const openAccount = useCallback(async (account: Account) => {
    setPeek({email: account.email, name: account.name});
    setChats(null);
    setChatsError('');
    setOpen(null);
    setMsgs(null);
    setChatLoading(true);
    try {
      const response = await apiFetch('/owner/accounts/' + encodeURIComponent(account.email) + '/chats', {headers: {Accept: 'application/json'}});
      const body = await response.json().catch(() => null) as {conversations?: ChatRow[]; error?: string} | null;
      if (response.status === 401) { setBlocked(SIGNED_OUT); return; }
      if (response.status === 403) { setBlocked(DENIED); return; }
      if (!response.ok || !body) throw new Error(body?.error || CHATS_FAILED);
      setChats(body.conversations || []);
    } catch (e) {
      setChatsError((e as Error).message || CHATS_FAILED);
    } finally {
      setChatLoading(false);
    }
  }, []);

  const openChat = useCallback(async (chat: ChatRow) => {
    setOpen(chat);
    setMsgs(null);
    setMsgsError('');
    try {
      const response = await apiFetch('/owner/chats/' + encodeURIComponent(chat.id), {headers: {Accept: 'application/json'}});
      const body = await response.json().catch(() => null) as {messages?: PeekMessage[]; error?: string} | null;
      if (response.status === 401) { setBlocked(SIGNED_OUT); return; }
      if (response.status === 403) { setBlocked(DENIED); return; }
      if (!response.ok || !body) throw new Error(body?.error || CHAT_FAILED);
      setMsgs(body.messages || []);
    } catch (e) {
      setMsgsError((e as Error).message || CHAT_FAILED);
    }
  }, []);

  useEffect(() => { void load(page); }, [load, page]);

  return (
    <main className="settings-page owner-page">
      <header className="chat-header">
        <button className="icon" onClick={back} aria-label="الرجوع للمحادثة"><ArrowRight/></button>
        <Users/>
        <div className="assistant-title"><b>الحسابات</b><small>اللي سجّلوا في وَنس</small></div>
        <div className="header-actions">
          <button className="icon" onClick={() => void load(page)} disabled={loading} aria-label="تحديث القائمة" title="تحديث"><RefreshCw size={17}/></button>
        </div>
      </header>

      <div className="settings-scroll">
        <div className="owner-body">
          <div className="settings-intro">
            <span className="eyebrow">لوحة المالك</span>
            <h1>مين سجّل في وَنس<span>.</span></h1>
            <p>كل حساب اتعمل على الموقع، إمتى انضم، وآخر مرة دخل. الصفحة دي بتظهرلك انت بس.</p>
          </div>

          {blocked ? (
            <div className="owner-blocked" role="alert">
              <ShieldAlert size={20}/>
              <div><b>{blocked}</b><p>لو ده مش متوقع، خرج ودخل تاني بحسابك.</p></div>
            </div>
          ) : error ? (
            <div className="error" role="alert">
              <span>{error}</span>
              <button onClick={() => void load(page)}>إعادة المحاولة</button>
            </div>
          ) : loading && !data ? (
            <div className="skeleton" aria-label="تحميل الحسابات"><i/><i/><i/></div>
          ) : data ? (
            peek ? (
              <div className="owner-peek-panel">
                <div className="owner-peek-head">
                  <button
                    className="icon"
                    onClick={() => { setPeek(null); setChats(null); setOpen(null); setMsgs(null); setChatsError(''); }}
                    aria-label="رجوع للحسابات"
                    title="رجوع"
                  >
                    <ArrowRight size={16}/>
                  </button>
                  <div className="owner-peek-who">
                    <b>{peek.name || peek.email}</b>
                    <small dir="ltr">{peek.email}</small>
                  </div>
                  <span className="owner-peek-note">قراءة فقط</span>
                </div>

                {chatsError ? (
                  <div className="error" role="alert">
                    <span>{chatsError}</span>
                    <button onClick={() => void openAccount({email: peek.email, name: peek.name} as Account)}>إعادة المحاولة</button>
                  </div>
                ) : chatLoading ? (
                  <div className="skeleton" aria-label="تحميل المحادثات"><i/><i/><i/></div>
                ) : chats && chats.length ? (
                  <ul className="owner-chats-list">
                    {chats.map(chat => (
                      <li key={chat.id}>
                        <button
                          className={'owner-chat-row' + (open?.id === chat.id ? ' active' : '')}
                          onClick={() => void openChat(chat)}
                        >
                          <MessageSquare size={14}/>
                          <span>{chat.title || 'محادثة بدون عنوان'}</span>
                          <small>{moment(new Date(chat.updatedAt).getTime(), settings)}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="owner-empty">
                    <span><MessageSquare size={26}/></span>
                    <b>مفيش محادثات للحساب ده</b>
                    <p>الحساب موجود، بس لسه محدش كلّمه.</p>
                  </div>
                )}

                {open && (
                  <div className="owner-peek-messages">
                    <div className="owner-peek-title">{open.title || 'محادثة'}</div>
                    {msgsError ? (
                      <div className="error" role="alert"><span>{msgsError}</span></div>
                    ) : msgs === null ? (
                      <div className="skeleton" aria-label="تحميل المحادثة"><i/><i/><i/></div>
                    ) : msgs.length ? (
                      msgs.map(message => (
                        <div key={message.id} className={'peek-msg ' + message.role}>
                          <small>
                            {message.role === 'assistant' ? 'وَنس' : 'المستخدم'}
                            {message.createdAt ? ' · ' + moment(new Date(message.createdAt).getTime(), settings) : ''}
                          </small>
                          {message.imageMime && message.imageData && (
                            <img src={'data:' + message.imageMime + ';base64,' + message.imageData} alt="صورة في المحادثة"/>
                          )}
                          {message.content && <p dir="auto">{message.content}</p>}
                        </div>
                      ))
                    ) : (
                      <div className="owner-empty"><b>المحادثة فاضية</b></div>
                    )}
                  </div>
                )}
              </div>
            ) : (
            <>
              <div className="owner-summary">
                <span><b>{count(data.summary.accounts, settings)}</b>حساب</span>
                <span><b>{count(data.summary.newThisWeek, settings)}</b>جداد آخر ٧ أيام</span>
                <span><b>{count(data.summary.activeThisWeek, settings)}</b>دخلوا آخر ٧ أيام</span>
                <span><b>{count(data.summary.conversations, settings)}</b>محادثة</span>
              </div>

              {data.accounts.length ? (
                <ul className="owner-list">
                  {data.accounts.map(account => (
                    <li key={account.provider + '|' + account.email + '|' + account.createdAt} className="owner-row">
                      <div className="owner-who">
                        <b>{account.name || account.email}</b>
                        <small dir="ltr">{account.email}</small>
                        <span className="owner-tags">
                          <span className="owner-provider">{account.provider === 'google' ? 'جوجل' : 'إيميل وكلمة مرور'}</span>
                          {account.isOwner && <span className="owner-badge"><Crown size={11}/>المالك</span>}
                        </span>
                      </div>
                      <div className="owner-cell">
                        <span>انضم</span>
                        <b>{moment(account.createdAt, settings)}</b>
                        <small>{formatDate(new Date(account.createdAt).toISOString(), settings, true)}</small>
                      </div>
                      <div className="owner-cell">
                        <span>آخر دخول</span>
                        <b>{moment(account.lastSignInAt, settings)}</b>
                        <small>{formatDate(new Date(account.lastSignInAt).toISOString(), settings, true)}</small>
                      </div>
                      <div className="owner-cell owner-chats">
                        <span>محادثات</span>
                        <b>{count(account.conversations, settings)}</b>
                      </div>
                      <button className="owner-peek" onClick={() => void openAccount(account)} title="افتح محادثات الحساب">
                        <Eye size={14}/><span>افتح</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="owner-empty">
                  <span><Users size={26}/></span>
                  <b>لسه مفيش حسابات مسجّلة</b>
                  <p>أول ما حد يعمل حساب، هتلاقي إيميله ووقت انضمامه هنا.</p>
                </div>
              )}

              {data.pages > 1 && (
                <nav className="owner-pager" aria-label="صفحات الحسابات">
                  <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1 || loading}>
                    <ChevronRight size={16}/>السابق
                  </button>
                  <span>صفحة {count(page, settings)} من {count(data.pages, settings)}</span>
                  <button onClick={() => setPage(p => Math.min(data.pages, p + 1))} disabled={page >= data.pages || loading}>
                    التالي<ChevronLeft size={16}/>
                  </button>
                </nav>
              )}
            </>
            )
          ) : null}
        </div>
      </div>
    </main>
  );
}
