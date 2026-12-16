# خطوة واحدة بس: تسجيل الدخول بجوجل

> تسجيل الدخول بالإيميل وكلمة المرور شغال من غير أي إعداد خالص. الخطوات اللي تحت خاصة بتسجيل الدخول بجوجل بس، ولو مش محتاجه دلوقتي سيبه، التطبيق شغال عادي.

التطبيق شغال من غير أي إعداد، لكن تسجيل الدخول بجوجل محتاج معرّف واحد من Google Cloud.

1. افتح https://console.cloud.google.com/apis/credentials واختار مشروعك (أو اعمل مشروع جديد).
2. اضغط **Create credentials → OAuth client ID**.
3. لو طلب منك، اظبط **OAuth consent screen** الأول: نوع **External**، واكتب اسم التطبيق (وَنس) وإيميلك.
4. في نوع التطبيق اختار **Web application**.
5. في **Authorized JavaScript origins** ضيف رابط موقعك على Netlify، مثال:
   `https://your-site.netlify.app`
   (لو عندك دومين خاص، ضيفه هو كمان. مفيش داعي تضيف Redirect URI.)
6. اضغط **Create**، وانسخ **Client ID** (بينتهي بـ `.apps.googleusercontent.com`).
7. في Netlify: **Site configuration → Environment variables → Add a variable**
   الاسم: `GOOGLE_CLIENT_ID`
   القيمة: الـ Client ID اللي نسخته.
8. اعمل Deploy جديد للموقع (Deploys → Deploy site، أو ارفع المشروع تاني).

بعد كده هتلاقي زرار «متابعة بجوجل» في صفحة الترحيب وفي الشريط الجانبي.
لو الزرار مش ظاهر، يبقى المتغير مش واصل للسيرفر: راجع الاسم بالظبط `GOOGLE_CLIENT_ID` واعمل Deploy تاني.

ملاحظات:
- معرّف العميل ده مش سر، عادي يظهر في المتصفح. مفيش Client Secret في المشروع خالص.
- لو بتجرّب على `localhost`، ضيف `http://localhost:8889` كـ Authorized JavaScript origin كمان.

---

# اختياري: مين مالك لوحة الحسابات

أول حساب يتعمل على الموقع هو المالك، وبيشوف لوحة «الحسابات» من قائمة حسابه. مفيش أي طريقة تانية تخلي حد مالك، ومحدش يقدر يرقّي حساب تاني.

لو عايز تحدد المالك بإيميل معيّن (مثلًا لو عايز المالك يبقى إيميل تاني غير أول حساب):

1. في Netlify: **Site configuration → Environment variables → Add a variable**
   الاسم: `OWNER_EMAIL`
   القيمة: إيميل المالك.
2. اعمل Deploy جديد.

بعد كده الإيميل ده هو المالك مهما كان أول حساب اتعمل، وأي حساب تاني بياخد ٤٠٣ لو حاول يفتح اللوحة.
