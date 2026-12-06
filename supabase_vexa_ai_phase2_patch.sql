-- ============================================================================
-- Vexa HR – Vexa AI Phase 2 (HR Intelligence, Natural Language Queries & Analytics)
-- Non-destructive migration: adds performance indexes and 5 dedicated,
-- role-enforced SECURITY DEFINER PostgreSQL Tool-Calling Functions.
-- Zero arbitrary SQL; never trusts Frontend roles; preserves all Phase 1 objects.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Performance Indexes for Fast HR Aggregations
-- ----------------------------------------------------------------------------
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS termination_date TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_emp_dept_status_join
    ON public.employees(department, status, join_date);

CREATE INDEX IF NOT EXISTS idx_att_date_emp
    ON public.attendance(date, emp_id);

CREATE INDEX IF NOT EXISTS idx_leaves_start_status
    ON public.leaves(start_date, status);

CREATE INDEX IF NOT EXISTS idx_contracts_company_end
    ON public.employment_contracts(company_id, end_date);

-- Optional column on ai_messages to persist visual chart specs & report metadata
ALTER TABLE public.ai_messages
    ADD COLUMN IF NOT EXISTS chart_spec JSONB DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS report_meta JSONB DEFAULT NULL;

-- ----------------------------------------------------------------------------
-- 2. Helper: Count Working Days in Date Range (Excludes Fri/Sat by default)
-- Prevents misleading raw-count comparisons across periods of unequal length!
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_count_working_days(
    p_start DATE,
    p_end   DATE
)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(COUNT(*)::INT, 0)
    FROM pg_catalog.generate_series(p_start, p_end, INTERVAL '1 day') AS d
    WHERE EXTRACT(DOW FROM d) NOT IN (5, 6); -- Sun-Thu Egyptian workweek
$$;

