# Vexa HR — Updated SQL Execution Order (Phase 1 Closure + Stage 2 B-2/B-3)

**النطاق:** يوضح هذا الدليل الترتيب المعتمد والمُختبَر بنيوياً لملفات SQL الـ **20** في مشروع Vexa HR (`1` Schema أساسي + `11` Feature Patch + `8` Security Migrations `001`–`008`)، مع التفريق الواضح بين **التثبيت الجديد** و**تحديث قاعدة بيانات موجودة مسبقاً** (بما فيها التنفيذ اليدوي الجزئي ومزامنة Supabase CLI).

> [!IMPORTANT]
> لا تطبّق أي Migration على **Production** مباشرة قبل اختبارها والتحقق منها على مشروع **Supabase Staging** وإعادة نشر Edge Functions المحدّثة (`vexa-ai-proxy`, `vexa-kb-embed`).

---

## 1. الترتيب الكامل المعتمد لملفات SQL الـ 20 (1 → 20)

| الترتيب | المسار الكامل للملف | الفئة | الدور والاعتماديات الأساسية |
| :-: | :--- | :---: | :--- |
| **1** | `supabase_schema.sql` | Base Schema | تفعيل `pgcrypto`، إنشاء الجداول الـ 11 الأساسية، `merge_payroll_records`، سياسات RLS الأساسية، والـ `GRANT USAGE ON SCHEMA public TO anon, authenticated`. |
| **2** | `supabase_employee_experience_patch.sql` | Feature Patch | جداول وتريجرات تجربة الموظف (`pulse_surveys`, `pulse_responses`, `recognitions`, `employee_requests`) ودوال `submit_pulse_response` و`get_my_answered_surveys`. |
| **3** | `supabase_smart_attendance_patch.sql` | Feature Patch | إعدادات الحضور الذكي والجغرافيا (`smart_attendance_settings`, `haversine_meters`, `smart_check_in`, `smart_check_out`). |
| **4** | `supabase_compliance_patch.sql` | Feature Patch | عقود العمل ومستندات الامتثال وقواعد الامتثال المنسَّخة (`employment_contracts`, `compliance_documents`, `save_compliance_rule_versioned`). |
| **5** | `supabase_workflow_patch.sql` | Feature Patch | محرك الأتمتة والموافقات والجدولة (`workflows`, `workflow_schedules`, `workflow_executions`, `workflow_tasks`, `run_due_workflow_schedules`, `escalate_overdue_approvals`). |
| **6** | `supabase_vexa_ai_patch.sql` | Feature Patch | المرحلة الأولى من Vexa AI (`ai_settings`, `ai_usage_logs`, `ai_knowledge_docs`, `ai_query_hr_context`, `ai_execute_confirmed_action`). |
| **7** | `supabase_vexa_ai_phase2_patch.sql` | Feature Patch | المرحلة الثانية من Vexa AI: دوال التحليل الكمي وحساب أيام العمل (`ai_count_working_days`, `ai_p2_*`). |
| **8** | `supabase_intelligence_patch.sql` | Feature Patch | لوحة الذكاء التنفيذي (`get_intelligence_snapshot`). |
| **9** | `supabase_health_score_patch.sql` | Feature Patch | مؤشر صحة الشركة (`get_health_score_raw_metrics`, `trigger_health_score_automation`). |
| **10** | `supabase_vexa_ai_phase3_patch.sql` | Feature Patch | المرحلة الثالثة من Vexa AI: تفعيل امتداد `vector` (`pgvector`) وجداول `kb_*` ودالة `kb_hybrid_search` و`kb_set_document_approval`. |
| **11** | `supabase_vexa_ai_phase4_patch.sql` | Feature Patch | المرحلة الرابعة من Vexa AI: جدول `ai_action_requests` ودوال `ai_p4_propose_action`, `ai_p4_confirm_and_execute_action`, `ai_p4_cancel_action`. |
| **12** | `supabase_vexa_ai_phase5_patch.sql` | Feature Patch | المرحلة الخامسة من Vexa AI: السلاسل التاريخية والتنبؤ (`ai_p5_get_historical_series`). |
| **13** | `supabase/migrations/001_security_employees.sql` | Security Migration | تشديد `employees`: دوال `is_active_employee()`, `current_user_role()`, `is_admin()`, `is_admin_or_hr()`, `is_manager_of()`، عرض `employees_directory`، Trigger حماية الحقول الحساسة، `update_my_profile`، و`get_my_payroll_history`. |
| **14** | `supabase/migrations/002_security_auth.sql` | Security Migration | عزل سياسات RLS عبر كل جداول الشركة والـ Feature Patches لتشترط `is_active_employee()` وتشديد `kb_can_user_access_doc`. |
| **15** | `supabase/migrations/003_security_storage.sql` | Security Migration | تحويل حاويات `cvs` و`documents` و`employee_attachments` إلى `private` بحد 5 MB وتحديد MIME + `try_cast_uuid` + سياسات `storage.objects`. |
| **16** | `supabase/migrations/004_security_leaves.sql` | Security Migration | آلة حالة الإجازات `trg_leaves_enforce_workflow` ومنع الموافقة الذاتية مع دعم إلغاء الإجازة المعلقة `'ملغاة'`. |
| **17** | `supabase/migrations/005_security_ai.sql` | Security Migration | حصص الذكاء الاصطناعي وKB، تعطيل `ai_execute_confirmed_action`، إصلاح `B-4` (`'Pending'`)، إصلاح `B-5` لدالة `kb_hybrid_search` مع اكتشاف schema `vector` ديناميكياً، وتشديد صلاحيات Phase 2–5 AI. |
| **18** | `supabase/migrations/006_security_permissions.sql` | Security Migration | إصلاح `B-1` في `run_due_workflow_schedules` (`ON CONFLICT (company_id, workflow_id, idempotency_key)`)، تشديد `haversine_meters` و`ai_count_working_days`، تثبيت `search_path` لامتداد `pgcrypto` ديناميكياً، تأكيد RLS لـ `payrolls`، وسحب/منح `EXECUTE` عبر `pg_proc.oid`. |
| **19** | `supabase/migrations/007_security_phase1_fixes.sql` | **Forward Closure Migration** | إغلاق Stage 1: سحب `CREATE ON SCHEMA public FROM PUBLIC` مع حفظ `USAGE`، تمرير إصلاحات `B-1` و`B-4` و`B-5` للأمام، فرض `SET search_path = public, pg_temp` على `40` دالة `SECURITY DEFINER` + `try_cast_uuid` (`46/46` بوضع `pg_temp` في النهاية)، وتثبيت منح `EXECUTE`. |
| **20** | `supabase/migrations/008_security_ai_quota.sql` | **Stage 2 Security Migration (B-2 & B-3)** | قفل `INSERT`/`UPDATE`/`DELETE` المباشر على `ai_usage_logs`، عزل `ai_usage_logs` و`ai_settings` حسب `current_user_company_id()`، إضافة `ai_log_local_telemetry()` و`ai_get_usage_summary()`، وإضافة دوال الحجز الذري والتسوية الحصرية لـ `service_role` (`ai_reserve_quota`, `ai_finalize_usage`, `ai_record_denied_usage`). |

