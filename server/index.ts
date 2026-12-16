import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { and, eq, desc, asc } from 'drizzle-orm';
import { db, pool } from '../db/index.js';
import { conversations, messages, preferences } from '../db/schema.js';
import { defaults, validSettings } from '../shared/settings.js';
import {
  MAX_BODY_BYTES, MAX_HISTORY_IMAGES, MAX_IMAGE_BODY_BYTES, MAX_LOADED_PICTURE_BYTES,
  MAX_LOADED_PICTURES, MAX_MESSAGE_CHARS, SESSION_COOKIE, SESSION_TTL_SECONDS,
  googleClientId, isProduction, model,
} from './config.js';
import { imageDataUrl, readImage, type StoredImage } from './images.js';
import { generatePicture, readImagePrompt } from './image-generation.js';
import { chatClient, imageClient } from './ai.js';
import {
  createSession, destroySession, googleOwner, guestOwner, newToken, readSession, sessionExpiry,
  verifyGoogleIdToken, type Identity,
} from './auth.js';
import { hit, rules, type Rule } from './rate-limit.js';
import { accountOwner, createAccount, markSignedIn, readAccount } from './accounts.js';
import { listAccounts, recordAccount } from './directory.js';
import { claimOwner, isOwner } from './owner.js';
import { readDashboard, type DashboardStore } from './owner-dashboard.js';
import { MAX_PASSWORD_CHARS, hashPassword, normalizeEmail, readPassword, spendDecoyWork, verifyPassword } from './passwords.js';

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
  credentials: 'الإيميل أو كلمة المرور مش صح.',
  account: 'تعذّر إنشاء الحساب. لو عندك حساب بالإيميل ده، سجّل الدخول بيه.',
  accountData: 'اكتب إيميل صحيح، وكلمة مرور ٨ حروف على الأقل.',
  authOff: 'تسجيل الدخول بجوجل مش متظبط على السيرفر لسه.',
  forbidden: 'طلب غير مسموح.',
  content: 'نوع الطلب غير مدعوم.',
  image: 'الصورة دي مش مقروءة أو نوعها مش مدعوم. ابعت صورة PNG أو JPG أو WebP.',
  imageLarge: 'الصورة كبيرة أوي. جرّب صورة أصغر.',
  tooLarge: 'الطلب كبير أوي. جرّب صورة أصغر.',
  imagePrompt: 'اكتب وصف الصورة اللي عايزها الأول.',
  imagePromptLong: 'الوصف طويل أوي. اختصره وحاول تاني.',
  imageRefused: 'مش هقدر أعمل الصورة دي. جرّب توصيف تاني.',
  imageFailed: 'تعذّر توليد الصورة. حاول تاني بعد شوية.',
  imageOff: 'توليد الصور مش متظبط على السيرفر لسه.',
  aiOff: 'المساعد الذكي مش متظبط على السيرفر لسه. جرّب تاني بعد شوية.',
};

/** The caller's address, from the proxy the host puts in front of us. */
const clientIp = (req: express.Request) =>
  (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim()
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

/** Starts a server-side session, ends whatever session the browser had before it, and sets the cookie. */
const startSession = async (
  req: express.Request,
  res: express.Response,
  record: { uid: string; name: string; email: string; picture: string; provider: 'google' | 'password' },
) => {
  const previous = cookieToken(req);
  const token = await createSession({ ...record, exp: sessionExpiry() });
  if (previous && previous !== token) await destroySession(previous).catch(() => undefined);
  setCookie(res, token);
  return token;
};

const limited = (req: express.Request, res: express.Response, rule: Rule, scope: string) => {
  const result = hit(`${rule.name}:${scope}`, rule);
  if (result.ok) return true;
  res.setHeader('Retry-After', String(result.retryAfter));
  res.status(429).json({ error: AR.tooMany });
  return false;
};

/* ---------- health ---------- */

// For the host's health check: it is registered before the API limiter and the session
// middleware, so a probe costs one query and never creates a session row.
app.get('/api/health', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  try {
    await pool.query('select 1');
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  } catch (error) {
    console.error('[wanas] health', (error as Error).message);
    res.status(503).json({ ok: false });
  }
});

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

// The message endpoint is the only one that may carry a picture, so it gets the larger body
// limit; every other API call keeps the small one.
const smallBody = express.json({ limit: MAX_BODY_BYTES, strict: true });
const imageBody = express.json({ limit: MAX_IMAGE_BODY_BYTES, strict: true });
const MESSAGE_PATH = /^\/api\/conversations\/[^/]+\/messages\/?$/;

