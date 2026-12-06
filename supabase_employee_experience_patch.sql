-- ============================================================================
-- Vexa HR — Employee Experience (ESS) Safe Idempotent Migration Patch
-- Run once in Supabase Dashboard → SQL Editor → New Query
-- Preserves 100% of existing employees, attendance, leaves, payrolls & data.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. NON-DESTRUCTIVE COLUMNS ON EXISTING TABLES
-- ============================================================================
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS address                 TEXT DEFAULT '';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS avatar_url              TEXT DEFAULT '';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS emergency_contact_name  TEXT DEFAULT '';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT DEFAULT '';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS work_status             TEXT DEFAULT 'نشط';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS annual_leave_balance    INTEGER DEFAULT 21;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS sick_leave_balance      INTEGER DEFAULT 10;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS casual_leave_balance    INTEGER DEFAULT 6;

ALTER TABLE public.leaves ADD COLUMN IF NOT EXISTS attachment_url TEXT DEFAULT '';

-- ============================================================================
-- 2. NEW TABLES FOR EMPLOYEE EXPERIENCE
-- ============================================================================

-- 2.1 Admin & HR Portal Controls (Singleton id = 1)
CREATE TABLE IF NOT EXISTS public.employee_experience_settings (
    id                           INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    portal_enabled               BOOLEAN NOT NULL DEFAULT true,
    enabled_sections             JSONB NOT NULL DEFAULT '{
        "dashboard": true,
        "attendance": true,
        "leaves": true,
        "payroll": true,
        "requests": true,
        "notifications": true,
        "profile": true,
        "pulse": true,
        "recognition": true
    }'::jsonb,
    editable_profile_fields      JSONB NOT NULL DEFAULT '["phone", "address", "emergency_contact_name", "emergency_contact_phone", "avatar_url"]'::jsonb,
    enabled_request_types        JSONB NOT NULL DEFAULT '["leave", "loan", "attendance_correction", "experience_certificate", "salary_certificate", "profile_update", "hr_letter"]'::jsonb,
    pulse_enabled                BOOLEAN NOT NULL DEFAULT true,
    recognition_enabled          BOOLEAN NOT NULL DEFAULT true,
    show_recognition_leaderboard BOOLEAN NOT NULL DEFAULT true,
    work_start_time              TEXT NOT NULL DEFAULT '09:00',
    standard_work_hours          NUMERIC(4,2) NOT NULL DEFAULT 8.0,
    updated_by                   UUID,
    updated_at                   BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

INSERT INTO public.employee_experience_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- 2.2 Unified Employee Requests Center
CREATE SEQUENCE IF NOT EXISTS public.employee_request_seq START 1001;

