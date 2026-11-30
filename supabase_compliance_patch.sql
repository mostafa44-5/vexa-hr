-- ============================================================================
-- Vexa HR — Vexa Compliance (Egyptian Labor Law & HR Compliance) Migration
-- Safe & Idempotent: Preserves 100% of existing Vexa HR tables & records.
-- Run once in Supabase Dashboard → SQL Editor → New Query
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. NON-DESTRUCTIVE COLUMNS ON EXISTING public.employees
-- ============================================================================
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS company_id           TEXT DEFAULT 'default-company';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS birth_date           TEXT DEFAULT '';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS is_pwd               BOOLEAN DEFAULT false;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS hazardous_work       BOOLEAN DEFAULT false;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS service_years_prior  NUMERIC(5,2) DEFAULT 0;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS exempt_working_hours BOOLEAN DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_employees_company_id ON public.employees(company_id);

-- ============================================================================
-- 2. MULTI-COMPANY COMPLIANCE CONFIGURATION
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.compliance_companies (
    id                      TEXT PRIMARY KEY,
    name                    TEXT NOT NULL,
    commercial_reg          TEXT DEFAULT '',
    tax_id                  TEXT DEFAULT '',
    address                 TEXT DEFAULT '',
    -- Company Policy Settings (separated from mandatory legal floors!)
    daily_work_hours        NUMERIC(4,2) NOT NULL DEFAULT 8.0,
    weekly_work_hours       NUMERIC(4,2) NOT NULL DEFAULT 40.0,
    work_days               JSONB NOT NULL DEFAULT '["Sun","Mon","Tue","Wed","Thu"]'::jsonb,
    work_start_time         TEXT NOT NULL DEFAULT '09:00',
    extra_annual_leave_days INTEGER NOT NULL DEFAULT 0, -- Company benefit ABOVE statutory floor
    contract_types          JSONB NOT NULL DEFAULT '["fixed_term","indefinite","part_time","remote","flexible"]'::jsonb,
    required_document_types JSONB NOT NULL DEFAULT '["contract","national_id","insurance_form","certificates","hiring_docs"]'::jsonb,
    score_weights           JSONB NOT NULL DEFAULT '{
        "documents": 20,
        "contracts": 20,
        "working_hours": 15,
        "leaves": 15,
        "social_insurance": 15,
        "payroll": 15
    }'::jsonb,
    updated_by              UUID,
    updated_at              BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

