# نشر وَنس على Render + قاعدة بيانات مجانية

وَنس بقى تطبيق Node عادي: سيرفر Express طويل العمر، والواجهة (Vite) بتتقدم من نفس السيرفر، وقاعدة بيانات Postgres من أي مكان. مفيش أي حاجة مربوطة بـ Netlify في الكود ولا في التشغيل.

## اللي هتحتاجه

1. حساب على [Render](https://render.com) (الخطة المجانية كفاية).
2. قاعدة بيانات Postgres مجانية: [Supabase](https://supabase.com) أو [Neon](https://neon.tech).
3. مفتاح [Groq](https://console.groq.com/keys) للشات.
4. (اختياري) `GOOGLE_CLIENT_ID` لو عايز زرار «متابعة بجوجل».
5. (اختياري) مفتاح OpenAI لو عايز زر توليد الصور يشتغل.

---

## 1. قاعدة البيانات

على Supabase:

1. اعمل مشروع جديد، واختار أقرب ريجن (Frankfurt مثلًا).
2. من **Project Settings → Database** انسخ **Connection string** (URI).
3. استبدل `[YOUR-PASSWORD]` بكلمة سر الداتابيز اللي كتبتها وقت الإنشاء.
4. استخدم بورت `5432` (Session mode). لو اخترت Connection pooling بورت `6543`، ده للـ serverless ومش محتاجينه هنا.

الجداول مش محتاجة تعملها بإيدك: التطبيق بيشغّل الميجريشنز لوحده أول ما يقوم، على قاعدة فاضية خالص.

على Neon: نفس الفكرة، انسخ الـ connection string من الـ dashboard. لو الرابط فيه `sslmode=require` سيبه زي ما هو.

---

## 2. مفتاح الشات

من [console.groq.com/keys](https://console.groq.com/keys) اعمل API key وانسخه. ده كل اللي محتاجه للشات، لأن الافتراضيات بتاعة التطبيق بتشاور على Groq وموديل Groq متعدد الوسائط (بيقدر يقرا الصور كمان).

---

## 3. النشر على Render

**الطريقة الأسهل (Blueprint):**

1. Render → **New → Blueprint**.
2. اختار الريبو `medoellithy-code/wanas` والفرع `portable`.
3. Render هيقرا `render.yaml` ويجهّز الخدمة. اضغط **Apply**.
4. افتح الخدمة → **Environment** واملا المتغيرات اللي تحت (اللي مكتوب عليها `sync:false` في الملف).

**أو يدوي:**

1. Render → **New → Web Service** → اختار الريبو والفرع `portable`.
2. Runtime: **Node**، Plan: **Free**، Region: **Frankfurt**.
3. Build Command: `npm ci && npm run build`
4. Start Command: `npm start`
5. Health Check Path: `/api/health`
6. ضيف المتغيرات اللي تحت، واضغط **Create Web Service**.

---

## 4. المتغيرات

| الاسم | إلزامي؟ | القيمة |
| --- | --- | --- |
| `DATABASE_URL` | أيوه | connection string بتاع Postgres من خطوة 1 |
| `AI_API_KEY` | أيوه للشات | مفتاح Groq |
| `AI_BASE_URL` | لا | سيبها فاضية، الافتراضي `https://api.groq.com/openai/v1` |
| `AI_CHAT_MODEL` | لا | الافتراضي `qwen/qwen3.8-27b` (بيقدر يقرا الصور) |
| `AI_IMAGE_MODEL` | لا | سيبها **فاضية** لو مزوّدك مش بيرسم. لو OpenAI: `gpt-image-1` |
| `GOOGLE_CLIENT_ID` | لا | من Google Cloud Console، لو عايز تسجيل الدخول بجوجل |
| `OWNER_EMAIL` | لا | إيميل صاحب لوحة الحسابات، لو عايز تحدده انت |
| `AUTO_MIGRATE` | لا | سيبها `1` (بتشغّل الميجريشنز وقت التشغيل) |
| `DATABASE_SSL` | لا | سيبها فاضية. `require` لو المزوّد بشهادة موثوقة، `disable` لداتابيز محلية |
| `PORT` | لا | Render بيحددها لوحده، متكتبهاش |
| `NODE_VERSION` | لا | `24` |

بعد ما تحفظ المتغيرات، Render هيعمل deploy. لو الـ health check نجح، الموقع شغال.

---

## 5. جوجل (اختياري)

لو ضفت `GOOGLE_CLIENT_ID`:

1. Google Cloud Console → **APIs & Services → Credentials** → الـ OAuth client بتاعك (نوعه **Web application**).
2. في **Authorized JavaScript origins** ضيف رابط Render بتاعك، مثلًا `https://wanas-xxxx.onrender.com`.
3. اعمل deploy تاني من Render عشان المتغير يوصل.

مفيش Client Secret في المشروع، والـ Client ID مش سر، عادي يظهر في المتصفح.

---

## 6. لو حبيت تستخدم Docker

```bash
docker build -t wanas .
docker run -p 3000:3000 --env-file .env wanas
```

نفس المتغيرات بالظبط، وأي منصة بتشغّل Docker (Railway، Fly.io، سيرفر خاص) هتشتغل من غير أي تعديل.

---

## 7. حاجات لازم تعرفها

- **الخطة المجانية على Render بتنام** بعد 15 دقيقة من غير زيارات، وأول طلب بعد النوم بياخد حوالي دقيقة. لو ده مضايق، خطة الـ 7 دولار بتخليها صاحية دايمًا.
- **توليد الصور مش شغال على Groq** لأن Groq مش بيرسم. لو `AI_IMAGE_MODEL` فاضي، زر التوليد هيرد برسالة عربية واضحة، والشات والصور اللي بتبعتاها شغالين عادي.
- **صور المستخدم بتتبعت للموديل**، فلازم الموديل اللي في `AI_CHAT_MODEL` يقدر يقرا صور. `openai/gpt-oss-120b` أسرع وأرخص بس نص بس، ومش هيقرا الصور.
- **قاعدة البيانات المجانية**: Supabase بتوقف المشروع لو مفيش نشاط لمدة أسبوع، وRender Postgres المجاني بينتهي بعد 30 يوم. لو عايز تستمر، Supabase + خطة مدفوعة صغيرة أضمن.
- **الجداول بتتعمل تلقائي** أول تشغيل. لو حصل خطأ في الاتصال بالداتابيز، السيرفر بيحاول تلات مرات وبعدها بيقف، وده اللي لازم تشوفه في اللوج بدل سيرفر شغال ومش بيرد.
- **`SESSION_SECRET` مش مطلوب**: الجلسات توكنات عشوائية متخزنة في الداتابيز، مش كوكيز موقّعة.
