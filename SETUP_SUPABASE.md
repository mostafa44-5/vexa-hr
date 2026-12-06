# دليل تشغيل Vexa HR على Supabase

تم ترحيل المشروع بالكامل من Firebase إلى **Supabase** (PostgreSQL + Auth + Storage + Realtime + Row Level Security) بدون أي تغيير على الواجهات أو مسار العمل.

## خطوات التشغيل (5 دقائق)

### 1. إنشاء مشروع Supabase وتنفيذ قاعدة البيانات بالترتيب المحدّث
1. أنشئ مشروعاً جديداً في [Supabase Dashboard](https://supabase.com/dashboard).
2. لتثبيت بيئة كاملة ومتوافقة أمنياً (النظام الأساسي + الميزات + تشديد المرحلة الأولى والمرحلة الثانية)، نفّذ ملفات SQL الـ **20** بالترتيب الدقيق الموضح في [`PHASE_1_UPDATED_SQL_EXECUTION_ORDER.md`](./PHASE_1_UPDATED_SQL_EXECUTION_ORDER.md) عبر **SQL Editor → New Query**:
   - أولاً: الأساس `supabase_schema.sql` (1).
   - ثانياً: حزم الميزات الـ 11 بالترتيب (2–12): `supabase_employee_experience_patch.sql` ثم `smart_attendance` ثم `compliance` ثم `workflow` ثم `vexa_ai_patch` ثم `phase2` ثم `intelligence` ثم `health_score` ثم `phase3` ثم `phase4` ثم `phase5`.
   - ثالثاً: ملفات التشديد الأمني الثمانية بالترتيب (13–20): `supabase/migrations/001` حتى `008_security_ai_quota.sql`.
   - في حال تحديث قاعدة بيانات موجودة مسبقاً: اتّبع سيناريو التحديث المناسب داخل [`PHASE_1_UPDATED_SQL_EXECUTION_ORDER.md`](./PHASE_1_UPDATED_SQL_EXECUTION_ORDER.md) (تشغيل `008` بعد `007` مع إعادة نشر `vexa-ai-proxy` و`vexa-kb-embed`).

*(لإرشادات نشر Staging ورفع الـ Edge Functions الثلاثة وإغلاق التسجيل المفتوح `Allow new users to sign up = OFF`، راجع `STAGING_DEPLOYMENT_GUIDE.md`.)*

### 2. ربط مفاتيح المشروع في الكود
1. افتح **Project Settings → API** في لوحة Supabase وانسخ `Project URL` و `anon public` key.
2. افتح ملف `supabase-init.js` وعدّل السطرين:
   ```js
   const SUPABASE_URL = "https://YOUR_PROJECT_ID.supabase.co";
   const SUPABASE_ANON_KEY = "YOUR_SUPABASE_ANON_KEY";
   ```

### 3. إعداد المصادقة (Auth)
1. من **Authentication → Providers → Email**، يُفضّل إيقاف خيار **Confirm email** (`OFF`) حتى يتمكن الموظفون الجدد الذين ينشئهم الأدمن أو الـ HR من تسجيل الدخول فوراً بكلمة المرور المؤقتة.

### 4. إنشاء أول حساب مسؤول نظام (Admin)
1. من **Authentication → Users → Add user**، أنشئ حساب الأدمن بالبريد وكلمة المرور، وانسخ الـ `User UID`.
2. نفّذ هذا الأمر في **SQL Editor** لربط الحساب بجدول الموظفين (مع استبدال القيم):
   ```sql
   INSERT INTO public.employees (id, name, email, department, job_title, title, role, salary, base_salary)
   VALUES (
     'ضع-ال-UUID-هنا',
     'مدير النظام',
     'admin@company.com',
     'الإدارة العليا',
     'مسؤول النظام',
     'مسؤول النظام',
     'admin',
     0,
     0
   );
   ```

### 5. التشغيل
افتح `login.html` عبر أي سيرفر محلي أو استضافة ثابتة (مثل Netlify / Vercel / Live Server) وسجّل الدخول بحساب الأدمن.

### إضافة سياسات الشركة (Migration 009)
بعد تنفيذ `008_security_ai_quota.sql`، نفّذ `supabase/migrations/009_company_policies.sql` مرة واحدة. بعد ذلك افتح `company-policies.html` بحساب Admin أو HR لضبط أيام العمل والعطلات وسياسة احتساب الإجازات. لا تعتبر الميزة مفعلة في قاعدة البيانات قبل تنفيذ Migration 009.
