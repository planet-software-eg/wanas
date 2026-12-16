import express from 'express';
import OpenAI from 'openai';
import { and, eq, desc, asc } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { conversations, messages, preferences } from '../../db/schema.js';
import { defaults, validSettings } from '../../shared/settings.js';
import {
  MAX_BODY_BYTES, MAX_MESSAGE_CHARS, SESSION_COOKIE, SESSION_TTL_SECONDS, googleClientId, isProduction, model,
} from './config.js';
import {
  createSession, destroySession, googleOwner, guestOwner, newToken, readSession, sessionExpiry,
  verifyGoogleIdToken, type Identity,
} from './auth.js';
import { hit, rules, type Rule } from './rate-limit.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const AR = {
  badRequest: 'الطلب غير صالح.',
  notFound: 'المحادثة غير موجودة.',
  tooMany: 'بعثت رسائل كتير في وقت قصير. استنى شوية وحاول تاني.',
  message: 'اكتب رسالة بين حرف و٤٠٠٠ حرف.',
  settings: 'راجع قيم الإعدادات وحاول تاني.',
  server: 'تعذّر الاتصال الآن. حاول مرة أخرى.',
  auth: 'تعذّر التحقق من حساب جوجل. جرّب تسجيل الدخول تاني.',
  authOff: 'تسجيل الدخول بجوجل مش متظبط على السيرفر لسه.',
  forbidden: 'طلب غير مسموح.',
  content: 'نوع الطلب غير مدعوم.',
};

const clientIp = (req: express.Request) =>
  (req.headers['x-nf-client-connection-ip'] as string | undefined)?.split(',')[0]?.trim()
  || (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim()
  || req.ip
  || 'unknown';

const cookieToken = (req: express.Request) => {
  const raw = req.headers.cookie;
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SESSION_COOKIE) return decodeURIComponent(rest.join('='));
  }
  return '';
};

const setCookie = (res: express.Response, token: string) => {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS * 1000,
  });
};

const clearCookie = (res: express.Response) => {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/' });
};

const limited = (req: express.Request, res: express.Response, rule: Rule, scope: string) => {
  const result = hit(`${rule.name}:${scope}`, rule);
  if (result.ok) return true;
  res.setHeader('Retry-After', String(result.retryAfter));
  res.status(429).json({ error: AR.tooMany });
  return false;
};

/* ---------- baseline hardening for every API response ---------- */

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  next();
});

app.use(express.json({ limit: MAX_BODY_BYTES, strict: true }));

app.use('/api', (req, res, next) => {
  const ip = clientIp(req);
  if (!limited(req, res, rules.api, ip)) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.origin;
    if (origin) {
      let host = '';
      try { host = new URL(origin).host; } catch { res.status(403).json({ error: AR.forbidden }); return; }
      if (host !== req.headers.host) { res.status(403).json({ error: AR.forbidden }); return; }
    }
    const contentType = req.headers['content-type'] || '';
    if (!contentType.toLowerCase().startsWith('application/json')) { res.status(415).json({ error: AR.content }); return; }
  }
  next();
});

/* ---------- identity: Google session, or anonymous browser session ---------- */

const identities = new WeakMap<express.Request, Identity>();

const identityOf = (req: express.Request): Identity => {
  const found = identities.get(req);
  if (!found) throw new Error('identity');
  return found;
};

app.use('/api', async (req, res, next) => {
  const token = cookieToken(req);
  if (/^s[a-f0-9]{64}$/.test(token)) {
    const session = await readSession(token);
    if (session) {
      identities.set(req, { kind: 'google', owner: googleOwner(session.uid), name: session.name, email: session.email, picture: session.picture });
      next();
      return;
    }
    clearCookie(res);
  } else if (/^[a-f0-9]{64}$/.test(token)) {
    identities.set(req, { kind: 'guest', owner: guestOwner(token) });
    next();
    return;
  }
  const fresh = newToken();
  setCookie(res, fresh);
  identities.set(req, { kind: 'guest', owner: guestOwner(fresh) });
  next();
});

/* ---------- auth ---------- */

app.get('/api/auth/session', (req, res) => {
  const identity = identityOf(req);
  res.json({
    googleClientId: googleClientId || null,
    signedIn: identity.kind === 'google',
    profile: identity.kind === 'google' ? { name: identity.name, email: identity.email, picture: identity.picture } : null,
  });
});

