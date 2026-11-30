-- ============================================================================
-- Vexa HR – Vexa AI Phase 5: Predictive Analytics & Proactive Decision Support
-- Tables: ai_predictions, ai_risk_events, ai_recommendations, ai_scenarios,
--         ai_proactive_alerts
-- RPC: ai_p5_get_historical_series (DB-level RBAC + Multi-Month Aggregations)
-- Non-destructive migration; preserves all Phase 1–4 tables & RPCs.
-- ============================================================================

INSERT INTO public.compliance_companies (id, name)
VALUES ('default-company', 'الشركة الافتراضية - Vexa HR')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 1. Versioned Prediction Snapshots (Append-Only History — Never Overwrites)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_predictions (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         TEXT NOT NULL DEFAULT 'default-company'
                       REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    scope_department   TEXT NOT NULL DEFAULT '',
    prediction_type    TEXT NOT NULL CHECK (prediction_type IN ('workforce', 'turnover', 'attendance', 'payroll')),
    model_version      TEXT NOT NULL DEFAULT 'vexa-stat-v1.0',
    prediction_period  TEXT NOT NULL,
    predicted_value    NUMERIC(14,2),
    range_low          NUMERIC(14,2),
    range_high         NUMERIC(14,2),
    confidence_level   TEXT NOT NULL DEFAULT 'Insufficient Historical Data',
    mape_error         NUMERIC(6,2),
    baseline_mape      NUMERIC(6,2),
    beats_baseline     BOOLEAN DEFAULT false,
    historical_points  INTEGER NOT NULL DEFAULT 0,
    factors            JSONB NOT NULL DEFAULT '[]'::jsonb,
    limitations        TEXT DEFAULT '',
    created_by         UUID,
    created_at         BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_ai_pred_company_type
    ON public.ai_predictions(company_id, prediction_type, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Explainable Risk Events (Deduplicated by company + risk_key)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_risk_events (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          TEXT NOT NULL DEFAULT 'default-company'
                        REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    risk_key            TEXT NOT NULL,
    category            TEXT NOT NULL,
    level               TEXT NOT NULL CHECK (level IN ('Critical', 'High', 'Medium', 'Low', 'Informational')),
    title               TEXT NOT NULL,
    description         TEXT NOT NULL DEFAULT '',
    rule_used           TEXT NOT NULL DEFAULT '',
    supporting_data     JSONB NOT NULL DEFAULT '{}'::jsonb,
    affected_department TEXT DEFAULT '',
    confidence_level    TEXT DEFAULT 'Medium',
    suggested_action    TEXT DEFAULT '',
    status              TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved', 'dismissed')),
    detected_at         BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at          BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE (company_id, risk_key)
);

-- ----------------------------------------------------------------------------
-- 3. Smart Recommendations Lifecycle
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_recommendations (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         TEXT NOT NULL DEFAULT 'default-company'
                       REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    rec_key            TEXT NOT NULL,
    title              TEXT NOT NULL,
    description        TEXT NOT NULL DEFAULT '',
    related_insight    TEXT DEFAULT '',
    priority           TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('critical', 'high', 'medium', 'low')),
    expected_impact    TEXT DEFAULT '',
    required_effort    TEXT DEFAULT 'متوسط',
    suggested_timeline TEXT DEFAULT '30 يوماً',
    responsible_role   TEXT DEFAULT 'HR Manager',
    affected_department TEXT DEFAULT '',
    status             TEXT NOT NULL DEFAULT 'new'
                       CHECK (status IN ('new', 'under_review', 'accepted', 'rejected', 'in_progress', 'completed')),
    linked_task_id     UUID,
    reviewed_by        UUID,
    created_at         BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at         BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE (company_id, rec_key)
);

-- ----------------------------------------------------------------------------
-- 4. Isolated What-If Scenarios (Strictly Separated from Live Operational Data)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_scenarios (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id        TEXT NOT NULL DEFAULT 'default-company'
                      REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    assumptions       JSONB NOT NULL DEFAULT '{}'::jsonb,
    baseline_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    projected_result  JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by        UUID,
    created_at        BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

-- ----------------------------------------------------------------------------
-- 5. Proactive Briefing Alerts (Mark Read / Dismiss / Snooze — Deduplicated)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_proactive_alerts (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   TEXT NOT NULL DEFAULT 'default-company'
                 REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    alert_key    TEXT NOT NULL,
    title        TEXT NOT NULL,
    body         TEXT NOT NULL DEFAULT '',
    priority     TEXT NOT NULL DEFAULT 'medium',
    status       TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'read', 'dismissed', 'snoozed')),
    snooze_until BIGINT DEFAULT NULL,
    created_at   BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at   BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE (company_id, user_id, alert_key)
);