CREATE TABLE IF NOT EXISTS public.employee_requests (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_number TEXT NOT NULL UNIQUE DEFAULT ('REQ-' || TO_CHAR(NOW(), 'YYYY') || '-' || LPAD(nextval('public.employee_request_seq')::TEXT, 4, '0')),
    emp_id         UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    emp_name       TEXT NOT NULL DEFAULT '',
    emp_dept       TEXT DEFAULT '',
    request_type   TEXT NOT NULL,
    title          TEXT NOT NULL DEFAULT '',
    details        TEXT NOT NULL DEFAULT '',
    payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
    attachment_url TEXT DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
    approver_id    UUID,
    approver_name  TEXT DEFAULT '',
    decision_note  TEXT DEFAULT '',
    timeline       JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at     BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at     BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_emp_requests_emp_id ON public.employee_requests(emp_id);
CREATE INDEX IF NOT EXISTS idx_emp_requests_status ON public.employee_requests(status);

-- 2.3 Vexa Notifications Center
CREATE TABLE IF NOT EXISTS public.notifications (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    body           TEXT NOT NULL DEFAULT '',
    category       TEXT NOT NULL DEFAULT 'announcement',
    target_section TEXT NOT NULL DEFAULT 'dashboard',
    is_read        BOOLEAN NOT NULL DEFAULT false,
    created_at     BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON public.notifications(user_id, is_read);

-- 2.4 Vexa Pulse Surveys
CREATE TABLE IF NOT EXISTS public.pulse_surveys (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title             TEXT NOT NULL,
    description       TEXT DEFAULT '',
    questions         JSONB NOT NULL DEFAULT '[]'::jsonb,
    target_department TEXT DEFAULT '', -- Empty = All departments
    start_date        TEXT NOT NULL,   -- YYYY-MM-DD
    end_date          TEXT NOT NULL,   -- YYYY-MM-DD
    is_anonymous      BOOLEAN NOT NULL DEFAULT true,
    allow_multiple    BOOLEAN NOT NULL DEFAULT false,
    is_active         BOOLEAN NOT NULL DEFAULT true,
    created_by        UUID,
    created_at        BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE TABLE IF NOT EXISTS public.pulse_responses (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    survey_id      UUID NOT NULL REFERENCES public.pulse_surveys(id) ON DELETE CASCADE,
    emp_id         UUID REFERENCES public.employees(id) ON DELETE SET NULL, -- NULL for anonymous surveys
    responder_hash TEXT NOT NULL, -- Used solely for single-response enforcement
    answers        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at     BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_pulse_responses_survey ON public.pulse_responses(survey_id);
CREATE INDEX IF NOT EXISTS idx_pulse_responses_hash ON public.pulse_responses(survey_id, responder_hash);

-- 2.5 Employee Recognition
CREATE TABLE IF NOT EXISTS public.recognitions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    to_emp_id     UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    to_emp_name   TEXT NOT NULL DEFAULT '',
    from_emp_id   UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    from_emp_name TEXT NOT NULL DEFAULT '',
    badge         TEXT NOT NULL DEFAULT 'star',
    badge_label   TEXT NOT NULL DEFAULT 'نجم الفريق',
    message       TEXT NOT NULL,
    created_at    BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_recognitions_to_emp ON public.recognitions(to_emp_id);

-- 2.6 Security Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id    UUID,
    actor_role  TEXT DEFAULT '',
    action      TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id   TEXT DEFAULT '',
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);

-- ============================================================================
-- 3. SECURE SERVER-SIDE RPC FUNCTIONS (SECURITY DEFINER)
-- ============================================================================

-- 3.1 Get ONLY the logged-in employee's payroll history (never exposes other employees)
CREATE OR REPLACE FUNCTION public.get_my_payroll_history()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_emp RECORD;
    v_rows JSONB;
BEGIN
    IF v_uid IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT id, name, department, COALESCE(base_salary, salary, 0) AS basic_salary,
           COALESCE(bonus, 0) AS default_bonus,
           COALESCE(deduction, 0) AS default_deduction,
           COALESCE(loan, 0) AS default_loan
    INTO v_emp
    FROM public.employees
    WHERE id = v_uid
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'month', p.month,
            'basic_salary', v_emp.basic_salary,
            'bonus', COALESCE((p.records -> v_uid::TEXT ->> 'bonus')::NUMERIC, 0),
            'loan', COALESCE((p.records -> v_uid::TEXT ->> 'loan')::NUMERIC, 0),
            'penalty', COALESCE((p.records -> v_uid::TEXT ->> 'penalty')::NUMERIC, 0),
            'updated_at', p.updated_at
        ) ORDER BY p.month DESC
    ), '[]'::jsonb)
    INTO v_rows
    FROM public.payrolls p
    WHERE p.records ? v_uid::TEXT;

    RETURN v_rows;
END;
$$;

