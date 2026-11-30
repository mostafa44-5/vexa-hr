-- ============================================================================
-- Vexa HR — Complete Supabase PostgreSQL Schema, RPCs, RLS Policies & Storage
-- Run this script once in Supabase Dashboard → SQL Editor → New Query
-- Safe & Idempotent: uses IF NOT EXISTS and DROP POLICY IF EXISTS
-- ============================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 2. TABLES (11 Relational Tables replacing Firestore Collections + Subcollection)
-- ============================================================================

-- 2.1 Employees (Primary key = auth.users.id UUID)
CREATE TABLE IF NOT EXISTS public.employees (
    id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL DEFAULT '',
    email       TEXT UNIQUE,
    phone       TEXT DEFAULT '',
    department  TEXT DEFAULT '',
    job_title   TEXT DEFAULT '',
    title       TEXT DEFAULT '',
    role        TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('admin', 'hr', 'manager', 'employee')),
    salary      NUMERIC(12, 2) NOT NULL DEFAULT 0,
    base_salary NUMERIC(12, 2) NOT NULL DEFAULT 0,
    bonus       NUMERIC(12, 2) NOT NULL DEFAULT 0,
    deduction   NUMERIC(12, 2) NOT NULL DEFAULT 0,
    loan        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    status      TEXT DEFAULT 'نشط',
    join_date   TEXT DEFAULT '',
    created_by  UUID,
    created_at  BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at  BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_employees_department ON public.employees(department);
CREATE INDEX IF NOT EXISTS idx_employees_role ON public.employees(role);

-- 2.2 Tracked Employee Documents (Replaces employees/{id}/tracked_docs subcollection)
CREATE TABLE IF NOT EXISTS public.tracked_docs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    emp_id      UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    expiry_date TEXT NOT NULL, -- YYYY-MM-DD
    file_url    TEXT NOT NULL,
    timestamp   BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_tracked_docs_emp_id ON public.tracked_docs(emp_id);
CREATE INDEX IF NOT EXISTS idx_tracked_docs_expiry ON public.tracked_docs(expiry_date);

