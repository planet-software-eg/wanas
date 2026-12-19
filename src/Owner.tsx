import React, {useCallback, useEffect, useState} from 'react';
import {ArrowRight, ChevronLeft, ChevronRight, Crown, RefreshCw, ShieldAlert, Users} from 'lucide-react';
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
          ) : null}
        </div>
      </div>
    </main>
  );
}
