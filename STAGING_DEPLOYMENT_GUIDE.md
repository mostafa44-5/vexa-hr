# Vexa HR – Phase 1 Staging Deployment & Configuration Guide

**Important:** NEVER apply migrations directly to production before validating on a staging Supabase project.

## Step 1: Configuration & Secrets
1. **Frontend Configuration (Per Company):**
   - Copy `config.example.js` to `config.js` and set that company's public `supabaseUrl` and `supabaseAnonKey` (or update the fallback constants in `supabase-init.js`).
   - **NEVER** place `SUPABASE_SERVICE_ROLE_KEY`, PostgreSQL passwords, `GEMINI_API_KEY`, or `OPENAI_API_KEY` in any frontend file.
2. **Supabase Edge Function Secrets (Server-Side Only):**
   ```bash
   supabase secrets set GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
   # Optional if using OpenAI:
   supabase secrets set OPENAI_API_KEY="YOUR_OPENAI_API_KEY"
   # Optional if company_id differs from 'default-company':
   supabase secrets set VEXA_COMPANY_ID="default-company"
   ```
   *(Note: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically by Supabase into Edge Functions.)*

## Step 2: Apply SQL Schema, Feature Patches & Security Migrations in Order (Staging)
Apply the SQL files in the exact **20-file ordered sequence** documented in `PHASE_1_UPDATED_SQL_EXECUTION_ORDER.md` via **Supabase Dashboard SQL Editor** (recommended for mixed SQL-patch projects; see CLI repair notes in `PHASE_1_UPDATED_SQL_EXECUTION_ORDER.md` before using `supabase db push`):

- **Fresh Install Scenario (New Database):** Execute files **1 -> 20** in exact sequence:
  1. `supabase_schema.sql`
  2. `supabase_employee_experience_patch.sql`
  3. `supabase_smart_attendance_patch.sql`
  4. `supabase_compliance_patch.sql`
  5. `supabase_workflow_patch.sql`
  6. `supabase_vexa_ai_patch.sql`
  7. `supabase_vexa_ai_phase2_patch.sql`
  8. `supabase_intelligence_patch.sql`
  9. `supabase_health_score_patch.sql`
  10. `supabase_vexa_ai_phase3_patch.sql`
  11. `supabase_vexa_ai_phase4_patch.sql`
  12. `supabase_vexa_ai_phase5_patch.sql`
  13. `supabase/migrations/001_security_employees.sql` — Active employee helpers, `employees_directory` view, `employees_insert`/`employees_update`/`employees_delete` locks, dynamic JSONB sensitive-field trigger, schema-aligned `update_my_profile` & `get_my_payroll_history`.
  14. `supabase/migrations/002_security_auth.sql` — Active employee RLS isolation across all company, ESS, KB, and Workflow tables + hardened `kb_can_user_access_doc`.
  15. `supabase/migrations/003_security_storage.sql` — Private `cvs`, `documents`, `employee_attachments` buckets + MIME/size limits + scoped `storage.objects` RLS.
  16. `supabase/migrations/004_security_leaves.sql` — Leave insert/update RLS + `trg_leaves_enforce_workflow` state-machine, anti-self-approval trigger, and controlled `'ملغاة'` pending cancellation.
  17. `supabase/migrations/005_security_ai.sql` — AI/KB quota columns/indexes, legacy `ai_execute_confirmed_action` disablement, `kb_hybrid_search` dynamic `vector` check, B-4 `'Pending'` status fix, and active-employee + NULL-safe RBAC fixes across Phase 2/3/4/5 AI RPCs.
  18. `supabase/migrations/006_security_permissions.sql` — `SECURITY DEFINER` hardening (`run_due_workflow_schedules` B-1 3-column `ON CONFLICT`, `escalate_overdue_approvals`, `get_health_score_raw_metrics`, `get_intelligence_snapshot`, `smart_check_in`/`out`, ESS/Workflow RPCs), `haversine_meters` & `ai_count_working_days` `search_path` fixes, dynamic `pgcrypto` pinning, `payrolls` RLS reaffirmation, and least-privilege `EXECUTE` grants via `pg_proc.oid`.
  19. `supabase/migrations/007_security_phase1_fixes.sql` — **Phase 1 SQL Closure Forward Migration**: revokes `CREATE ON SCHEMA public FROM PUBLIC` (preserving API `USAGE`), forward-applies B-1/B-4/B-5 fixes cleanly for previously migrated DBs, enforces `SET search_path = public, pg_temp` on all 40 non-extension `SECURITY DEFINER` + `try_cast_uuid` functions, pins extension search paths dynamically, and self-heals OID-safe `EXECUTE` permissions (`kb_hybrid_search`).
  20. `supabase/migrations/008_security_ai_quota.sql` — **Phase 1 Stage 2 (B-2 & B-3) AI Usage Integrity & Atomic Quota**: revokes direct client `INSERT`/`UPDATE`/`DELETE` on `ai_usage_logs`, isolates `ai_usage_logs` and `ai_settings` per company (`current_user_company_id()`), adds `ai_log_local_telemetry()` & `ai_get_usage_summary()`, and implements `service_role`-only atomic reservation/finalization RPCs (`ai_reserve_quota`, `ai_finalize_usage`, `ai_record_denied_usage`).

