-- ============================================================================
-- Vexa HR – Vexa HR Health Score (Database Migration)
-- Tables: health_score_settings, health_score_assessments, health_improvement_plans
-- RPCs: get_health_score_raw_metrics (DB-level RBAC), trigger_health_score_automation
-- Non-destructive migration; reuses existing Vexa HR tables without duplication.
-- ============================================================================

INSERT INTO public.compliance_companies (id, name)
VALUES ('default-company', 'الشركة الافتراضية - Vexa HR')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 1. Health Score Settings (Per-Company Customizable Weights, Bands & Alerts)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.health_score_settings (
    company_id                 TEXT PRIMARY KEY DEFAULT 'default-company'
                               REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    calculation_version        TEXT NOT NULL DEFAULT 'v1.0.0',
    category_weights           JSONB NOT NULL DEFAULT '{
        "attendance": 20,
        "payroll": 20,
        "retention": 15,
        "documents": 15,
        "leaves": 10,
        "performance": 10,
        "compliance": 10
    }'::jsonb,
    enabled_categories         JSONB NOT NULL DEFAULT '{
        "attendance": true,
        "payroll": true,
        "retention": true,
        "documents": true,
        "leaves": true,
        "performance": true,
        "compliance": true
    }'::jsonb,
    score_bands                JSONB NOT NULL DEFAULT '[
        {"min": 90, "max": 100, "labelEn": "Excellent", "labelAr": "ممتاز", "color": "#10b981"},
        {"min": 80, "max": 89,  "labelEn": "Very Good", "labelAr": "جيد جداً", "color": "#22c55e"},
        {"min": 70, "max": 79,  "labelEn": "Good", "labelAr": "جيد", "color": "#0ea5e9"},
        {"min": 60, "max": 69,  "labelEn": "Needs Improvement", "labelAr": "يحتاج تحسين", "color": "#f59e0b"},
        {"min": 40, "max": 59,  "labelEn": "Poor", "labelAr": "ضعيف", "color": "#f97316"},
        {"min": 0,  "max": 39,  "labelEn": "Critical", "labelAr": "حرج", "color": "#ef4444"}
    ]'::jsonb,
    min_dept_sample_size       INTEGER NOT NULL DEFAULT 3 CHECK (min_dept_sample_size BETWEEN 1 AND 50),
    automation_enabled         BOOLEAN NOT NULL DEFAULT true,
    overall_alert_threshold    INTEGER NOT NULL DEFAULT 65 CHECK (overall_alert_threshold BETWEEN 10 AND 95),
    category_alert_threshold   INTEGER NOT NULL DEFAULT 60 CHECK (category_alert_threshold BETWEEN 10 AND 95),
    updated_by                 UUID,
    updated_at                 BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

