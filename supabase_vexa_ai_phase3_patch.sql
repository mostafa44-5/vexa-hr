-- ============================================================================
-- Vexa HR – Vexa AI Phase 3: Intelligent Knowledge Base & RAG System
-- pgvector + Private Storage Bucket + 5 Normalized Tables + Permission-Aware
-- Hybrid Search RPC + Document Approval & Version Control + Strict RLS.
-- Non-destructive migration; preserves all Phase 1 & Phase 2 tables & RPCs.
-- ============================================================================

-- Enable pgvector extension for semantic embeddings
CREATE EXTENSION IF NOT EXISTS vector;

INSERT INTO public.compliance_companies (id, name)
VALUES ('default-company', 'الشركة الافتراضية - Vexa HR')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 1. Knowledge Categories (12 Default Categories — Fully Manageable)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kb_categories (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  TEXT NOT NULL DEFAULT 'default-company'
                REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    slug        TEXT NOT NULL,
    name_en     TEXT NOT NULL,
    name_ar     TEXT NOT NULL,
    is_default  BOOLEAN NOT NULL DEFAULT false,
    created_by  UUID,
    created_at  BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE (company_id, slug)
);

INSERT INTO public.kb_categories (company_id, slug, name_en, name_ar, is_default) VALUES
    ('default-company', 'company-policies',       'Company Policies',       'سياسات الشركة العامة',    true),
    ('default-company', 'attendance-policies',    'Attendance Policies',    'لوائح الحضور والانصراف',  true),
    ('default-company', 'leave-policies',         'Leave Policies',         'سياسات الإجازات',         true),
    ('default-company', 'payroll-policies',       'Payroll Policies',       'سياسات الرواتب',          true),
    ('default-company', 'employee-handbook',      'Employee Handbook',      'دليل الموظف',             true),
    ('default-company', 'recruitment-procedures', 'Recruitment Procedures', 'إجراءات التوظيف',         true),
    ('default-company', 'onboarding-procedures',  'Onboarding Procedures',  'إجراءات التعيين',         true),
    ('default-company', 'performance-management', 'Performance Management', 'إدارة وتقييم الأداء',     true),
    ('default-company', 'disciplinary-policies',  'Disciplinary Policies',  'اللائحة التأديبية',       true),
    ('default-company', 'health-safety',          'Health & Safety',        'الصحة والسلامة المهنية',   true),
    ('default-company', 'training-development',   'Training & Development', 'التدريب والتطوير',        true),
    ('default-company', 'general-hr',             'General HR Documents',   'مستندات HR العامة',       true)
ON CONFLICT (company_id, slug) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Knowledge Documents (Approval Workflow, Versioning & Access Rules)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kb_documents (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         TEXT NOT NULL DEFAULT 'default-company'
                       REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    category_id        UUID REFERENCES public.kb_categories(id) ON DELETE SET NULL,
    title              TEXT NOT NULL,
    description        TEXT DEFAULT '',
    file_name          TEXT NOT NULL DEFAULT '',
    file_type          TEXT NOT NULL DEFAULT 'txt',
    mime_type          TEXT DEFAULT 'text/plain',
    file_size_bytes    BIGINT NOT NULL DEFAULT 0,
    storage_path       TEXT DEFAULT '',
    content_hash       TEXT DEFAULT '',
    current_version    INTEGER NOT NULL DEFAULT 1,
    approval_status    TEXT NOT NULL DEFAULT 'draft'
                       CHECK (approval_status IN ('draft', 'pending_review', 'approved', 'rejected', 'archived')),
    processing_status  TEXT NOT NULL DEFAULT 'uploaded'
                       CHECK (processing_status IN ('uploaded', 'validating', 'extracting', 'chunking', 'embedding', 'indexing', 'completed', 'failed')),
    visibility         TEXT NOT NULL DEFAULT 'public_employees'
                       CHECK (visibility IN ('public_employees', 'hr_only', 'hr_manager_only', 'department_specific', 'restricted')),
    allowed_department TEXT DEFAULT '',
    allowed_roles      JSONB NOT NULL DEFAULT '["admin","hr"]'::jsonb,
    effective_from     TEXT DEFAULT '',
    effective_to       TEXT DEFAULT '',
    is_active          BOOLEAN NOT NULL DEFAULT true,
    review_notes       TEXT DEFAULT '',
    reviewed_by        UUID,
    reviewed_at        BIGINT DEFAULT NULL,
    chunks_count       INTEGER NOT NULL DEFAULT 0,
    usage_count        INTEGER NOT NULL DEFAULT 0,
    error_message      TEXT DEFAULT '',
    uploaded_by        UUID,
    uploaded_by_name   TEXT DEFAULT '',
    created_at         BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    updated_at         BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
);