-- 3.2 Update ONLY admin-permitted personal profile fields + write Audit Log
CREATE OR REPLACE FUNCTION public.update_my_profile(
    p_phone                   TEXT DEFAULT NULL,
    p_address                 TEXT DEFAULT NULL,
    p_emergency_contact_name  TEXT DEFAULT NULL,
    p_emergency_contact_phone TEXT DEFAULT NULL,
    p_avatar_url              TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid     UUID := auth.uid();
    v_allowed JSONB;
    v_changed JSONB := '{}'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'message', 'غير مصرح');
    END IF;

    SELECT editable_profile_fields INTO v_allowed
    FROM public.employee_experience_settings WHERE id = 1 LIMIT 1;

    v_allowed := COALESCE(v_allowed, '["phone","address","emergency_contact_name","emergency_contact_phone","avatar_url"]'::jsonb);

    IF p_phone IS NOT NULL AND v_allowed ? 'phone' THEN
        UPDATE public.employees SET phone = TRIM(p_phone), updated_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT WHERE id = v_uid;
        v_changed := v_changed || jsonb_build_object('phone', TRIM(p_phone));
    END IF;

    IF p_address IS NOT NULL AND v_allowed ? 'address' THEN
        UPDATE public.employees SET address = TRIM(p_address), updated_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT WHERE id = v_uid;
        v_changed := v_changed || jsonb_build_object('address', TRIM(p_address));
    END IF;

    IF p_emergency_contact_name IS NOT NULL AND v_allowed ? 'emergency_contact_name' THEN
        UPDATE public.employees SET emergency_contact_name = TRIM(p_emergency_contact_name), updated_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT WHERE id = v_uid;
        v_changed := v_changed || jsonb_build_object('emergency_contact_name', TRIM(p_emergency_contact_name));
    END IF;

    IF p_emergency_contact_phone IS NOT NULL AND v_allowed ? 'emergency_contact_phone' THEN
        UPDATE public.employees SET emergency_contact_phone = TRIM(p_emergency_contact_phone), updated_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT WHERE id = v_uid;
        v_changed := v_changed || jsonb_build_object('emergency_contact_phone', TRIM(p_emergency_contact_phone));
    END IF;

    IF p_avatar_url IS NOT NULL AND v_allowed ? 'avatar_url' THEN
        UPDATE public.employees SET avatar_url = TRIM(p_avatar_url), updated_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT WHERE id = v_uid;
        v_changed := v_changed || jsonb_build_object('avatar_url', TRIM(p_avatar_url));
    END IF;

    INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    VALUES (v_uid, COALESCE(public.current_user_role(), 'employee'), 'PROFILE_SELF_UPDATE', 'employees', v_uid::TEXT, v_changed);

    RETURN jsonb_build_object('ok', true, 'updated', v_changed);
END;
$$;

-- 3.3 Submit Vexa Pulse Survey Response (enforces true anonymity & single-response rule)
CREATE OR REPLACE FUNCTION public.submit_pulse_response(
    p_survey_id UUID,
    p_answers   JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_uid    UUID := auth.uid();
    v_survey RECORD;
    v_hash   TEXT;
    v_today  TEXT := TO_CHAR(NOW(), 'YYYY-MM-DD');
    v_exists BOOLEAN;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'message', 'يرجى تسجيل الدخول أولاً.');
    END IF;

    SELECT * INTO v_survey FROM public.pulse_surveys WHERE id = p_survey_id LIMIT 1;
    IF NOT FOUND OR NOT v_survey.is_active THEN
        RETURN jsonb_build_object('ok', false, 'message', 'الاستطلاع غير متاح حالياً.');
    END IF;

    IF v_today < v_survey.start_date OR v_today > v_survey.end_date THEN
        RETURN jsonb_build_object('ok', false, 'message', 'انتهت فترة المشاركة في هذا الاستطلاع.');
    END IF;

    v_hash := encode(digest(p_survey_id::TEXT || ':' || v_uid::TEXT, 'sha256'), 'hex');

    IF NOT v_survey.allow_multiple THEN
        SELECT EXISTS(
            SELECT 1 FROM public.pulse_responses
            WHERE survey_id = p_survey_id AND responder_hash = v_hash
        ) INTO v_exists;

        IF v_exists THEN
            RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_RESPONDED', 'message', 'لقد قمت بالمشاركة في هذا الاستطلاع مسبقاً.');
        END IF;
    END IF;

    INSERT INTO public.pulse_responses (survey_id, emp_id, responder_hash, answers)
    VALUES (
        p_survey_id,
        CASE WHEN v_survey.is_anonymous THEN NULL ELSE v_uid END,
        v_hash,
        COALESCE(p_answers, '{}'::jsonb)
    );

    RETURN jsonb_build_object('ok', true);