-- 2.3 Attendance
CREATE TABLE IF NOT EXISTS public.attendance (
    id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    emp_id    UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    emp_name  TEXT NOT NULL DEFAULT '',
    date      TEXT NOT NULL, -- YYYY-MM-DD
    time      TEXT NOT NULL DEFAULT '--',
    timestamp BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON public.attendance(date);
CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON public.attendance(emp_id, date);

-- 2.4 Leaves
CREATE TABLE IF NOT EXISTS public.leaves (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    emp_id       UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    emp_name     TEXT NOT NULL DEFAULT '',
    type         TEXT NOT NULL DEFAULT 'إجازة اعتيادية (سنوية)',
    start_date   TEXT NOT NULL, -- YYYY-MM-DD
    end_date     TEXT NOT NULL, -- YYYY-MM-DD
    duration     INTEGER NOT NULL DEFAULT 1,
    reason       TEXT DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'بانتظار موافقة المدير',
    requested_by UUID,
    timestamp    BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_leaves_emp_id ON public.leaves(emp_id);
CREATE INDEX IF NOT EXISTS idx_leaves_status ON public.leaves(status);

-- 2.5 Payrolls (Keyed by YYYY-MM, records stored as JSONB map { empId: { bonus, penalty, loan } })
CREATE TABLE IF NOT EXISTS public.payrolls (
    month      TEXT PRIMARY KEY, -- YYYY-MM
    records    JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

-- 2.6 Evaluations (Deterministic PK "{empId}_{month}" prevents duplicate monthly evaluations atomically)
CREATE TABLE IF NOT EXISTS public.evaluations (
    id             TEXT PRIMARY KEY, -- "{emp_id}_{month}"
    emp_id         UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    emp_name       TEXT NOT NULL DEFAULT '',
    emp_dept       TEXT DEFAULT '-',
    month          TEXT NOT NULL, -- YYYY-MM
    evaluator_id   UUID,
    evaluator_name TEXT DEFAULT '',
    scores         JSONB NOT NULL DEFAULT '{}'::jsonb,
    percent        INTEGER NOT NULL DEFAULT 0,
    grade          TEXT DEFAULT '',
    notes          TEXT DEFAULT '',
    strengths      TEXT DEFAULT '',
    weaknesses     TEXT DEFAULT '',
    timestamp      BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_evaluations_month ON public.evaluations(month);
CREATE INDEX IF NOT EXISTS idx_evaluations_emp_id ON public.evaluations(emp_id);

-- 2.7 Assets / Custody (Column renamed from reserved SQL keyword "desc" to "description")
CREATE TABLE IF NOT EXISTS public.assets (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    emp_id           UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    emp_name         TEXT NOT NULL DEFAULT '',
    type             TEXT NOT NULL DEFAULT '',
    description      TEXT NOT NULL DEFAULT '',
    date             TEXT NOT NULL DEFAULT '', -- YYYY-MM-DD
    status           TEXT NOT NULL DEFAULT 'مع الموظف',
    return_date      TEXT,
    created_by       UUID,
    created_by_name  TEXT DEFAULT '',
    returned_by      UUID,
    returned_by_name TEXT,
    timestamp        BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_assets_emp_id ON public.assets(emp_id);
CREATE INDEX IF NOT EXISTS idx_assets_status ON public.assets(status);

-- 2.8 Applicants (Public job application form -> Recruitment Kanban)
CREATE TABLE IF NOT EXISTS public.applicants (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name         TEXT NOT NULL,
    email        TEXT NOT NULL,
    phone        TEXT NOT NULL,
    applied_role TEXT NOT NULL,
    cv_url       TEXT DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'جديد',
    timestamp    BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_applicants_status ON public.applicants(status);

-- 2.9 Administrative Decisions
CREATE TABLE IF NOT EXISTS public.decisions (
    id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title     TEXT NOT NULL,
    content   TEXT NOT NULL,
    author    TEXT DEFAULT '',
    timestamp BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

-- 2.10 HR Messages (Inbox)
CREATE TABLE IF NOT EXISTS public.hr_messages (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id   UUID,
    sender_name TEXT DEFAULT '',
    type        TEXT DEFAULT '',
    emp_id      TEXT DEFAULT '', -- Empty string for general messages
    emp_name    TEXT DEFAULT 'رسالة عامة',
    message     TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'جديد',
    reply       TEXT,
    replied_by  TEXT,
    timestamp   BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_hr_messages_status ON public.hr_messages(status);

-- 2.11 Official Holidays
CREATE TABLE IF NOT EXISTS public.holidays (
    id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    date TEXT NOT NULL UNIQUE, -- YYYY-MM-DD
    name TEXT NOT NULL
);

-- ============================================================================
-- 3. HELPER FUNCTIONS (SECURITY DEFINER to avoid RLS infinite recursion)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT role FROM public.employees WHERE id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_department()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(department, '') FROM public.employees WHERE id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.current_user_role() = 'admin';
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_hr()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.current_user_role() IN ('admin', 'hr');
$$;

CREATE OR REPLACE FUNCTION public.is_manager_of(target_emp_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.current_user_role() = 'manager'
       AND EXISTS (
           SELECT 1 FROM public.employees e
           WHERE e.id = target_emp_id
             AND e.department = public.current_user_department()
             AND public.current_user_department() <> ''
       );
$$;

-- Atomic JSONB partial merge for payrolls (replaces Firestore setDoc(..., { merge: true }))
CREATE OR REPLACE FUNCTION public.merge_payroll_records(
    p_month TEXT,
    p_records JSONB,
    p_updated_at BIGINT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_admin_or_hr() THEN
        RAISE EXCEPTION 'permission-denied: only admin or hr can save payroll'
            USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.payrolls (month, records, updated_at)
    VALUES (
        p_month,
        COALESCE(p_records, '{}'::jsonb),
        COALESCE(p_updated_at, (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT)
    )
    ON CONFLICT (month) DO UPDATE
    SET records = public.payrolls.records || EXCLUDED.records,
        updated_at = EXCLUDED.updated_at;
END;
$$;

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

ALTER TABLE public.employees    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracked_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaves       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payrolls     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluations  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assets       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicants   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.decisions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_messages  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.holidays     ENABLE ROW LEVEL SECURITY;

-- ---- employees ----
DROP POLICY IF EXISTS "employees_select" ON public.employees;
CREATE POLICY "employees_select" ON public.employees
FOR SELECT TO authenticated
USING (
    id = auth.uid()
    OR public.is_admin_or_hr()
    OR (public.current_user_role() = 'manager' AND department = public.current_user_department())
);

DROP POLICY IF EXISTS "employees_insert" ON public.employees;
CREATE POLICY "employees_insert" ON public.employees
FOR INSERT TO authenticated
WITH CHECK (
    public.is_admin()
    OR (public.current_user_role() = 'hr' AND role <> 'admin')
);

DROP POLICY IF EXISTS "employees_update" ON public.employees;
CREATE POLICY "employees_update" ON public.employees
FOR UPDATE TO authenticated
USING (
    public.is_admin()
    OR (public.current_user_role() = 'hr' AND role <> 'admin')
    OR id = auth.uid()
)
WITH CHECK (
    public.is_admin()
    OR (public.current_user_role() = 'hr' AND role <> 'admin')
    OR (id = auth.uid() AND role = public.current_user_role())
);

DROP POLICY IF EXISTS "employees_delete" ON public.employees;
CREATE POLICY "employees_delete" ON public.employees
FOR DELETE TO authenticated
USING (public.is_admin() AND id <> auth.uid());

-- ---- tracked_docs ----
DROP POLICY IF EXISTS "tracked_docs_select" ON public.tracked_docs;
CREATE POLICY "tracked_docs_select" ON public.tracked_docs
FOR SELECT TO authenticated
USING (
    public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
    OR emp_id = auth.uid()
);

DROP POLICY IF EXISTS "tracked_docs_insert" ON public.tracked_docs;
CREATE POLICY "tracked_docs_insert" ON public.tracked_docs
FOR INSERT TO authenticated
WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS "tracked_docs_delete" ON public.tracked_docs;
CREATE POLICY "tracked_docs_delete" ON public.tracked_docs
FOR DELETE TO authenticated
USING (public.is_admin_or_hr());

-- ---- attendance ----
DROP POLICY IF EXISTS "attendance_select" ON public.attendance;
CREATE POLICY "attendance_select" ON public.attendance
FOR SELECT TO authenticated
USING (
    emp_id = auth.uid()
    OR public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

DROP POLICY IF EXISTS "attendance_insert" ON public.attendance;
CREATE POLICY "attendance_insert" ON public.attendance
FOR INSERT TO authenticated
WITH CHECK (emp_id = auth.uid() OR public.is_admin_or_hr());

-- ---- leaves ----
DROP POLICY IF EXISTS "leaves_select" ON public.leaves;
CREATE POLICY "leaves_select" ON public.leaves
FOR SELECT TO authenticated
USING (
    emp_id = auth.uid()
    OR public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

DROP POLICY IF EXISTS "leaves_insert" ON public.leaves;
CREATE POLICY "leaves_insert" ON public.leaves
FOR INSERT TO authenticated
WITH CHECK (
    emp_id = auth.uid()
    OR public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

DROP POLICY IF EXISTS "leaves_update" ON public.leaves;
CREATE POLICY "leaves_update" ON public.leaves
FOR UPDATE TO authenticated
USING (
    public.is_admin_or_hr()
    OR (public.is_manager_of(emp_id) AND status = 'بانتظار موافقة المدير')
)
WITH CHECK (
    public.is_admin_or_hr()
    OR (public.is_manager_of(emp_id) AND status IN ('بانتظار موافقة HR', 'مرفوض'))
);

DROP POLICY IF EXISTS "leaves_delete" ON public.leaves;
CREATE POLICY "leaves_delete" ON public.leaves
FOR DELETE TO authenticated
USING (public.is_admin());

-- ---- payrolls ----
DROP POLICY IF EXISTS "payrolls_select" ON public.payrolls;
CREATE POLICY "payrolls_select" ON public.payrolls
FOR SELECT TO authenticated
USING (public.is_admin_or_hr());

DROP POLICY IF EXISTS "payrolls_insert" ON public.payrolls;
CREATE POLICY "payrolls_insert" ON public.payrolls
FOR INSERT TO authenticated
WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS "payrolls_update" ON public.payrolls;
CREATE POLICY "payrolls_update" ON public.payrolls
FOR UPDATE TO authenticated
USING (public.is_admin_or_hr())
WITH CHECK (public.is_admin_or_hr());

-- ---- evaluations (no UPDATE policy -> prevents overwriting existing monthly evals) ----
DROP POLICY IF EXISTS "evaluations_select" ON public.evaluations;
CREATE POLICY "evaluations_select" ON public.evaluations
FOR SELECT TO authenticated
USING (
    emp_id = auth.uid()
    OR public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

DROP POLICY IF EXISTS "evaluations_insert" ON public.evaluations;
CREATE POLICY "evaluations_insert" ON public.evaluations
FOR INSERT TO authenticated
WITH CHECK (
    public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

DROP POLICY IF EXISTS "evaluations_delete" ON public.evaluations;
CREATE POLICY "evaluations_delete" ON public.evaluations
FOR DELETE TO authenticated
USING (
    public.is_admin()
    OR (public.current_user_role() = 'manager' AND evaluator_id = auth.uid())
);

-- ---- assets ----
DROP POLICY IF EXISTS "assets_select" ON public.assets;
CREATE POLICY "assets_select" ON public.assets
FOR SELECT TO authenticated
USING (
    public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

DROP POLICY IF EXISTS "assets_insert" ON public.assets;
CREATE POLICY "assets_insert" ON public.assets
FOR INSERT TO authenticated
WITH CHECK (
    public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

DROP POLICY IF EXISTS "assets_update" ON public.assets;
CREATE POLICY "assets_update" ON public.assets
FOR UPDATE TO authenticated
USING (
    public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

DROP POLICY IF EXISTS "assets_delete" ON public.assets;
CREATE POLICY "assets_delete" ON public.assets
FOR DELETE TO authenticated
USING (
    public.is_admin_or_hr()
    OR public.is_manager_of(emp_id)
);

-- ---- applicants (Public INSERT allowed for apply.html) ----
DROP POLICY IF EXISTS "applicants_insert_public" ON public.applicants;
CREATE POLICY "applicants_insert_public" ON public.applicants
FOR INSERT TO anon, authenticated
WITH CHECK (true);

DROP POLICY IF EXISTS "applicants_select_hr" ON public.applicants;
CREATE POLICY "applicants_select_hr" ON public.applicants
FOR SELECT TO authenticated
USING (public.is_admin_or_hr());

DROP POLICY IF EXISTS "applicants_update_hr" ON public.applicants;
CREATE POLICY "applicants_update_hr" ON public.applicants
FOR UPDATE TO authenticated
USING (public.is_admin_or_hr());

DROP POLICY IF EXISTS "applicants_delete_hr" ON public.applicants;
CREATE POLICY "applicants_delete_hr" ON public.applicants
FOR DELETE TO authenticated
USING (public.is_admin_or_hr());

-- ---- decisions ----
DROP POLICY IF EXISTS "decisions_select_all" ON public.decisions;
CREATE POLICY "decisions_select_all" ON public.decisions
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS "decisions_insert_hr" ON public.decisions;
CREATE POLICY "decisions_insert_hr" ON public.decisions
FOR INSERT TO authenticated
WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS "decisions_delete_hr" ON public.decisions;
CREATE POLICY "decisions_delete_hr" ON public.decisions
FOR DELETE TO authenticated
USING (public.is_admin_or_hr());

-- ---- hr_messages ----
DROP POLICY IF EXISTS "hr_messages_select_hr" ON public.hr_messages;
CREATE POLICY "hr_messages_select_hr" ON public.hr_messages
FOR SELECT TO authenticated
USING (public.is_admin_or_hr() OR sender_id = auth.uid());

DROP POLICY IF EXISTS "hr_messages_insert_auth" ON public.hr_messages;
CREATE POLICY "hr_messages_insert_auth" ON public.hr_messages
FOR INSERT TO authenticated
WITH CHECK (public.current_user_role() IN ('admin', 'hr', 'manager'));

DROP POLICY IF EXISTS "hr_messages_update_hr" ON public.hr_messages;
CREATE POLICY "hr_messages_update_hr" ON public.hr_messages
FOR UPDATE TO authenticated
USING (public.is_admin_or_hr());

DROP POLICY IF EXISTS "hr_messages_delete_hr" ON public.hr_messages;
CREATE POLICY "hr_messages_delete_hr" ON public.hr_messages
FOR DELETE TO authenticated
USING (public.is_admin_or_hr());

-- ---- holidays ----
DROP POLICY IF EXISTS "holidays_select_all" ON public.holidays;
CREATE POLICY "holidays_select_all" ON public.holidays
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS "holidays_manage_hr" ON public.holidays;
CREATE POLICY "holidays_manage_hr" ON public.holidays
FOR ALL TO authenticated
USING (public.is_admin_or_hr())
WITH CHECK (public.is_admin_or_hr());

-- ============================================================================
-- 5. SUPABASE STORAGE BUCKETS & POLICIES
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'cvs',
    'cvs',
    true,
    5242880, -- 5 MB
    ARRAY['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES (
    'documents',
    'documents',
    true,
    5242880 -- 5 MB
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "cvs_public_upload" ON storage.objects;
CREATE POLICY "cvs_public_upload" ON storage.objects
FOR INSERT TO anon, authenticated
WITH CHECK (bucket_id = 'cvs');

DROP POLICY IF EXISTS "cvs_public_read" ON storage.objects;
CREATE POLICY "cvs_public_read" ON storage.objects
FOR SELECT TO anon, authenticated
USING (bucket_id = 'cvs');

DROP POLICY IF EXISTS "documents_hr_upload" ON storage.objects;
CREATE POLICY "documents_hr_upload" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'documents' AND public.is_admin_or_hr());

DROP POLICY IF EXISTS "documents_auth_read" ON storage.objects;
CREATE POLICY "documents_auth_read" ON storage.objects
FOR SELECT TO authenticated
USING (bucket_id = 'documents');

-- ============================================================================
-- 6. REALTIME PUBLICATION (for Dashboard live badges)
-- ============================================================================
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'hr_messages'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.hr_messages;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'leaves'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.leaves;
    END IF;
END $$;

-- ============================================================================
-- 7. TABLE & FUNCTION GRANTS (Required for authenticated & anon API access)
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT INSERT ON public.applicants TO anon;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