INSERT INTO public.compliance_companies (id, name, address)
VALUES ('default-company', 'الشركة الرئيسية — Vexa HR', 'القاهرة، مصر')
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 3. VERSIONED EGYPTIAN LABOR LAW ENGINE TABLES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.compliance_rules (
    rule_id               TEXT PRIMARY KEY,
    version_no            INTEGER NOT NULL DEFAULT 1,
    name_ar               TEXT NOT NULL,
    name_en               TEXT NOT NULL,
    description_ar        TEXT NOT NULL,
    description_en        TEXT NOT NULL DEFAULT '',
    obligation_type       TEXT NOT NULL CHECK (obligation_type IN ('working_hours','leaves','contracts','social_insurance','payroll','documents')),
    law_name              TEXT NOT NULL,
    article_ref           TEXT DEFAULT '',
    effective_from        TEXT NOT NULL, -- YYYY-MM-DD
    effective_to          TEXT,          -- YYYY-MM-DD or NULL
    applicable_categories JSONB NOT NULL DEFAULT '["all"]'::jsonb,
    conditions            JSONB NOT NULL DEFAULT '{}'::jsonb,
    verification_method   TEXT NOT NULL DEFAULT '',
    severity              TEXT NOT NULL DEFAULT 'high' CHECK (severity IN ('critical','high','medium','low')),
    source_title          TEXT NOT NULL DEFAULT '',
    source_url            TEXT NOT NULL DEFAULT '',
    last_legal_review     TEXT NOT NULL DEFAULT '2026-11-29',
    approval_status       TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('approved','pending_review','deprecated')),
    is_mandatory          BOOLEAN NOT NULL DEFAULT true,
    updated_by            UUID,
    updated_at            BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE TABLE IF NOT EXISTS public.compliance_rule_versions (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id        TEXT NOT NULL REFERENCES public.compliance_rules(rule_id) ON DELETE CASCADE,
    version_no     INTEGER NOT NULL,
    snapshot       JSONB NOT NULL,
    change_reason  TEXT DEFAULT '',
    changed_by     UUID,
    archived_at    BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_rule_versions_rule_id ON public.compliance_rule_versions(rule_id, version_no DESC);

-- Seed Verified Official Egyptian Legal Rules (Law 14/2025, Law 148/2019, NWC Decrees)
INSERT INTO public.compliance_rules (
    rule_id, version_no, name_ar, name_en, description_ar, description_en,
    obligation_type, law_name, article_ref, effective_from, effective_to,
    applicable_categories, conditions, verification_method, severity,
    source_title, source_url, last_legal_review, approval_status, is_mandatory
) VALUES
(
    'EG-LL2025-WH-01', 1,
    'الحد الأقصى لساعات العمل اليومية والأسبوعية',
    'Maximum Daily & Weekly Working Hours',
    'لا يجوز تشغيل العامل فعلياً أكثر من 8 ساعات يومياً أو 48 ساعة أسبوعياً، مع ضمان يوم راحة أسبوعي مدفوع لا يقل عن 24 ساعة.',
    'Actual working hours must not exceed 8 hours/day or 48 hours/week, with at least 24 hours weekly rest.',
    'working_hours', 'قانون العمل المصري رقم 14 لسنة 2025', 'المادة 117',
    '2025-09-01', NULL, '["all_non_exempt"]'::jsonb,
    '{"max_daily_hours": 8, "max_weekly_hours": 48, "min_weekly_rest_days": 1}'::jsonb,
    'مقارنة سجلات الحضور والانصراف اليومية والأسبوعية مع الحدود القانونية واستبعاد الفئات المستثناة.',
    'high', 'قانون العمل رقم 14 لسنة 2025 — الجريدة الرسمية (منشورات قانونية)',
    'https://manshurat.org/content/qnwn-lml-ljdyd-2025', '2026-11-29', 'approved', true
),
(
    'EG-LL2025-LV-01', 1,
    'استحقاق الإجازة السنوية المدفوعة',
    'Statutory Paid Annual Leave Entitlement',
    '15 يوماً في السنة الأولى، 21 يوماً من السنة الثانية، 30 يوماً بعد 10 سنوات خدمة أو تجاوز سن الـ 50، و45 يوماً لذوي الإعاقة والأقزام (+7 أيام للأعمال الخطرة).',
    '15 days Year 1, 21 days Year 2+, 30 days after 10 yrs service or age 50+, 45 days for persons with disabilities (+7 days hazardous work).',
    'leaves', 'قانون العمل المصري رقم 14 لسنة 2025', 'المادة 124',
    '2025-09-01', NULL, '["all"]'::jsonb,
    '{"year1_days": 15, "year2_plus_days": 21, "ten_years_or_age50_days": 30, "pwd_days": 45, "hazardous_extra_days": 7}'::jsonb,
    'حساب الاستحقاق القانوني حسب تاريخ التعيين وسن الموظف وحالته ومقارنته برصيد الإجازات المسجل.',
    'high', 'قانون العمل رقم 14 لسنة 2025 — المادة 124',
    'https://manshurat.org/content/qnwn-lml-ljdyd-2025', '2026-11-29', 'approved', true
),
(
    'EG-LL2025-LV-02', 1,
    'ضوابط الإجازة العارضة',
    'Casual Leave Limits',
    'يستحق العامل إجازة عارضة لا تجاوز 7 أيام سنوياً وبحد أقصى يومين متصلين في المرة الواحدة وتُحسب من رصيد الإجازة السنوية.',
    'Up to 7 casual leave days/year, maximum 2 consecutive days per instance, counted against annual leave.',
    'leaves', 'قانون العمل المصري رقم 14 لسنة 2025', 'أحكام الإجازة العارضة',
    '2025-09-01', NULL, '["all"]'::jsonb,
    '{"max_annual_casual_days": 7, "max_consecutive_casual_days": 2}'::jsonb,
    'فحص طلبات الإجازة العارضة للتأكد من عدم تجاوز يومين متصلين أو 7 أيام سنوياً.',
    'medium', 'قانون العمل رقم 14 لسنة 2025',
    'https://manshurat.org/content/qnwn-lml-ljdyd-2025', '2026-11-29', 'approved', true
),
(
    'EG-LL2025-LV-03', 1,
    'إجازة الوضع للمرأة العاملة',
    'Paid Maternity Leave',
    'إجازة وضع مدفوعة الأجر لمدة 4 أشهر (120 يوماً) بحد أقصى 3 مرات طوال مدة الخدمة، وألا تقل المدة التالية للوضع عن 45 يوماً.',
    '4 months (120 days) paid maternity leave, up to 3 times during service, at least 45 days post-delivery.',
    'leaves', 'قانون العمل المصري رقم 14 لسنة 2025', 'المادة 54',
    '2025-09-01', NULL, '["female_employees"]'::jsonb,
    '{"maternity_days": 120, "min_post_delivery_days": 45, "max_occurrences": 3}'::jsonb,
    'مراجعة طلبات إجازة الوضع للتأكد من استيفاء المدة القانونية وعدم الخصم من الرصيد السنوي.',
    'high', 'قانون العمل رقم 14 لسنة 2025 — المادة 54',
    'https://manshurat.org/content/qnwn-lml-ljdyd-2025', '2026-11-29', 'approved', true
),
(
    'EG-LL2025-CT-01', 1,
    'البيانات الإلزامية لعقد العمل الفردي المكتوب',
    'Mandatory Written Employment Contract Elements',
    'يجب تحرير عقد العمل كتابة باللغة العربية من 4 نسخ شاملاً بيانات صاحب العمل والعامل والأجر وتاريخ البداية والمسمى والرقم التأميني.',
    'Employment contract must be written in Arabic (4 copies) with employer/employee details, wage, start date, title, and insurance number.',
    'contracts', 'قانون العمل رقم 14 لسنة 2025 وقرار وزير العمل 214 لسنة 2025', 'المادة 89',
    '2025-09-01', NULL, '["all"]'::jsonb,
    '{"required_fields": ["start_date","job_title","agreed_salary","employer_name","employee_national_id"], "expiry_warning_days": 30}'::jsonb,
    'فحص اكتمال حقول العقد وتواريخ الانتهاء وإصدار تنبيه مراجعة قبل 30 يوماً من الانتهاء.',
    'critical', 'قانون العمل رقم 14 لسنة 2025 — المادة 89',
    'https://manshurat.org/content/qnwn-lml-ljdyd-2025', '2026-11-29', 'approved', true
),
(
    'EG-LL2025-CT-02', 1,
    'الحد الأقصى لفترة الاختبار',
    'Maximum Probation Period',
    'لا يجوز أن تزيد فترة الاختبار في عقد العمل على 3 أشهر (90 يوماً)، ولا يجوز تعيين العامل تحت الاختبار أكثر من مرة لدى نفس صاحب العمل.',
    'Probation period must not exceed 3 months (90 days) and cannot be repeated with the same employer.',
    'contracts', 'قانون العمل المصري رقم 14 لسنة 2025', 'المادة 90',
    '2025-09-01', NULL, '["all"]'::jsonb,
    '{"max_probation_days": 90}'::jsonb,
    'فحص حقل مدة الاختبار في كل عقد نشط والتنبيه عند تجاوز 90 يوماً.',
    'high', 'قانون العمل رقم 14 لسنة 2025 — المادة 90',
    'https://manshurat.org/content/qnwn-lml-ljdyd-2025', '2026-11-29', 'approved', true
),
(
    'EG-SI2019-REG-01', 1,
    'إلزامية التأمين الاجتماعي وحدّي الأجر التأميني 2026',
    'Mandatory Social Insurance & 2026 Insurable Wage Bounds',
    'يلتزم صاحب العمل بالتأمين على الموظف وتسجيل الرقم التأميني. اعتباراً من يناير 2026: الحد الأدنى للأجر التأميني 2,700 ج.م والأقصى 16,700 ج.م (11% موظف / 18.75% صاحب عمل).',
    'Employer must register employees with NOSI. Effective Jan 2026: insurable wage bounds EGP 2,700–16,700 (11% employee / 18.75% employer).',
    'social_insurance', 'قانون التأمينات الاجتماعية والمعاشات رقم 148 لسنة 2019', 'اللائحة التنفيذية وإعلان الهيئة 2026',
    '2026-01-01', NULL, '["all"]'::jsonb,
    '{"min_insurable_wage": 2700, "max_insurable_wage": 16700, "employee_share_pct": 11, "employer_share_pct": 18.75}'::jsonb,
    'مراجعة حالة التسجيل التأميني والرقم التأميني ومقارنة الأجر التأميني بحدّي 2026 (للمراجعة الداخلية فقط).',
    'critical', 'الهيئة القومية للتأمين الاجتماعي — إعلان حدود 2026',
    'https://www.nosi.gov.eg/ar/News/Pages/2025-11-30.aspx', '2026-11-29', 'approved', true
),
(
    'EG-NWC-MW-2025', 1,
    'الحد الأدنى للأجور بالقطاع الخاص (7,000 ج.م)',
    'Private Sector Minimum Wage (EGP 7,000)',
    'الحد الأدنى لأجور العاملين بالقطاع الخاص 7,000 ج.م شهرياً اعتباراً من 1 مارس 2025 وفق قرار المجلس القومي للأجور، وعلاوة دورية لا تقل عن 3% من الأجر التأميني.',
    'Private sector minimum wage is EGP 7,000/month effective March 1, 2025 per National Wages Council, plus minimum 3% annual increment of insurable wage.',
    'payroll', 'قرار المجلس القومي للأجور (فبراير 2025) وقانون العمل 14/2025', 'قرار 2025',
    '2025-03-01', '2026-12-31', '["private_sector"]'::jsonb,
    '{"min_monthly_wage": 7000, "min_annual_increment_pct": 3}'::jsonb,
    'مراجعة الأجور الشهرية في جدول الموظفين والرواتب دون أي تعديل تلقائي.',
    'critical', 'وزارة التخطيط والتنمية الاقتصادية — المجلس القومي للأجور',
    'https://mped.gov.eg/singlenews?id=6009', '2026-11-29', 'approved', true
),
(
    'EG-NWC-MW-2027', 1,
    'تحديث مجدول: الحد الأدنى للأجور بالقطاع الخاص (8,500 ج.م)',
    'Scheduled Update: Private Sector Minimum Wage (EGP 8,500)',
    'قرار المجلس القومي للأجور الصادر في نوفمبر 2026 برفع الحد الأدنى لأجور القطاع الخاص إلى 8,500 ج.م شهرياً اعتباراً من 1 يناير 2027 (بانتظار مراجعة واعتماد مسؤول النظام قبل التفعيل).',
    'NWC decision (Nov 2026) raising private sector minimum wage to EGP 8,500/month effective Jan 1, 2027 (pending admin review & approval).',
    'payroll', 'قرار المجلس القومي للأجور (نوفمبر 2026)', 'تحديث يناير 2027',
    '2027-01-01', NULL, '["private_sector"]'::jsonb,
    '{"min_monthly_wage": 8500, "min_annual_increment_pct": 3}'::jsonb,
    'مراجعة مسبقة للرواتب قبل سريان القرار في يناير 2027 بعد اعتماد القاعدة.',
    'high', 'قرار المجلس القومي للأجور — نوفمبر 2026',
    'https://www.elbalad.news/7195742', '2026-11-29', 'pending_review', true
),
(
    'EG-LL2025-DOC-01', 1,
    'اكتمال وصلاحية ملف الموظف ومستندات التعيين',
    'Employee File & Mandatory Documents Completeness',
    'يلتزم صاحب العمل بالاحتفاظ بملف لكل عامل يضم عقد العمل وصورة البطاقة ومسوغات التعيين واستمارة التأمينات والمؤهلات والتقارير الطبية اللازمة.',
    'Employer must maintain a complete employee file including contract, ID, hiring documents, social insurance forms, and qualifications.',
    'documents', 'قانون العمل المصري رقم 14 لسنة 2025', 'ملف العامل ومسوغات التعيين',
    '2025-09-01', NULL, '["all"]'::jsonb,
    '{"expiry_warning_days": 30}'::jsonb,
    'التحقق من وجود المستندات الإلزامية لكل موظف ومتابعة تواريخ الانتهاء وحالة المراجعة.',
    'medium', 'قانون العمل رقم 14 لسنة 2025',
    'https://manshurat.org/content/qnwn-lml-ljdyd-2025', '2026-11-29', 'approved', true
)
ON CONFLICT (rule_id) DO NOTHING;

-- ============================================================================
-- 4. DOMAIN COMPLIANCE TABLES (Contracts, Social Insurance, Documents, Alerts, Corrective Actions)
-- ============================================================================

-- 4.1 Employment Contracts
CREATE TABLE IF NOT EXISTS public.employment_contracts (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id           TEXT NOT NULL DEFAULT 'default-company' REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    emp_id               UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    emp_name             TEXT NOT NULL DEFAULT '',
    contract_type        TEXT NOT NULL DEFAULT 'fixed_term',
    start_date           TEXT NOT NULL DEFAULT '',
    end_date             TEXT DEFAULT '',
    probation_days       INTEGER DEFAULT 90,
    job_title            TEXT DEFAULT '',
    agreed_salary        NUMERIC(12,2) DEFAULT 0,
    weekly_hours         NUMERIC(4,2) DEFAULT 40,
    employer_name        TEXT DEFAULT '',
    employer_address     TEXT DEFAULT '',
    employee_national_id TEXT DEFAULT '',
    attachment_url       TEXT DEFAULT '',
    status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expiring_soon','expired','under_review','terminated')),
    notes                TEXT DEFAULT '',
    updated_by           UUID,
    updated_at           BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);
CREATE INDEX IF NOT EXISTS idx_contracts_company_emp ON public.employment_contracts(company_id, emp_id);

-- 4.2 Social Insurance Records
CREATE TABLE IF NOT EXISTS public.social_insurance_records (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         TEXT NOT NULL DEFAULT 'default-company' REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    emp_id             UUID NOT NULL UNIQUE REFERENCES public.employees(id) ON DELETE CASCADE,
    emp_name           TEXT NOT NULL DEFAULT '',
    insurance_status   TEXT NOT NULL DEFAULT 'pending_registration' CHECK (insurance_status IN ('insured','pending_registration','exempt','uninsured')),
    insurance_number   TEXT DEFAULT '',
    start_date         TEXT DEFAULT '',
    insurable_wage     NUMERIC(12,2) DEFAULT 0,
    employee_share_pct NUMERIC(5,2) DEFAULT 11.00,
    employer_share_pct NUMERIC(5,2) DEFAULT 18.75,
    form1_url          TEXT DEFAULT '',
    notes              TEXT DEFAULT '',
    updated_by         UUID,
    updated_at         BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);
CREATE INDEX IF NOT EXISTS idx_si_company ON public.social_insurance_records(company_id);

-- 4.3 Employee Compliance Documents
CREATE TABLE IF NOT EXISTS public.compliance_documents (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       TEXT NOT NULL DEFAULT 'default-company' REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    emp_id           UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    emp_name         TEXT NOT NULL DEFAULT '',
    doc_type         TEXT NOT NULL DEFAULT 'hiring_docs',
    doc_name         TEXT NOT NULL,
    issue_date       TEXT DEFAULT '',
    expiry_date      TEXT DEFAULT '',
    status           TEXT NOT NULL DEFAULT 'Pending Review' CHECK (status IN ('Missing Document','Expiring Soon','Expired','Pending Review','Verified')),
    file_url         TEXT DEFAULT '',
    reviewed_by      UUID,
    reviewed_by_name TEXT DEFAULT '',
    updated_at       BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);
CREATE INDEX IF NOT EXISTS idx_comp_docs_company_emp ON public.compliance_documents(company_id, emp_id);

-- 4.4 Smart Compliance Alerts
CREATE TABLE IF NOT EXISTS public.compliance_alerts (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       TEXT NOT NULL DEFAULT 'default-company' REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    alert_key        TEXT NOT NULL,
    category         TEXT NOT NULL,
    emp_id           UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    emp_name         TEXT DEFAULT '',
    department       TEXT DEFAULT '',
    title            TEXT NOT NULL,
    description      TEXT NOT NULL,
    rule_code        TEXT DEFAULT '',
    severity         TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical','high','medium','low')),
    classification   TEXT NOT NULL DEFAULT 'needs_review' CHECK (classification IN ('needs_review','potential_violation')),
    suggested_action TEXT DEFAULT '',
    status           TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Under Review','Resolved','Dismissed')),
    resolved_by      UUID,
    resolved_at      BIGINT,
    detected_at      BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE(company_id, alert_key)
);
CREATE INDEX IF NOT EXISTS idx_comp_alerts_company_status ON public.compliance_alerts(company_id, status);

-- 4.5 Corrective Actions Tracker
CREATE TABLE IF NOT EXISTS public.corrective_actions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id        TEXT NOT NULL DEFAULT 'default-company' REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    alert_id          UUID REFERENCES public.compliance_alerts(id) ON DELETE SET NULL,
    emp_id            UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    emp_name          TEXT DEFAULT '',
    department        TEXT DEFAULT '',
    issue_description TEXT NOT NULL,
    required_action   TEXT NOT NULL,
    assignee_name     TEXT NOT NULL DEFAULT '',
    due_date          TEXT DEFAULT '',
    attachment_url    TEXT DEFAULT '',
    notes             TEXT DEFAULT '',
    status            TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','In Progress','Completed','Closed')),
    closed_at         BIGINT,
    history           JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by        UUID,
    created_at        BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at        BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);