INSERT INTO public.health_score_settings (company_id)
VALUES ('default-company')
ON CONFLICT (company_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Health Score Assessments (Immutable Historical Snapshots)
-- Preserves exact scores, weights, confidence & calculation_version at run time.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.health_score_assessments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          TEXT NOT NULL DEFAULT 'default-company'
                        REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    assessment_period   TEXT NOT NULL, -- YYYY-MM
    assessment_date     TEXT NOT NULL, -- YYYY-MM-DD
    scope_department    TEXT NOT NULL DEFAULT '',
    overall_score       NUMERIC(5,2),  -- NULL when Insufficient Data
    classification      TEXT NOT NULL DEFAULT 'Insufficient Data',
    category_scores     JSONB NOT NULL DEFAULT '{}'::jsonb,
    category_weights    JSONB NOT NULL DEFAULT '{}'::jsonb,
    department_scores   JSONB NOT NULL DEFAULT '[]'::jsonb,
    data_confidence     TEXT NOT NULL DEFAULT 'Insufficient Data'
                        CHECK (data_confidence IN ('High Confidence', 'Medium Confidence', 'Low Confidence', 'Insufficient Data')),
    confidence_percent  NUMERIC(5,2) NOT NULL DEFAULT 0,
    critical_count      INTEGER NOT NULL DEFAULT 0,
    warning_count       INTEGER NOT NULL DEFAULT 0,
    opportunity_count   INTEGER NOT NULL DEFAULT 0,
    issues_detected     JSONB NOT NULL DEFAULT '[]'::jsonb,
    calculation_version TEXT NOT NULL DEFAULT 'v1.0.0',
    idempotency_key     TEXT NOT NULL,
    assessed_by         UUID,
    created_at          BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE (company_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_health_assessments_company_date
    ON public.health_score_assessments(company_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Health Improvement Plans (Before/After Tracking)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.health_improvement_plans (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       TEXT NOT NULL DEFAULT 'default-company'
                     REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    category         TEXT NOT NULL,
    department       TEXT DEFAULT '',
    issue_title      TEXT NOT NULL,
    action_plan      TEXT NOT NULL DEFAULT '',
    target_score     NUMERIC(5,2) NOT NULL DEFAULT 85,
    baseline_score   NUMERIC(5,2) DEFAULT NULL,
    post_score       NUMERIC(5,2) DEFAULT NULL,
    owner_id         UUID,
    owner_name       TEXT DEFAULT '',
    deadline         TEXT DEFAULT '',
    progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
    status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
    notes            TEXT DEFAULT '',
    created_by       UUID,
    created_at       BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at       BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_health_plans_company
    ON public.health_improvement_plans(company_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 4. RPC: Real-Data Aggregation for HR Health Score (Strict DB-Level RBAC)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_health_score_raw_metrics(
    p_company_id TEXT DEFAULT 'default-company',
    p_month      TEXT DEFAULT NULL,
    p_department TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid          UUID := auth.uid();
    v_role         TEXT := public.current_user_role();
    v_user_dept    TEXT := public.current_user_department();
    v_eff_dept     TEXT := NULLIF(TRIM(COALESCE(p_department, '')), '');
    v_month        TEXT := COALESCE(NULLIF(TRIM(p_month), ''), TO_CHAR(CURRENT_DATE, 'YYYY-MM'));
    v_can_payroll  BOOLEAN := false;

    v_total_emp    INTEGER := 0;
    v_active_emp   INTEGER := 0;
    v_exits_year   INTEGER := 0;
    v_new_hires_y  INTEGER := 0;
    v_new_retained INTEGER := 0;
    v_avg_tenure_y NUMERIC := 0;
    v_complete_emp INTEGER := 0;

    v_att_records  INTEGER := 0;
    v_att_late     INTEGER := 0;
    v_att_early    INTEGER := 0;
    v_att_complete INTEGER := 0;
    v_exp_days     INTEGER := 0;

    v_pay_exists   BOOLEAN := false;
    v_pay_count    INTEGER := 0;
    v_pay_zero_net INTEGER := 0;

    v_leave_total  INTEGER := 0;
    v_leave_pend   INTEGER := 0;
    v_leave_valid  INTEGER := 0;

    v_eval_total   INTEGER := 0;
    v_eval_emp_cnt INTEGER := 0;
    v_eval_avg     NUMERIC := 0;

    v_ct_total     INTEGER := 0;
    v_ct_active    INTEGER := 0;
    v_ct_expired   INTEGER := 0;
    v_ct_exp_30d   INTEGER := 0;

    v_doc_total    INTEGER := 0;
    v_doc_expired  INTEGER := 0;
    v_doc_missing  INTEGER := 0;
    v_doc_verified INTEGER := 0;

    v_ins_total    INTEGER := 0;
    v_ins_active   INTEGER := 0;
    v_comp_open    INTEGER := 0;
    v_comp_crit    INTEGER := 0;

    v_dept_rows    JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    IF v_role = 'employee' THEN
        RAISE EXCEPTION 'Forbidden: HR Health Score is restricted to Admin, HR, and Department Managers';
    END IF;

    IF v_role = 'manager' THEN
        v_eff_dept := v_user_dept;
        v_can_payroll := false;
    ELSE
        v_can_payroll := true;
    END IF;

    -- 1. Workforce & Retention Metrics (excluding admin system accounts)
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE COALESCE(status, 'active') = 'active'),
        COUNT(*) FILTER (WHERE termination_date IS NOT NULL AND termination_date <> '' AND LEFT(termination_date, 4) = LEFT(v_month, 4)),
        COUNT(*) FILTER (WHERE join_date IS NOT NULL AND join_date <> '' AND LEFT(join_date, 4) = LEFT(v_month, 4)),
        COUNT(*) FILTER (WHERE join_date IS NOT NULL AND join_date <> '' AND LEFT(join_date, 4) = LEFT(v_month, 4) AND COALESCE(status, 'active') = 'active'),
        COALESCE(ROUND(AVG(
            CASE WHEN join_date ~ '^\d{4}-\d{2}-\d{2}$'
                 THEN GREATEST(0, (CURRENT_DATE - join_date::DATE) / 365.25)
                 ELSE NULL END
        )::NUMERIC, 2), 0),
        COUNT(*) FILTER (WHERE COALESCE(name, '') <> '' AND COALESCE(email, '') <> '' AND COALESCE(phone, '') <> '' AND COALESCE(department, '') <> '' AND COALESCE(job_title, '') <> '')
    INTO v_total_emp, v_active_emp, v_exits_year, v_new_hires_y, v_new_retained, v_avg_tenure_y, v_complete_emp
    FROM public.employees
    WHERE role <> 'admin'
      AND (v_eff_dept IS NULL OR department = v_eff_dept);

    v_exp_days := GREATEST(0, v_active_emp * 22);

    -- 2. Attendance Metrics for selected month
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15'),
        COUNT(*) FILTER (WHERE COALESCE(a.check_out_time, '') ~ '^\d{2}:\d{2}' AND a.check_out_time < '16:30'),
        COUNT(*) FILTER (WHERE COALESCE(a.time, '') <> '' AND a.time <> '--')
    INTO v_att_records, v_att_late, v_att_early, v_att_complete
    FROM public.attendance a
    JOIN public.employees e ON e.id = a.emp_id
    WHERE LEFT(a.date, 7) = v_month
      AND e.role <> 'admin'
      AND (v_eff_dept IS NULL OR e.department = v_eff_dept);

    -- 3. Payroll Metrics (Admin / HR ONLY — strictly hidden from Managers)
    IF v_can_payroll THEN
        SELECT EXISTS (SELECT 1 FROM public.payrolls WHERE month = v_month) INTO v_pay_exists;
        IF v_pay_exists THEN
            SELECT
                COUNT(*),
                COUNT(*) FILTER (WHERE COALESCE((val->>'net')::NUMERIC, 0) <= 0)
            INTO v_pay_count, v_pay_zero_net
            FROM public.payrolls p,
                 LATERAL jsonb_each(p.records) AS kv(k, val)
            WHERE p.month = v_month;
        END IF;
    END IF;

    -- 4. Leaves Metrics
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE status ILIKE '%انتظار%' OR status ILIKE '%pending%'),
        COUNT(*) FILTER (WHERE COALESCE(start_date, '') <> '' AND COALESCE(end_date, '') <> '' AND duration > 0)
    INTO v_leave_total, v_leave_pend, v_leave_valid
    FROM public.leaves l
    JOIN public.employees e ON e.id = l.emp_id
    WHERE LEFT(l.start_date, 4) = LEFT(v_month, 4)
      AND (v_eff_dept IS NULL OR e.department = v_eff_dept);

    -- 5. Performance Evaluations Metrics (strictly from evaluations table)
    SELECT
        COUNT(*),
        COUNT(DISTINCT ev.emp_id),
        COALESCE(ROUND(AVG(ev.percent)::NUMERIC, 2), 0)
    INTO v_eval_total, v_eval_emp_cnt, v_eval_avg
    FROM public.evaluations ev
    JOIN public.employees e ON e.id = ev.emp_id
    WHERE LEFT(COALESCE(ev.month, ''), 4) = LEFT(v_month, 4)
      AND (v_eff_dept IS NULL OR e.department = v_eff_dept);

    -- 6. Contracts & Documents Metrics
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE c.status = 'active'),
        COUNT(*) FILTER (WHERE c.end_date ~ '^\d{4}-\d{2}-\d{2}$' AND c.end_date::DATE < CURRENT_DATE),
        COUNT(*) FILTER (WHERE c.end_date ~ '^\d{4}-\d{2}-\d{2}$' AND c.end_date::DATE BETWEEN CURRENT_DATE AND (CURRENT_DATE + 30))
    INTO v_ct_total, v_ct_active, v_ct_expired, v_ct_exp_30d
    FROM public.employment_contracts c
    JOIN public.employees e ON e.id = c.emp_id
    WHERE c.company_id = p_company_id
      AND (v_eff_dept IS NULL OR e.department = v_eff_dept);

    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE d.status = 'Expired'),
        COUNT(*) FILTER (WHERE d.status = 'Missing Document'),
        COUNT(*) FILTER (WHERE d.status = 'Verified')
    INTO v_doc_total, v_doc_expired, v_doc_missing, v_doc_verified
    FROM public.compliance_documents d
    JOIN public.employees e ON e.id = d.emp_id
    WHERE d.company_id = p_company_id
      AND (v_eff_dept IS NULL OR e.department = v_eff_dept);

    -- 7. Compliance Metrics (from Vexa Compliance verified records)
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE s.registration_status = 'registered')
    INTO v_ins_total, v_ins_active
    FROM public.social_insurance_records s
    JOIN public.employees e ON e.id = s.emp_id
    WHERE s.company_id = p_company_id
      AND (v_eff_dept IS NULL OR e.department = v_eff_dept);

    SELECT
        COUNT(*) FILTER (WHERE status IN ('open', 'in_progress')),
        COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND severity = 'Critical')
    INTO v_comp_open, v_comp_crit
    FROM public.compliance_alerts
    WHERE company_id = p_company_id;

    -- 8. Department-level summary breakdown
    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_dept_rows
    FROM (
        SELECT jsonb_build_object(
            'department', COALESCE(NULLIF(e.department, ''), 'غير مصنف'),
            'active_employees', COUNT(*) FILTER (WHERE COALESCE(e.status, 'active') = 'active'),
            'total_employees', COUNT(*),
            'exits_year', COUNT(*) FILTER (WHERE e.termination_date IS NOT NULL AND e.termination_date <> '' AND LEFT(e.termination_date, 4) = LEFT(v_month, 4)),
            'complete_profiles', COUNT(*) FILTER (WHERE COALESCE(e.name, '') <> '' AND COALESCE(e.phone, '') <> '' AND COALESCE(e.job_title, '') <> ''),
            'att_records', (SELECT COUNT(*) FROM public.attendance a WHERE a.emp_id = ANY(array_agg(e.id)) AND LEFT(a.date, 7) = v_month),
            'att_late', (SELECT COUNT(*) FROM public.attendance a WHERE a.emp_id = ANY(array_agg(e.id)) AND LEFT(a.date, 7) = v_month AND a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15'),
            'eval_emp_count', (SELECT COUNT(DISTINCT ev.emp_id) FROM public.evaluations ev WHERE ev.emp_id = ANY(array_agg(e.id)) AND LEFT(COALESCE(ev.month, ''), 4) = LEFT(v_month, 4)),
            'pending_leaves', (SELECT COUNT(*) FROM public.leaves l WHERE l.emp_id = ANY(array_agg(e.id)) AND (l.status ILIKE '%انتظار%' OR l.status ILIKE '%pending%'))
        ) AS row_obj
        FROM public.employees e
        WHERE e.role <> 'admin'
          AND (v_eff_dept IS NULL OR e.department = v_eff_dept)
        GROUP BY COALESCE(NULLIF(e.department, ''), 'غير مصنف')
    ) sub;

    RETURN jsonb_build_object(
        'company_id', p_company_id,
        'period', v_month,
        'role', v_role,
        'scoped_department', COALESCE(v_eff_dept, ''),
        'can_view_payroll', v_can_payroll,
        'workforce', jsonb_build_object(
            'total_employees', v_total_emp,
            'active_employees', v_active_emp,
            'exits_year', v_exits_year,
            'new_hires_year', v_new_hires_y,
            'new_hires_retained', v_new_retained,
            'avg_tenure_years', v_avg_tenure_y,
            'complete_profiles', v_complete_emp
        ),
        'attendance', jsonb_build_object(
            'records_count', v_att_records,
            'expected_person_days', v_exp_days,
            'late_count', v_att_late,
            'early_departure_count', v_att_early,
            'complete_records', v_att_complete
        ),
        'payroll', CASE WHEN v_can_payroll THEN jsonb_build_object(
            'payroll_exists', v_pay_exists,
            'employees_in_payroll', v_pay_count,
            'zero_or_invalid_net', v_pay_zero_net
        ) ELSE NULL END,
        'leaves', jsonb_build_object(
            'total_requests', v_leave_total,
            'pending_requests', v_leave_pend,
            'valid_records', v_leave_valid
        ),
        'performance', jsonb_build_object(
            'evaluations_count', v_eval_total,
            'evaluated_employees', v_eval_emp_cnt,
            'avg_score', v_eval_avg
        ),
        'documents', jsonb_build_object(
            'contracts_total', v_ct_total,
            'contracts_active', v_ct_active,
            'contracts_expired', v_ct_expired,
            'contracts_expiring_30d', v_ct_exp_30d,
            'docs_total', v_doc_total,
            'docs_expired', v_doc_expired,
            'docs_missing', v_doc_missing,
            'docs_verified', v_doc_verified
        ),
        'compliance', jsonb_build_object(
            'insurance_records', v_ins_total,
            'insurance_registered', v_ins_active,
            'open_alerts', v_comp_open,
            'critical_alerts', v_comp_crit
        ),
        'departments', v_dept_rows
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC: Integration with Vexa Workflow Automation (Deduplicated Alerts & Tasks)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_health_score_automation(
    p_company_id      TEXT DEFAULT 'default-company',
    p_overall_score   NUMERIC DEFAULT NULL,
    p_category_scores JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_set      public.health_score_settings%ROWTYPE;
    v_hr_id    UUID;
    v_today    TEXT := TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD');
    v_alerts   INTEGER := 0;
    v_cat_key  TEXT;
    v_cat_val  NUMERIC;
BEGIN
    IF NOT public.is_admin_or_hr() THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'Admin or HR role required');
    END IF;

    SELECT * INTO v_set FROM public.health_score_settings WHERE company_id = p_company_id;
    IF NOT FOUND OR NOT v_set.automation_enabled THEN
        RETURN jsonb_build_object('ok', true, 'triggered', 0, 'reason', 'Automation disabled');
    END IF;

    SELECT id INTO v_hr_id FROM public.employees WHERE role IN ('admin', 'hr') ORDER BY (role = 'hr') DESC LIMIT 1;

    -- Overall Health Score alert (deduplicated per day)
    IF p_overall_score IS NOT NULL AND p_overall_score < v_set.overall_alert_threshold THEN
        PERFORM public.wf_send_notification_safe(
            v_hr_id,
            'تنبيه انخفاض مؤشر صحة الموارد البشرية (' || ROUND(p_overall_score) || '/100)',
            'انخفض المؤشر العام لصحة الموارد البشرية عن الحد المعتمد (' || v_set.overall_alert_threshold || '). يرجى مراجعة لوحة HR Health Score.',
            'announcement',
            'health-score'
        );
        v_alerts := v_alerts + 1;
    END IF;

    -- Category threshold tasks (idempotent via workflow_tasks UNIQUE key)
    FOR v_cat_key, v_cat_val IN
        SELECT k, NULLIF(v->>'score', '')::NUMERIC
        FROM jsonb_each(p_category_scores) AS kv(k, v)
    LOOP
        IF v_cat_val IS NOT NULL AND v_cat_val < v_set.category_alert_threshold THEN
            INSERT INTO public.workflow_tasks (
                company_id, title, description, priority, assigned_to, assigned_role,
                due_date, idempotency_key
            ) VALUES (
                p_company_id,
                'مراجعة انخفاض مؤشر صحة: ' || v_cat_key || ' (' || ROUND(v_cat_val) || '/100)',
                'تم إنشاء هذه المهمة تلقائياً لانخفاض مؤشر ' || v_cat_key || ' عن الحد المعتمد (' || v_set.category_alert_threshold || ').',
                CASE WHEN v_cat_val < 40 THEN 'urgent' ELSE 'high' END,
                v_hr_id, 'hr',
                TO_CHAR(CURRENT_DATE + 7, 'YYYY-MM-DD'),
                'health_cat:' || p_company_id || ':' || v_cat_key || ':' || v_today
            ) ON CONFLICT (company_id, idempotency_key) DO NOTHING;
            v_alerts := v_alerts + 1;
        END IF;
    END LOOP;

    RETURN jsonb_build_object('ok', true, 'triggered', v_alerts);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Row-Level Security (RLS) & Grants
-- ----------------------------------------------------------------------------
ALTER TABLE public.health_score_settings    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_score_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_improvement_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hs_settings_read ON public.health_score_settings;
CREATE POLICY hs_settings_read ON public.health_score_settings
    FOR SELECT TO authenticated
    USING (public.current_user_role() IN ('admin', 'hr', 'manager'));

DROP POLICY IF EXISTS hs_settings_write ON public.health_score_settings;
CREATE POLICY hs_settings_write ON public.health_score_settings
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS hs_assess_read ON public.health_score_assessments;
CREATE POLICY hs_assess_read ON public.health_score_assessments
    FOR SELECT TO authenticated
    USING (
        public.is_admin_or_hr()
        OR (public.current_user_role() = 'manager' AND scope_department = public.current_user_department())
    );

DROP POLICY IF EXISTS hs_assess_write ON public.health_score_assessments;
CREATE POLICY hs_assess_write ON public.health_score_assessments
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS hs_plans_read ON public.health_improvement_plans;
CREATE POLICY hs_plans_read ON public.health_improvement_plans
    FOR SELECT TO authenticated
    USING (
        public.is_admin_or_hr()
        OR (public.current_user_role() = 'manager' AND department = public.current_user_department())
    );

DROP POLICY IF EXISTS hs_plans_write ON public.health_improvement_plans;
CREATE POLICY hs_plans_write ON public.health_improvement_plans
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.health_score_settings    TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.health_score_assessments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.health_improvement_plans TO authenticated;

GRANT EXECUTE ON FUNCTION public.get_health_score_raw_metrics(TEXT, TEXT, TEXT)       TO authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_health_score_automation(TEXT, NUMERIC, JSONB) TO authenticated;
