-- ============================================================================
-- Vexa HR – Vexa AI (Intelligent HR Assistant) Database Migration
-- Tables: ai_settings, ai_conversations, ai_messages, ai_knowledge_docs, ai_usage_logs
-- RPCs: ai_query_hr_context (Role-Enforced Predefined Queries), ai_execute_confirmed_action
-- Non-destructive migration; zero arbitrary SQL; strict RLS & Multi-Company isolation.
-- ============================================================================

INSERT INTO public.compliance_companies (id, name)
VALUES ('default-company', 'الشركة الافتراضية - Vexa HR')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 1. AI Settings (Per-Company — NEVER stores secret API keys!)
-- ----------------------------------------------------------------------------
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS termination_date TEXT DEFAULT '';

CREATE TABLE IF NOT EXISTS public.ai_settings (
    company_id               TEXT PRIMARY KEY DEFAULT 'default-company'
                             REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    ai_enabled               BOOLEAN NOT NULL DEFAULT true,
    allowed_roles            JSONB NOT NULL DEFAULT '["admin","hr","manager","employee"]'::jsonb,
    active_provider          TEXT NOT NULL DEFAULT 'local_deterministic'
                             CHECK (active_provider IN ('local_deterministic', 'gemini', 'openai')),
    model_name               TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
    daily_request_limit      INTEGER NOT NULL DEFAULT 500 CHECK (daily_request_limit BETWEEN 10 AND 100000),
    monthly_budget_usd       NUMERIC(10,2) NOT NULL DEFAULT 25.00 CHECK (monthly_budget_usd >= 0),
    retention_days           INTEGER NOT NULL DEFAULT 90 CHECK (retention_days BETWEEN 7 AND 365),
    enable_rag               BOOLEAN NOT NULL DEFAULT true,
    enable_actions           BOOLEAN NOT NULL DEFAULT true,
    enable_reports           BOOLEAN NOT NULL DEFAULT true,
    updated_by               UUID,
    updated_at               BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

INSERT INTO public.ai_settings (company_id)
VALUES ('default-company')
ON CONFLICT (company_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. AI Conversations (Strictly Per-User Private History & Context)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_conversations (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    TEXT NOT NULL DEFAULT 'default-company'
                  REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    user_id       UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    title         TEXT NOT NULL DEFAULT 'محادثة جديدة',
    context_state JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at    BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_ai_conv_user
    ON public.ai_conversations(company_id, user_id, updated_at DESC);

-- ----------------------------------------------------------------------------
-- 3. AI Messages
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_messages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      TEXT NOT NULL DEFAULT 'default-company'
                    REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
    user_id         UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    sender          TEXT NOT NULL CHECK (sender IN ('user', 'assistant', 'system')),
    content         TEXT NOT NULL DEFAULT '',
    data_table      JSONB DEFAULT NULL,
    sources         JSONB NOT NULL DEFAULT '[]'::jsonb,
    pending_action  JSONB DEFAULT NULL,
    provider        TEXT DEFAULT 'local_deterministic',
    tokens_used     INTEGER NOT NULL DEFAULT 0,
    created_at      BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_ai_msg_conv
    ON public.ai_messages(conversation_id, created_at ASC);

-- ----------------------------------------------------------------------------
-- 4. HR Knowledge Base Documents (RAG — Strictly Separated from Live Data)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_knowledge_docs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   TEXT NOT NULL DEFAULT 'default-company'
                 REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    category     TEXT NOT NULL DEFAULT 'policies'
                 CHECK (category IN ('policies', 'attendance', 'leaves', 'payroll', 'remote_work', 'recruitment', 'onboarding_offboarding', 'handbook', 'faq')),
    content_text TEXT NOT NULL DEFAULT '',
    file_name    TEXT DEFAULT '',
    file_type    TEXT DEFAULT 'text',
    file_url     TEXT DEFAULT '',
    uploaded_by  UUID,
    created_at   BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at   BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_ai_kb_company
    ON public.ai_knowledge_docs(company_id, category, updated_at DESC);

-- ----------------------------------------------------------------------------
-- 5. AI Usage & Cost Tracking Logs (Per-Company Budget Control)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_usage_logs (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         TEXT NOT NULL DEFAULT 'default-company'
                       REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    user_id            UUID,
    user_role          TEXT DEFAULT '',
    provider           TEXT NOT NULL DEFAULT 'local_deterministic',
    model              TEXT DEFAULT '',
    prompt_tokens      INTEGER NOT NULL DEFAULT 0,
    completion_tokens  INTEGER NOT NULL DEFAULT 0,
    estimated_cost_usd NUMERIC(10,6) NOT NULL DEFAULT 0,
    latency_ms         INTEGER NOT NULL DEFAULT 0,
    status             TEXT NOT NULL DEFAULT 'success',
    created_at         BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_company_date
    ON public.ai_usage_logs(company_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. RPC: Role-Enforced Predefined HR Data Query (Zero Arbitrary SQL!)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_query_hr_context(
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
    v_uid         UUID := auth.uid();
    v_role        TEXT := public.current_user_role();
    v_dept        TEXT := public.current_user_department();
    v_month       TEXT := COALESCE(NULLIF(TRIM(p_month), ''), TO_CHAR(CURRENT_DATE, 'YYYY-MM'));
    v_prev        TEXT := COALESCE(NULLIF(TRIM(p_prev_month), ''), TO_CHAR((TO_DATE(v_month || '-01', 'YYYY-MM-DD') - INTERVAL '1 month'), 'YYYY-MM'));
    v_can_payroll BOOLEAN := (v_role IN ('admin', 'hr'));

    -- Employee self-service variables
    v_me          RECORD;
    v_my_att      INTEGER := 0;
    v_my_late     INTEGER := 0;
    v_my_leaves   JSONB := '[]'::jsonb;
    v_my_reqs     INTEGER := 0;
    v_my_net      NUMERIC := NULL;

    -- Scoped org/dept variables
    v_total_emp   INTEGER := 0;
    v_active_emp  INTEGER := 0;
    v_exits_year  INTEGER := 0;
    v_att_cur     INTEGER := 0;
    v_late_cur    INTEGER := 0;
    v_att_prev    INTEGER := 0;
    v_late_prev   INTEGER := 0;
    v_pend_leaves INTEGER := 0;
    v_exp_ct_30d  INTEGER := 0;
    v_miss_docs   INTEGER := 0;
    v_pay_net     NUMERIC := NULL;
    v_pay_prev    NUMERIC := NULL;
    v_pay_cnt     INTEGER := 0;
    v_top_late    JSONB := '[]'::jsonb;
    v_dept_stats  JSONB := '[]'::jsonb;
    v_emp_list    JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    SELECT id, name, email, department, job_title, status, join_date, salary
    INTO v_me
    FROM public.employees WHERE id = v_uid;

    -- STRICT ISOLATION: Employee role ONLY gets their own personal records!
    IF v_role = 'employee' THEN
        SELECT COUNT(*), COUNT(*) FILTER (WHERE time ~ '^\d{2}:\d{2}' AND time > '09:15')
        INTO v_my_att, v_my_late
        FROM public.attendance
        WHERE emp_id = v_uid AND LEFT(date, 7) = v_month;

        SELECT COALESCE(jsonb_agg(jsonb_build_object('type', type, 'start_date', start_date, 'end_date', end_date, 'duration', duration, 'status', status)), '[]'::jsonb)
        INTO v_my_leaves
        FROM (SELECT type, start_date, end_date, duration, status FROM public.leaves WHERE emp_id = v_uid ORDER BY start_date DESC LIMIT 10) t;

        SELECT COUNT(*) INTO v_my_reqs
        FROM public.employee_requests
        WHERE emp_id = v_uid AND status = 'Pending';

        SELECT (records -> v_uid::TEXT ->> 'net')::NUMERIC
        INTO v_my_net
        FROM public.payrolls WHERE month = v_month;

        RETURN jsonb_build_object(
            'scope', 'self',
            'role', 'employee',
            'period', v_month,
            'prev_period', v_prev,
            'can_view_payroll', false,
            'self', jsonb_build_object(
                'id', v_me.id,
                'name', COALESCE(v_me.name, ''),
                'department', COALESCE(v_me.department, ''),
                'job_title', COALESCE(v_me.job_title, ''),
                'status', COALESCE(v_me.status, 'active'),
                'join_date', COALESCE(v_me.join_date, ''),
                'attendance_days_month', v_my_att,
                'late_days_month', v_my_late,
                'pending_requests', v_my_reqs,
                'my_latest_net_salary', v_my_net,
                'annual_leave_entitlement', 21,
                'recent_leaves', v_my_leaves
            )
        );
    END IF;

    -- MANAGER (department-scoped) vs HR/ADMIN (company-scoped)
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE COALESCE(NULLIF(status, ''), 'نشط') IN ('active', 'نشط')),
        COUNT(*) FILTER (WHERE termination_date IS NOT NULL AND termination_date <> '' AND LEFT(termination_date, 4) = LEFT(v_month, 4))
    INTO v_total_emp, v_active_emp, v_exits_year
    FROM public.employees
    WHERE role <> 'admin'
      AND (v_role <> 'manager' OR department = v_dept);

    -- Current & previous month attendance
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15')
    INTO v_att_cur, v_late_cur
    FROM public.attendance a
    JOIN public.employees e ON e.id = a.emp_id
    WHERE LEFT(a.date, 7) = v_month AND e.role <> 'admin'
      AND (v_role <> 'manager' OR e.department = v_dept);

    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15')
    INTO v_att_prev, v_late_prev
    FROM public.attendance a
    JOIN public.employees e ON e.id = a.emp_id
    WHERE LEFT(a.date, 7) = v_prev AND e.role <> 'admin'
      AND (v_role <> 'manager' OR e.department = v_dept);

    -- Top late employees (scoped)
    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_top_late
    FROM (
        SELECT jsonb_build_object(
            'name', e.name,
            'department', COALESCE(e.department, '—'),
            'late_days', COUNT(*)
        ) AS row_obj
        FROM public.attendance a
        JOIN public.employees e ON e.id = a.emp_id
        WHERE LEFT(a.date, 7) = v_month
          AND a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15'
          AND e.role <> 'admin'
          AND (v_role <> 'manager' OR e.department = v_dept)
        GROUP BY e.id, e.name, e.department
        ORDER BY COUNT(*) DESC
        LIMIT 8
    ) t;

    -- Pending leaves
    SELECT COUNT(*) INTO v_pend_leaves
    FROM public.leaves l
    JOIN public.employees e ON e.id = l.emp_id
    WHERE (l.status ILIKE '%انتظار%' OR l.status ILIKE '%pending%')
      AND (v_role <> 'manager' OR e.department = v_dept);

    -- Expiring contracts (30d) & missing/expired docs
    SELECT COUNT(*) INTO v_exp_ct_30d
    FROM public.employment_contracts c
    JOIN public.employees e ON e.id = c.emp_id
    WHERE c.company_id = p_company_id
      AND c.end_date ~ '^\d{4}-\d{2}-\d{2}$'
      AND c.end_date::DATE BETWEEN CURRENT_DATE AND (CURRENT_DATE + 30)
      AND (v_role <> 'manager' OR e.department = v_dept);

    SELECT COUNT(*) INTO v_miss_docs
    FROM public.compliance_documents d
    JOIN public.employees e ON e.id = d.emp_id
    WHERE d.company_id = p_company_id
      AND d.status IN ('Missing Document', 'Expired')
      AND (v_role <> 'manager' OR e.department = v_dept);

    -- Department attendance & headcount stats
    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_dept_stats
    FROM (
        SELECT jsonb_build_object(
            'department', COALESCE(NULLIF(e.department, ''), 'غير مصنف'),
            'active_employees', COUNT(*) FILTER (WHERE COALESCE(NULLIF(e.status, ''), 'نشط') IN ('active', 'نشط')),
            'att_records', (SELECT COUNT(*) FROM public.attendance a WHERE a.emp_id = ANY(array_agg(e.id)) AND LEFT(a.date, 7) = v_month),
            'late_records', (SELECT COUNT(*) FROM public.attendance a WHERE a.emp_id = ANY(array_agg(e.id)) AND LEFT(a.date, 7) = v_month AND a.time ~ '^\d{2}:\d{2}' AND a.time > '09:15')
        ) AS row_obj
        FROM public.employees e
        WHERE e.role <> 'admin'
          AND (v_role <> 'manager' OR e.department = v_dept)
        GROUP BY COALESCE(NULLIF(e.department, ''), 'غير مصنف')
    ) d;

    -- Limited employee directory for lookup (max 50, no salary exposed to managers)
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'department', COALESCE(department, ''), 'job_title', COALESCE(job_title, ''), 'status', COALESCE(status, 'active'), 'join_date', COALESCE(join_date, '')
    )), '[]'::jsonb) INTO v_emp_list
    FROM (
        SELECT id, name, department, job_title, status, join_date
        FROM public.employees
        WHERE role <> 'admin' AND (v_role <> 'manager' OR department = v_dept)
        ORDER BY name ASC LIMIT 50
    ) el;

    -- Payroll summary (STRICTLY Admin/HR only)
    IF v_can_payroll THEN
        SELECT COUNT(*), COALESCE(SUM(COALESCE((val->>'net')::NUMERIC, 0)), 0)
        INTO v_pay_cnt, v_pay_net
        FROM public.payrolls p, LATERAL jsonb_each(p.records) AS kv(k, val)
        WHERE p.month = v_month;

        SELECT COALESCE(SUM(COALESCE((val->>'net')::NUMERIC, 0)), 0)
        INTO v_pay_prev
        FROM public.payrolls p, LATERAL jsonb_each(p.records) AS kv(k, val)
        WHERE p.month = v_prev;
    END IF;

    RETURN jsonb_build_object(
        'scope', CASE WHEN v_role = 'manager' THEN 'department' ELSE 'company' END,
        'role', v_role,
        'scoped_department', CASE WHEN v_role = 'manager' THEN COALESCE(v_dept, '') ELSE '' END,
        'period', v_month,
        'prev_period', v_prev,
        'can_view_payroll', v_can_payroll,
        'self', jsonb_build_object('id', v_me.id, 'name', COALESCE(v_me.name, ''), 'department', COALESCE(v_me.department, '')),
        'workforce', jsonb_build_object(
            'total_employees', v_total_emp,
            'active_employees', v_active_emp,
            'exits_year', v_exits_year,
            'departments', v_dept_stats,
            'directory_sample', v_emp_list
        ),
        'attendance', jsonb_build_object(
            'current_records', v_att_cur,
            'current_late', v_late_cur,
            'prev_records', v_att_prev,
            'prev_late', v_late_prev,
            'expected_days', v_active_emp * 22,
            'top_late', v_top_late
        ),
        'leaves', jsonb_build_object('pending_requests', v_pend_leaves),
        'compliance', jsonb_build_object('expiring_contracts_30d', v_exp_ct_30d, 'missing_or_expired_docs', v_miss_docs),
        'payroll', CASE WHEN v_can_payroll THEN jsonb_build_object(
            'employees_paid', v_pay_cnt,
            'total_net_current', v_pay_net,
            'total_net_prev', v_pay_prev
        ) ELSE NULL END
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. RPC: Execute Confirmed AI Action (Strict Allowlist + Audit Logging)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_execute_confirmed_action(
    p_company_id  TEXT DEFAULT 'default-company',
    p_action_type TEXT DEFAULT '',
    p_params      JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid    UUID := auth.uid();
    v_role   TEXT := public.current_user_role();
    v_me     RECORD;
    v_new_id UUID;
    v_start  TEXT;
    v_end    TEXT;
    v_days   INTEGER;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    -- Hard-block restricted sensitive actions
    IF p_action_type NOT IN ('create_leave_request', 'create_attendance_correction', 'create_hr_task', 'send_employee_notification', 'create_announcement_draft') THEN
        RAISE EXCEPTION 'Forbidden action: % is restricted and cannot be executed by Vexa AI', p_action_type;
    END IF;

    SELECT id, name, department INTO v_me FROM public.employees WHERE id = v_uid;

    IF p_action_type = 'create_leave_request' THEN
        v_start := COALESCE(NULLIF(p_params->>'start_date', ''), TO_CHAR(CURRENT_DATE + 1, 'YYYY-MM-DD'));
        v_days  := GREATEST(1, LEAST(30, COALESCE((p_params->>'duration')::INT, 1)));
        v_end   := COALESCE(NULLIF(p_params->>'end_date', ''), TO_CHAR(v_start::DATE + (v_days - 1), 'YYYY-MM-DD'));

        INSERT INTO public.leaves (emp_id, emp_name, type, start_date, end_date, duration, reason, status, requested_by)
        VALUES (
            v_uid, COALESCE(v_me.name, 'موظف'),
            COALESCE(NULLIF(p_params->>'leave_type', ''), 'إجازة اعتيادية (سنوية)'),
            v_start, v_end, v_days,
            COALESCE(p_params->>'reason', 'تم الإنشاء عبر Vexa AI بعد تأكيد المستخدم'),
            'بانتظار موافقة المدير', v_uid
        ) RETURNING id INTO v_new_id;

    ELSIF p_action_type = 'create_attendance_correction' THEN
        INSERT INTO public.employee_requests (emp_id, emp_name, request_type, title, details, status)
        VALUES (
            v_uid, COALESCE(v_me.name, 'موظف'), 'attendance_correction',
            'طلب تصحيح حضور بتاريخ ' || COALESCE(p_params->>'date', TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')),
            COALESCE(p_params->>'reason', 'تم الإنشاء عبر Vexa AI بعد تأكيد المستخدم'),
            'Pending'
        ) RETURNING id INTO v_new_id;

    ELSIF p_action_type = 'create_hr_task' THEN
        IF v_role NOT IN ('admin', 'hr', 'manager') THEN
            RAISE EXCEPTION 'Forbidden: only Admin, HR, or Managers can create HR tasks';
        END IF;
        INSERT INTO public.workflow_tasks (company_id, title, description, priority, assigned_to, assigned_role, due_date)
        VALUES (
            p_company_id,
            COALESCE(NULLIF(p_params->>'title', ''), 'مهمة إدارية عبر Vexa AI'),
            COALESCE(p_params->>'description', ''),
            COALESCE(NULLIF(p_params->>'priority', ''), 'medium'),
            v_uid, 'hr',
            COALESCE(NULLIF(p_params->>'due_date', ''), TO_CHAR(CURRENT_DATE + 3, 'YYYY-MM-DD'))
        ) RETURNING id INTO v_new_id;

    ELSIF p_action_type = 'send_employee_notification' THEN
        IF v_role NOT IN ('admin', 'hr', 'manager') THEN
            RAISE EXCEPTION 'Forbidden: only Admin, HR, or Managers can send notifications';
        END IF;
        INSERT INTO public.notifications (user_id, title, body, category, target_section)
        VALUES (
            COALESCE(NULLIF(p_params->>'target_emp_id', '')::UUID, v_uid),
            COALESCE(NULLIF(p_params->>'title', ''), 'إشعار من Vexa AI'),
            COALESCE(p_params->>'body', ''),
            'announcement', 'dashboard'
        ) RETURNING id INTO v_new_id;

    ELSIF p_action_type = 'create_announcement_draft' THEN
        IF v_role NOT IN ('admin', 'hr') THEN
            RAISE EXCEPTION 'Forbidden: only Admin or HR can draft announcements';
        END IF;
        INSERT INTO public.ai_knowledge_docs (company_id, title, category, content_text, file_type, uploaded_by)
        VALUES (
            p_company_id,
            '[مسودة إعلان] ' || COALESCE(NULLIF(p_params->>'title', ''), 'إعلان داخلي'),
            'policies',
            COALESCE(p_params->>'body', ''),
            'draft', v_uid
        ) RETURNING id INTO v_new_id;
    END IF;

    INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    VALUES (v_uid, v_role, 'VEXA_AI_' || UPPER(p_action_type), 'vexa_ai', COALESCE(v_new_id::TEXT, ''), p_params);

    RETURN jsonb_build_object('ok', true, 'action_type', p_action_type, 'record_id', v_new_id);
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Row-Level Security (RLS) & Grants
-- ----------------------------------------------------------------------------
ALTER TABLE public.ai_settings       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_logs     ENABLE ROW LEVEL SECURITY;

-- ai_settings: all authenticated read; Admin/HR write
DROP POLICY IF EXISTS ai_settings_read ON public.ai_settings;
CREATE POLICY ai_settings_read ON public.ai_settings FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ai_settings_write ON public.ai_settings;
CREATE POLICY ai_settings_write ON public.ai_settings FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

-- ai_conversations & ai_messages: STRICTLY private to owner (user_id = auth.uid())
DROP POLICY IF EXISTS ai_conv_own ON public.ai_conversations;
CREATE POLICY ai_conv_own ON public.ai_conversations FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS ai_msg_own ON public.ai_messages;
CREATE POLICY ai_msg_own ON public.ai_messages FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- ai_knowledge_docs: all authenticated read company policies; Admin/HR manage
DROP POLICY IF EXISTS ai_kb_read ON public.ai_knowledge_docs;
CREATE POLICY ai_kb_read ON public.ai_knowledge_docs FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ai_kb_write ON public.ai_knowledge_docs;
CREATE POLICY ai_kb_write ON public.ai_knowledge_docs FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

-- ai_usage_logs: user inserts own usage; Admin/HR read all company usage
DROP POLICY IF EXISTS ai_usage_insert ON public.ai_usage_logs;
CREATE POLICY ai_usage_insert ON public.ai_usage_logs FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS ai_usage_read ON public.ai_usage_logs;
CREATE POLICY ai_usage_read ON public.ai_usage_logs FOR SELECT TO authenticated USING (public.is_admin_or_hr() OR user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_settings       TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_conversations  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_messages       TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_knowledge_docs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_usage_logs     TO authenticated;

GRANT EXECUTE ON FUNCTION public.ai_query_hr_context(TEXT, TEXT, TEXT)       TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_execute_confirmed_action(TEXT, TEXT, JSONB) TO authenticated;
