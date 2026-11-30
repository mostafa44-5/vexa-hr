-- ============================================================================
-- Vexa HR — Vexa Intelligence (HR Analytics & Workforce Insights) Migration
-- Safe & Idempotent: Preserves 100% of existing tables & records.
-- Run once in Supabase Dashboard → SQL Editor → New Query
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. NON-DESTRUCTIVE WORKFORCE ANALYTICS COLUMNS ON public.employees
-- ============================================================================
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS branch             TEXT DEFAULT 'الفرع الرئيسي';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS employment_type    TEXT DEFAULT 'full_time';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS termination_date   TEXT DEFAULT ''; -- YYYY-MM-DD
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS termination_type   TEXT DEFAULT ''; -- voluntary | involuntary
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS termination_reason TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_employees_branch ON public.employees(branch);

-- ============================================================================
-- 2. INTELLIGENCE SETTINGS, SAVED REPORTS & INSIGHT STATES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.intelligence_settings (
    company_id              TEXT PRIMARY KEY DEFAULT 'default-company',
    ai_assistant_enabled    BOOLEAN NOT NULL DEFAULT true,
    predictive_enabled      BOOLEAN NOT NULL DEFAULT true,
    min_months_for_forecast INTEGER NOT NULL DEFAULT 3 CHECK (min_months_for_forecast >= 3 AND min_months_for_forecast <= 24),
    target_headcount_by_dept JSONB NOT NULL DEFAULT '{}'::jsonb,
    allowed_data_sources    JSONB NOT NULL DEFAULT '["employees","attendance","leaves","evaluations","payrolls","contracts"]'::jsonb,
    updated_by              UUID,
    updated_at              BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

INSERT INTO public.intelligence_settings (company_id)
VALUES ('default-company')
ON CONFLICT (company_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.intelligence_saved_reports (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id TEXT NOT NULL DEFAULT 'default-company',
    created_by UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    name       TEXT NOT NULL,
    config     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);
CREATE INDEX IF NOT EXISTS idx_intel_reports_company ON public.intelligence_saved_reports(company_id);

CREATE TABLE IF NOT EXISTS public.intelligence_insight_states (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  TEXT NOT NULL DEFAULT 'default-company',
    insight_key TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Under Review','Dismissed')),
    updated_by  UUID,
    updated_at  BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE(company_id, insight_key)
);

-- ============================================================================
-- 3. DATABASE-LEVEL AGGREGATED ANALYTICS RPC (STRICT RBAC + MULTI-COMPANY)
-- Avoids downloading full raw tables to frontend & blocks payroll leakage!
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_intelligence_snapshot(
    p_company_id TEXT DEFAULT 'default-company',
    p_month      TEXT DEFAULT NULL,
    p_department TEXT DEFAULT NULL,
    p_branch     TEXT DEFAULT NULL,
    p_job_title  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid            UUID := auth.uid();
    v_role           TEXT := public.current_user_role();
    v_user_dept      TEXT := public.current_user_department();
    v_can_payroll    BOOLEAN;
    v_eff_dept       TEXT;
    v_month          TEXT := COALESCE(NULLIF(TRIM(p_month), ''), TO_CHAR(NOW(), 'YYYY-MM'));
    v_month_date     DATE;
    v_prev_month     TEXT;
    v_prev_year      TEXT;
    v_days_in_month  INTEGER;
    v_work_days_est  INTEGER;
    v_emp_json       JSONB;
    v_att_cur        JSONB;
    v_att_prev       JSONB;
    v_leaves_json    JSONB;
    v_perf_json      JSONB;
    v_payroll_json   JSONB := NULL;
    v_contracts_exp  INTEGER := 0;
    v_filter_meta    JSONB;
BEGIN
    IF v_uid IS NULL OR v_role NOT IN ('admin', 'hr', 'manager') THEN
        RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'ليس لديك صلاحية للوصول إلى تحليلات Vexa Intelligence.');
    END IF;

    -- Strict RBAC enforcement at DB layer:
    -- Managers are locked to their own department and NEVER receive payroll data!
    v_can_payroll := (v_role IN ('admin', 'hr'));
    v_eff_dept := CASE
        WHEN v_role = 'manager' THEN v_user_dept
        ELSE NULLIF(TRIM(COALESCE(p_department, '')), '')
    END;

    v_month_date    := TO_DATE(v_month || '-01', 'YYYY-MM-DD');
    v_prev_month    := TO_CHAR(v_month_date - INTERVAL '1 month', 'YYYY-MM');
    v_prev_year     := TO_CHAR(v_month_date - INTERVAL '1 year', 'YYYY-MM');
    v_days_in_month := EXTRACT(DAY FROM (v_month_date + INTERVAL '1 month - 1 day'))::INTEGER;
    v_work_days_est := GREATEST(1, ROUND(v_days_in_month * 5.0 / 7.0)::INTEGER);

    -- 1. Workforce Aggregations
    WITH scoped_emps AS (
        SELECT id, name, department, COALESCE(branch, 'الفرع الرئيسي') AS branch,
               COALESCE(job_title, title, 'غير محدد') AS job_title,
               COALESCE(employment_type, 'full_time') AS employment_type,
               join_date, termination_date, termination_type, termination_reason,
               COALESCE(salary, base_salary, 0) AS salary,
               COALESCE(annual_leave_balance, 21) AS annual_leave_balance,
               status
        FROM public.employees
        WHERE role <> 'admin'
          AND COALESCE(company_id, 'default-company') = COALESCE(NULLIF(TRIM(p_company_id), ''), 'default-company')
          AND (v_eff_dept IS NULL OR department = v_eff_dept)
          AND (NULLIF(TRIM(COALESCE(p_branch, '')), '') IS NULL OR COALESCE(branch, 'الفرع الرئيسي') = p_branch)
          AND (NULLIF(TRIM(COALESCE(p_job_title, '')), '') IS NULL OR COALESCE(job_title, title, '') = p_job_title)
    )
    SELECT jsonb_build_object(
        'total_employees', COUNT(*),
        'active_employees', COUNT(*) FILTER (WHERE COALESCE(termination_date, '') = ''),
        'new_hires_month', COUNT(*) FILTER (WHERE join_date LIKE (v_month || '%')),
        'exits_month', COUNT(*) FILTER (WHERE termination_date LIKE (v_month || '%')),
        'exits_year', COUNT(*) FILTER (WHERE termination_date LIKE (LEFT(v_month, 4) || '%')),
        'voluntary_exits', COUNT(*) FILTER (WHERE termination_type = 'voluntary' AND termination_date <> ''),
        'involuntary_exits', COUNT(*) FILTER (WHERE termination_type = 'involuntary' AND termination_date <> ''),
        'by_department', COALESCE((SELECT jsonb_object_agg(dept, cnt) FROM (SELECT COALESCE(NULLIF(department,''),'غير محدد') AS dept, COUNT(*) AS cnt FROM scoped_emps GROUP BY 1) d), '{}'::jsonb),
        'by_job_title', COALESCE((SELECT jsonb_object_agg(jt, cnt) FROM (SELECT job_title AS jt, COUNT(*) AS cnt FROM scoped_emps GROUP BY 1) j), '{}'::jsonb),
        'by_employment_type', COALESCE((SELECT jsonb_object_agg(et, cnt) FROM (SELECT employment_type AS et, COUNT(*) AS cnt FROM scoped_emps GROUP BY 1) t), '{}'::jsonb),
        'by_branch', COALESCE((SELECT jsonb_object_agg(br, cnt) FROM (SELECT branch AS br, COUNT(*) AS cnt FROM scoped_emps GROUP BY 1) b), '{}'::jsonb),
        'exits_by_department', COALESCE((SELECT jsonb_object_agg(dept, cnt) FROM (SELECT COALESCE(NULLIF(department,''),'غير محدد') AS dept, COUNT(*) AS cnt FROM scoped_emps WHERE termination_date <> '' GROUP BY 1) x), '{}'::jsonb),
        'avg_tenure_years', COALESCE(ROUND(AVG(
            CASE WHEN join_date ~ '^\d{4}-\d{2}-\d{2}$' THEN
                GREATEST(0, EXTRACT(EPOCH FROM (NOW() - TO_TIMESTAMP(join_date, 'YYYY-MM-DD'))) / (365.25 * 86400))
            ELSE NULL END
        )::NUMERIC, 2), 0)
    ) INTO v_emp_json
    FROM scoped_emps;

    -- 2. Attendance Aggregations (Current Month & Previous Month)
    WITH scoped_ids AS (
        SELECT id, COALESCE(NULLIF(department,''),'غير محدد') AS dept
        FROM public.employees
        WHERE role <> 'admin'
          AND COALESCE(company_id, 'default-company') = COALESCE(NULLIF(TRIM(p_company_id), ''), 'default-company')
          AND (v_eff_dept IS NULL OR department = v_eff_dept)
          AND (NULLIF(TRIM(COALESCE(p_branch, '')), '') IS NULL OR COALESCE(branch, 'الفرع الرئيسي') = p_branch)
          AND (NULLIF(TRIM(COALESCE(p_job_title, '')), '') IS NULL OR COALESCE(job_title, title, '') = p_job_title)
    ),
    cur_att AS (
        SELECT a.emp_id, s.dept, a.date, a.time, a.check_out_time
        FROM public.attendance a
        JOIN scoped_ids s ON s.id = a.emp_id
        WHERE a.date LIKE (v_month || '%')
    ),
    prev_att AS (
        SELECT a.emp_id, s.dept, a.date, a.time, a.check_out_time
        FROM public.attendance a
        JOIN scoped_ids s ON s.id = a.emp_id
        WHERE a.date LIKE (v_prev_month || '%')
    )
    SELECT
        jsonb_build_object(
            'records_count', (SELECT COUNT(*) FROM cur_att),
            'expected_person_days', GREATEST(1, (SELECT COUNT(*) FROM scoped_ids) * v_work_days_est),
            'late_count', (SELECT COUNT(*) FROM cur_att WHERE time ~ '^(09:(1[6-9]|[2-5][0-9])|1[0-9]:|2[0-3]:)'),
            'by_department', COALESCE((SELECT jsonb_object_agg(dept, cnt) FROM (SELECT dept, COUNT(*) AS cnt FROM cur_att GROUP BY 1) d), '{}'::jsonb)
        ),
        jsonb_build_object(
            'records_count', (SELECT COUNT(*) FROM prev_att),
            'late_count', (SELECT COUNT(*) FROM prev_att WHERE time ~ '^(09:(1[6-9]|[2-5][0-9])|1[0-9]:|2[0-3]:)'),
            'by_department', COALESCE((SELECT jsonb_object_agg(dept, cnt) FROM (SELECT dept, COUNT(*) AS cnt FROM prev_att GROUP BY 1) d), '{}'::jsonb)
        )
    INTO v_att_cur, v_att_prev;

    -- 3. Leaves Aggregations
    WITH scoped_ids AS (
        SELECT id, COALESCE(NULLIF(department,''),'غير محدد') AS dept
        FROM public.employees
        WHERE role <> 'admin'
          AND COALESCE(company_id, 'default-company') = COALESCE(NULLIF(TRIM(p_company_id), ''), 'default-company')
          AND (v_eff_dept IS NULL OR department = v_eff_dept)
    ),
    scoped_leaves AS (
        SELECT l.*, s.dept FROM public.leaves l JOIN scoped_ids s ON s.id = l.emp_id
    )
    SELECT jsonb_build_object(
        'total_approved_days', COALESCE(SUM(duration) FILTER (WHERE status = 'مقبول نهائياً' AND start_date LIKE (LEFT(v_month, 4) || '%')), 0),
        'month_approved_days', COALESCE(SUM(duration) FILTER (WHERE status = 'مقبول نهائياً' AND start_date LIKE (v_month || '%')), 0),
        'pending_count', COUNT(*) FILTER (WHERE status LIKE 'بانتظار%'),
        'by_type', COALESCE((SELECT jsonb_object_agg(type, cnt) FROM (SELECT COALESCE(type,'أخرى') AS type, COUNT(*) AS cnt FROM scoped_leaves GROUP BY 1) t), '{}'::jsonb),
        'by_department', COALESCE((SELECT jsonb_object_agg(dept, days) FROM (SELECT dept, COALESCE(SUM(duration),0) AS days FROM scoped_leaves WHERE status = 'مقبول نهائياً' GROUP BY 1) d), '{}'::jsonb)
    ) INTO v_leaves_json
    FROM scoped_leaves;

    -- 4. Performance Aggregations (Strictly from evaluations table)
    WITH scoped_ids AS (
        SELECT id, COALESCE(NULLIF(department,''),'غير محدد') AS dept
        FROM public.employees
        WHERE role <> 'admin'
          AND COALESCE(company_id, 'default-company') = COALESCE(NULLIF(TRIM(p_company_id), ''), 'default-company')
          AND (v_eff_dept IS NULL OR department = v_eff_dept)
    )
    SELECT jsonb_build_object(
        'avg_score_current', COALESCE(ROUND(AVG(e.percent) FILTER (WHERE e.month = v_month)::NUMERIC, 1), 0),
        'avg_score_prev', COALESCE(ROUND(AVG(e.percent) FILTER (WHERE e.month = v_prev_month)::NUMERIC, 1), 0),
        'eval_count_current', COUNT(*) FILTER (WHERE e.month = v_month),
        'high_performers', COUNT(*) FILTER (WHERE e.month = v_month AND e.percent >= 85),
        'needs_support', COUNT(*) FILTER (WHERE e.month = v_month AND e.percent < 60),
        'by_department', COALESCE((SELECT jsonb_object_agg(dept, avg_s) FROM (
            SELECT s.dept, ROUND(AVG(ev.percent)::NUMERIC, 1) AS avg_s
            FROM public.evaluations ev JOIN scoped_ids s ON s.id = ev.emp_id
            WHERE ev.month = v_month GROUP BY 1
        ) d), '{}'::jsonb)
    ) INTO v_perf_json
    FROM public.evaluations e
    JOIN scoped_ids s ON s.id = e.emp_id;

    -- 5. Payroll Aggregations (STRICTLY ADMIN & HR ONLY — NULL for Managers!)
    IF v_can_payroll THEN
        WITH scoped_emps AS (
            SELECT id, COALESCE(NULLIF(department,''),'غير محدد') AS dept,
                   COALESCE(salary, base_salary, 0) AS salary
            FROM public.employees
            WHERE role <> 'admin'
              AND COALESCE(termination_date, '') = ''
              AND COALESCE(company_id, 'default-company') = COALESCE(NULLIF(TRIM(p_company_id), ''), 'default-company')
              AND (v_eff_dept IS NULL OR department = v_eff_dept)
              AND (NULLIF(TRIM(COALESCE(p_branch, '')), '') IS NULL OR COALESCE(branch, 'الفرع الرئيسي') = p_branch)
              AND (NULLIF(TRIM(COALESCE(p_job_title, '')), '') IS NULL OR COALESCE(job_title, title, '') = p_job_title)
        ),
        monthly_series AS (
            SELECT p.month,
                   (SELECT COALESCE(SUM(se.salary
                        + COALESCE((p.records -> se.id::TEXT ->> 'bonus')::NUMERIC, 0)
                        - COALESCE((p.records -> se.id::TEXT ->> 'penalty')::NUMERIC, 0)
                        - COALESCE((p.records -> se.id::TEXT ->> 'loan')::NUMERIC, 0)), 0)
                    FROM scoped_emps se) AS total_net,
                   (SELECT COALESCE(SUM(COALESCE((p.records -> se.id::TEXT ->> 'bonus')::NUMERIC, 0)), 0) FROM scoped_emps se) AS total_bonus,
                   (SELECT COALESCE(SUM(COALESCE((p.records -> se.id::TEXT ->> 'penalty')::NUMERIC, 0) + COALESCE((p.records -> se.id::TEXT ->> 'loan')::NUMERIC, 0)), 0) FROM scoped_emps se) AS total_deductions
            FROM public.payrolls p
            ORDER BY p.month ASC
            LIMIT 12
        )
        SELECT jsonb_build_object(
            'total_base_payroll', COALESCE(SUM(salary), 0),
            'avg_salary', COALESCE(ROUND(AVG(salary)::NUMERIC, 2), 0),
            'by_department', COALESCE((SELECT jsonb_object_agg(dept, tot) FROM (SELECT dept, SUM(salary) AS tot FROM scoped_emps GROUP BY 1) d), '{}'::jsonb),
            'monthly_series', COALESCE((SELECT jsonb_agg(row_to_json(ms)) FROM monthly_series ms), '[]'::jsonb)
        ) INTO v_payroll_json
        FROM scoped_emps;

        -- Log access to financial intelligence in audit_logs
        INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
        VALUES (v_uid, v_role, 'INTELLIGENCE_FINANCIAL_VIEW', 'intelligence', COALESCE(p_company_id, 'default-company'),
                jsonb_build_object('month', v_month, 'dept', v_eff_dept));
    END IF;

    -- 6. Expiring contracts within 30 days (if compliance patch applied)
    IF to_regclass('public.employment_contracts') IS NOT NULL THEN
        SELECT COUNT(*) INTO v_contracts_exp
        FROM public.employment_contracts
        WHERE COALESCE(company_id, 'default-company') = COALESCE(NULLIF(TRIM(p_company_id), ''), 'default-company')
          AND end_date ~ '^\d{4}-\d{2}-\d{2}$'
          AND TO_DATE(end_date, 'YYYY-MM-DD') BETWEEN CURRENT_DATE AND (CURRENT_DATE + INTERVAL '30 days');
    END IF;

    -- Distinct filter lists
    SELECT jsonb_build_object(
        'departments', COALESCE((SELECT jsonb_agg(DISTINCT department) FROM public.employees WHERE role <> 'admin' AND COALESCE(department,'') <> '' AND (v_role <> 'manager' OR department = v_user_dept)), '[]'::jsonb),
        'branches', COALESCE((SELECT jsonb_agg(DISTINCT COALESCE(branch,'الفرع الرئيسي')) FROM public.employees WHERE role <> 'admin'), '[]'::jsonb),
        'job_titles', COALESCE((SELECT jsonb_agg(DISTINCT COALESCE(job_title, title)) FROM public.employees WHERE role <> 'admin' AND COALESCE(job_title, title, '') <> ''), '[]'::jsonb)
    ) INTO v_filter_meta;

    RETURN jsonb_build_object(
        'ok', true,
        'role', v_role,
        'can_view_payroll', v_can_payroll,
        'scoped_department', v_eff_dept,
        'period', v_month,
        'prev_period', v_prev_month,
        'prev_year_period', v_prev_year,
        'workforce', v_emp_json,
        'attendance_current', v_att_cur,
        'attendance_prev', v_att_prev,
        'leaves', v_leaves_json,
        'performance', v_perf_json,
        'payroll', v_payroll_json,
        'expiring_contracts_30d', v_contracts_exp,
        'filters', v_filter_meta
    );
END;
$$;

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS) POLICIES & GRANTS
-- ============================================================================
ALTER TABLE public.intelligence_settings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_saved_reports  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intelligence_insight_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "intel_settings_select" ON public.intelligence_settings;
CREATE POLICY "intel_settings_select" ON public.intelligence_settings
FOR SELECT TO authenticated USING (public.current_user_role() IN ('admin', 'hr', 'manager'));

DROP POLICY IF EXISTS "intel_settings_admin_write" ON public.intelligence_settings;
CREATE POLICY "intel_settings_admin_write" ON public.intelligence_settings
FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "intel_reports_hr_all" ON public.intelligence_saved_reports;
CREATE POLICY "intel_reports_hr_all" ON public.intelligence_saved_reports
FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS "intel_insights_hr_all" ON public.intelligence_insight_states;
CREATE POLICY "intel_insights_hr_all" ON public.intelligence_insight_states
FOR ALL TO authenticated USING (public.current_user_role() IN ('admin', 'hr', 'manager'))
WITH CHECK (public.current_user_role() IN ('admin', 'hr', 'manager'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.intelligence_settings       TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.intelligence_saved_reports  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.intelligence_insight_states TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_intelligence_snapshot(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