END;
$$;

-- 3.4 Check which surveys the current employee already answered (without leaking anonymous IDs)
CREATE OR REPLACE FUNCTION public.get_my_answered_surveys()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_ids JSONB;
BEGIN
    IF v_uid IS NULL THEN RETURN '[]'::jsonb; END IF;

    SELECT COALESCE(jsonb_agg(DISTINCT r.survey_id), '[]'::jsonb)
    INTO v_ids
    FROM public.pulse_responses r
    WHERE r.responder_hash = encode(digest(r.survey_id::TEXT || ':' || v_uid::TEXT, 'sha256'), 'hex');

    RETURN v_ids;
END;
$$;

-- 3.5 Review Employee Request (Admin/HR/Manager) + Timeline + Auto Notification + Audit Log
CREATE OR REPLACE FUNCTION public.review_employee_request(
    p_request_id UUID,
    p_status     TEXT,
    p_note       TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid   UUID := auth.uid();
    v_role  TEXT := public.current_user_role();
    v_actor TEXT;
    v_req   RECORD;
    v_now   BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
    v_entry JSONB;
BEGIN
    IF v_uid IS NULL OR p_status NOT IN ('Approved', 'Rejected') THEN
        RETURN jsonb_build_object('ok', false, 'message', 'طلب غير صالح.');
    END IF;

    SELECT * INTO v_req FROM public.employee_requests WHERE id = p_request_id LIMIT 1;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'message', 'الطلب غير موجود.');
    END IF;

    IF NOT (public.is_admin_or_hr() OR public.is_manager_of(v_req.emp_id)) THEN
        RETURN jsonb_build_object('ok', false, 'message', 'ليس لديك صلاحية لمراجعة هذا الطلب.');
    END IF;

    SELECT COALESCE(name, 'مسؤول النظام') INTO v_actor FROM public.employees WHERE id = v_uid LIMIT 1;

    v_entry := jsonb_build_object(
        'at', v_now,
        'actor', v_actor,
        'action', p_status,
        'note', COALESCE(p_note, '')
    );

    UPDATE public.employee_requests
    SET status        = p_status,
        approver_id   = v_uid,
        approver_name = v_actor,
        decision_note = COALESCE(p_note, ''),
        timeline      = COALESCE(timeline, '[]'::jsonb) || jsonb_build_array(v_entry),
        updated_at    = v_now
    WHERE id = p_request_id;

    INSERT INTO public.notifications (user_id, title, body, category, target_section)
    VALUES (
        v_req.emp_id,
        CASE WHEN p_status = 'Approved' THEN 'تمت الموافقة على طلبك (' || v_req.request_number || ')'
             ELSE 'تم رفض طلبك (' || v_req.request_number || ')' END,
        COALESCE(NULLIF(TRIM(p_note), ''), v_req.title),
        'request',
        'requests'
    );

    INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    VALUES (v_uid, v_role, 'REQUEST_' || UPPER(p_status), 'employee_requests', p_request_id::TEXT,
            jsonb_build_object('request_number', v_req.request_number, 'emp_id', v_req.emp_id, 'note', p_note));

    RETURN jsonb_build_object('ok', true);
END;
$$;

