-- ============================================================================
-- Vexa HR – Vexa AI Phase 4: Intelligent Actions, Task Execution & HR Operations
-- Tables: ai_action_settings, ai_action_requests (Single-use expiring tokens,
--         idempotency keys, optimistic concurrency, multi-step tracking)
-- RPCs: ai_p4_propose_action, ai_p4_confirm_and_execute_action, ai_p4_cancel_action
-- Non-destructive migration; integrates directly with existing Vexa HR tables.
-- ============================================================================

INSERT INTO public.compliance_companies (id, name)
VALUES ('default-company', 'الشركة الافتراضية - Vexa HR')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 1. AI Action Settings (Per-Company Action Enablement, Roles & Token TTL)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_action_settings (
    company_id               TEXT PRIMARY KEY DEFAULT 'default-company'
                             REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    actions_enabled          BOOLEAN NOT NULL DEFAULT true,
    confirmation_ttl_minutes INTEGER NOT NULL DEFAULT 10 CHECK (confirmation_ttl_minutes BETWEEN 1 AND 60),
    action_rules             JSONB NOT NULL DEFAULT '{
        "create_leave_request":         {"enabled": true, "roles": ["admin","hr","manager","employee"]},
        "cancel_leave_request":         {"enabled": true, "roles": ["admin","hr","manager","employee"]},
        "create_attendance_correction": {"enabled": true, "roles": ["admin","hr","manager","employee"]},
        "update_employee_safe_field":   {"enabled": true, "roles": ["admin","hr","manager"]},
        "create_hr_task":               {"enabled": true, "roles": ["admin","hr","manager"]},
        "send_internal_announcement":   {"enabled": true, "roles": ["admin","hr"]},
        "create_kb_draft":              {"enabled": true, "roles": ["admin","hr"]},
        "create_workflow_draft":        {"enabled": true, "roles": ["admin","hr"]},
        "prepare_onboarding_plan":      {"enabled": true, "roles": ["admin","hr"]}
    }'::jsonb,
    updated_by               UUID,
    updated_at               BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