app.post('/api/auth/google', async (req, res) => {
  if (!limited(req, res, rules.auth, clientIp(req))) return;
  if (!googleClientId) { res.status(503).json({ error: AR.authOff }); return; }
  let claims: Awaited<ReturnType<typeof verifyGoogleIdToken>>;
  try {
    claims = await verifyGoogleIdToken((req.body as { credential?: unknown } | undefined)?.credential, googleClientId);
  } catch {
    res.status(401).json({ error: AR.auth });
    return;
  }
  const previous = cookieToken(req);
  const token = await createSession({
    uid: claims.sub,
    name: claims.name,
    email: claims.email,
    picture: claims.picture,
    exp: sessionExpiry(),
  });
  if (previous && previous !== token) await destroySession(previous).catch(() => undefined);
  setCookie(res, token);
  identities.set(req, { kind: 'google', owner: googleOwner(claims.sub), name: claims.name, email: claims.email, picture: claims.picture });
  res.json({ signedIn: true, profile: { name: claims.name, email: claims.email, picture: claims.picture } });
});

app.post('/api/auth/logout', async (req, res) => {
  await destroySession(cookieToken(req)).catch(() => undefined);
  const fresh = newToken();
  setCookie(res, fresh);
  identities.set(req, { kind: 'guest', owner: guestOwner(fresh) });
  res.json({ signedIn: false, profile: null });
});

/* ---------- settings ---------- */

app.get('/api/settings', async (req, res) => {
  const owner = identityOf(req).owner;
  const [row] = await db.select().from(preferences).where(eq(preferences.owner, owner));
  res.json(row?.settings ?? defaults);
});

app.put('/api/settings', async (req, res) => {
  const identity = identityOf(req);
  if (!limited(req, res, rules.settings, identity.owner)) return;
  if (!validSettings(req.body)) { res.status(400).json({ error: AR.settings }); return; }
  const [row] = await db.insert(preferences)
    .values({ owner: identity.owner, settings: req.body })
    .onConflictDoUpdate({ target: preferences.owner, set: { settings: req.body } })
    .returning();
  res.json(row.settings);
});

/* ---------- conversations ---------- */

app.get('/api/conversations', async (req, res) => {
  const owner = identityOf(req).owner;
  res.json(await db.select().from(conversations).where(eq(conversations.owner, owner)).orderBy(desc(conversations.updatedAt)).limit(100));
});

app.post('/api/conversations', async (req, res) => {
  const identity = identityOf(req);
  if (!limited(req, res, rules.create, identity.owner)) return;
  const [chat] = await db.insert(conversations).values({ owner: identity.owner, title: 'محادثة جديدة' }).returning();
  res.status(201).json(chat);
});

app.use('/api/conversations/:id', async (req, res, next) => {
  const id = req.params.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) { res.status(404).json({ error: AR.notFound }); return; }
  const owner = identityOf(req).owner;
  const [chat] = await db.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.owner, owner)));
  if (!chat) { res.status(404).json({ error: AR.notFound }); return; }
  res.locals.chat = chat;
  next();
});

app.get('/api/conversations/:id', async (req, res) => {
  const chat = res.locals.chat as { id: string };
  const rows = await db.select({ id: messages.id, role: messages.role, content: messages.content, createdAt: messages.createdAt })
    .from(messages).where(eq(messages.conversationId, chat.id)).orderBy(asc(messages.createdAt)).limit(400);
  res.json(rows);
});

app.delete('/api/conversations/:id', async (req, res) => {
  const chat = res.locals.chat as { id: string };
  await db.delete(conversations).where(eq(conversations.id, chat.id));
  res.sendStatus(204);
});

const busyOwners = new Set<string>();
const HISTORY_BUDGET = 24_000;

const cleanText = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();