---

## 2. سيناريوهات التشغيل (`Fresh Install` مقابل `Existing Database Upgrade`)

### السيناريو الأول: تثبيت جديد بالكامل (`Fresh Install`)
1. نفّذ الملفات من **1 إلى 12** (`supabase_schema.sql` ← الـ 11 Feature Patch) بالترتيب الدقيق عبر **Supabase Dashboard → SQL Editor**.
2. نفّذ الملفات من **13 إلى 20** (`001` → `008`) بالترتيب الرقمي الدقيق عبر **SQL Editor** (راجع القسم 3 قبل أي استخدام لـ Supabase CLI).
3. أعد نشر Edge Functions الثلاثة (`vexa-admin-create-user`, `vexa-ai-proxy`, `vexa-kb-embed`) وأغلق التسجيل الذاتي (`Allow new users to sign up = OFF`).

### السيناريو الثاني: تحديث قاعدة بيانات موجودة مسبقاً (`Existing Database Upgrade`)

- **الحالة (أ) — قاعدة مطبّق عليها `1 → 12` فقط (Patches فقط):** نفّذ الخطوات **13 → 20** (`001` → `008`) بالترتيب.
- **الحالة (ب) — قاعدة مطبّق عليها `001–006` القديمة بالكامل:** لا تعِد تشغيل `005` أو `006`؛ نفّذ فقط **19 (`007`) ثم 20 (`008`)**.
- **الحالة (ج) — قاعدة مطبّق عليها `007` بالفعل:** نفّذ **الخطوة 20 فقط (`008_security_ai_quota.sql`)** وأعد نشر `vexa-ai-proxy` و`vexa-kb-embed`.
- **الحالة (د) — قاعدة نُفِّذ عليها *بعض* ملفات `001`–`006` يدوياً من SQL Editor (تطبيق جزئي):**
  - **عبر SQL Editor:** استكمل فقط الملفات الناقصة بالترتيب حتى `008` (وإن تعذر الجزم بما طُبّق فملفات `001`–`008` مصممة بأسلوب غير هدّام باستخدام `DROP ... IF EXISTS` و`IF NOT EXISTS` و`CREATE OR REPLACE` ويفضّل أخذ نسخة احتياطية قبل إعادة التمرير).

---

## 3. ضوابط استخدام Supabase CLI (`supabase db push` مقابل SQL Editor)

- **عدم التزامن التلقائي:** أي ملف SQL يُنفَّذ يدوياً عبر **Dashboard SQL Editor** **لا** يُسجَّل في جدول `supabase_migrations.schema_migrations`.
- **تنبيه التسمية والتهيئة:** إصدارات Supabase CLI الحديثة تتطلب نمط تسمية `<YYYYMMDDHHMMSS>_name.sql` وتهيئة `supabase init` + `supabase link`. الأسماء التسلسلية الحالية (`001_`–`008_`) مهيأة أولاً للتنفيذ المتسلسل عبر SQL Editor (ولا تنفّذ ملفات `1`–`12` عبر CLI).
- **قبل اعتماد `supabase db push` على بيئة قائمة:**
  1. مواءمة أسماء الهجرات لصيغة الطابع الزمني القياسية مع الحفاظ على ترتيبها الزمني.
  2. فحص الفجوات عبر `supabase migration list --remote`.
  3. تسجيل الهجرات المنفذة يدوياً كـ `applied` عبر `supabase migration repair --remote --status applied <version>` حتى لا يحاول `db push` إعادة تشغيلها.

---

## Addendum — Company Policies (Migration 009)

بعد اكتمال Migration `008_security_ai_quota.sql`، نفّذ الملف الإضافي:

**`supabase/migrations/009_company_policies.sql`**

هذا الملف ينشئ إعدادات سياسة الشركة وأيام العمل والعطلات الخاصة بها وسجل الإصدارات، ويضيف أعمدة Snapshot للسياسة إلى `payrolls`. لا تستبدل الملفات `001`–`008` ولا تعِد تشغيلها لمجرد إضافة هذه الميزة.

- التثبيت الجديد: نفّذ `009` بعد `008`.
- قاعدة مطبّق عليها `008`: نفّذ `009` فقط.
- يجب اختبار `009` على Staging أولاً قبل Production.