- **Existing Database Upgrade Scenarios:**
  - **Already applied `1..12` only:** run **13 -> 20** (`001` through `008`) in exact numeric order.
  - **Already applied older `001..006`:** run **19 (`007`) -> 20 (`008`)** in exact order.
  - **Already applied `007`:** run **only 20 (`supabase/migrations/008_security_ai_quota.sql`)** and redeploy `vexa-ai-proxy` & `vexa-kb-embed`.
  - **Partially applied `001..00x` via SQL Editor:** see `PHASE_1_UPDATED_SQL_EXECUTION_ORDER.md` Section 2 & Section 3 (Supabase CLI sync via `supabase migration repair`).

## Step 3: Deploy Edge Functions (Staging)
```bash
supabase functions deploy vexa-admin-create-user
supabase functions deploy vexa-ai-proxy
supabase functions deploy vexa-kb-embed
```

## Step 4: Manual Supabase Dashboard Auth Hardening (SEC-02)
1. Open **Supabase Dashboard -> Authentication -> Providers -> Email** (or **Authentication -> Settings**).
2. Set **Allow new users to sign up** = **OFF** (disables public self-registration).
3. Verify existing Admin/HR users can still create new employee accounts from `employees.html` (handled via `vexa-admin-create-user`, requiring 8+ character initial passwords).

## Step 5: Deploy Static Frontend & Verify Staging
1. Deploy all updated static files (`*.html`, `*.js`, `*.css`, `manifest.json`, `sw.js`, `icons/`) to your staging HTTPS host.
2. Execute the live staging tests in `PHASE_1_TEST_REPORT.md` using synthetic Admin, HR, Manager, Employee, and Inactive accounts:
   - Attempt direct PostgREST `PATCH /rest/v1/employees?id=eq.<emp_id>` with `{ "salary": 999999, "role": "admin" }` -> must fail (`42501` / 0 rows).
   - Call `POST /rest/v1/rpc/update_my_profile` as active Employee -> must succeed and record an `audit_logs` row.
   - Attempt direct `GET /rest/v1/employees?select=id,salary` as Manager -> must return only Manager's own row; `leaves.html` and `evaluations.html` must still show department employees via `employees_directory`.
   - Call `GET /rest/v1/pulse_surveys`, `POST /rest/v1/rpc/get_health_score_raw_metrics`, `POST /rest/v1/rpc/ai_p2_get_payroll_summary` as an Inactive or non-employee auth account -> must return empty / `42501`.
   - Attempt direct `POST /rest/v1/leaves` with `status: "مقبول نهائياً"` or self-approval as Employee/Manager/HR -> must fail (`42501`).
   - Attempt direct public URL access to `cvs`, `documents`, `employee_attachments` -> must fail; signed URL access via UI must succeed for authorized users.
   - Attempt `POST /rest/v1/rpc/ai_execute_confirmed_action` -> must fail (`42501`).
   - Test `vexa-ai-proxy` & `vexa-kb-embed` with valid employee JWT, inactive JWT (`403`), and employee batch embed (`403`).