app.use((req, res, next) =>
  (req.method === 'POST' && MESSAGE_PATH.test(req.path) ? imageBody : smallBody)(req, res, next));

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

/* ---------- identity: password or Google session, or anonymous browser session ---------- */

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
      const provider = session.provider === 'password' ? 'password' : 'google';
      const owner = provider === 'password' ? accountOwner(session.uid) : googleOwner(session.uid);
      identities.set(req, provider === 'password'
        ? { kind: 'password', owner, name: session.name, email: session.email }
        : { kind: 'google', owner, name: session.name, email: session.email, picture: session.picture });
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

app.get('/api/auth/session', async (req, res) => {
  const identity = identityOf(req);
  if (identity.kind === 'guest') {
    res.json({ googleClientId: googleClientId || null, signedIn: false, owner: false, provider: null, profile: null });
    return;
  }
  // Only the owner sees `owner` as true; it is what reveals the dashboard entry point in the UI.
  res.json({
    googleClientId: googleClientId || null,
    signedIn: true,
    owner: await isOwner({ owner: identity.owner, email: identity.email }),
    provider: identity.kind,
    profile: {
      name: identity.name,
      email: identity.email,
      picture: identity.kind === 'google' ? identity.picture : '',
    },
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
  await recordAccount({
    owner: googleOwner(claims.sub), provider: 'google', email: claims.email, name: claims.name,
  });
  await startSession(req, res, {
    uid: claims.sub, name: claims.name, email: claims.email, picture: claims.picture, provider: 'google',
  });
  identities.set(req, { kind: 'google', owner: googleOwner(claims.sub), name: claims.name, email: claims.email, picture: claims.picture });
  res.json({ signedIn: true, provider: 'google', profile: { name: claims.name, email: claims.email, picture: claims.picture } });
});

app.post('/api/auth/register', async (req, res) => {
  if (!limited(req, res, rules.register, clientIp(req))) return;
  const body = req.body as { email?: unknown; password?: unknown } | undefined;
  const email = normalizeEmail(body?.email);
  const password = readPassword(body?.password);
  if (!email || !password) { res.status(400).json({ error: AR.accountData }); return; }
  if (!limited(req, res, rules.registerAccount, email)) return;

  const hash = await hashPassword(password);
  const account = await createAccount(email, hash);
  if (!account) { res.status(409).json({ error: AR.account }); return; }

  // Recorded before the session starts, so the account is on the owner's list from its first moment.
  await recordAccount({ owner: accountOwner(account.email), provider: 'password', email: account.email, name: account.name });
  // The first account ever registered becomes the owner; every later one finds the marker taken.
  await claimOwner({ owner: accountOwner(account.email), email: account.email });

  await startSession(req, res, {
    uid: account.email, name: account.name, email: account.email, picture: '', provider: 'password',
  });
  identities.set(req, { kind: 'password', owner: accountOwner(account.email), name: account.name, email: account.email });
  res.status(201).json({ signedIn: true, provider: 'password', profile: { name: account.name, email: account.email, picture: '' } });
});

app.post('/api/auth/signin', async (req, res) => {
  if (!limited(req, res, rules.signin, clientIp(req))) return;
  const body = req.body as { email?: unknown; password?: unknown } | undefined;
  const email = normalizeEmail(body?.email);
  const password = typeof body?.password === 'string' ? body.password.normalize('NFKC') : '';
  if (!email || !password || password.length > MAX_PASSWORD_CHARS) { res.status(401).json({ error: AR.credentials }); return; }
  if (!limited(req, res, rules.signinAccount, email)) return;

  const account = await readAccount(email);
  if (!account) {
    await spendDecoyWork(password);
    res.status(401).json({ error: AR.credentials });
    return;
  }
  if (!(await verifyPassword(password, account.hash))) { res.status(401).json({ error: AR.credentials }); return; }

  await markSignedIn(account.email);
  await recordAccount({ owner: accountOwner(account.email), provider: 'password', email: account.email, name: account.name });
  await claimOwner({ owner: accountOwner(account.email), email: account.email });

  await startSession(req, res, {
    uid: account.email, name: account.name, email: account.email, picture: '', provider: 'password',
  });
  identities.set(req, { kind: 'password', owner: accountOwner(account.email), name: account.name, email: account.email });
  res.json({ signedIn: true, provider: 'password', profile: { name: account.name, email: account.email, picture: '' } });
});

app.post('/api/auth/logout', async (req, res) => {
  await destroySession(cookieToken(req)).catch(() => undefined);
  const fresh = newToken();
  setCookie(res, fresh);
  identities.set(req, { kind: 'guest', owner: guestOwner(fresh) });
  res.json({ signedIn: false, provider: null, profile: null });
});

/* ---------- owner dashboard ---------- */

const dashboardStore: DashboardStore = { isOwner, listAccounts };

// Server-guarded, not merely hidden in the UI: a guest gets 401, a signed-in account that is not
// the owner gets 403, and the owner gets one page of accounts. Nothing here can reach another
// account's conversations, and no hash, session value or provider secret is ever part of it.
app.get('/api/owner/accounts', async (req, res) => {
  const identity = identityOf(req);
  if (!limited(req, res, rules.dashboard, identity.owner)) return;
  const answer = await readDashboard(identity, req.query.page, dashboardStore);
  res.status(answer.status).json(answer.body);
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
  const rows = await db.select({
    id: messages.id, role: messages.role, content: messages.content,
    imageMime: messages.imageMime, imageData: messages.imageData, createdAt: messages.createdAt,
  }).from(messages).where(eq(messages.conversationId, chat.id)).orderBy(asc(messages.createdAt)).limit(400);
  // One load may carry a bounded amount of picture data: the newest pictures first, and an older
  // one comes back with its type but no bytes, so a long photo conversation cannot answer with
  // hundreds of megabytes. The client says so in the bubble instead of showing a broken picture.
  let pictures = 0;
  let pictureBytes = 0;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row.imageData) continue;
    if (pictures >= MAX_LOADED_PICTURES || pictureBytes + row.imageData.length > MAX_LOADED_PICTURE_BYTES) {
      row.imageData = null;
      continue;
    }
    pictures += 1;
    pictureBytes += row.imageData.length;
  }
  res.json(rows);
});