-- ----------------------------------------------------------------------------
-- 6. RPC: Multi-Month Historical Series & Dept Intelligence (Strict DB RBAC)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p5_get_historical_series(
    p_company_id  TEXT DEFAULT 'default-company',
    p_months_back INTEGER DEFAULT 12,
    p_department  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid         UUID := auth.uid();
    v_role        TEXT := public.current_user_role();
    v_user_dept   TEXT := public.current_user_department();
    v_eff_dept    TEXT := NULLIF(TRIM(COALESCE(p_department, '')), '');
    v_can_payroll BOOLEAN := false;
    v_months      INTEGER := LEAST(24, GREATEST(3, COALESCE(p_months_back, 12)));

    v_total_emp   INTEGER := 0;
    v_active_emp  INTEGER := 0;
    v_exits_year  INTEGER := 0;
    v_att_series  JSONB := '[]'::jsonb;
    v_pay_series  JSONB := '[]'::jsonb;
    v_dept_rows   JSONB := '[]'::jsonb;
    v_health_rows JSONB := '[]'::jsonb;
    v_exp_ct_30d  INTEGER := 0;
    v_miss_docs   INTEGER := 0;
    v_pend_leaves INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
    IF v_role = 'employee' THEN
        RAISE EXCEPTION 'Forbidden: Predictive Intelligence Center is restricted to Admin, HR, and Department Managers';
    END IF;

    IF v_role = 'manager' THEN
        v_eff_dept := v_user_dept;
        v_can_payroll := false;
    ELSE
        v_can_payroll := true;
    END IF;

    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE COALESCE(NULLIF(status, ''), 'نشط') IN ('active', 'نشط')),
        COUNT(*) FILTER (WHERE termination_date IS NOT NULL AND termination_date <> '' AND LEFT(termination_date, 4) = TO_CHAR(CURRENT_DATE, 'YYYY'))
    INTO v_total_emp, v_active_emp, v_exits_year
    FROM public.employees
    WHERE role <> 'admin' AND (v_eff_dept IS NULL OR LOWER(COALESCE(department, '')) = LOWER(v_eff_dept));

    -- Monthly Attendance & Late Rate Series (Real records only)
    SELECT COALESCE(jsonb_agg(obj ORDER BY m), '[]'::jsonb) INTO v_att_series
    FROM (
        SELECT LEFT(a.date, 7) AS m,
               jsonb_build_object(
                   'month', LEFT(a.date, 7),
                   'records', COUNT(*),
                   'late_count', COUNT(*) FILTER (WHERE a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15'),
                   'attendance_rate', CASE WHEN v_active_emp > 0 THEN LEAST(100, ROUND((COUNT(*)::NUMERIC / GREATEST(1, v_active_emp * 22)) * 100, 1)) ELSE 0 END,
                   'late_rate', CASE WHEN COUNT(*) > 0 THEN ROUND((COUNT(*) FILTER (WHERE a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15')::NUMERIC / COUNT(*)) * 100, 1) ELSE 0 END
               ) AS obj
        FROM public.attendance a
        JOIN public.employees e ON e.id = a.emp_id
        WHERE a.date ~ '^\d{4}-\d{2}' AND e.role <> 'admin'
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        GROUP BY LEFT(a.date, 7)
        ORDER BY LEFT(a.date, 7) DESC
        LIMIT v_months
    ) s;

    -- Monthly Payroll Series (Admin/HR ONLY!)
    IF v_can_payroll THEN
        SELECT COALESCE(jsonb_agg(obj ORDER BY month), '[]'::jsonb) INTO v_pay_series
        FROM (
            SELECT p.month,
                   jsonb_build_object(
                       'month', p.month,
                       'employees_paid', (SELECT COUNT(*) FROM jsonb_each(p.records)),
                       'total_net', (SELECT COALESCE(SUM(COALESCE((val->>'net')::NUMERIC, 0)), 0) FROM jsonb_each(p.records) AS kv(k, val)),
                       'total_overtime', (SELECT COALESCE(SUM(COALESCE((val->>'overtime')::NUMERIC, 0)), 0) FROM jsonb_each(p.records) AS kv(k, val))
                   ) AS obj
            FROM public.payrolls p
            ORDER BY p.month DESC
            LIMIT v_months
        ) ps;
    END IF;

    -- Department Intelligence Matrix (Payroll excluded for Managers!)
    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_dept_rows
    FROM (
        SELECT jsonb_build_object(
            'department', COALESCE(NULLIF(e.department, ''), 'غير مصنف'),
            'total_employees', COUNT(*),
            'active_employees', COUNT(*) FILTER (WHERE COALESCE(NULLIF(e.status, ''), 'نشط') IN ('active', 'نشط')),
            'exits_year', COUNT(*) FILTER (WHERE e.termination_date IS NOT NULL AND e.termination_date <> '' AND LEFT(e.termination_date, 4) = TO_CHAR(CURRENT_DATE, 'YYYY')),
            'att_records_month', (SELECT COUNT(*) FROM public.attendance a WHERE a.emp_id = ANY(array_agg(e.id)) AND LEFT(a.date, 7) = TO_CHAR(CURRENT_DATE, 'YYYY-MM')),
            'late_records_month', (SELECT COUNT(*) FROM public.attendance a WHERE a.emp_id = ANY(array_agg(e.id)) AND LEFT(a.date, 7) = TO_CHAR(CURRENT_DATE, 'YYYY-MM') AND a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15'),
            'pending_leaves', (SELECT COUNT(*) FROM public.leaves l WHERE l.emp_id = ANY(array_agg(e.id)) AND (l.status ILIKE '%انتظار%' OR l.status ILIKE '%pending%')),
            'payroll_cost', CASE WHEN v_can_payroll THEN COALESCE(SUM(COALESCE(NULLIF(e.salary, 0), e.base_salary)), 0) ELSE NULL END
        ) AS obj
        FROM public.employees e
        WHERE e.role <> 'admin' AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        GROUP BY COALESCE(NULLIF(e.department, ''), 'غير مصنف')
    ) dr;

    -- Recent Health Score Snapshots (for Health Score Delta explanation)
    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_health_rows
    FROM (
        SELECT jsonb_build_object(
            'assessment_date', assessment_date, 'overall_score', overall_score,
            'data_confidence', data_confidence, 'category_scores', category_scores
        ) AS obj
        FROM public.health_score_assessments
        WHERE company_id = p_company_id
        ORDER BY created_at DESC LIMIT 6
    ) hs;

    SELECT COUNT(*) INTO v_exp_ct_30d FROM public.employment_contracts c
    JOIN public.employees e ON e.id = c.emp_id
    WHERE c.company_id = p_company_id AND c.end_date ~ '^\d{4}-\d{2}-\d{2}$'
      AND c.end_date::DATE BETWEEN CURRENT_DATE AND (CURRENT_DATE + 30)
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    SELECT COUNT(*) INTO v_miss_docs FROM public.compliance_documents d
    JOIN public.employees e ON e.id = d.emp_id
    WHERE d.company_id = p_company_id AND d.status IN ('Missing Document', 'Expired')
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    SELECT COUNT(*) INTO v_pend_leaves FROM public.leaves l
    JOIN public.employees e ON e.id = l.emp_id
    WHERE (l.status ILIKE '%انتظار%' OR l.status ILIKE '%pending%')
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    RETURN jsonb_build_object(
        'company_id', p_company_id, 'role', v_role, 'scoped_department', COALESCE(v_eff_dept, ''),
        'can_view_payroll', v_can_payroll,
        'workforce', jsonb_build_object('total_employees', v_total_emp, 'active_employees', v_active_emp, 'exits_year', v_exits_year),
        'attendance_series', v_att_series,
        'payroll_series', v_pay_series,
        'departments', v_dept_rows,
        'health_snapshots', v_health_rows,
        'signals', jsonb_build_object('expiring_contracts_30d', v_exp_ct_30d, 'missing_or_expired_docs', v_miss_docs, 'pending_leaves', v_pend_leaves),
        'updated_at', NOW()
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Row-Level Security (RLS) & Grants
-- ----------------------------------------------------------------------------
ALTER TABLE public.ai_predictions      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_risk_events      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_recommendations  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_scenarios        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_proactive_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_pred_read ON public.ai_predictions;
CREATE POLICY ai_pred_read ON public.ai_predictions FOR SELECT TO authenticated
    USING (public.is_admin_or_hr() OR (public.current_user_role() = 'manager' AND prediction_type <> 'payroll' AND scope_department = public.current_user_department()));
DROP POLICY IF EXISTS ai_pred_write ON public.ai_predictions;
CREATE POLICY ai_pred_write ON public.ai_predictions FOR INSERT TO authenticated WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS ai_risk_read ON public.ai_risk_events;
CREATE POLICY ai_risk_read ON public.ai_risk_events FOR SELECT TO authenticated
    USING (public.is_admin_or_hr() OR (public.current_user_role() = 'manager' AND category <> 'Payroll Risk' AND (affected_department = '' OR affected_department = public.current_user_department())));
DROP POLICY IF EXISTS ai_risk_write ON public.ai_risk_events;
CREATE POLICY ai_risk_write ON public.ai_risk_events FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS ai_rec_read ON public.ai_recommendations;
CREATE POLICY ai_rec_read ON public.ai_recommendations FOR SELECT TO authenticated
    USING (public.is_admin_or_hr() OR (public.current_user_role() = 'manager' AND (affected_department = '' OR affected_department = public.current_user_department())));
DROP POLICY IF EXISTS ai_rec_write ON public.ai_recommendations;
CREATE POLICY ai_rec_write ON public.ai_recommendations FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS ai_scen_all ON public.ai_scenarios;
CREATE POLICY ai_scen_all ON public.ai_scenarios FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS ai_proact_own ON public.ai_proactive_alerts;
CREATE POLICY ai_proact_own ON public.ai_proactive_alerts FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT ON public.ai_predictions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_risk_events      TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_recommendations  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_scenarios        TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_proactive_alerts TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p5_get_historical_series(TEXT, INTEGER, TEXT) TO authenticated;