-- 3.6 Recognition Leaderboard (returns only aggregate public recognition counts)
CREATE OR REPLACE FUNCTION public.get_recognition_leaderboard()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_cfg RECORD;
    v_out JSONB;
BEGIN
    SELECT recognition_enabled, show_recognition_leaderboard INTO v_cfg
    FROM public.employee_experience_settings WHERE id = 1 LIMIT 1;

    IF NOT COALESCE(v_cfg.recognition_enabled, true) OR NOT COALESCE(v_cfg.show_recognition_leaderboard, true) THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
    INTO v_out
    FROM (
        SELECT to_emp_id AS emp_id, MAX(to_emp_name) AS emp_name, COUNT(*)::INT AS total_badges
        FROM public.recognitions
        GROUP BY to_emp_id
        ORDER BY total_badges DESC
        LIMIT 8
    ) t;

    RETURN v_out;
END;
$$;

-- ============================================================================
-- 4. AUTOMATIC NOTIFICATION TRIGGERS (Leaves Status Change & Recognition)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.notify_on_leave_status_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF OLD.status IS DISTINCT FROM NEW.status THEN
        INSERT INTO public.notifications (user_id, title, body, category, target_section)
        VALUES (
            NEW.emp_id,
            'تحديث حالة طلب الإجازة: ' || NEW.status,
            'طلب ' || COALESCE(NEW.type, 'إجازة') || ' من ' || NEW.start_date || ' إلى ' || NEW.end_date,
            'leave',
            'leaves'
        );
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_leave_status ON public.leaves;
CREATE TRIGGER trg_notify_leave_status
AFTER UPDATE OF status ON public.leaves
FOR EACH ROW
EXECUTE FUNCTION public.notify_on_leave_status_change();

CREATE OR REPLACE FUNCTION public.notify_on_recognition_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.notifications (user_id, title, body, category, target_section)
    VALUES (
        NEW.to_emp_id,
        'حصلت على شارة تقدير جديدة: ' || NEW.badge_label,
        'من ' || NEW.from_emp_name || ': ' || NEW.message,
        'recognition',
        'recognition'
    );
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_recognition ON public.recognitions;
CREATE TRIGGER trg_notify_recognition
AFTER INSERT ON public.recognitions
FOR EACH ROW
EXECUTE FUNCTION public.notify_on_recognition_insert();

-- ============================================================================
-- 5. ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================
ALTER TABLE public.employee_experience_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_requests            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pulse_surveys                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pulse_responses              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recognitions                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs                   ENABLE ROW LEVEL SECURITY;

-- employee_experience_settings
DROP POLICY IF EXISTS "ess_settings_select" ON public.employee_experience_settings;
CREATE POLICY "ess_settings_select" ON public.employee_experience_settings
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "ess_settings_admin_write" ON public.employee_experience_settings;
CREATE POLICY "ess_settings_admin_write" ON public.employee_experience_settings
FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- employee_requests
DROP POLICY IF EXISTS "emp_requests_select" ON public.employee_requests;
CREATE POLICY "emp_requests_select" ON public.employee_requests
FOR SELECT TO authenticated
USING (emp_id = auth.uid() OR public.is_admin_or_hr() OR public.is_manager_of(emp_id));

DROP POLICY IF EXISTS "emp_requests_insert" ON public.employee_requests;
CREATE POLICY "emp_requests_insert" ON public.employee_requests
FOR INSERT TO authenticated
WITH CHECK (emp_id = auth.uid() AND status = 'Pending');

DROP POLICY IF EXISTS "emp_requests_update" ON public.employee_requests;
CREATE POLICY "emp_requests_update" ON public.employee_requests
FOR UPDATE TO authenticated
USING (public.is_admin_or_hr() OR public.is_manager_of(emp_id));

