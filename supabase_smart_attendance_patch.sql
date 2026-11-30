-- ============================================================================
-- Vexa HR — Smart Attendance (GPS Geofencing) Safe Idempotent Migration Patch
-- Run once in Supabase Dashboard → SQL Editor → New Query
-- Preserves 100% of existing attendance, payroll, and employee records.
-- ============================================================================

-- 1. SMART ATTENDANCE SETTINGS TABLE (Singleton row id = 1)
CREATE TABLE IF NOT EXISTS public.smart_attendance_settings (
    id                  INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    enabled             BOOLEAN NOT NULL DEFAULT false,
    company_lat         DOUBLE PRECISION,
    company_lng         DOUBLE PRECISION,
    radius_meters       INTEGER NOT NULL DEFAULT 100 CHECK (radius_meters >= 10 AND radius_meters <= 50000),
    max_accuracy_meters INTEGER NOT NULL DEFAULT 150 CHECK (max_accuracy_meters >= 10 AND max_accuracy_meters <= 2000),
    company_label       TEXT DEFAULT '',
    updated_by          UUID,
    updated_at          BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

INSERT INTO public.smart_attendance_settings (id, enabled, radius_meters, max_accuracy_meters)
VALUES (1, false, 100, 150)
ON CONFLICT (id) DO NOTHING;

-- 2. NON-DESTRUCTIVE COLUMNS ON EXISTING public.attendance TABLE
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_time              TEXT;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_timestamp         BIGINT;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS emp_lat                     DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS emp_lng                     DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_lat               DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_lng               DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS company_lat                 DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS company_lng                 DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS distance_meters             DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_distance_meters   DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS gps_accuracy                DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_gps_accuracy      DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS validation_status           TEXT DEFAULT 'LEGACY';
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_validation_status TEXT;

-- 3. SERVER-SIDE HAVERSINE DISTANCE FUNCTION (METERS)
CREATE OR REPLACE FUNCTION public.haversine_meters(
    lat1 DOUBLE PRECISION,
    lon1 DOUBLE PRECISION,
    lat2 DOUBLE PRECISION,
    lon2 DOUBLE PRECISION
)
RETURNS DOUBLE PRECISION
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    r     CONSTANT DOUBLE PRECISION := 6371000.0;
    dlat  DOUBLE PRECISION := RADIANS(lat2 - lat1);
    dlon  DOUBLE PRECISION := RADIANS(lon2 - lon1);
    a     DOUBLE PRECISION;
    c     DOUBLE PRECISION;
BEGIN
    a := SIN(dlat / 2.0) ^ 2
       + COS(RADIANS(lat1)) * COS(RADIANS(lat2)) * (SIN(dlon / 2.0) ^ 2);
    a := LEAST(1.0, GREATEST(0.0, a));
    c := 2.0 * ASIN(SQRT(a));
    RETURN r * c;
END;
$$;

-- 4. SERVER-SIDE VALIDATED CHECK-IN RPC (SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.smart_check_in(
    p_lat      DOUBLE PRECISION DEFAULT NULL,
    p_lng      DOUBLE PRECISION DEFAULT NULL,
    p_accuracy DOUBLE PRECISION DEFAULT NULL,
    p_date     TEXT DEFAULT NULL,
    p_time     TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid        UUID := auth.uid();
    v_emp        RECORD;
    v_cfg        RECORD;
    v_existing   RECORD;
    v_date       TEXT := COALESCE(NULLIF(TRIM(p_date), ''), TO_CHAR(NOW(), 'YYYY-MM-DD'));
    v_time       TEXT := COALESCE(NULLIF(TRIM(p_time), ''), TO_CHAR(NOW(), 'HH24:MI'));
    v_now_ms     BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
    v_distance   DOUBLE PRECISION := NULL;
    v_status     TEXT := 'SMART_ATTENDANCE_DISABLED';
    v_inserted   UUID;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHENTICATED', 'message', 'يرجى تسجيل الدخول أولاً.');
    END IF;

    IF v_date !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_DATE', 'message', 'صيغة التاريخ غير صالحة.');
    END IF;

    SELECT id, name INTO v_emp FROM public.employees WHERE id = v_uid LIMIT 1;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'code', 'EMPLOYEE_NOT_FOUND', 'message', 'تعذر العثور على ملف الموظف.');
    END IF;

    SELECT id, time INTO v_existing
    FROM public.attendance
    WHERE emp_id = v_uid AND date = v_date
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'ALREADY_CHECKED_IN',
            'check_in_time', v_existing.time,
            'message', 'تم تسجيل حضورك اليوم مسبقاً.'
        );
    END IF;

    SELECT * INTO v_cfg FROM public.smart_attendance_settings WHERE id = 1 LIMIT 1;

    IF v_cfg.enabled THEN
        IF v_cfg.company_lat IS NULL OR v_cfg.company_lng IS NULL THEN
            RETURN jsonb_build_object(
                'ok', false,
                'code', 'COMPANY_LOCATION_NOT_SET',
                'message', 'لم يقم مسؤول النظام بتحديد موقع الشركة بعد.'
            );
        END IF;

        IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
            RETURN jsonb_build_object(
                'ok', false,
                'code', 'EMPLOYEE_LOCATION_MISSING',
                'message', 'تعذر تحديد موقعك الجغرافي. يرجى تفعيل GPS والمحاولة مرة أخرى.'
            );
        END IF;

        IF p_accuracy IS NULL OR p_accuracy <= 0 OR p_accuracy > v_cfg.max_accuracy_meters THEN
            RETURN jsonb_build_object(
                'ok', false,
                'code', 'LOW_GPS_ACCURACY',
                'gps_accuracy', p_accuracy,
                'max_accuracy_meters', v_cfg.max_accuracy_meters,
                'message', 'دقة إشارة GPS ضعيفة حالياً. يرجى الانتقال لمكان مفتوح وتحديث الموقع.'
            );
        END IF;

        v_distance := ROUND(public.haversine_meters(p_lat, p_lng, v_cfg.company_lat, v_cfg.company_lng)::numeric, 1);

        IF v_distance > v_cfg.radius_meters THEN
            RETURN jsonb_build_object(
                'ok', false,
                'code', 'OUT_OF_GEOFENCE',
                'distance_meters', v_distance,
                'radius_meters', v_cfg.radius_meters,
                'message', 'أنت خارج النطاق الجغرافي المسموح به للشركة.'
            );
        END IF;

        v_status := 'VERIFIED_GPS';
    ELSE
        IF p_lat IS NOT NULL AND p_lng IS NOT NULL AND v_cfg.company_lat IS NOT NULL AND v_cfg.company_lng IS NOT NULL THEN
            v_distance := ROUND(public.haversine_meters(p_lat, p_lng, v_cfg.company_lat, v_cfg.company_lng)::numeric, 1);
        END IF;
    END IF;

    INSERT INTO public.attendance (
        emp_id, emp_name, date, time, timestamp,
        emp_lat, emp_lng, company_lat, company_lng,
        distance_meters, gps_accuracy, validation_status
    )
    VALUES (
        v_uid, COALESCE(v_emp.name, 'موظف'), v_date, v_time, v_now_ms,
        p_lat, p_lng, v_cfg.company_lat, v_cfg.company_lng,
        v_distance, p_accuracy, v_status
    )
    RETURNING id INTO v_inserted;

    RETURN jsonb_build_object(
        'ok', true,
        'id', v_inserted,
        'date', v_date,
        'time', v_time,
        'distance_meters', v_distance,
        'gps_accuracy', p_accuracy,
        'validation_status', v_status
    );
END;
$$;

-- 5. SERVER-SIDE VALIDATED CHECK-OUT RPC (SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.smart_check_out(
    p_lat      DOUBLE PRECISION DEFAULT NULL,
    p_lng      DOUBLE PRECISION DEFAULT NULL,
    p_accuracy DOUBLE PRECISION DEFAULT NULL,
    p_date     TEXT DEFAULT NULL,
    p_time     TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid        UUID := auth.uid();
    v_cfg        RECORD;
    v_existing   RECORD;
    v_date       TEXT := COALESCE(NULLIF(TRIM(p_date), ''), TO_CHAR(NOW(), 'YYYY-MM-DD'));
    v_time       TEXT := COALESCE(NULLIF(TRIM(p_time), ''), TO_CHAR(NOW(), 'HH24:MI'));
    v_now_ms     BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
    v_distance   DOUBLE PRECISION := NULL;
    v_status     TEXT := 'SMART_ATTENDANCE_DISABLED';
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHENTICATED', 'message', 'يرجى تسجيل الدخول أولاً.');
    END IF;

    SELECT id, time, check_out_time INTO v_existing
    FROM public.attendance
    WHERE emp_id = v_uid AND date = v_date
    ORDER BY timestamp DESC
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'code', 'NOT_CHECKED_IN', 'message', 'يجب تسجيل الحضور أولاً قبل تسجيل الانصراف.');
    END IF;

    IF v_existing.check_out_time IS NOT NULL THEN
        RETURN jsonb_build_object(
            'ok', false,
            'code', 'ALREADY_CHECKED_OUT',
            'check_out_time', v_existing.check_out_time,
            'message', 'تم تسجيل انصرافك اليوم مسبقاً.'
        );
    END IF;

    SELECT * INTO v_cfg FROM public.smart_attendance_settings WHERE id = 1 LIMIT 1;

    IF v_cfg.enabled THEN
        IF v_cfg.company_lat IS NULL OR v_cfg.company_lng IS NULL THEN
            RETURN jsonb_build_object(
                'ok', false,
                'code', 'COMPANY_LOCATION_NOT_SET',
                'message', 'لم يقم مسؤول النظام بتحديد موقع الشركة بعد.'
            );
        END IF;

        IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
            RETURN jsonb_build_object(
                'ok', false,
                'code', 'EMPLOYEE_LOCATION_MISSING',
                'message', 'تعذر تحديد موقعك الجغرافي. يرجى تفعيل GPS والمحاولة مرة أخرى.'
            );
        END IF;

        IF p_accuracy IS NULL OR p_accuracy <= 0 OR p_accuracy > v_cfg.max_accuracy_meters THEN
            RETURN jsonb_build_object(
                'ok', false,
                'code', 'LOW_GPS_ACCURACY',
                'gps_accuracy', p_accuracy,
                'max_accuracy_meters', v_cfg.max_accuracy_meters,
                'message', 'دقة إشارة GPS ضعيفة حالياً. يرجى الانتقال لمكان مفتوح وتحديث الموقع.'
            );
        END IF;

        v_distance := ROUND(public.haversine_meters(p_lat, p_lng, v_cfg.company_lat, v_cfg.company_lng)::numeric, 1);

        IF v_distance > v_cfg.radius_meters THEN
            RETURN jsonb_build_object(
                'ok', false,
                'code', 'OUT_OF_GEOFENCE',
                'distance_meters', v_distance,
                'radius_meters', v_cfg.radius_meters,
                'message', 'أنت خارج النطاق الجغرافي المسموح به للشركة.'
            );
        END IF;

        v_status := 'VERIFIED_GPS';
    ELSE
        IF p_lat IS NOT NULL AND p_lng IS NOT NULL AND v_cfg.company_lat IS NOT NULL AND v_cfg.company_lng IS NOT NULL THEN
            v_distance := ROUND(public.haversine_meters(p_lat, p_lng, v_cfg.company_lat, v_cfg.company_lng)::numeric, 1);
        END IF;
    END IF;

    UPDATE public.attendance
    SET check_out_time              = v_time,
        check_out_timestamp         = v_now_ms,
        check_out_lat               = p_lat,
        check_out_lng               = p_lng,
        check_out_distance_meters   = v_distance,
        check_out_gps_accuracy      = p_accuracy,
        check_out_validation_status = v_status
    WHERE id = v_existing.id;

    RETURN jsonb_build_object(
        'ok', true,
        'id', v_existing.id,
        'date', v_date,
        'check_out_time', v_time,
        'distance_meters', v_distance,
        'gps_accuracy', p_accuracy,
        'validation_status', v_status
    );
END;
$$;

-- 6. ROW LEVEL SECURITY (RLS) FOR SMART ATTENDANCE
ALTER TABLE public.smart_attendance_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "smart_settings_select_auth" ON public.smart_attendance_settings;
CREATE POLICY "smart_settings_select_auth" ON public.smart_attendance_settings
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS "smart_settings_insert_admin" ON public.smart_attendance_settings;
CREATE POLICY "smart_settings_insert_admin" ON public.smart_attendance_settings
FOR INSERT TO authenticated
WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "smart_settings_update_admin" ON public.smart_attendance_settings;
CREATE POLICY "smart_settings_update_admin" ON public.smart_attendance_settings
FOR UPDATE TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

-- Enforce server-side RPC when Smart Attendance is enabled (blocks DevTools bypass!)
DROP POLICY IF EXISTS "attendance_insert" ON public.attendance;
CREATE POLICY "attendance_insert" ON public.attendance
FOR INSERT TO authenticated
WITH CHECK (
    public.is_admin_or_hr()
    OR (
        emp_id = auth.uid()
        AND NOT COALESCE((SELECT enabled FROM public.smart_attendance_settings WHERE id = 1), false)
    )
);

-- 7. GRANTS
GRANT SELECT, INSERT, UPDATE ON public.smart_attendance_settings TO authenticated;
GRANT EXECUTE ON FUNCTION public.haversine_meters(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
GRANT EXECUTE ON FUNCTION public.smart_check_in(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.smart_check_out(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT) TO authenticated;
