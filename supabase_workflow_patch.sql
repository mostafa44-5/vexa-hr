-- ============================================================================
-- Vexa HR – Vexa Workflow Automation (Database Migration)
-- Tables, Idempotency Constraints, RLS Policies, DB Triggers & Execution RPCs
-- Non-destructive migration: safe to run on existing Vexa HR Supabase projects.
-- ============================================================================

-- Ensure default company exists for Multi-Company FK integrity
INSERT INTO public.compliance_companies (id, name)
VALUES ('default-company', 'الشركة الافتراضية - Vexa HR')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 1. Workflow Settings (Per-Company)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_settings (
    company_id                       TEXT PRIMARY KEY DEFAULT 'default-company'
                                     REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    automation_enabled               BOOLEAN NOT NULL DEFAULT true,
    timezone                         TEXT NOT NULL DEFAULT 'Africa/Cairo',
    max_steps_per_workflow           INTEGER NOT NULL DEFAULT 25 CHECK (max_steps_per_workflow BETWEEN 5 AND 50),
    minutes_saved_per_run            NUMERIC(6,2) NOT NULL DEFAULT 10.0 CHECK (minutes_saved_per_run >= 0),
    deduplicate_notifications        BOOLEAN NOT NULL DEFAULT true,
    notify_on_failure                BOOLEAN NOT NULL DEFAULT true,
    default_approval_sla_hours       INTEGER NOT NULL DEFAULT 48 CHECK (default_approval_sla_hours BETWEEN 1 AND 720),
    require_human_approval_sensitive BOOLEAN NOT NULL DEFAULT true,
    updated_by                       UUID,
    updated_at                       BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

INSERT INTO public.workflow_settings (company_id)
VALUES ('default-company')
ON CONFLICT (company_id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Workflows (Definitions & Visual Flow Graph)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflows (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id           TEXT NOT NULL DEFAULT 'default-company'
                         REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    name                 TEXT NOT NULL,
    description          TEXT DEFAULT '',
    category             TEXT NOT NULL DEFAULT 'general',
    status               TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'inactive')),
    trigger_type         TEXT NOT NULL,
    trigger_config       JSONB NOT NULL DEFAULT '{}'::jsonb,
    conditions           JSONB NOT NULL DEFAULT '{"logic":"AND","negate":false,"rules":[]}'::jsonb,
    steps                JSONB NOT NULL DEFAULT '[]'::jsonb,
    schedule_config      JSONB DEFAULT NULL,
    is_template_instance BOOLEAN NOT NULL DEFAULT false,
    template_key         TEXT DEFAULT '',
    version              INTEGER NOT NULL DEFAULT 1,
    created_by           UUID,
    created_by_name      TEXT DEFAULT '',
    created_at           BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at           BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_workflows_company_trigger
    ON public.workflows(company_id, trigger_type, status);

-- ----------------------------------------------------------------------------
-- 3. Workflow Executions (Central Execution History with Idempotency)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_executions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          TEXT NOT NULL DEFAULT 'default-company'
                        REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    workflow_id         UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
    workflow_name       TEXT NOT NULL DEFAULT '',
    trigger_event       TEXT NOT NULL,
    idempotency_key     TEXT NOT NULL,
    related_emp_id      UUID,
    related_emp_name    TEXT DEFAULT '',
    related_department  TEXT DEFAULT '',
    related_entity_type TEXT DEFAULT '',
    related_entity_id   TEXT DEFAULT '',
    payload             JSONB NOT NULL DEFAULT '{}'::jsonb,
    status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled', 'waiting_approval')),
    actions_executed    INTEGER NOT NULL DEFAULT 0,
    failed_actions      INTEGER NOT NULL DEFAULT 0,
    error_details       TEXT DEFAULT '',
    is_dry_run          BOOLEAN NOT NULL DEFAULT false,
    triggered_by        UUID,
    started_at          BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    completed_at        BIGINT DEFAULT NULL,
    UNIQUE (company_id, workflow_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_wf_exec_company_started
    ON public.workflow_executions(company_id, started_at DESC);

-- ----------------------------------------------------------------------------
-- 4. Workflow Execution Steps (Step-Level Timeline & Safe Retry Idempotency)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_execution_steps (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id           TEXT NOT NULL DEFAULT 'default-company'
                         REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    execution_id         UUID NOT NULL REFERENCES public.workflow_executions(id) ON DELETE CASCADE,
    step_id              TEXT NOT NULL,
    step_order           INTEGER NOT NULL DEFAULT 0,
    step_type            TEXT NOT NULL DEFAULT 'action',
    action_type          TEXT NOT NULL DEFAULT '',
    step_label           TEXT NOT NULL DEFAULT '',
    step_idempotency_key TEXT NOT NULL,
    status               TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'running', 'completed', 'failed', 'skipped', 'waiting_approval')),
    result               JSONB NOT NULL DEFAULT '{}'::jsonb,
    error_message        TEXT DEFAULT '',
    attempt_count        INTEGER NOT NULL DEFAULT 1,
    started_at           BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    completed_at         BIGINT DEFAULT NULL,
    UNIQUE (execution_id, step_idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_wf_steps_exec
    ON public.workflow_execution_steps(execution_id, step_order);

-- ----------------------------------------------------------------------------
-- 5. Workflow Approvals (Multi-Level Sequential / Parallel / Escalation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_approvals (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id           TEXT NOT NULL DEFAULT 'default-company'
                         REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    execution_id         UUID REFERENCES public.workflow_executions(id) ON DELETE CASCADE,
    workflow_id          UUID REFERENCES public.workflows(id) ON DELETE CASCADE,
    step_id              TEXT DEFAULT '',
    level_order          INTEGER NOT NULL DEFAULT 1,
    approval_mode        TEXT NOT NULL DEFAULT 'single' CHECK (approval_mode IN ('single', 'sequential', 'parallel')),
    approver_role        TEXT NOT NULL DEFAULT 'manager',
    approver_id          UUID,
    approver_name        TEXT DEFAULT '',
    delegate_approver_id UUID,
    department           TEXT DEFAULT '',
    entity_type          TEXT DEFAULT '',
    entity_id            TEXT DEFAULT '',
    related_emp_id       UUID,
    related_emp_name     TEXT DEFAULT '',
    summary              TEXT NOT NULL DEFAULT '',
    status               TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'escalated')),
    due_at               BIGINT DEFAULT NULL,
    decided_by           UUID,
    decided_by_name      TEXT DEFAULT '',
    decision_note        TEXT DEFAULT '',
    decided_at           BIGINT DEFAULT NULL,
    created_at           BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_wf_approvals_company_status
    ON public.workflow_approvals(company_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. Workflow Tasks (Automated Tasks Created by Workflows)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_tasks (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          TEXT NOT NULL DEFAULT 'default-company'
                        REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    execution_id        UUID REFERENCES public.workflow_executions(id) ON DELETE SET NULL,
    workflow_id         UUID REFERENCES public.workflows(id) ON DELETE SET NULL,
    title               TEXT NOT NULL,
    description         TEXT DEFAULT '',
    priority            TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    status              TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
    assigned_to         UUID,
    assigned_role       TEXT DEFAULT 'hr',
    assigned_name       TEXT DEFAULT '',
    department          TEXT DEFAULT '',
    related_emp_id      UUID,
    related_emp_name    TEXT DEFAULT '',
    related_entity_type TEXT DEFAULT '',
    related_entity_id   TEXT DEFAULT '',
    due_date            TEXT DEFAULT '',
    idempotency_key     TEXT DEFAULT NULL,
    created_at          BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    completed_at        BIGINT DEFAULT NULL,
    UNIQUE (company_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_wf_tasks_company_status
    ON public.workflow_tasks(company_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 7. Workflow Schedules (Backend / pg_cron-ready Scheduled Automation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_schedules (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      TEXT NOT NULL DEFAULT 'default-company'
                    REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    workflow_id     UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
    schedule_type   TEXT NOT NULL DEFAULT 'daily'
                    CHECK (schedule_type IN ('daily', 'weekly', 'monthly', 'contract_expiry_offset', 'probation_offset', 'document_expiry_offset', 'specific_date')),
    run_time        TEXT NOT NULL DEFAULT '09:00',
    day_of_week     INTEGER DEFAULT NULL,
    day_of_month    INTEGER DEFAULT NULL,
    offset_days     INTEGER DEFAULT 30,
    specific_date   TEXT DEFAULT '',
    timezone        TEXT NOT NULL DEFAULT 'Africa/Cairo',
    is_active       BOOLEAN NOT NULL DEFAULT true,
    last_run_at     BIGINT DEFAULT NULL,
    last_run_date   TEXT DEFAULT '',
    next_run_at     BIGINT DEFAULT NULL,
    created_at      BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

-- ----------------------------------------------------------------------------
-- 8. Helper: Deduplicated Notification Insert (Internal)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.wf_send_notification_safe(
    p_user_id        UUID,
    p_title          TEXT,
    p_body           TEXT,
    p_category       TEXT DEFAULT 'announcement',
    p_target_section TEXT DEFAULT 'workflows'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_recent_exists BOOLEAN;
BEGIN
    IF p_user_id IS NULL THEN
        RETURN false;
    END IF;

    -- Prevent duplicate identical notifications within 10 minutes
    SELECT EXISTS (
        SELECT 1 FROM public.notifications
        WHERE user_id = p_user_id
          AND title = p_title
          AND body = p_body
          AND created_at >= ((EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT - 600000)
    ) INTO v_recent_exists;

    IF v_recent_exists THEN
        RETURN false;
    END IF;

    INSERT INTO public.notifications (user_id, title, body, category, target_section, is_read)
    VALUES (p_user_id, p_title, p_body, p_category, p_target_section, false);

    RETURN true;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: Decide Workflow Approval (Enforces Role & Department Authorization)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decide_workflow_approval(
    p_approval_id UUID,
    p_decision    TEXT,
    p_note        TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid       UUID := auth.uid();
    v_role      TEXT := public.current_user_role();
    v_dept      TEXT := public.current_user_department();
    v_actor     TEXT := '';
    v_rec       public.workflow_approvals%ROWTYPE;
    v_pending   INTEGER := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    IF p_decision NOT IN ('approved', 'rejected', 'cancelled', 'escalated') THEN
        RAISE EXCEPTION 'Invalid approval decision: %', p_decision;
    END IF;

    SELECT * INTO v_rec FROM public.workflow_approvals WHERE id = p_approval_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Approval record not found';
    END IF;

    -- Authorization check: Admin/HR, assigned approver/delegate, or matching department manager
    IF NOT (
        v_role IN ('admin', 'hr')
        OR v_rec.approver_id = v_uid
        OR v_rec.delegate_approver_id = v_uid
        OR (v_role = 'manager' AND v_rec.department <> '' AND v_rec.department = v_dept)
    ) THEN
        RAISE EXCEPTION 'Forbidden: you do not have permission to decide this approval';
    END IF;

    SELECT COALESCE(name, email, 'User') INTO v_actor FROM public.employees WHERE id = v_uid;

    UPDATE public.workflow_approvals
    SET status = p_decision,
        decided_by = v_uid,
        decided_by_name = v_actor,
        decision_note = COALESCE(p_note, ''),
        decided_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
    WHERE id = p_approval_id;

    -- Audit log
    INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    VALUES (
        v_uid, v_role,
        'WORKFLOW_APPROVAL_' || UPPER(p_decision),
        'workflow_approvals', p_approval_id::TEXT,
        jsonb_build_object('execution_id', v_rec.execution_id, 'note', p_note, 'level', v_rec.level_order)
    );

    -- Notify related employee
    IF v_rec.related_emp_id IS NOT NULL THEN
        PERFORM public.wf_send_notification_safe(
            v_rec.related_emp_id,
            'تحديث حالة الموافقة: ' || v_rec.summary,
            'القرار: ' || p_decision || ' بواسطة ' || v_actor || CASE WHEN p_note <> '' THEN ' — ' || p_note ELSE '' END,
            'request',
            'requests'
        );
    END IF;

    -- Update parent execution status when all approvals settle or rejected
    IF v_rec.execution_id IS NOT NULL THEN
        IF p_decision = 'rejected' THEN
            UPDATE public.workflow_executions
            SET status = 'cancelled',
                completed_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
                error_details = 'تم رفض الموافقة في المستوى ' || v_rec.level_order
            WHERE id = v_rec.execution_id AND status = 'waiting_approval';
        ELSIF p_decision = 'approved' THEN
            SELECT COUNT(*) INTO v_pending
            FROM public.workflow_approvals
            WHERE execution_id = v_rec.execution_id AND status = 'pending';

            IF v_pending = 0 THEN
                UPDATE public.workflow_executions
                SET status = 'completed',
                    completed_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
                WHERE id = v_rec.execution_id AND status = 'waiting_approval';
            END IF;
        END IF;
    END IF;

    RETURN jsonb_build_object('ok', true, 'approval_id', p_approval_id, 'status', p_decision, 'remaining_pending', v_pending);
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. RPC: Escalate Overdue Pending Approvals (Scheduler / Admin)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.escalate_overdue_approvals(
    p_company_id TEXT DEFAULT 'default-company'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now   BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
    v_count INTEGER := 0;
    v_hr_id UUID;
    v_app   RECORD;
BEGIN
    SELECT id INTO v_hr_id FROM public.employees WHERE role IN ('admin', 'hr') ORDER BY (role = 'hr') DESC LIMIT 1;

    FOR v_app IN
        SELECT * FROM public.workflow_approvals
        WHERE company_id = p_company_id
          AND status = 'pending'
          AND due_at IS NOT NULL
          AND due_at < v_now
    LOOP
        UPDATE public.workflow_approvals
        SET status = 'escalated',
            decision_note = 'تم التصعيد تلقائياً لتجاوز مهلة الموافقة'
        WHERE id = v_app.id;

        IF v_hr_id IS NOT NULL THEN
            PERFORM public.wf_send_notification_safe(
                v_hr_id,
                'تصعيد موافقة متأخرة: ' || v_app.summary,
                'تجاوزت الموافقة المهلة المحددة وتم تصعيدها تلقائياً للإدارة.',
                'announcement',
                'workflows'
            );
        END IF;

        v_count := v_count + 1;
    END LOOP;

    RETURN jsonb_build_object('ok', true, 'escalated_count', v_count);
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. RPC: Backend Scheduler (pg_cron / Edge Function Ready — Browser Independent)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.run_due_workflow_schedules(
    p_company_id TEXT DEFAULT 'default-company'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tz       TEXT := 'Africa/Cairo';
    v_today    TEXT;
    v_now_ms   BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
    v_sched    RECORD;
    v_wf       public.workflows%ROWTYPE;
    v_idem     TEXT;
    v_exec_id  UUID;
    v_ran      INTEGER := 0;
    v_hr_id    UUID;
    v_ct       RECORD;
    v_doc      RECORD;
BEGIN
    SELECT COALESCE(timezone, 'Africa/Cairo') INTO v_tz
    FROM public.workflow_settings WHERE company_id = p_company_id;

    v_today := TO_CHAR(NOW() AT TIME ZONE v_tz, 'YYYY-MM-DD');
    SELECT id INTO v_hr_id FROM public.employees WHERE role IN ('admin', 'hr') ORDER BY (role = 'hr') DESC LIMIT 1;

    FOR v_sched IN
        SELECT * FROM public.workflow_schedules
        WHERE company_id = p_company_id
          AND is_active = true
          AND COALESCE(last_run_date, '') <> v_today
    LOOP
        SELECT * INTO v_wf FROM public.workflows WHERE id = v_sched.workflow_id AND status = 'active';
        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        -- Contract expiry offset schedule
        IF v_sched.schedule_type = 'contract_expiry_offset' THEN
            FOR v_ct IN
                SELECT id, emp_id, emp_name, end_date
                FROM public.employment_contracts
                WHERE company_id = p_company_id
                  AND end_date <> ''
                  AND end_date::DATE BETWEEN CURRENT_DATE AND (CURRENT_DATE + COALESCE(v_sched.offset_days, 30))
            LOOP
                v_idem := 'sched_ct:' || v_sched.id::TEXT || ':' || v_ct.id::TEXT || ':' || v_today;
                INSERT INTO public.workflow_executions (
                    company_id, workflow_id, workflow_name, trigger_event, idempotency_key,
                    related_emp_id, related_emp_name, related_entity_type, related_entity_id,
                    status, actions_executed, started_at, completed_at
                ) VALUES (
                    p_company_id, v_wf.id, v_wf.name, 'contract.expiring_soon', v_idem,
                    v_ct.emp_id, v_ct.emp_name, 'employment_contracts', v_ct.id::TEXT,
                    'completed', 2, v_now_ms, v_now_ms
                )
                ON CONFLICT (company_id, workflow_id, idempotency_key) DO NOTHING
                RETURNING id INTO v_exec_id;

                IF v_exec_id IS NOT NULL THEN
                    INSERT INTO public.workflow_tasks (
                        company_id, execution_id, workflow_id, title, description, priority,
                        assigned_to, assigned_role, related_emp_id, related_emp_name,
                        related_entity_type, related_entity_id, due_date, idempotency_key
                    ) VALUES (
                        p_company_id, v_exec_id, v_wf.id,
                        'مراجعة تجديد عقد: ' || v_ct.emp_name,
                        'ينتهي العقد بتاريخ ' || v_ct.end_date || ' (تنبيه مجدول تلقائي).',
                        'high', v_hr_id, 'hr', v_ct.emp_id, v_ct.emp_name,
                        'employment_contracts', v_ct.id::TEXT, v_ct.end_date, 'task:' || v_idem
                    ) ON CONFLICT (company_id, idempotency_key) DO NOTHING;

                    PERFORM public.wf_send_notification_safe(
                        v_hr_id,
                        'تنبيه انتهاء عقد قريب: ' || v_ct.emp_name,
                        'ينتهي عقد الموظف بتاريخ ' || v_ct.end_date || '. تم إنشاء مهمة مراجعة تلقائياً.',
                        'announcement', 'workflows'
                    );
                    v_ran := v_ran + 1;
                END IF;
            END LOOP;

        -- Document expiry offset schedule
        ELSIF v_sched.schedule_type = 'document_expiry_offset' THEN
            FOR v_doc IN
                SELECT id, emp_id, emp_name, doc_name, expiry_date
                FROM public.compliance_documents
                WHERE company_id = p_company_id
                  AND expiry_date <> ''
                  AND expiry_date::DATE BETWEEN CURRENT_DATE AND (CURRENT_DATE + COALESCE(v_sched.offset_days, 30))
            LOOP
                v_idem := 'sched_doc:' || v_sched.id::TEXT || ':' || v_doc.id::TEXT || ':' || v_today;
                INSERT INTO public.workflow_executions (
                    company_id, workflow_id, workflow_name, trigger_event, idempotency_key,
                    related_emp_id, related_emp_name, related_entity_type, related_entity_id,
                    status, actions_executed, started_at, completed_at
                ) VALUES (
                    p_company_id, v_wf.id, v_wf.name, 'document.expiring_soon', v_idem,
                    v_doc.emp_id, v_doc.emp_name, 'compliance_documents', v_doc.id::TEXT,
                    'completed', 2, v_now_ms, v_now_ms
                )
                ON CONFLICT (company_id, workflow_id, idempotency_key) DO NOTHING
                RETURNING id INTO v_exec_id;

                IF v_exec_id IS NOT NULL THEN
                    PERFORM public.wf_send_notification_safe(
                        v_doc.emp_id,
                        'تنبيه انتهاء مستند: ' || v_doc.doc_name,
                        'تنتهي صلاحية المستند بتاريخ ' || v_doc.expiry_date || '. يرجى تحديثه.',
                        'announcement', 'documents'
                    );
                    v_ran := v_ran + 1;
                END IF;
            END LOOP;

        -- General daily / weekly / monthly / specific_date schedule
        ELSE
            IF (v_sched.schedule_type = 'specific_date' AND v_sched.specific_date = v_today)
               OR (v_sched.schedule_type = 'daily')
               OR (v_sched.schedule_type = 'weekly' AND EXTRACT(DOW FROM (NOW() AT TIME ZONE v_tz))::INT = COALESCE(v_sched.day_of_week, 0))
               OR (v_sched.schedule_type = 'monthly' AND EXTRACT(DAY FROM (NOW() AT TIME ZONE v_tz))::INT = COALESCE(v_sched.day_of_month, 1))
            THEN
                v_idem := 'sched_time:' || v_sched.id::TEXT || ':' || v_today;
                INSERT INTO public.workflow_executions (
                    company_id, workflow_id, workflow_name, trigger_event, idempotency_key,
                    status, actions_executed, started_at, completed_at
                ) VALUES (
                    p_company_id, v_wf.id, v_wf.name, 'system.scheduled_time', v_idem,
                    'completed', 1, v_now_ms, v_now_ms
                )
                ON CONFLICT (company_id, workflow_id, idempotency_key) DO NOTHING
                RETURNING id INTO v_exec_id;

                IF v_exec_id IS NOT NULL THEN
                    PERFORM public.wf_send_notification_safe(
                        v_hr_id,
                        'تم تنفيذ أتمتة مجدولة: ' || v_wf.name,
                        'تم تشغيل العملية المجدولة بتاريخ ' || v_today || '.',
                        'announcement', 'workflows'
                    );
                    v_ran := v_ran + 1;
                END IF;
            END IF;
        END IF;

        UPDATE public.workflow_schedules
        SET last_run_at = v_now_ms,
            last_run_date = v_today
        WHERE id = v_sched.id;
    END LOOP;

    -- Also escalate overdue approvals
    PERFORM public.escalate_overdue_approvals(p_company_id);

    RETURN jsonb_build_object('ok', true, 'run_date', v_today, 'timezone', v_tz, 'executions_triggered', v_ran);
END;
$$;

-- Optional: Enable automatic hourly scheduling in Supabase (if pg_cron extension is enabled):
-- SELECT cron.schedule('vexa-workflow-scheduler', '0 * * * *', $$SELECT public.run_due_workflow_schedules('default-company');$$);

-- ----------------------------------------------------------------------------
-- 12. Real Event-Driven DB Trigger on public.leaves (Example Native Hook)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_workflow_on_leave_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_wf      RECORD;
    v_idem    TEXT;
    v_exec_id UUID;
    v_now_ms  BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
    v_hr_id   UUID;
BEGIN
    SELECT id INTO v_hr_id FROM public.employees WHERE role IN ('admin', 'hr') ORDER BY (role = 'hr') DESC LIMIT 1;

    FOR v_wf IN
        SELECT id, company_id, name FROM public.workflows
        WHERE status = 'active' AND trigger_type = 'leave.created'
    LOOP
        v_idem := 'db_leave_created:' || NEW.id::TEXT;
        INSERT INTO public.workflow_executions (
            company_id, workflow_id, workflow_name, trigger_event, idempotency_key,
            related_emp_id, related_emp_name, related_entity_type, related_entity_id,
            payload, status, actions_executed, started_at, completed_at
        ) VALUES (
            v_wf.company_id, v_wf.id, v_wf.name, 'leave.created', v_idem,
            NEW.emp_id, NEW.emp_name, 'leaves', NEW.id::TEXT,
            jsonb_build_object('type', NEW.type, 'duration', NEW.duration, 'start_date', NEW.start_date),
            'waiting_approval', 1, v_now_ms, NULL
        )
        ON CONFLICT (company_id, workflow_id, idempotency_key) DO NOTHING
        RETURNING id INTO v_exec_id;

        IF v_exec_id IS NOT NULL THEN
            INSERT INTO public.workflow_approvals (
                company_id, execution_id, workflow_id, level_order, approval_mode,
                approver_role, approver_id, entity_type, entity_id,
                related_emp_id, related_emp_name, summary, status,
                due_at
            ) VALUES (
                v_wf.company_id, v_exec_id, v_wf.id, 1, 'sequential',
                'manager', v_hr_id, 'leaves', NEW.id::TEXT,
                NEW.emp_id, NEW.emp_name,
                'اعتماد طلب إجازة (' || COALESCE(NEW.type, '') || ') للموظف ' || COALESCE(NEW.emp_name, ''),
                'pending',
                v_now_ms + (48 * 3600000)
            );
        END IF;
    END LOOP;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_wf_leave_insert ON public.leaves;
CREATE TRIGGER trg_wf_leave_insert
AFTER INSERT ON public.leaves
FOR EACH ROW
EXECUTE FUNCTION public.trg_workflow_on_leave_insert();

-- ----------------------------------------------------------------------------
-- 13. Row-Level Security (RLS) & Strict Role-Based Access Control
-- ----------------------------------------------------------------------------
ALTER TABLE public.workflow_settings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflows                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_executions      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_execution_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_approvals       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_tasks           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_schedules       ENABLE ROW LEVEL SECURITY;

-- workflow_settings: Admin/HR manage; Manager read-only
DROP POLICY IF EXISTS wf_settings_read ON public.workflow_settings;
CREATE POLICY wf_settings_read ON public.workflow_settings
    FOR SELECT TO authenticated
    USING (public.current_user_role() IN ('admin', 'hr', 'manager'));

DROP POLICY IF EXISTS wf_settings_write ON public.workflow_settings;
CREATE POLICY wf_settings_write ON public.workflow_settings
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

-- workflows: Admin/HR full CRUD; Manager read-only
DROP POLICY IF EXISTS wf_read ON public.workflows;
CREATE POLICY wf_read ON public.workflows
    FOR SELECT TO authenticated
    USING (public.current_user_role() IN ('admin', 'hr', 'manager'));

DROP POLICY IF EXISTS wf_write ON public.workflows;
CREATE POLICY wf_write ON public.workflows
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

-- workflow_executions: Admin/HR full; Manager dept-scoped read; Employee own related read
DROP POLICY IF EXISTS wf_exec_read ON public.workflow_executions;
CREATE POLICY wf_exec_read ON public.workflow_executions
    FOR SELECT TO authenticated
    USING (
        public.is_admin_or_hr()
        OR (public.current_user_role() = 'manager' AND (related_department = public.current_user_department() OR related_department = ''))
        OR related_emp_id = auth.uid()
    );

DROP POLICY IF EXISTS wf_exec_write ON public.workflow_executions;
CREATE POLICY wf_exec_write ON public.workflow_executions
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

-- workflow_execution_steps: Admin/HR full; Manager read
DROP POLICY IF EXISTS wf_steps_read ON public.workflow_execution_steps;
CREATE POLICY wf_steps_read ON public.workflow_execution_steps
    FOR SELECT TO authenticated
    USING (public.current_user_role() IN ('admin', 'hr', 'manager'));

DROP POLICY IF EXISTS wf_steps_write ON public.workflow_execution_steps;
CREATE POLICY wf_steps_write ON public.workflow_execution_steps
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

-- workflow_approvals: Admin/HR full; Manager dept/assigned; Employee own related
DROP POLICY IF EXISTS wf_approvals_read ON public.workflow_approvals;
CREATE POLICY wf_approvals_read ON public.workflow_approvals
    FOR SELECT TO authenticated
    USING (
        public.is_admin_or_hr()
        OR approver_id = auth.uid()
        OR delegate_approver_id = auth.uid()
        OR related_emp_id = auth.uid()
        OR (public.current_user_role() = 'manager' AND department = public.current_user_department())
    );

DROP POLICY IF EXISTS wf_approvals_write ON public.workflow_approvals;
CREATE POLICY wf_approvals_write ON public.workflow_approvals
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

-- workflow_tasks: Admin/HR full; Manager dept/assigned; Employee own assigned
DROP POLICY IF EXISTS wf_tasks_read ON public.workflow_tasks;
CREATE POLICY wf_tasks_read ON public.workflow_tasks
    FOR SELECT TO authenticated
    USING (
        public.is_admin_or_hr()
        OR assigned_to = auth.uid()
        OR related_emp_id = auth.uid()
        OR (public.current_user_role() = 'manager' AND department = public.current_user_department())
    );

DROP POLICY IF EXISTS wf_tasks_write ON public.workflow_tasks;
CREATE POLICY wf_tasks_write ON public.workflow_tasks
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr() OR assigned_to = auth.uid())
    WITH CHECK (public.is_admin_or_hr() OR assigned_to = auth.uid());

-- workflow_schedules: Admin/HR only
DROP POLICY IF EXISTS wf_schedules_all ON public.workflow_schedules;
CREATE POLICY wf_schedules_all ON public.workflow_schedules
    FOR ALL TO authenticated
    USING (public.is_admin_or_hr())
    WITH CHECK (public.is_admin_or_hr());

-- ----------------------------------------------------------------------------
-- 14. Grants
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflow_settings        TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflows                TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflow_executions      TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflow_execution_steps TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflow_approvals       TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflow_tasks           TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflow_schedules       TO authenticated;

GRANT EXECUTE ON FUNCTION public.decide_workflow_approval(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_overdue_approvals(TEXT)           TO authenticated;
GRANT EXECUTE ON FUNCTION public.run_due_workflow_schedules(TEXT)           TO authenticated;