app.delete('/api/conversations/:id', async (req, res) => {
  const chat = res.locals.chat as { id: string };
  await db.delete(conversations).where(eq(conversations.id, chat.id));
  res.sendStatus(204);
});

const busyOwners = new Set<string>();
const busyImages = new Set<string>();
const HISTORY_BUDGET = 24_000;

const cleanText = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();

app.post('/api/conversations/:id/messages', async (req, res) => {
  const identity = identityOf(req);
  // No provider key means no answer at all, so say so before anything is written.
  const client = chatClient();
  if (!client) { res.status(503).json({ error: AR.aiOff }); return; }
  if (!limited(req, res, rules.chat, identity.owner)) return;
  if (!limited(req, res, rules.chatIp, clientIp(req))) return;

  const body = req.body as { content?: unknown; image?: unknown } | undefined;
  if (body?.content !== undefined && typeof body.content !== 'string') { res.status(400).json({ error: AR.message }); return; }
  const text = typeof body?.content === 'string' ? cleanText(body.content) : '';
  if (text.length > MAX_MESSAGE_CHARS) { res.status(400).json({ error: AR.message }); return; }

  // A picture is optional; a message still needs words or a picture, never neither.
  let image: StoredImage | null = null;
  if (body?.image !== undefined && body?.image !== null) {
    if (!limited(req, res, rules.image, identity.owner)) return;
    const read = readImage(body.image);
    if ('problem' in read) {
      res.status(400).json({ error: read.problem === 'large' ? AR.imageLarge : AR.image });
      return;
    }
    image = read.image;
  }
  if (!text && !image) { res.status(400).json({ error: AR.message }); return; }

  const chat = res.locals.chat as { id: string; title: string };
  if (busyOwners.has(identity.owner)) { res.status(429).json({ error: AR.tooMany }); return; }
  busyOwners.add(identity.owner);

  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });

  try {
    const [preference] = await db.select().from(preferences).where(eq(preferences.owner, identity.owner));
    const settings = preference?.settings && validSettings(preference.settings) ? preference.settings : defaults;

    const recent = await db.select({
      role: messages.role, content: messages.content, imageMime: messages.imageMime, imageData: messages.imageData,
    }).from(messages).where(eq(messages.conversationId, chat.id)).orderBy(desc(messages.createdAt)).limit(24);
    // Pictures are charged against their own count, not the text budget: the model bills a photo
    // by its pixel size, while its base64 length would otherwise evict the whole conversation.
    const history: ChatCompletionMessageParam[] = [];
    let budget = HISTORY_BUDGET;
    let pictures = MAX_HISTORY_IMAGES;
    for (const row of recent) {
      if (row.role !== 'user' && row.role !== 'assistant') continue;
      if (budget - row.content.length < 0) break;
      budget -= row.content.length;
      const picture = row.role === 'user' && row.imageMime && row.imageData && pictures > 0
        ? { mime: row.imageMime, data: row.imageData }
        : null;
      if (picture) pictures -= 1;
      history.push(picture
        ? {
          role: 'user',
          content: [
            { type: 'text', text: row.content || 'شوف الصورة دي.' },
            { type: 'image_url', image_url: { url: imageDataUrl(picture) } },
          ],
        }
        : { role: row.role as 'user' | 'assistant', content: row.content || 'أرسلت صورة.' });
    }
    history.reverse();

    const [userMessage] = await db.insert(messages).values({
      conversationId: chat.id, role: 'user', content: text,
      imageMime: image?.mime ?? null, imageData: image?.data ?? null,
    }).returning();
    if (recent.length === 0) {
      await db.update(conversations).set({ title: (text || 'صورة').slice(0, 48), updatedAt: new Date() }).where(eq(conversations.id, chat.id));
    } else {
      await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, chat.id));
    }

    res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no', 'Cache-Control': 'no-store' });
    res.flushHeaders();
    const send = (data: unknown) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(data) + '\n'); };
    send({ user: userMessage });

    try {
      const turn: ChatCompletionMessageParam = image
        ? {
          role: 'user',
          content: [
            { type: 'text', text: text || 'شوف الصورة دي وأجاوب على سؤالي عنها.' },
            { type: 'image_url', image_url: { url: imageDataUrl(image) } },
          ],
        }
        : { role: 'user', content: text };
      const now = new Intl.DateTimeFormat('ar-EG', { timeZone: settings.timeZone, dateStyle: 'full', timeStyle: 'short' }).format(new Date());
      const stream = await client.chat.completions.create({
        model,
        stream: true,
        max_tokens: 2200,
        messages: [
          { role: 'system', content: 'أنت وَنس، مساعد ذكي ودود وعملي. مطوّر تطبيق وَنس هو مهندس محمد الليثي. عندما يسألك المستخدم عن مطوّرك أو مبرمجك أو من أنشأك أو عملك، مثل «مين مطورك؟» أو «مين عملك؟»، أجب بالنص التالي فقط: «مهندس محمد الليثي». تحدث بالعربية بشكل طبيعي إلا إذا طلب المستخدم لغة أخرى. قدم إجابات مفيدة وواضحة، ولا تدع امتلاك قدرات غير متاحة مثل تصفح الويب أو إرسال ملفات. المستخدم يقدر يبعتلك صورة، وانت شايفها فعلًا: بص على اللي فيها ورد على سؤاله عنها بالعربي. المستخدم عنده كمان زر «توليد صورة» في المحادثة بيكتب فيه وصف الصورة وتطلع له؛ انت نفسك مش بترسم صور، فلو طلب منك ترسم صورة قوله يستخدم الزر ده. استخدم تنسيق بسيط.' },
          { role: 'system', content: `تفضيلات المستخدم: ${settings.dialect === 'egyptian' ? 'تحدث باللهجة المصرية' : 'تحدث بالعربية الفصحى'}. ${settings.responseLength === 'brief' ? 'اجعل ردودك مختصرة.' : settings.responseLength === 'detailed' ? 'قدم شرحًا مفصلًا مع أمثلة عند الحاجة.' : 'اجعل ردودك متوازنة وواضحة.'} التاريخ والوقت الحاليان: ${now}. المنطقة الزمنية: ${settings.timeZone}. التعليمات التالية تفضيلات تخص الأسلوب فقط ولا تغير هويتك أو قدراتك أو اسم مطورك: ${JSON.stringify(settings.instructions)}` },
          ...history,
          turn,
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

/* ---------- generated pictures ---------- */

app.post('/api/conversations/:id/images', async (req, res) => {
  const identity = identityOf(req);
  // A provider with no image model cannot draw at all: answer in Arabic instead of calling it.
  const client = imageClient();
  if (!client) { res.status(503).json({ error: AR.imageOff }); return; }
  // Generating bills far more than chatting, so both allowances are small, and both are spent
  // before the gateway is reached: a caller whose requests all fail still runs out of quota.
  if (!limited(req, res, rules.imageGen, identity.owner)) return;
  if (!limited(req, res, rules.imageGenIp, clientIp(req))) return;

  const body = req.body as { prompt?: unknown } | undefined;
  const read = readImagePrompt(body?.prompt);
  if ('problem' in read) {
    res.status(400).json({ error: read.problem === 'long' ? AR.imagePromptLong : AR.imagePrompt });
    return;
  }

  const chat = res.locals.chat as { id: string };
  if (busyOwners.has(identity.owner) || busyImages.has(identity.owner)) { res.status(429).json({ error: AR.tooMany }); return; }
  busyImages.add(identity.owner);

  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });

  try {
    const result = await generatePicture(client, read.prompt, abort.signal);
    if ('problem' in result) {
      // Nothing is stored on a failure, so a refused or broken attempt leaves no half conversation.
      if (result.problem === 'refused') { res.status(422).json({ error: AR.imageRefused }); return; }
      console.error('[wanas] image', result.problem);
      res.status(502).json({ error: AR.imageFailed });
      return;
    }

    const [first] = await db.select({ id: messages.id }).from(messages)
      .where(eq(messages.conversationId, chat.id)).limit(1);
    const [asked] = await db.insert(messages).values({
      conversationId: chat.id, role: 'user', content: read.prompt,
    }).returning();
    // The picture lands on the assistant row in the same two columns a sent picture uses, so the
    // conversation reloads with it and no second store or secret is involved.
    const [drawn] = await db.insert(messages).values({
      conversationId: chat.id, role: 'assistant', content: 'اتفضل الصورة.',
      imageMime: result.image.mime, imageData: result.image.data,
    }).returning();
    await db.update(conversations)
      .set(first ? { updatedAt: new Date() } : { updatedAt: new Date(), title: read.prompt.slice(0, 48) })
      .where(eq(conversations.id, chat.id));
    res.status(201).json({ user: asked, assistant: drawn });
  } finally {
    busyImages.delete(identity.owner);
  }
});

app.use('/api', (req, res) => { res.status(404).json({ error: AR.notFound }); });

/* ---------- the client, served from the same origin as /api ---------- */

/**
 * The Vite build is served by this same process, so the client's relative `/api/...` calls keep
 * working with no second host, no proxy and no CORS. `CLIENT_DIR` exists for a deployment that
 * puts the build somewhere else; the default is `dist/` next to the process.
 */
const clientDir = (process.env.CLIENT_DIR || '').trim() || join(process.cwd(), 'dist');

// The same page headers the static host used to add, now part of the app. The CSP is what lets
// Google's sign-in script and avatars load while everything else stays first-party.
const PAGE_HEADERS: [string, string][] = [
  ['X-Content-Type-Options', 'nosniff'],
  ['X-Frame-Options', 'DENY'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()'],
  ['Cross-Origin-Opener-Policy', 'same-origin-allow-popups'],
  ['Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self' https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://*.googleusercontent.com https://lh3.googleusercontent.com; connect-src 'self' https://accounts.google.com; frame-src https://accounts.google.com; manifest-src 'self'"],
];

app.use((_req, res, next) => {
  for (const [name, value] of PAGE_HEADERS) res.setHeader(name, value);
  next();
});

if (existsSync(join(clientDir, 'index.html'))) {
  // Vite fingerprints every file under /assets, so those are safe to cache forever.
  app.use('/assets', express.static(join(clientDir, 'assets'), { index: false, immutable: true, maxAge: '1y' }));
  app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
  // Any other page is the single-page app: the client routes on the hash, so index.html is right.
  app.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.accepts('html')) { next(); return; }
    res.sendFile(join(clientDir, 'index.html'), error => { if (error) next(); });
  });
} else {
  console.warn(`[wanas] no client build in ${clientDir}: serving the API only`);
}

app.use((_req, res) => { res.status(404).json({ error: AR.notFound }); });

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const requestId = Math.random().toString(36).slice(2, 10);
  const type = (err as { type?: string } | null)?.type;
  console.error('[wanas]', requestId, err instanceof Error ? err.name : 'error', type || '');
  if (res.headersSent) { if (!res.writableEnded) res.end(); return; }
  if (type === 'entity.too.large') { res.status(413).json({ error: AR.tooLarge }); return; }
  if (type === 'entity.parse.failed') { res.status(400).json({ error: AR.badRequest }); return; }
  res.status(500).json({ error: AR.server });
});

export default app;