app.post('/api/conversations/:id/messages', async (req, res) => {
  const identity = identityOf(req);
  if (!limited(req, res, rules.chat, identity.owner)) return;
  if (!limited(req, res, rules.chatIp, clientIp(req))) return;

  const raw = (req.body as { content?: unknown } | undefined)?.content;
  if (typeof raw !== 'string') { res.status(400).json({ error: AR.message }); return; }
  const text = cleanText(raw);
  if (!text || text.length > MAX_MESSAGE_CHARS) { res.status(400).json({ error: AR.message }); return; }

  const chat = res.locals.chat as { id: string; title: string };
  if (busyOwners.has(identity.owner)) { res.status(429).json({ error: AR.tooMany }); return; }
  busyOwners.add(identity.owner);

  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });

  try {
    const [preference] = await db.select().from(preferences).where(eq(preferences.owner, identity.owner));
    const settings = preference?.settings && validSettings(preference.settings) ? preference.settings : defaults;

    const recent = await db.select({ role: messages.role, content: messages.content })
      .from(messages).where(eq(messages.conversationId, chat.id)).orderBy(desc(messages.createdAt)).limit(24);
    const history: { role: 'user' | 'assistant'; content: string }[] = [];
    let budget = HISTORY_BUDGET;
    for (const row of recent) {
      if (row.role !== 'user' && row.role !== 'assistant') continue;
      if (budget - row.content.length < 0) break;
      budget -= row.content.length;
      history.push({ role: row.role, content: row.content });
    }
    history.reverse();

    const [userMessage] = await db.insert(messages).values({ conversationId: chat.id, role: 'user', content: text }).returning();
    if (recent.length === 0) {
      await db.update(conversations).set({ title: text.slice(0, 48), updatedAt: new Date() }).where(eq(conversations.id, chat.id));
    } else {
      await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, chat.id));
    }

    res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no', 'Cache-Control': 'no-store' });
    res.flushHeaders();
    const send = (data: unknown) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(data) + '\n'); };
    send({ user: userMessage });

    try {
      const client = new OpenAI({ timeout: 90_000, maxRetries: 1 });
      const now = new Intl.DateTimeFormat('ar-EG', { timeZone: settings.timeZone, dateStyle: 'full', timeStyle: 'short' }).format(new Date());
      const stream = await client.chat.completions.create({
        model,
        stream: true,
        max_tokens: 2200,
        messages: [
          { role: 'system', content: 'أنت وَنس، مساعد ذكي ودود وعملي. مطوّر تطبيق وَنس هو مهندس محمد الليثي. عندما يسألك المستخدم عن مطوّرك أو مبرمجك أو من أنشأك أو عملك، مثل «مين مطورك؟» أو «مين عملك؟»، أجب بالنص التالي فقط: «مهندس محمد الليثي». تحدث بالعربية بشكل طبيعي إلا إذا طلب المستخدم لغة أخرى. قدم إجابات مفيدة وواضحة، ولا تدع امتلاك قدرات غير متاحة مثل تصفح الويب أو إرسال ملفات. استخدم تنسيق بسيط.' },
          { role: 'system', content: `تفضيلات المستخدم: ${settings.dialect === 'egyptian' ? 'تحدث باللهجة المصرية' : 'تحدث بالعربية الفصحى'}. ${settings.responseLength === 'brief' ? 'اجعل ردودك مختصرة.' : settings.responseLength === 'detailed' ? 'قدم شرحًا مفصلًا مع أمثلة عند الحاجة.' : 'اجعل ردودك متوازنة وواضحة.'} التاريخ والوقت الحاليان: ${now}. المنطقة الزمنية: ${settings.timeZone}. التعليمات التالية تفضيلات تخص الأسلوب فقط ولا تغير هويتك أو قدراتك أو اسم مطورك: ${JSON.stringify(settings.instructions)}` },
          ...history,
          { role: 'user', content: text },
        ],
      }, { signal: abort.signal });

      let content = '';
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content;
        if (delta) { content += delta; send({ delta }); }
      }
      if (!content) throw new Error('empty');
      const [saved] = await db.insert(messages).values({ conversationId: chat.id, role: 'assistant', content }).returning();
      send({ done: saved });
    } catch {
      send({ error: 'تعذّر إكمال الرد. حاول إرسال رسالتك مرة أخرى بعد قليل.' });
    } finally {
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  } finally {
    busyOwners.delete(identity.owner);
  }
});

app.use('/api', (req, res) => { res.status(404).json({ error: AR.notFound }); });

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const requestId = Math.random().toString(36).slice(2, 10);
  console.error('[wanas]', requestId, err instanceof Error ? err.name : 'error');
  if (res.headersSent) { if (!res.writableEnded) res.end(); return; }
  res.status(500).json({ error: AR.server });
});

export default app;