-- ----------------------------------------------------------------------------
-- 3. Tool RPC 1: ai_p2_get_employee_statistics
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p2_get_employee_statistics(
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

    v_total        INTEGER := 0;
    v_active       INTEGER := 0;
    v_new_hires    INTEGER := 0;
    v_exits_year   INTEGER := 0;
    v_exp_contracts INTEGER := 0;
    v_exp_30d      INTEGER := 0;
    v_dept_dist    JSONB := '[]'::jsonb;
    v_new_list     JSONB := '[]'::jsonb;
    v_exp_30d_list JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;

    -- Employee can ONLY inspect own profile summary
    IF v_role = 'employee' THEN
        RETURN jsonb_build_object(
            'authorized', false,
            'scope', 'self',
            'reason', 'بيانات إحصاءات الموظفين متاحة لمديري الأقسام والموارد البشرية فقط.'
        );
    END IF;

    -- Manager is strictly locked to their own department regardless of Frontend input
    IF v_role = 'manager' THEN
        IF v_eff_dept IS NOT NULL AND LOWER(v_eff_dept) <> LOWER(COALESCE(v_user_dept, '')) THEN
            RETURN jsonb_build_object(
                'authorized', false,
                'scope', 'department',
                'reason', 'غير مصرح لمدير القسم بالاطلاع على بيانات قسم آخر (' || v_eff_dept || ').'
            );
        END IF;
        v_eff_dept := v_user_dept;
    END IF;

    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE COALESCE(NULLIF(status, ''), 'نشط') IN ('active', 'نشط')),
        COUNT(*) FILTER (WHERE LEFT(COALESCE(join_date, ''), 7) = v_month),
        COUNT(*) FILTER (WHERE LEFT(COALESCE(termination_date, ''), 4) = LEFT(v_month, 4))
    INTO v_total, v_active, v_new_hires, v_exits_year
    FROM public.employees
    WHERE role <> 'admin'
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(department, '')) = LOWER(v_eff_dept));

    SELECT COALESCE(jsonb_agg(jsonb_build_object('department', dept, 'total', tot, 'active', act)), '[]'::jsonb)
    INTO v_dept_dist
    FROM (
        SELECT COALESCE(NULLIF(department, ''), 'غير مصنف') AS dept,
               COUNT(*) AS tot,
               COUNT(*) FILTER (WHERE COALESCE(NULLIF(status, ''), 'نشط') IN ('active', 'نشط')) AS act
        FROM public.employees
        WHERE role <> 'admin'
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(department, '')) = LOWER(v_eff_dept))
        GROUP BY COALESCE(NULLIF(department, ''), 'غير مصنف')
        ORDER BY COUNT(*) DESC
    ) t;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('name', name, 'department', COALESCE(department, '—'), 'job_title', COALESCE(job_title, '—'), 'join_date', join_date)), '[]'::jsonb)
    INTO v_new_list
    FROM (
        SELECT name, department, job_title, join_date
        FROM public.employees
        WHERE role <> 'admin'
          AND LEFT(COALESCE(join_date, ''), 7) = v_month
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(department, '')) = LOWER(v_eff_dept))
        ORDER BY join_date DESC LIMIT 25
    ) nh;

    SELECT
        COUNT(*) FILTER (WHERE c.end_date ~ '^\d{4}-\d{2}-\d{2}$' AND c.end_date::DATE < CURRENT_DATE),
        COUNT(*) FILTER (WHERE c.end_date ~ '^\d{4}-\d{2}-\d{2}$' AND c.end_date::DATE BETWEEN CURRENT_DATE AND (CURRENT_DATE + 30))
    INTO v_exp_contracts, v_exp_30d
    FROM public.employment_contracts c
    JOIN public.employees e ON e.id = c.emp_id
    WHERE c.company_id = p_company_id
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    SELECT COALESCE(jsonb_agg(jsonb_build_object('emp_name', c.emp_name, 'department', COALESCE(e.department, '—'), 'end_date', c.end_date)), '[]'::jsonb)
    INTO v_exp_30d_list
    FROM (
        SELECT c.emp_name, e.department, c.end_date
        FROM public.employment_contracts c
        JOIN public.employees e ON e.id = c.emp_id
        WHERE c.company_id = p_company_id
          AND c.end_date ~ '^\d{4}-\d{2}-\d{2}$'
          AND c.end_date::DATE BETWEEN CURRENT_DATE AND (CURRENT_DATE + 30)
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        ORDER BY c.end_date ASC LIMIT 25
    ) c;

    RETURN jsonb_build_object(
        'authorized', true,
        'scope', CASE WHEN v_role = 'manager' THEN 'department' ELSE 'company' END,
        'department_filter', COALESCE(v_eff_dept, ''),
        'period', v_month,
        'total_employees', v_total,
        'active_employees', v_active,
        'new_hires_month', v_new_hires,
        'exits_year', v_exits_year,
        'turnover_rate_year', CASE WHEN v_total > 0 THEN ROUND((v_exits_year::NUMERIC / v_total) * 100, 1) ELSE 0 END,
        'expired_contracts', v_exp_contracts,
        'expiring_contracts_30d', v_exp_30d,
        'department_distribution', v_dept_dist,
        'new_hires_list', v_new_list,
        'expiring_contracts_list', v_exp_30d_list,
        'updated_at', NOW()
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Tool RPC 2: ai_p2_get_attendance_summary
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p2_get_attendance_summary(
    p_company_id    TEXT DEFAULT 'default-company',
    p_month         TEXT DEFAULT NULL,
    p_department    TEXT DEFAULT NULL,
    p_min_absent    INTEGER DEFAULT 3,
    p_emp_name      TEXT DEFAULT NULL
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
    v_month       TEXT := COALESCE(NULLIF(TRIM(p_month), ''), TO_CHAR(CURRENT_DATE, 'YYYY-MM'));
    v_start_date  DATE := TO_DATE(v_month || '-01', 'YYYY-MM-DD');
    v_end_date    DATE := LEAST(CURRENT_DATE, (v_start_date + INTERVAL '1 month - 1 day')::DATE);
    v_work_days   INTEGER := GREATEST(1, public.ai_count_working_days(v_start_date, GREATEST(v_start_date, v_end_date)));
    v_today       TEXT := TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD');

    v_active_emp  INTEGER := 0;
    v_today_att   INTEGER := 0;
    v_records     INTEGER := 0;
    v_late        INTEGER := 0;
    v_top_late    JSONB := '[]'::jsonb;
    v_dept_att    JSONB := '[]'::jsonb;
    v_absent_gt   JSONB := '[]'::jsonb;
    v_emp_log     JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;

    -- Employee can ONLY inspect own attendance
    IF v_role = 'employee' THEN
        SELECT COUNT(*), COUNT(*) FILTER (WHERE time ~ '^\d{2}:\d{2}' AND time > '09:15')
        INTO v_records, v_late
        FROM public.attendance WHERE emp_id = v_uid AND LEFT(date, 7) = v_month;

        SELECT COALESCE(jsonb_agg(jsonb_build_object('date', date, 'time', time, 'check_out', COALESCE(check_out_time, '—'))), '[]'::jsonb)
        INTO v_emp_log
        FROM (SELECT date, time, check_out_time FROM public.attendance WHERE emp_id = v_uid AND LEFT(date, 7) = v_month ORDER BY date DESC LIMIT 31) x;

        RETURN jsonb_build_object(
            'authorized', true, 'scope', 'self', 'period', v_month,
            'working_days_in_period', v_work_days, 'records_count', v_records, 'late_count', v_late,
            'attendance_rate', LEAST(100, ROUND((v_records::NUMERIC / v_work_days) * 100, 1)),
            'employee_log', v_emp_log, 'updated_at', NOW()
        );
    END IF;

    IF v_role = 'manager' THEN
        IF v_eff_dept IS NOT NULL AND LOWER(v_eff_dept) <> LOWER(COALESCE(v_user_dept, '')) THEN
            RETURN jsonb_build_object('authorized', false, 'scope', 'department', 'reason', 'غير مصرح لمدير القسم بالاطلاع على حضور قسم آخر.');
        END IF;
        v_eff_dept := v_user_dept;
    END IF;

    SELECT COUNT(*) INTO v_active_emp
    FROM public.employees
    WHERE role <> 'admin' AND COALESCE(NULLIF(status, ''), 'نشط') IN ('active', 'نشط')
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(department, '')) = LOWER(v_eff_dept));

    SELECT COUNT(DISTINCT a.emp_id) INTO v_today_att
    FROM public.attendance a
    JOIN public.employees e ON e.id = a.emp_id
    WHERE a.date = v_today AND e.role <> 'admin'
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    SELECT COUNT(*), COUNT(*) FILTER (WHERE a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15')
    INTO v_records, v_late
    FROM public.attendance a
    JOIN public.employees e ON e.id = a.emp_id
    WHERE LEFT(a.date, 7) = v_month AND e.role <> 'admin'
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    -- Top late employees
    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_top_late
    FROM (
        SELECT jsonb_build_object('name', e.name, 'department', COALESCE(e.department, '—'), 'late_days', COUNT(*)) AS obj
        FROM public.attendance a JOIN public.employees e ON e.id = a.emp_id
        WHERE LEFT(a.date, 7) = v_month AND a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15' AND e.role <> 'admin'
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        GROUP BY e.id, e.name, e.department ORDER BY COUNT(*) DESC LIMIT 10
    ) tl;

    -- Attendance & lateness by department
    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_dept_att
    FROM (
        SELECT jsonb_build_object(
            'department', COALESCE(NULLIF(e.department, ''), 'غير مصنف'),
            'active_employees', COUNT(*),
            'records', (SELECT COUNT(*) FROM public.attendance a WHERE a.emp_id = ANY(array_agg(e.id)) AND LEFT(a.date, 7) = v_month),
            'late_count', (SELECT COUNT(*) FROM public.attendance a WHERE a.emp_id = ANY(array_agg(e.id)) AND LEFT(a.date, 7) = v_month AND a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15')
        ) AS obj
        FROM public.employees e
        WHERE e.role <> 'admin' AND COALESCE(NULLIF(e.status, ''), 'نشط') IN ('active', 'نشط')
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        GROUP BY COALESCE(NULLIF(e.department, ''), 'غير مصنف')
    ) da;

    -- Employees absent > p_min_absent days in elapsed working days
    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_absent_gt
    FROM (
        SELECT jsonb_build_object(
            'name', e.name,
            'department', COALESCE(e.department, '—'),
            'present_days', COUNT(a.id),
            'absent_days', GREATEST(0, v_work_days - COUNT(a.id))
        ) AS obj
        FROM public.employees e
        LEFT JOIN public.attendance a ON a.emp_id = e.id AND LEFT(a.date, 7) = v_month
        WHERE e.role <> 'admin' AND COALESCE(NULLIF(e.status, ''), 'نشط') IN ('active', 'نشط')
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        GROUP BY e.id, e.name, e.department
        HAVING GREATEST(0, v_work_days - COUNT(a.id)) > COALESCE(p_min_absent, 3)
        ORDER BY GREATEST(0, v_work_days - COUNT(a.id)) DESC
        LIMIT 20
    ) ab;

    -- Optional single employee attendance log lookup (scoped)
    IF NULLIF(TRIM(COALESCE(p_emp_name, '')), '') IS NOT NULL THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object('emp_name', e.name, 'date', a.date, 'time', a.time, 'check_out', COALESCE(a.check_out_time, '—'))), '[]'::jsonb)
        INTO v_emp_log
        FROM (
            SELECT e.name, a.date, a.time, a.check_out_time
            FROM public.attendance a JOIN public.employees e ON e.id = a.emp_id
            WHERE LEFT(a.date, 7) = v_month AND e.name ILIKE '%' || TRIM(p_emp_name) || '%'
              AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
            ORDER BY a.date DESC LIMIT 20
        ) x(name, date, time, check_out_time)
        JOIN public.employees e ON e.name = x.name
        JOIN public.attendance a ON a.emp_id = e.id AND a.date = x.date
        LIMIT 20;
    END IF;

    RETURN jsonb_build_object(
        'authorized', true,
        'scope', CASE WHEN v_role = 'manager' THEN 'department' ELSE 'company' END,
        'department_filter', COALESCE(v_eff_dept, ''),
        'period', v_month,
        'working_days_in_period', v_work_days,
        'active_employees', v_active_emp,
        'today_present_count', v_today_att,
        'today_attendance_rate', CASE WHEN v_active_emp > 0 THEN LEAST(100, ROUND((v_today_att::NUMERIC / v_active_emp) * 100, 1)) ELSE 0 END,
        'records_count', v_records,
        'expected_person_days', v_active_emp * v_work_days,
        'attendance_rate', CASE WHEN v_active_emp > 0 THEN LEAST(100, ROUND((v_records::NUMERIC / GREATEST(1, v_active_emp * v_work_days)) * 100, 1)) ELSE 0 END,
        'late_count', v_late,
        'late_rate', CASE WHEN v_records > 0 THEN ROUND((v_late::NUMERIC / v_records) * 100, 1) ELSE 0 END,
        'top_late', v_top_late,
        'by_department', v_dept_att,
        'absent_more_than_threshold', v_absent_gt,
        'employee_log', v_emp_log,
        'updated_at', NOW()
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Tool RPC 3: ai_p2_get_leave_statistics
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p2_get_leave_statistics(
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
    v_uid         UUID := auth.uid();
    v_role        TEXT := public.current_user_role();
    v_user_dept   TEXT := public.current_user_department();
    v_eff_dept    TEXT := NULLIF(TRIM(COALESCE(p_department, '')), '');
    v_month       TEXT := COALESCE(NULLIF(TRIM(p_month), ''), TO_CHAR(CURRENT_DATE, 'YYYY-MM'));
    v_year        TEXT := LEFT(v_month, 4);

    v_pending_cnt INTEGER := 0;
    v_used_month  INTEGER := 0;
    v_pend_list   JSONB := '[]'::jsonb;
    v_by_dept     JSONB := '[]'::jsonb;
    v_low_bal     JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;

    IF v_role = 'employee' THEN
        SELECT COALESCE(SUM(duration), 0) INTO v_used_month
        FROM public.leaves WHERE emp_id = v_uid AND LEFT(start_date, 4) = v_year AND status ILIKE '%موافقة%';
        RETURN jsonb_build_object(
            'authorized', true, 'scope', 'self', 'period', v_month,
            'used_days_year', v_used_month, 'remaining_annual_est', GREATEST(0, 21 - v_used_month), 'updated_at', NOW()
        );
    END IF;

    IF v_role = 'manager' THEN
        IF v_eff_dept IS NOT NULL AND LOWER(v_eff_dept) <> LOWER(COALESCE(v_user_dept, '')) THEN
            RETURN jsonb_build_object('authorized', false, 'scope', 'department', 'reason', 'غير مصرح لمدير القسم بالاطلاع على إجازات قسم آخر.');
        END IF;
        v_eff_dept := v_user_dept;
    END IF;

    SELECT COUNT(*) INTO v_pending_cnt
    FROM public.leaves l JOIN public.employees e ON e.id = l.emp_id
    WHERE (l.status ILIKE '%انتظار%' OR l.status ILIKE '%pending%')
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    SELECT COALESCE(SUM(l.duration), 0) INTO v_used_month
    FROM public.leaves l JOIN public.employees e ON e.id = l.emp_id
    WHERE LEFT(l.start_date, 7) = v_month
      AND (l.status ILIKE '%موافقة%' OR l.status ILIKE '%معتمد%' OR l.status ILIKE '%approved%')
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_pend_list
    FROM (
        SELECT jsonb_build_object('emp_name', l.emp_name, 'department', COALESCE(e.department, '—'), 'type', l.type, 'start_date', l.start_date, 'duration', l.duration, 'status', l.status) AS obj
        FROM public.leaves l JOIN public.employees e ON e.id = l.emp_id
        WHERE (l.status ILIKE '%انتظار%' OR l.status ILIKE '%pending%')
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        ORDER BY l.start_date ASC LIMIT 20
    ) pl;

    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_by_dept
    FROM (
        SELECT jsonb_build_object('department', COALESCE(NULLIF(e.department, ''), 'غير مصنف'), 'requests', COUNT(*), 'days', COALESCE(SUM(l.duration), 0)) AS obj
        FROM public.leaves l JOIN public.employees e ON e.id = l.emp_id
        WHERE LEFT(l.start_date, 4) = v_year
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        GROUP BY COALESCE(NULLIF(e.department, ''), 'غير مصنف')
        ORDER BY COUNT(*) DESC
    ) bd;

    -- Employees with low remaining annual leave balance (<= 5 days out of 21 statutory baseline)
    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_low_bal
    FROM (
        SELECT jsonb_build_object(
            'name', e.name, 'department', COALESCE(e.department, '—'),
            'used_days', COALESCE(SUM(l.duration), 0),
            'remaining_days', GREATEST(0, 21 - COALESCE(SUM(l.duration), 0))
        ) AS obj
        FROM public.employees e
        LEFT JOIN public.leaves l ON l.emp_id = e.id AND LEFT(l.start_date, 4) = v_year AND (l.status ILIKE '%موافقة%' OR l.status ILIKE '%معتمد%' OR l.status ILIKE '%approved%')
        WHERE e.role <> 'admin' AND COALESCE(NULLIF(e.status, ''), 'نشط') IN ('active', 'نشط')
          AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept))
        GROUP BY e.id, e.name, e.department
        HAVING GREATEST(0, 21 - COALESCE(SUM(l.duration), 0)) <= 5
        ORDER BY GREATEST(0, 21 - COALESCE(SUM(l.duration), 0)) ASC LIMIT 20
    ) lb;

    RETURN jsonb_build_object(
        'authorized', true, 'scope', CASE WHEN v_role = 'manager' THEN 'department' ELSE 'company' END,
        'period', v_month, 'pending_requests_count', v_pending_cnt, 'used_days_month', v_used_month,
        'pending_list', v_pend_list, 'by_department', v_by_dept, 'low_balance_employees', v_low_bal, 'updated_at', NOW()
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Tool RPC 4: ai_p2_get_payroll_summary (STRICTLY Admin & HR ONLY!)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p2_get_payroll_summary(
    p_company_id TEXT DEFAULT 'default-company',
    p_month      TEXT DEFAULT NULL,
    p_prev_month TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid        UUID := auth.uid();
    v_role       TEXT := public.current_user_role();
    v_month      TEXT := COALESCE(NULLIF(TRIM(p_month), ''), TO_CHAR(CURRENT_DATE, 'YYYY-MM'));
    v_prev       TEXT := COALESCE(NULLIF(TRIM(p_prev_month), ''), TO_CHAR((TO_DATE(v_month || '-01', 'YYYY-MM-DD') - INTERVAL '1 month'), 'YYYY-MM'));

    v_cur_net    NUMERIC := 0;
    v_prev_net   NUMERIC := 0;
    v_cur_cnt    INTEGER := 0;
    v_avg_sal    NUMERIC := 0;
    v_by_dept    JSONB := '[]'::jsonb;
    v_delta_pct  NUMERIC := NULL;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;

    -- Strict backend enforcement: NEVER expose payroll totals to managers or employees
    IF v_role NOT IN ('admin', 'hr') THEN
        RETURN jsonb_build_object(
            'authorized', false,
            'reason', 'غير مصرح: تحليلات وتكاليف الرواتب مقتصرة على مدير النظام ومسؤولي الموارد البشرية (Admin / HR) فقط.'
        );
    END IF;

    SELECT COUNT(*), COALESCE(SUM(COALESCE((val->>'net')::NUMERIC, 0)), 0)
    INTO v_cur_cnt, v_cur_net
    FROM public.payrolls p, LATERAL jsonb_each(p.records) AS kv(k, val)
    WHERE p.month = v_month;

    SELECT COALESCE(SUM(COALESCE((val->>'net')::NUMERIC, 0)), 0)
    INTO v_prev_net
    FROM public.payrolls p, LATERAL jsonb_each(p.records) AS kv(k, val)
    WHERE p.month = v_prev;

    SELECT COALESCE(ROUND(AVG(COALESCE(NULLIF(salary, 0), base_salary))::NUMERIC, 2), 0)
    INTO v_avg_sal
    FROM public.employees WHERE role <> 'admin' AND COALESCE(NULLIF(status, ''), 'نشط') IN ('active', 'نشط');

    SELECT COALESCE(jsonb_agg(obj), '[]'::jsonb) INTO v_by_dept
    FROM (
        SELECT jsonb_build_object(
            'department', COALESCE(NULLIF(e.department, ''), 'غير مصنف'),
            'employees', COUNT(*),
            'total_salary', COALESCE(SUM(COALESCE(NULLIF(e.salary, 0), e.base_salary)), 0),
            'avg_salary', COALESCE(ROUND(AVG(COALESCE(NULLIF(e.salary, 0), e.base_salary))::NUMERIC, 2), 0)
        ) AS obj
        FROM public.employees e
        WHERE e.role <> 'admin' AND COALESCE(NULLIF(e.status, ''), 'نشط') IN ('active', 'نشط')
        GROUP BY COALESCE(NULLIF(e.department, ''), 'غير مصنف')
        ORDER BY SUM(COALESCE(NULLIF(e.salary, 0), e.base_salary)) DESC
    ) pd;

    IF v_prev_net > 0 THEN
        v_delta_pct := ROUND(((v_cur_net - v_prev_net) / v_prev_net) * 100, 1);
    END IF;

    -- Audit financial query
    INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    VALUES (v_uid, v_role, 'VEXA_AI_PAYROLL_QUERY', 'payrolls', v_month, jsonb_build_object('company_id', p_company_id));

    RETURN jsonb_build_object(
        'authorized', true, 'period', v_month, 'prev_period', v_prev,
        'employees_paid', v_cur_cnt, 'total_net_current', v_cur_net, 'total_net_prev', v_prev_net,
        'delta_amount', v_cur_net - v_prev_net, 'delta_percent', v_delta_pct,
        'unusual_variance', (v_delta_pct IS NOT NULL AND ABS(v_delta_pct) >= 15),
        'average_salary', v_avg_sal, 'by_department', v_by_dept, 'updated_at', NOW()
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Tool RPC 5: ai_p2_compare_periods (Working-Day Normalized Smart Comparison)
-- Supports: month_vs_month, quarter_vs_quarter, year_vs_year, smart_gps_before_after
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p2_compare_periods(
    p_company_id TEXT DEFAULT 'default-company',
    p_mode       TEXT DEFAULT 'month_vs_month',
    p_period_a   TEXT DEFAULT NULL,
    p_period_b   TEXT DEFAULT NULL,
    p_department TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid       UUID := auth.uid();
    v_role      TEXT := public.current_user_role();
    v_user_dept TEXT := public.current_user_department();
    v_eff_dept  TEXT := NULLIF(TRIM(COALESCE(p_department, '')), '');

    v_a_start   DATE;
    v_a_end     DATE;
    v_b_start   DATE;
    v_b_end     DATE;
    v_wd_a      INTEGER;
    v_wd_b      INTEGER;
    v_active    INTEGER := 0;
    v_rec_a     INTEGER := 0;
    v_late_a    INTEGER := 0;
    v_rec_b     INTEGER := 0;
    v_late_b    INTEGER := 0;
    v_rate_a    NUMERIC := 0;
    v_rate_b    NUMERIC := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
    IF v_role = 'employee' THEN
        RETURN jsonb_build_object('authorized', false, 'reason', 'مقارنات الفترات على مستوى الأقسام والشركة متاحة للمديرين وHR فقط.');
    END IF;
    IF v_role = 'manager' THEN
        v_eff_dept := v_user_dept;
    END IF;

    IF p_mode = 'year_vs_year' THEN
        v_a_start := DATE_TRUNC('year', CURRENT_DATE)::DATE;
        v_a_end   := CURRENT_DATE;
        v_b_start := (v_a_start - INTERVAL '1 year')::DATE;
        v_b_end   := (v_a_end - INTERVAL '1 year')::DATE;
    ELSIF p_mode = 'quarter_vs_quarter' THEN
        v_a_start := DATE_TRUNC('quarter', CURRENT_DATE)::DATE;
        v_a_end   := CURRENT_DATE;
        v_b_start := (v_a_start - INTERVAL '3 months')::DATE;
        v_b_end   := (v_a_start - INTERVAL '1 day')::DATE;
    ELSE
        -- Default month_vs_month (uses p_period_a / p_period_b YYYY-MM if supplied)
        v_a_start := TO_DATE(COALESCE(NULLIF(TRIM(p_period_a), ''), TO_CHAR(CURRENT_DATE, 'YYYY-MM')) || '-01', 'YYYY-MM-DD');
        v_a_end   := LEAST(CURRENT_DATE, (v_a_start + INTERVAL '1 month - 1 day')::DATE);
        v_b_start := TO_DATE(COALESCE(NULLIF(TRIM(p_period_b), ''), TO_CHAR(v_a_start - INTERVAL '1 month', 'YYYY-MM')) || '-01', 'YYYY-MM-DD');
        v_b_end   := (v_b_start + INTERVAL '1 month - 1 day')::DATE;
    END IF;

    v_wd_a := GREATEST(1, public.ai_count_working_days(v_a_start, GREATEST(v_a_start, v_a_end)));
    v_wd_b := GREATEST(1, public.ai_count_working_days(v_b_start, GREATEST(v_b_start, v_b_end)));

    SELECT COUNT(*) INTO v_active
    FROM public.employees
    WHERE role <> 'admin' AND COALESCE(NULLIF(status, ''), 'نشط') IN ('active', 'نشط')
      AND (v_eff_dept IS NULL OR LOWER(COALESCE(department, '')) = LOWER(v_eff_dept));

    SELECT COUNT(*), COUNT(*) FILTER (WHERE a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15')
    INTO v_rec_a, v_late_a
    FROM public.attendance a JOIN public.employees e ON e.id = a.emp_id
    WHERE a.date ~ '^\d{4}-\d{2}-\d{2}$' AND a.date::DATE BETWEEN v_a_start AND v_a_end
      AND e.role <> 'admin' AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    SELECT COUNT(*), COUNT(*) FILTER (WHERE a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15')
    INTO v_rec_b, v_late_b
    FROM public.attendance a JOIN public.employees e ON e.id = a.emp_id
    WHERE a.date ~ '^\d{4}-\d{2}-\d{2}$' AND a.date::DATE BETWEEN v_b_start AND v_b_end
      AND e.role <> 'admin' AND (v_eff_dept IS NULL OR LOWER(COALESCE(e.department, '')) = LOWER(v_eff_dept));

    v_rate_a := CASE WHEN v_active > 0 THEN LEAST(100, ROUND((v_rec_a::NUMERIC / (v_active * v_wd_a)) * 100, 1)) ELSE 0 END;
    v_rate_b := CASE WHEN v_active > 0 THEN LEAST(100, ROUND((v_rec_b::NUMERIC / (v_active * v_wd_b)) * 100, 1)) ELSE 0 END;

    RETURN jsonb_build_object(
        'authorized', true, 'mode', p_mode, 'department_filter', COALESCE(v_eff_dept, ''),
        'period_a', jsonb_build_object('start', v_a_start, 'end', v_a_end, 'working_days', v_wd_a, 'records', v_rec_a, 'late', v_late_a, 'attendance_rate', v_rate_a),
        'period_b', jsonb_build_object('start', v_b_start, 'end', v_b_end, 'working_days', v_wd_b, 'records', v_rec_b, 'late', v_late_b, 'attendance_rate', v_rate_b),
        'rate_delta', ROUND(v_rate_a - v_rate_b, 1),
        'direction', CASE WHEN v_rate_a > v_rate_b THEN 'up' WHEN v_rate_a < v_rate_b THEN 'down' ELSE 'flat' END,
        'updated_at', NOW()
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Grants
-- ----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.ai_count_working_days(DATE, DATE)                         TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p2_get_employee_statistics(TEXT, TEXT, TEXT)           TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p2_get_attendance_summary(TEXT, TEXT, TEXT, INT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p2_get_leave_statistics(TEXT, TEXT, TEXT)              TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p2_get_payroll_summary(TEXT, TEXT, TEXT)               TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p2_compare_periods(TEXT, TEXT, TEXT, TEXT, TEXT)       TO authenticated;