CREATE INDEX IF NOT EXISTS idx_corrective_company ON public.corrective_actions(company_id, status);

-- ============================================================================
-- 5. VERSIONED LEGAL RULE UPDATE RPC (Archives old version + Audit Log)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.save_compliance_rule_versioned(
    p_rule_id               TEXT,
    p_name_ar               TEXT,
    p_name_en               TEXT,
    p_description_ar        TEXT,
    p_obligation_type       TEXT,
    p_law_name              TEXT,
    p_article_ref           TEXT,
    p_effective_from        TEXT,
    p_effective_to          TEXT,
    p_conditions            JSONB,
    p_severity              TEXT,
    p_source_title          TEXT,
    p_source_url            TEXT,
    p_approval_status       TEXT,
    p_change_reason         TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid      UUID := auth.uid();
    v_existing RECORD;
    v_next_ver INTEGER := 1;
    v_now      BIGINT := (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT;
BEGIN
    IF NOT public.is_admin() THEN
        RETURN jsonb_build_object('ok', false, 'message', 'فقط مسؤول النظام يمكنه تعديل القواعد القانونية.');
    END IF;

    SELECT * INTO v_existing FROM public.compliance_rules WHERE rule_id = p_rule_id LIMIT 1;
    IF FOUND THEN
        -- Archive previous version before updating
        INSERT INTO public.compliance_rule_versions (rule_id, version_no, snapshot, change_reason, changed_by, archived_at)
        VALUES (v_existing.rule_id, v_existing.version_no, to_jsonb(v_existing), COALESCE(p_change_reason, ''), v_uid, v_now);
        v_next_ver := v_existing.version_no + 1;
    END IF;

    INSERT INTO public.compliance_rules (
        rule_id, version_no, name_ar, name_en, description_ar, obligation_type, law_name, article_ref,
        effective_from, effective_to, conditions, severity, source_title, source_url,
        last_legal_review, approval_status, updated_by, updated_at
    ) VALUES (
        p_rule_id, v_next_ver, p_name_ar, COALESCE(p_name_en, p_name_ar), p_description_ar, p_obligation_type,
        p_law_name, COALESCE(p_article_ref, ''), p_effective_from, NULLIF(TRIM(COALESCE(p_effective_to, '')), ''),
        COALESCE(p_conditions, '{}'::jsonb), p_severity, COALESCE(p_source_title, ''), COALESCE(p_source_url, ''),
        TO_CHAR(NOW(), 'YYYY-MM-DD'), COALESCE(p_approval_status, 'pending_review'), v_uid, v_now
    )
    ON CONFLICT (rule_id) DO UPDATE SET
        version_no        = EXCLUDED.version_no,
        name_ar           = EXCLUDED.name_ar,
        name_en           = EXCLUDED.name_en,
        description_ar    = EXCLUDED.description_ar,
        obligation_type   = EXCLUDED.obligation_type,
        law_name          = EXCLUDED.law_name,
        article_ref       = EXCLUDED.article_ref,
        effective_from    = EXCLUDED.effective_from,
        effective_to      = EXCLUDED.effective_to,
        conditions        = EXCLUDED.conditions,
        severity          = EXCLUDED.severity,
        source_title      = EXCLUDED.source_title,
        source_url        = EXCLUDED.source_url,
        last_legal_review = EXCLUDED.last_legal_review,
        approval_status   = EXCLUDED.approval_status,
        updated_by        = v_uid,
        updated_at        = v_now;

    INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    VALUES (v_uid, 'admin', 'COMPLIANCE_RULE_SAVED', 'compliance_rules', p_rule_id,
            jsonb_build_object('version_no', v_next_ver, 'approval_status', p_approval_status, 'reason', p_change_reason));

    RETURN jsonb_build_object('ok', true, 'version_no', v_next_ver);
END;
$$;

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS) POLICIES & GRANTS
-- ============================================================================
ALTER TABLE public.compliance_companies     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_rules         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employment_contracts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_insurance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_documents     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_alerts        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.corrective_actions       ENABLE ROW LEVEL SECURITY;

-- compliance_companies: Admin/HR can view, only Admin can edit
DROP POLICY IF EXISTS "comp_companies_select" ON public.compliance_companies;
CREATE POLICY "comp_companies_select" ON public.compliance_companies
FOR SELECT TO authenticated USING (public.is_admin_or_hr());

DROP POLICY IF EXISTS "comp_companies_admin_write" ON public.compliance_companies;
CREATE POLICY "comp_companies_admin_write" ON public.compliance_companies
FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- compliance_rules & versions: Admin/HR read; Admin-only write
DROP POLICY IF EXISTS "comp_rules_select" ON public.compliance_rules;
CREATE POLICY "comp_rules_select" ON public.compliance_rules
FOR SELECT TO authenticated USING (public.is_admin_or_hr());

DROP POLICY IF EXISTS "comp_rules_admin_write" ON public.compliance_rules;
CREATE POLICY "comp_rules_admin_write" ON public.compliance_rules
FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "comp_rule_vers_select" ON public.compliance_rule_versions;
CREATE POLICY "comp_rule_vers_select" ON public.compliance_rule_versions
FOR SELECT TO authenticated USING (public.is_admin_or_hr());

-- Sensitive HR compliance records: Admin & HR ONLY (separated from managers & regular employees!)
DROP POLICY IF EXISTS "contracts_hr_all" ON public.employment_contracts;
CREATE POLICY "contracts_hr_all" ON public.employment_contracts
FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS "si_hr_all" ON public.social_insurance_records;
CREATE POLICY "si_hr_all" ON public.social_insurance_records
FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS "comp_docs_hr_all" ON public.compliance_documents;
CREATE POLICY "comp_docs_hr_all" ON public.compliance_documents
FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS "comp_alerts_hr_all" ON public.compliance_alerts;
CREATE POLICY "comp_alerts_hr_all" ON public.compliance_alerts
FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS "corrective_hr_all" ON public.corrective_actions;
CREATE POLICY "corrective_hr_all" ON public.corrective_actions
FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

-- Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_companies     TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_rules         TO authenticated;
GRANT SELECT, INSERT                 ON public.compliance_rule_versions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employment_contracts     TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.social_insurance_records TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_documents     TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_alerts        TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.corrective_actions       TO authenticated;

GRANT EXECUTE ON FUNCTION public.save_compliance_rule_versioned(
    TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT
) TO authenticated;