CREATE INDEX IF NOT EXISTS idx_kb_docs_company_status
    ON public.kb_documents(company_id, approval_status, is_active, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_kb_docs_hash
    ON public.kb_documents(company_id, content_hash);

-- ----------------------------------------------------------------------------
-- 3. Knowledge Document Versions (Immutable Version Audit Trail)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kb_document_versions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      TEXT NOT NULL DEFAULT 'default-company'
                    REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES public.kb_documents(id) ON DELETE CASCADE,
    version_number  INTEGER NOT NULL,
    file_name       TEXT DEFAULT '',
    storage_path    TEXT DEFAULT '',
    content_hash    TEXT DEFAULT '',
    approval_status TEXT NOT NULL DEFAULT 'draft',
    change_notes    TEXT DEFAULT '',
    uploaded_by     UUID,
    approved_by     UUID,
    created_at      BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE (document_id, version_number)
);

-- ----------------------------------------------------------------------------
-- 4. Knowledge Chunks (Vector + Full-Text Hybrid Storage with Idempotency)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kb_chunks (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      TEXT NOT NULL DEFAULT 'default-company'
                    REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    document_id     UUID NOT NULL REFERENCES public.kb_documents(id) ON DELETE CASCADE,
    version_number  INTEGER NOT NULL DEFAULT 1,
    chunk_index     INTEGER NOT NULL DEFAULT 0,
    page_number     INTEGER NOT NULL DEFAULT 1,
    section_title   TEXT DEFAULT '',
    category_name   TEXT DEFAULT '',
    extracted_text  TEXT NOT NULL,
    embedding       vector(768) DEFAULT NULL,
    embedding_model TEXT DEFAULT 'keyword-hybrid-v1',
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    UNIQUE (document_id, version_number, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc_ver
    ON public.kb_chunks(company_id, document_id, version_number);

CREATE INDEX IF NOT EXISTS idx_kb_chunks_fts
    ON public.kb_chunks USING GIN (to_tsvector('simple', extracted_text));

-- Vector index (HNSW cosine) for semantic retrieval when embeddings are populated
CREATE INDEX IF NOT EXISTS idx_kb_chunks_embedding_hnsw
    ON public.kb_chunks USING hnsw (embedding vector_cosine_ops);

-- ----------------------------------------------------------------------------
-- 5. Knowledge Processing Jobs (Async Queue & Safe Retry Log)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kb_processing_jobs (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     TEXT NOT NULL DEFAULT 'default-company'
                   REFERENCES public.compliance_companies(id) ON DELETE CASCADE,
    document_id    UUID NOT NULL REFERENCES public.kb_documents(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL DEFAULT 1,
    status         TEXT NOT NULL DEFAULT 'uploaded'
                   CHECK (status IN ('uploaded', 'validating', 'extracting', 'chunking', 'embedding', 'indexing', 'completed', 'failed')),
    chunks_created INTEGER NOT NULL DEFAULT 0,
    error_message  TEXT DEFAULT '',
    attempt_count  INTEGER NOT NULL DEFAULT 1,
    started_at     BIGINT DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
    completed_at   BIGINT DEFAULT NULL
);

-- ----------------------------------------------------------------------------
-- 6. Private Supabase Storage Bucket (NO Public Access — Signed URLs Only!)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'vexa_kb_private',
    'vexa_kb_private',
    false,
    10485760, -- 10 MB limit
    ARRAY[
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/msword',
        'text/plain',
        'text/markdown',
        'text/csv',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ]
)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760;

DROP POLICY IF EXISTS kb_storage_hr_write ON storage.objects;
CREATE POLICY kb_storage_hr_write ON storage.objects
    FOR ALL TO authenticated
    USING (bucket_id = 'vexa_kb_private' AND public.is_admin_or_hr())
    WITH CHECK (bucket_id = 'vexa_kb_private' AND public.is_admin_or_hr());

DROP POLICY IF EXISTS kb_storage_auth_read ON storage.objects;
CREATE POLICY kb_storage_auth_read ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'vexa_kb_private'
        AND EXISTS (
            SELECT 1 FROM public.kb_documents d
            WHERE d.storage_path = storage.objects.name
              AND (
                  public.is_admin_or_hr()
                  OR (d.approval_status = 'approved' AND d.is_active = true AND d.visibility = 'public_employees')
                  OR (d.approval_status = 'approved' AND d.is_active = true AND d.visibility = 'department_specific' AND LOWER(d.allowed_department) = LOWER(COALESCE(public.current_user_department(), '')))
              )
        )
    );

-- ----------------------------------------------------------------------------
-- 7. Helper: Check Document Visibility Permission (DB-Enforced)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kb_can_user_access_doc(
    p_visibility         TEXT,
    p_allowed_department TEXT,
    p_allowed_roles      JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_role TEXT := public.current_user_role();
    v_dept TEXT := COALESCE(public.current_user_department(), '');
BEGIN
    IF v_role = 'admin' THEN RETURN true; END IF;
    IF p_visibility = 'public_employees' THEN RETURN true; END IF;
    IF p_visibility = 'hr_only' THEN RETURN v_role IN ('hr', 'admin'); END IF;
    IF p_visibility = 'hr_manager_only' THEN RETURN v_role = 'admin'; END IF;
    IF p_visibility = 'department_specific' THEN
        RETURN v_role IN ('hr', 'admin') OR (p_allowed_department <> '' AND LOWER(p_allowed_department) = LOWER(v_dept));
    END IF;
    IF p_visibility = 'restricted' THEN
        RETURN COALESCE(p_allowed_roles, '[]'::jsonb) ? v_role;
    END IF;
    RETURN false;
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC: Permission-Aware Hybrid RAG Search (Semantic + Keyword + Approved Only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kb_hybrid_search(
    p_company_id      TEXT DEFAULT 'default-company',
    p_query           TEXT DEFAULT '',
    p_query_embedding vector(768) DEFAULT NULL,
    p_category_id     UUID DEFAULT NULL,
    p_document_id     UUID DEFAULT NULL,
    p_top_k           INTEGER DEFAULT 5
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_uid   UUID := auth.uid();
    v_q     TEXT := TRIM(COALESCE(p_query, ''));
    v_rows  JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
    IF v_q = '' AND p_query_embedding IS NULL THEN RETURN '[]'::jsonb; END IF;

    SELECT COALESCE(jsonb_agg(item), '[]'::jsonb) INTO v_rows
    FROM (
        SELECT jsonb_build_object(
            'chunk_id', c.id,
            'document_id', d.id,
            'title', d.title,
            'file_name', d.file_name,
            'category', COALESCE(cat.name_ar, c.category_name, 'عام'),
            'version_number', c.version_number,
            'page_number', c.page_number,
            'section_title', c.section_title,
            'approval_status', d.approval_status,
            'effective_from', d.effective_from,
            'effective_to', d.effective_to,
            'visibility', d.visibility,
            'extracted_text', c.extracted_text,
            'score', ROUND((
                COALESCE(
                    CASE WHEN p_query_embedding IS NOT NULL AND c.embedding IS NOT NULL
                         THEN (1 - (c.embedding <=> p_query_embedding)) * 0.65
                         ELSE 0 END, 0
                )
                + CASE WHEN v_q <> '' THEN ts_rank(to_tsvector('simple', c.extracted_text), plainto_tsquery('simple', v_q)) * 0.35 ELSE 0 END
                + CASE WHEN v_q <> '' AND c.extracted_text ILIKE '%' || v_q || '%' THEN 0.40 ELSE 0 END
            )::NUMERIC, 4)
        ) AS item
        FROM public.kb_chunks c
        JOIN public.kb_documents d ON d.id = c.document_id AND c.version_number = d.current_version
        LEFT JOIN public.kb_categories cat ON cat.id = d.category_id
        WHERE d.company_id = p_company_id
          AND d.approval_status = 'approved'
          AND d.is_active = true
          AND public.kb_can_user_access_doc(d.visibility, d.allowed_department, d.allowed_roles)
          AND (p_category_id IS NULL OR d.category_id = p_category_id)
          AND (p_document_id IS NULL OR d.id = p_document_id)
          AND (
              (p_query_embedding IS NOT NULL AND c.embedding IS NOT NULL)
              OR (v_q <> '' AND (
                  to_tsvector('simple', c.extracted_text) @@ plainto_tsquery('simple', v_q)
                  OR c.extracted_text ILIKE '%' || v_q || '%'
                  OR d.title ILIKE '%' || v_q || '%'
              ))
          )
        ORDER BY (
            COALESCE(
                CASE WHEN p_query_embedding IS NOT NULL AND c.embedding IS NOT NULL
                     THEN (1 - (c.embedding <=> p_query_embedding)) * 0.65
                     ELSE 0 END, 0
            )
            + CASE WHEN v_q <> '' THEN ts_rank(to_tsvector('simple', c.extracted_text), plainto_tsquery('simple', v_q)) * 0.35 ELSE 0 END
            + CASE WHEN v_q <> '' AND c.extracted_text ILIKE '%' || v_q || '%' THEN 0.40 ELSE 0 END
        ) DESC
        LIMIT LEAST(10, GREATEST(1, COALESCE(p_top_k, 5)))
    ) ranked;

    -- Increment usage_count on retrieved documents for KB quality analytics
    UPDATE public.kb_documents
    SET usage_count = usage_count + 1
    WHERE id IN (SELECT (elem->>'document_id')::UUID FROM jsonb_array_elements(v_rows) AS elem);

    RETURN v_rows;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. RPC: Approve / Reject / Archive Document (Admin / HR Only + Audit Log)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kb_set_document_approval(
    p_document_id    UUID,
    p_status         TEXT,
    p_notes          TEXT DEFAULT '',
    p_effective_from TEXT DEFAULT '',
    p_effective_to   TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid  UUID := auth.uid();
    v_role TEXT := public.current_user_role();
    v_doc  public.kb_documents%ROWTYPE;
BEGIN
    IF NOT public.is_admin_or_hr() THEN
        RAISE EXCEPTION 'Forbidden: only Admin or HR can approve/archive Knowledge Base documents';
    END IF;
    IF p_status NOT IN ('draft', 'pending_review', 'approved', 'rejected', 'archived') THEN
        RAISE EXCEPTION 'Invalid approval status: %', p_status;
    END IF;

    SELECT * INTO v_doc FROM public.kb_documents WHERE id = p_document_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;

    IF p_status = 'approved' AND v_doc.processing_status <> 'completed' THEN
        RAISE EXCEPTION 'Cannot approve a document whose text extraction/indexing is not completed';
    END IF;

    UPDATE public.kb_documents
    SET approval_status = p_status,
        review_notes = COALESCE(p_notes, ''),
        effective_from = COALESCE(NULLIF(p_effective_from, ''), effective_from),
        effective_to = COALESCE(NULLIF(p_effective_to, ''), effective_to),
        reviewed_by = v_uid,
        reviewed_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
        is_active = CASE WHEN p_status = 'archived' THEN false ELSE is_active END,
        updated_at = (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
    WHERE id = p_document_id;

    UPDATE public.kb_document_versions
    SET approval_status = p_status, approved_by = CASE WHEN p_status = 'approved' THEN v_uid ELSE approved_by END
    WHERE document_id = p_document_id AND version_number = v_doc.current_version;

    INSERT INTO public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    VALUES (v_uid, v_role, 'KB_DOC_' || UPPER(p_status), 'kb_documents', p_document_id::TEXT, jsonb_build_object('version', v_doc.current_version, 'notes', p_notes));

    RETURN jsonb_build_object('ok', true, 'document_id', p_document_id, 'status', p_status);
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. Row-Level Security (RLS) & Grants
-- ----------------------------------------------------------------------------
ALTER TABLE public.kb_categories        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kb_documents         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kb_document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kb_chunks            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kb_processing_jobs   ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kb_cat_read ON public.kb_categories;
CREATE POLICY kb_cat_read ON public.kb_categories FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS kb_cat_write ON public.kb_categories;
CREATE POLICY kb_cat_write ON public.kb_categories FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS kb_doc_read ON public.kb_documents;
CREATE POLICY kb_doc_read ON public.kb_documents FOR SELECT TO authenticated
    USING (
        public.is_admin_or_hr()
        OR (approval_status = 'approved' AND is_active = true AND public.kb_can_user_access_doc(visibility, allowed_department, allowed_roles))
    );
DROP POLICY IF EXISTS kb_doc_write ON public.kb_documents;
CREATE POLICY kb_doc_write ON public.kb_documents FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS kb_ver_read ON public.kb_document_versions;
CREATE POLICY kb_ver_read ON public.kb_document_versions FOR SELECT TO authenticated USING (public.is_admin_or_hr());
DROP POLICY IF EXISTS kb_ver_write ON public.kb_document_versions;
CREATE POLICY kb_ver_write ON public.kb_document_versions FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS kb_chunks_read ON public.kb_chunks;
CREATE POLICY kb_chunks_read ON public.kb_chunks FOR SELECT TO authenticated
    USING (
        public.is_admin_or_hr()
        OR EXISTS (
            SELECT 1 FROM public.kb_documents d
            WHERE d.id = kb_chunks.document_id
              AND d.approval_status = 'approved'
              AND d.is_active = true
              AND d.current_version = kb_chunks.version_number
              AND public.kb_can_user_access_doc(d.visibility, d.allowed_department, d.allowed_roles)
        )
    );
DROP POLICY IF EXISTS kb_chunks_write ON public.kb_chunks;
CREATE POLICY kb_chunks_write ON public.kb_chunks FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

DROP POLICY IF EXISTS kb_jobs_all ON public.kb_processing_jobs;
CREATE POLICY kb_jobs_all ON public.kb_processing_jobs FOR ALL TO authenticated USING (public.is_admin_or_hr()) WITH CHECK (public.is_admin_or_hr());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.kb_categories        TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kb_documents         TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kb_document_versions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kb_chunks            TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kb_processing_jobs   TO authenticated;

GRANT EXECUTE ON FUNCTION public.kb_can_user_access_doc(TEXT, TEXT, JSONB)                  TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_hybrid_search(TEXT, TEXT, vector, UUID, UUID, INTEGER)  TO authenticated;
GRANT EXECUTE ON FUNCTION public.kb_set_document_approval(UUID, TEXT, TEXT, TEXT, TEXT)     TO authenticated;