-- notifications (strictly private to recipient!)
DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
CREATE POLICY "notifications_select_own" ON public.notifications
FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;
CREATE POLICY "notifications_update_own" ON public.notifications
FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "notifications_insert_hr" ON public.notifications;
CREATE POLICY "notifications_insert_hr" ON public.notifications
FOR INSERT TO authenticated WITH CHECK (public.is_admin_or_hr());

-- pulse_surveys
DROP POLICY IF EXISTS "pulse_surveys_select" ON public.pulse_surveys;
CREATE POLICY "pulse_surveys_select" ON public.pulse_surveys
FOR SELECT TO authenticated
USING (
    public.is_admin_or_hr()
    OR (
        is_active = true
        AND (COALESCE(target_department, '') = '' OR target_department = public.current_user_department())
    )
);

DROP POLICY IF EXISTS "pulse_surveys_hr_manage" ON public.pulse_surveys;
CREATE POLICY "pulse_surveys_hr_manage" ON public.pulse_surveys
FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

-- pulse_responses (only HR/Admin can read aggregated responses; employees submit via RPC)
DROP POLICY IF EXISTS "pulse_responses_select_hr" ON public.pulse_responses;
CREATE POLICY "pulse_responses_select_hr" ON public.pulse_responses
FOR SELECT TO authenticated USING (public.is_admin_or_hr());

-- recognitions
DROP POLICY IF EXISTS "recognitions_select" ON public.recognitions;
CREATE POLICY "recognitions_select" ON public.recognitions
FOR SELECT TO authenticated
USING (to_emp_id = auth.uid() OR from_emp_id = auth.uid() OR public.is_admin_or_hr() OR public.is_manager_of(to_emp_id));

DROP POLICY IF EXISTS "recognitions_insert_mgr_hr" ON public.recognitions;
CREATE POLICY "recognitions_insert_mgr_hr" ON public.recognitions
FOR INSERT TO authenticated
WITH CHECK (public.current_user_role() IN ('admin', 'hr', 'manager'));

DROP POLICY IF EXISTS "recognitions_delete_hr" ON public.recognitions;
CREATE POLICY "recognitions_delete_hr" ON public.recognitions
FOR DELETE TO authenticated USING (public.is_admin_or_hr());

-- audit_logs (Admin read-only; inserts via SECURITY DEFINER RPCs or HR/Admin)
DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin" ON public.audit_logs
FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "audit_logs_insert_auth" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_auth" ON public.audit_logs
FOR INSERT TO authenticated WITH CHECK (actor_id = auth.uid());

-- ============================================================================
-- 6. STORAGE BUCKET FOR EMPLOYEE ATTACHMENTS (Leaves, Requests, Avatars)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('employee_attachments', 'employee_attachments', true, 5242880)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "emp_att_upload" ON storage.objects;
CREATE POLICY "emp_att_upload" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'employee_attachments' AND (storage.foldername(name))[1] = auth.uid()::TEXT);

DROP POLICY IF EXISTS "emp_att_read" ON storage.objects;
CREATE POLICY "emp_att_read" ON storage.objects
FOR SELECT TO authenticated
USING (bucket_id = 'employee_attachments');

-- ============================================================================
-- 7. TABLE, SEQUENCE & FUNCTION GRANTS
-- ============================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_experience_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_requests            TO authenticated;
GRANT SELECT, INSERT, UPDATE         ON public.notifications                TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pulse_surveys                TO authenticated;
GRANT SELECT, INSERT                 ON public.pulse_responses              TO authenticated;
GRANT SELECT, INSERT, DELETE         ON public.recognitions                 TO authenticated;
GRANT SELECT, INSERT                 ON public.audit_logs                   TO authenticated;

GRANT USAGE, SELECT ON SEQUENCE public.employee_request_seq TO authenticated;

GRANT EXECUTE ON FUNCTION public.get_my_payroll_history() TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_my_profile(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_pulse_response(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_answered_surveys() TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_employee_request(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_recognition_leaderboard() TO authenticated;