INSERT INTO public.ai_action_settings (company_id)
VALUES ('default-company')
ON CONFLICT (company_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. AI Action Requests & Execution History (Single-Use Expiring Tokens)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_action_requests (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id            TEXT NOT NULL DEFAULT 'default-company'
                          REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    user_id               UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    user_role             TEXT NOT NULL DEFAULT 'employee',
    user_name             TEXT DEFAULT '',
    action_type           TEXT NOT NULL,
    action_label          TEXT NOT NULL DEFAULT '',
    target_entity_type    TEXT DEFAULT '',
    target_record_id      TEXT DEFAULT '',
    target_emp_name       TEXT DEFAULT '',
    current_data          JSONB NOT NULL DEFAULT '{}'::jsonb,
    requested_params      JSONB NOT NULL DEFAULT '{}'::jsonb,
    confirmed_params      JSONB DEFAULT NULL,
    steps_plan            JSONB NOT NULL DEFAULT '[]'::jsonb,
    steps_completed       JSONB NOT NULL DEFAULT '[]'::jsonb,
    confirmation_token    UUID UNIQUE NOT NULL DEFAULT gen_random_uuid(),
    token_used            BOOLEAN NOT NULL DEFAULT false,
    expires_at            BIGINT NOT NULL,
    idempotency_key       TEXT NOT NULL,
    status                TEXT NOT NULL DEFAULT 'pending_confirmation'
                          CHECK (status IN ('pending_confirmation', 'in_progress', 'completed', 'failed', 'cancelled', 'expired')),
    execution_result      JSONB DEFAULT NULL,
    error_details         TEXT DEFAULT '',
    requested_at          BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    confirmed_at          BIGINT DEFAULT NULL,
    executed_at           BIGINT DEFAULT NULL,
    UNIQUE (company_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_actions_company_user
    ON public.ai_action_requests(company_id, user_id, requested_at DESC);

-- ----------------------------------------------------------------------------
-- 3. RPC: Propose Action (Validates RBAC, Fetches Current Data, Issues Token)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p4_propose_action(
    p_company_id      TEXT DEFAULT 'default-company',
    p_action_type     TEXT DEFAULT '',
    p_target_emp_id   UUID DEFAULT NULL,
    p_params          JSONB DEFAULT '{}'::jsonb,
    p_idempotency_key TEXT DEFAULT NULL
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
    v_me          RECORD;
    v_target      RECORD;
    v_set         public.ai_action_settings%ROWTYPE;
    v_rule        JSONB;
    v_ttl_ms      BIGINT := 600000;
    v_now         BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
    v_idem        TEXT := COALESCE(NULLIF(TRIM(p_idempotency_key), ''), p_action_type || ':' || v_uid::TEXT || ':' || v_now::TEXT);
    v_current     JSONB := '{}'::jsonb;
    v_target_name TEXT := '';
    v_target_id   TEXT := '';
    v_label       TEXT := p_action_type;
    v_steps       JSONB := '[]'::jsonb;
    v_req_row     public.ai_action_requests%ROWTYPE;
    v_rcpt_cnt    INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;

    -- Check per-company action settings & RBAC allowlist
    SELECT * INTO v_set FROM public.ai_action_settings WHERE company_id = p_company_id;
    IF FOUND AND NOT v_set.actions_enabled THEN
        RAISE EXCEPTION 'AI Actions are disabled for this company';
    END IF;
    v_ttl_ms := COALESCE(v_set.confirmation_ttl_minutes, 10) * 60000;
    v_rule := COALESCE(v_set.action_rules -> p_action_type, 'null'::jsonb);

    IF v_rule IS NULL OR v_rule = 'null'::jsonb OR COALESCE((v_rule->>'enabled')::BOOLEAN, false) = false THEN
        RAISE EXCEPTION 'Forbidden or disabled action: %', p_action_type;
    END IF;

    IF NOT (COALESCE(v_rule->'roles', '[]'::jsonb) ? v_role) THEN
        RAISE EXCEPTION 'Forbidden: role (%) cannot propose action (%)', v_role, p_action_type;
    END IF;

    SELECT id, name, department INTO v_me FROM public.employees WHERE id = v_uid;

    -- Fetch current state for preview & optimistic concurrency check
    IF p_action_type = 'update_employee_safe_field' THEN
        v_label := 'تعديل بيانات موظف مسموح بها';
        IF p_target_emp_id IS NULL THEN RAISE EXCEPTION 'Target employee ID required'; END IF;
        SELECT id, name, department, job_title, phone INTO v_target FROM public.employees WHERE id = p_target_emp_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Target employee not found'; END IF;
        IF v_role = 'manager' AND LOWER(COALESCE(v_target.department, '')) <> LOWER(COALESCE(v_user_dept, '')) THEN
            RAISE EXCEPTION 'Forbidden: manager cannot update employee in another department';
        END IF;
        v_target_name := v_target.name;
        v_target_id := v_target.id::TEXT;
        v_current := jsonb_build_object('job_title', COALESCE(v_target.job_title, ''), 'phone', COALESCE(v_target.phone, ''));

    ELSIF p_action_type = 'send_internal_announcement' THEN
        v_label := 'إرسال إعلان/إشعار داخلي للموظفين';
        SELECT COUNT(*) INTO v_rcpt_cnt
        FROM public.employees
        WHERE role <> 'admin'
          AND (NULLIF(COALESCE(p_params->>'department', ''), '') IS NULL OR LOWER(department) = LOWER(p_params->>'department'));
        v_current := jsonb_build_object('recipient_count', v_rcpt_cnt, 'target_department', COALESCE(NULLIF(p_params->>'department', ''), 'جميع الموظفين'));

    ELSIF p_action_type = 'prepare_onboarding_plan' THEN
        v_label := 'خطة تعيين موظف جديد (متعددة الخطوات)';
        v_target_name := COALESCE(p_params->>'emp_name', 'موظف جديد');
        v_steps := jsonb_build_array(
            jsonb_build_object('step', 1, 'key', 'hr_file_task', 'label', 'إنشاء مهمة تجهيز ملف الموظف ومسوغات التعيين'),
            jsonb_build_object('step', 2, 'key', 'docs_checklist_task', 'label', 'إنشاء مهمة قائمة المستندات المطلوبة'),
            jsonb_build_object('step', 3, 'key', 'notify_hr', 'label', 'إرسال إشعار للجهات المعنية في HR')
        );

    ELSIF p_action_type = 'create_leave_request' THEN
        v_label := 'إنشاء طلب إجازة';
        v_target_name := COALESCE(v_me.name, '');
        v_target_id := v_uid::TEXT;
    ELSIF p_action_type = 'cancel_leave_request' THEN
        v_label := 'إلغاء طلب إجازة معلق';
        v_target_name := COALESCE(v_me.name, '');
        v_target_id := COALESCE(p_params->>'leave_id', '');
    ELSIF p_action_type = 'create_attendance_correction' THEN
        v_label := 'طلب تصحيح حضور';
        v_target_name := COALESCE(v_me.name, '');
        v_target_id := v_uid::TEXT;
    ELSIF p_action_type = 'create_hr_task' THEN
        v_label := 'إنشاء مهمة إدارية (HR Task)';
    ELSIF p_action_type = 'create_kb_draft' THEN
        v_label := 'إنشاء مسودة سياسة في قاعدة المعرفة (Pending Review)';
    ELSIF p_action_type = 'create_workflow_draft' THEN
        v_label := 'إنشاء مسودة أتمتة (Workflow Draft)';
    END IF;

    INSERT INTO public.ai_action_requests (
        company_id, user_id, user_role, user_name, action_type, action_label,
        target_entity_type, target_record_id, target_emp_name,
        current_data, requested_params, steps_plan,
        expires_at, idempotency_key, status
    ) VALUES (
        p_company_id, v_uid, v_role, COALESCE(v_me.name, ''), p_action_type, v_label,
        p_action_type, v_target_id, v_target_name,
        v_current, COALESCE(p_params, '{}'::jsonb), v_steps,
        v_now + v_ttl_ms, v_idem, 'pending_confirmation'
    )
    ON CONFLICT (company_id, idempotency_key) DO UPDATE
        SET requested_at = public.ai_action_requests.requested_at
    RETURNING * INTO v_req_row;

    RETURN jsonb_build_object(
        'ok', true,
        'action_id', v_req_row.id,
        'confirmation_token', v_req_row.confirmation_token,
        'action_type', v_req_row.action_type,
        'action_label', v_req_row.action_label,
        'target_emp_name', v_req_row.target_emp_name,
        'current_data', v_req_row.current_data,
        'requested_params', v_req_row.requested_params,
        'steps_plan', v_req_row.steps_plan,
        'expires_at', v_req_row.expires_at,
        'status', v_req_row.status
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC: Confirm & Execute Action (Transactional, Single-Use, Concurrency Safe)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p4_confirm_and_execute_action(
    p_confirmation_token UUID,
    p_edited_params      JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid      UUID := auth.uid();
    v_role     TEXT := public.current_user_role();
    v_now      BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
    v_req      public.ai_action_requests%ROWTYPE;
    v_params   JSONB;
    v_me       RECORD;
    v_target   RECORD;
    v_new_id   UUID;
    v_result   JSONB := '{}'::jsonb;
    v_steps_ok JSONB := '[]'::jsonb;
    v_emp_rec  RECORD;
    v_sent     INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;

    -- Lock row to prevent concurrent double-execution
    SELECT * INTO v_req
    FROM public.ai_action_requests
    WHERE confirmation_token = p_confirmation_token
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid confirmation token';
    END IF;

    -- Must be confirmed by the exact authenticated requester
    IF v_req.user_id <> v_uid THEN
        RAISE EXCEPTION 'Forbidden: confirmation token belongs to another user';
    END IF;

    -- Single-use token enforcement
    IF v_req.token_used OR v_req.status <> 'pending_confirmation' THEN
        RAISE EXCEPTION 'Confirmation token has already been used or cancelled (status: %)', v_req.status;
    END IF;

    -- Expiration check
    IF v_now > v_req.expires_at THEN
        UPDATE public.ai_action_requests SET status = 'expired', token_used = true WHERE id = v_req.id;
        RAISE EXCEPTION 'Confirmation token expired. Please request a fresh preview.';
    END IF;

    v_params := COALESCE(p_edited_params, v_req.requested_params, '{}'::jsonb);
    SELECT id, name, department INTO v_me FROM public.employees WHERE id = v_uid;

    UPDATE public.ai_action_requests
    SET status = 'in_progress', confirmed_params = v_params, confirmed_at = v_now, token_used = true
    WHERE id = v_req.id;

    -- Execute verified allowlisted backend operation
    IF v_req.action_type = 'create_leave_request' THEN
        INSERT INTO public.leaves (emp_id, emp_name, type, start_date, end_date, duration, reason, status, requested_by)
        VALUES (
            v_uid, COALESCE(v_me.name, 'موظف'),
            COALESCE(NULLIF(v_params->>'leave_type', ''), 'إجازة اعتيادية (سنوية)'),
            COALESCE(NULLIF(v_params->>'start_date', ''), TO_CHAR(CURRENT_DATE + 1, 'YYYY-MM-DD')),
            COALESCE(NULLIF(v_params->>'end_date', ''), TO_CHAR(CURRENT_DATE + GREATEST(1, COALESCE((v_params->>'duration')::INT, 1)), 'YYYY-MM-DD')),
            GREATEST(1, LEAST(30, COALESCE((v_params->>'duration')::INT, 1))),
            COALESCE(v_params->>'reason', 'تم الإنشاء عبر Vexa AI بعد التأكيد'),
            'بانتظار موافقة المدير', v_uid
        ) RETURNING id INTO v_new_id;
        v_result := jsonb_build_object('leave_id', v_new_id, 'status', 'بانتظار موافقة المدير');

    ELSIF v_req.action_type = 'cancel_leave_request' THEN
        UPDATE public.leaves
        SET status = 'ملغاة'
        WHERE id = NULLIF(v_params->>'leave_id', '')::UUID
          AND emp_id = v_uid
          AND (status ILIKE '%انتظار%' OR status ILIKE '%pending%')
        RETURNING id INTO v_new_id;
        IF v_new_id IS NULL THEN RAISE EXCEPTION 'No eligible pending leave request found to cancel'; END IF;
        v_result := jsonb_build_object('cancelled_leave_id', v_new_id);

    ELSIF v_req.action_type = 'create_attendance_correction' THEN
        INSERT INTO public.employee_requests (emp_id, emp_name, request_type, title, details, status)
        VALUES (
            v_uid, COALESCE(v_me.name, 'موظف'), 'attendance_correction',
            'طلب تصحيح حضور بتاريخ ' || COALESCE(v_params->>'date', TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')),
            COALESCE(v_params->>'reason', ''), 'Pending'
        ) RETURNING id INTO v_new_id;
        v_result := jsonb_build_object('request_id', v_new_id, 'status', 'Pending');

    ELSIF v_req.action_type = 'update_employee_safe_field' THEN
        IF v_role NOT IN ('admin', 'hr', 'manager') THEN RAISE EXCEPTION 'Forbidden'; END IF;
        SELECT id, job_title, phone INTO v_target FROM public.employees WHERE id = v_req.target_record_id::UUID FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Employee record no longer exists'; END IF;

        -- Optimistic concurrency check: abort if data changed after preview!
        IF COALESCE(v_target.job_title, '') <> COALESCE(v_req.current_data->>'job_title', '')
           OR COALESCE(v_target.phone, '') <> COALESCE(v_req.current_data->>'phone', '') THEN
            UPDATE public.ai_action_requests SET status = 'failed', error_details = 'تغيّرت بيانات الموظف بعد عرض بطاقة التأكيد. يرجى إعادة المراجعة.' WHERE id = v_req.id;
            RAISE EXCEPTION 'Data changed after confirmation preview. Please re-verify and try again.';
        END IF;

        UPDATE public.employees
        SET job_title = COALESCE(NULLIF(v_params->>'job_title', ''), job_title),
            title = COALESCE(NULLIF(v_params->>'job_title', ''), title),
            phone = COALESCE(NULLIF(v_params->>'phone', ''), phone),
            updated_at = v_now
        WHERE id = v_target.id;
        v_result := jsonb_build_object('employee_id', v_target.id, 'old_data', v_req.current_data, 'new_data', v_params);

    ELSIF v_req.action_type = 'create_hr_task' THEN
        IF v_role NOT IN ('admin', 'hr', 'manager') THEN RAISE EXCEPTION 'Forbidden'; END IF;
        INSERT INTO public.workflow_tasks (company_id, title, description, priority, assigned_to, assigned_role, due_date, idempotency_key)
        VALUES (
            v_req.company_id,
            COALESCE(NULLIF(v_params->>'title', ''), 'مهمة إدارية عبر Vexa AI'),
            COALESCE(v_params->>'description', ''),
            COALESCE(NULLIF(v_params->>'priority', ''), 'medium'),
            v_uid, 'hr',
            COALESCE(NULLIF(v_params->>'due_date', ''), TO_CHAR(CURRENT_DATE + 5, 'YYYY-MM-DD')),
            'ai_p4_task:' || v_req.id::TEXT
        ) RETURNING id INTO v_new_id;
        v_result := jsonb_build_object('task_id', v_new_id);

    ELSIF v_req.action_type = 'send_internal_announcement' THEN
        IF v_role NOT IN ('admin', 'hr') THEN RAISE EXCEPTION 'Forbidden'; END IF;
        FOR v_emp_rec IN
            SELECT id FROM public.employees
            WHERE role <> 'admin'
              AND (NULLIF(COALESCE(v_params->>'department', ''), '') IS NULL OR LOWER(department) = LOWER(v_params->>'department'))
        LOOP
            PERFORM public.wf_send_notification_safe(
                v_emp_rec.id,
                COALESCE(NULLIF(v_params->>'title', ''), 'إعلان داخلي من الموارد البشرية'),
                COALESCE(v_params->>'body', ''),
                'announcement', 'dashboard'
            );
            v_sent := v_sent + 1;
        END LOOP;
        v_result := jsonb_build_object('notifications_sent', v_sent);

    ELSIF v_req.action_type = 'create_kb_draft' THEN
        IF v_role NOT IN ('admin', 'hr') THEN RAISE EXCEPTION 'Forbidden'; END IF;
        INSERT INTO public.kb_documents (company_id, title, description, file_name, file_type, approval_status, processing_status, visibility, uploaded_by)
        VALUES (
            v_req.company_id,
            COALESCE(NULLIF(v_params->>'title', ''), 'مسودة سياسة داخلية'),
            COALESCE(v_params->>'body', ''),
            'draft_policy.txt', 'txt', 'pending_review', 'completed', 'public_employees', v_uid
        ) RETURNING id INTO v_new_id;
        v_result := jsonb_build_object('kb_document_id', v_new_id, 'approval_status', 'pending_review');

    ELSIF v_req.action_type = 'create_workflow_draft' THEN
        IF v_role NOT IN ('admin', 'hr') THEN RAISE EXCEPTION 'Forbidden'; END IF;
        INSERT INTO public.workflows (company_id, name, description, category, status, trigger_type, steps, created_by)
        VALUES (
            v_req.company_id,
            COALESCE(NULLIF(v_params->>'name', ''), 'مسودة أتمتة عبر Vexa AI'),
            COALESCE(v_params->>'description', ''),
            'general', 'draft',
            COALESCE(NULLIF(v_params->>'trigger_type', ''), 'employee.created'),
            COALESCE(v_params->'steps', '[{"id":"s1","type":"action","action_type":"notify.hr_manager","label":"إشعار HR","branch":"always","config":{}}]'::jsonb),
            v_uid
        ) RETURNING id INTO v_new_id;
        v_result := jsonb_build_object('workflow_id', v_new_id, 'status', 'draft');

    ELSIF v_req.action_type = 'prepare_onboarding_plan' THEN
        IF v_role NOT IN ('admin', 'hr') THEN RAISE EXCEPTION 'Forbidden'; END IF;
        INSERT INTO public.workflow_tasks (company_id, title, description, priority, assigned_to, assigned_role, due_date, idempotency_key)
        VALUES (v_req.company_id, 'تجهيز ملف موظف جديد: ' || COALESCE(v_params->>'emp_name', ''), 'قسم: ' || COALESCE(v_params->>'department', '—'), 'high', v_uid, 'hr', TO_CHAR(CURRENT_DATE + 3, 'YYYY-MM-DD'), 'onb1:' || v_req.id::TEXT)
        ON CONFLICT (company_id, idempotency_key) DO NOTHING;
        v_steps_ok := v_steps_ok || jsonb_build_array('hr_file_task');

        INSERT INTO public.workflow_tasks (company_id, title, description, priority, assigned_to, assigned_role, due_date, idempotency_key)
        VALUES (v_req.company_id, 'استلام مسوغات ومستندات التعيين: ' || COALESCE(v_params->>'emp_name', ''), 'مراجعة الأوراق الرسمية والعقد', 'high', v_uid, 'hr', TO_CHAR(CURRENT_DATE + 7, 'YYYY-MM-DD'), 'onb2:' || v_req.id::TEXT)
        ON CONFLICT (company_id, idempotency_key) DO NOTHING;
        v_steps_ok := v_steps_ok || jsonb_build_array('docs_checklist_task');

        PERFORM public.wf_send_notification_safe(v_uid, 'تم تجهيز خطة التعيين (Onboarding)', 'تم إنشاء مهام تجهيز ملف الموظف ' || COALESCE(v_params->>'emp_name', ''), 'announcement', 'workflows');
        v_steps_ok := v_steps_ok || jsonb_build_array('notify_hr');
        v_result := jsonb_build_object('completed_steps', v_steps_ok, 'total_steps', 3);
    ELSE
        RAISE EXCEPTION 'Unsupported action type: %', v_req.action_type;
    END IF;

    UPDATE public.ai_action_requests
    SET status = 'completed',
        steps_completed = v_steps_ok,
        execution_result = v_result,
        executed_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
    WHERE id = v_req.id;

    INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    VALUES (
        v_uid, v_role, 'VEXA_AI_P4_' || UPPER(v_req.action_type), 'ai_action_requests', v_req.id::TEXT,
        jsonb_build_object('old_data', v_req.current_data, 'confirmed_params', v_params, 'result', v_result)
    );

    RETURN jsonb_build_object('ok', true, 'action_id', v_req.id, 'status', 'completed', 'result', v_result);
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. RPC: Cancel Pending Action
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_p4_cancel_action(p_confirmation_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_id  UUID;
BEGIN
    UPDATE public.ai_action_requests
    SET status = 'cancelled', token_used = true
    WHERE confirmation_token = p_confirmation_token
      AND user_id = v_uid
      AND status = 'pending_confirmation'
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN RAISE EXCEPTION 'Action cannot be cancelled or not found'; END IF;
    RETURN jsonb_build_object('ok', true, 'action_id', v_id, 'status', 'cancelled');
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. RLS Policies (Protect Action History & Audit Logs from Tampering)
-- ----------------------------------------------------------------------------
ALTER TABLE public.ai_action_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_action_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_act_set_read ON public.ai_action_settings;
CREATE POLICY ai_act_set_read ON public.ai_action_settings FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ai_act_set_write ON public.ai_action_settings;
CREATE POLICY ai_act_set_write ON public.ai_action_settings FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS ai_act_req_read ON public.ai_action_requests;
CREATE POLICY ai_act_req_read ON public.ai_action_requests FOR SELECT TO authenticated
    USING (public.is_admin_or_hr() OR user_id = auth.uid());

-- Enforce append-only on audit_logs (no update/delete for authenticated users)
REVOKE UPDATE, DELETE ON public.audit_logs FROM authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_action_settings TO authenticated;
GRANT SELECT ON public.ai_action_requests TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p4_propose_action(TEXT, TEXT, UUID, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p4_confirm_and_execute_action(UUID, JSONB)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_p4_cancel_action(UUID)                            TO authenticated;
