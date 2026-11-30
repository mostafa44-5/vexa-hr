# دليل تشغيل Vexa HR على Supabase

تم ترحيل المشروع بالكامل من Firebase إلى **Supabase** (PostgreSQL + Auth + Storage + Realtime + Row Level Security) بدون أي تغيير على الواجهات أو مسار العمل.

## خطوات التشغيل (5 دقائق)

### 1. إنشاء مشروع Supabase وتنفيذ قاعدة البيانات
1. أنشئ مشروعاً جديداً في [Supabase Dashboard](https://supabase.com/dashboard).
2. افتح **SQL Editor → New Query**، الصق محتوى ملف `supabase_schema.sql` بالكامل واضغط **Run**.
   * سيقوم السكربت بإنشاء الـ 11 جدولاً، الـ Indexes، دالة `merge_payroll_records` للدمج الذري للرواتب، سياسات الـ RLS لكل دور (`admin`, `hr`, `manager`, `employee`)، حاويات التخزين (`cvs`, `documents`)، وتفعيل الـ Realtime لجدولي `hr_messages` و `leaves`.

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
