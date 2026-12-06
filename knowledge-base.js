// ============================================================================
// Vexa AI Knowledge Base — Document Upload, Text Extraction, Chunking,
// Private Storage, Approval Workflow, Versioning & Quality Management
// ============================================================================
import { supabase, requireAuth, validateSafeUrl, isActiveEmployeeProfile, signOutAndRedirect } from "./supabase-init.js";
import {
    validateKnowledgeFile,
    assessExtractedTextQuality,
    chunkDocumentText
} from "./vexa-kb-engine.js";

if (typeof pdfjsLib !== "undefined") {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

const state = {
    user: null,
    role: "employee",
    companyId: "default-company",
    categories: [],
    documents: [],
    jobs: []
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

async function sha256Hex(buffer) {
    const hashBuf = await crypto.subtle.digest("SHA-256", buffer);
    return [...new Uint8Array(hashBuf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function init() {
    const auth = await requireAuth();
    if (!auth) return;
    state.user = auth.user;

    const { data: me } = await supabase.from("employees").select("id, role, status").eq("id", state.user.id).maybeSingle();
    if (!isActiveEmployeeProfile(me)) {
        await Swal.fire("حساب غير نشط", "حسابك غير مفعل أو غير مسجل كموظف نشط.", "error");
        await signOutAndRedirect("login.html");
        return;
    }
    state.role = me.role || "employee";
    if (!["admin", "hr"].includes(state.role)) {
        await Swal.fire("غير مصرح", "إدارة قاعدة المعرفة متاحة لـ Admin وHR فقط.", "warning");
        window.location.href = "vexa-ai.html";
        return;
    }

    bindEvents();
    await loadCompanies();
    await loadAll();
}

async function loadCompanies() {
    const { data } = await supabase.from("compliance_companies").select("id, name").order("name");
    const list = data?.length ? data : [{ id: "default-company", name: "الشركة الافتراضية" }];
    $("companySelect").innerHTML = list.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
    state.companyId = list[0].id;
}

async function loadAll() {
    const cid = state.companyId;
    const [catRes, docRes, jobRes] = await Promise.all([
        supabase.from("kb_categories").select("*").eq("company_id", cid).order("is_default", { ascending: false }),
        supabase.from("kb_documents").select("*").eq("company_id", cid).order("updated_at", { ascending: false }),
        supabase.from("kb_processing_jobs").select("*").eq("company_id", cid).order("started_at", { ascending: false }).limit(40)
    ]);
    state.categories = catRes.data || [];
    state.documents = docRes.data || [];
    state.jobs = jobRes.data || [];

    renderKpis();
    renderCategorySelects();
    renderDocuments();
    renderCategoriesTable();
    renderQualityAndJobs();
}

function renderKpis() {
    const docs = state.documents;
    const total = docs.length;
    const active = docs.filter(d => d.approval_status === "approved" && d.is_active).length;
    const processing = docs.filter(d => !["completed", "failed"].includes(d.processing_status)).length;
    const failed = docs.filter(d => d.processing_status === "failed").length;
    const awaiting = docs.filter(d => d.approval_status === "pending_review" || d.approval_status === "draft").length;
    const totalBytes = docs.reduce((s, d) => s + (Number(d.file_size_bytes) || 0), 0);
    const storageMb = (totalBytes / (1024 * 1024)).toFixed(2);
    const lastUpd = docs[0]?.updated_at ? new Date(Number(docs[0].updated_at)).toLocaleDateString("ar-EG") : "—";

    const items = [
        { lbl: "إجمالي المستندات", val: total },
        { lbl: "المعتمدة والنشطة (Active)", val: active },
        { lbl: "قيد المعالجة", val: processing },
        { lbl: "فشل المعالجة", val: failed },
        { lbl: "التصنيفات", val: state.categories.length },
        { lbl: "بانتظار المراجعة", val: awaiting },
        { lbl: "التخزين المستخدم", val: `${storageMb} MB` },
        { lbl: "آخر تحديث", val: lastUpd }
    ];
    $("kbKpiGrid").innerHTML = items.map(k => `<div class="kpi-card"><div class="kpi-label">${k.lbl}</div><div class="kpi-val">${k.val}</div></div>`).join("");
}

function renderCategorySelects() {
    const opts = state.categories.map(c => `<option value="${c.id}">${esc(c.name_ar)} (${esc(c.name_en)})</option>`).join("");
    $("upCategory").innerHTML = opts || `<option value="">عام</option>`;
    $("docCatFilter").innerHTML = `<option value="all">كل التصنيفات</option>` + opts;
}

function renderDocuments() {
    const q = ($("docSearch").value || "").trim().toLowerCase();
    const catF = $("docCatFilter").value;
    const stF = $("docStatusFilter").value;
    const catMap = Object.fromEntries(state.categories.map(c => [c.id, c.name_ar]));

    const filtered = state.documents.filter(d => {
        if (catF && catF !== "all" && d.category_id !== catF) return false;
        if (stF !== "all" && d.approval_status !== stF) return false;
        if (q && !`${d.title} ${d.description} ${d.file_name}`.toLowerCase().includes(q)) return false;
        return true;
    });

    $("docsTbody").innerHTML = filtered.length ? filtered.map(d => `
        <tr>
            <td><strong>${esc(d.title)}</strong> <span class="badge badge-info">v${d.current_version}</span><div style="font-size:11px; color:var(--text-muted);">${esc(d.file_name || "نص مباشر")}</div></td>
            <td>${esc(catMap[d.category_id] || "عام")}</td>
            <td><span class="badge badge-info">${esc(d.visibility)}${d.allowed_department ? ` (${esc(d.allowed_department)})` : ""}</span></td>
            <td><span class="badge badge-${d.approval_status}">${esc(d.approval_status)}</span></td>
            <td><span class="badge badge-${d.processing_status}">${esc(d.processing_status)}</span> (${d.chunks_count})</td>
            <td>${d.usage_count || 0}</td>
            <td style="display:flex; gap:5px; flex-wrap:wrap;">
                ${d.approval_status !== "approved" && d.processing_status === "completed" ? `<button type="button" class="btn btn-success btn-sm" data-kb-action="approve" data-id="${esc(d.id)}" data-status="approved">اعتماد</button>` : ""}
                ${d.approval_status === "approved" ? `<button type="button" class="btn btn-outline btn-sm" data-kb-action="approve" data-id="${esc(d.id)}" data-status="archived">أرشفة</button>` : ""}
                ${d.storage_path ? `<button type="button" class="btn btn-outline btn-sm" data-kb-action="download" data-path="${esc(d.storage_path)}"><i class="fa-solid fa-download"></i></button>` : ""}
                <button type="button" class="btn btn-danger btn-sm" data-kb-action="delete-doc" data-id="${esc(d.id)}" data-path="${esc(d.storage_path || "")}"><i class="fa-solid fa-trash"></i></button>
            </td>
        </tr>
    `).join("") : `<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">لا توجد مستندات مطابقة.</td></tr>`;
}

function renderCategoriesTable() {
    $("catsTbody").innerHTML = state.categories.map(c => {
        const usedCount = state.documents.filter(d => d.category_id === c.id).length;
        return `<tr>
            <td><strong>${esc(c.name_ar)}</strong></td>
            <td>${esc(c.name_en)}</td>
            <td>${usedCount}</td>
            <td>${usedCount === 0 && !c.is_default ? `<button type="button" class="btn btn-danger btn-sm" data-kb-action="delete-cat" data-id="${esc(c.id)}">حذف</button>` : `<span style="font-size:11px; color:var(--text-muted);">${c.is_default ? "افتراضي" : "مستخدم"}</span>`}</td>
        </tr>`;
    }).join("");
}

function renderQualityAndJobs() {
    const today = new Date().toISOString().slice(0, 10);
    const expired = state.documents.filter(d => d.effective_to && d.effective_to < today);
    const unused = state.documents.filter(d => d.approval_status === "approved" && (d.usage_count || 0) === 0);
    const hashes = {};
    state.documents.forEach(d => { if (d.content_hash) hashes[d.content_hash] = (hashes[d.content_hash] || 0) + 1; });
    const dupCount = Object.values(hashes).filter(c => c > 1).length;

    $("qualityAlertsBox").innerHTML = `
        <div style="display:flex; gap:14px; flex-wrap:wrap;">
            <span class="badge ${dupCount ? "badge-failed" : "badge-approved"}">مستندات مكررة (Hash): ${dupCount}</span>
            <span class="badge ${expired.length ? "badge-pending_review" : "badge-approved"}">مستندات منتهية الصلاحية: ${expired.length}</span>
            <span class="badge badge-info">مستندات معتمدة لم تُستخدم بعد: ${unused.length}</span>
        </div>`;

    $("jobsTbody").innerHTML = state.jobs.length ? state.jobs.map(j => `
        <tr>
            <td>${esc(String(j.document_id).slice(0, 8))}...</td>
            <td>v${j.version_number}</td>
            <td><span class="badge badge-${j.status}">${esc(j.status)}</span></td>
            <td>${j.chunks_created}</td>
            <td style="color:var(--danger); font-size:12px;">${esc(j.error_message || "—")}</td>
            <td>${new Date(Number(j.started_at)).toLocaleString("ar-EG")}</td>
        </tr>
    `).join("") : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">لا توجد مهام معالجة مسجلة.</td></tr>`;
}

// ----------------------------------------------------------------------------
// Multi-Format Client-Side Text Extraction (PDF, DOCX, XLSX, CSV, TXT, MD)
// ----------------------------------------------------------------------------
async function extractTextFromFile(file, ext) {
    if (["txt", "md", "csv"].includes(ext)) {
        return await file.text();
    }
    if (ext === "xlsx" && typeof XLSX !== "undefined") {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: "array" });
        return wb.SheetNames.map(name => `### ${name}\n` + XLSX.utils.sheet_to_csv(wb.Sheets[name])).join("\n\n");
    }
    if (ext === "docx" && typeof mammoth !== "undefined") {
        const buf = await file.arrayBuffer();
        const res = await mammoth.extractRawText({ arrayBuffer: buf });
        return res.value || "";
    }
    if (ext === "pdf" && typeof pdfjsLib !== "undefined") {
        const buf = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
        const pages = [];
        for (let p = 1; p <= pdf.numPages; p++) {
            const page = await pdf.getPage(p);
            const tc = await page.getTextContent();
            const text = tc.items.map(it => it.str).join(" ").trim();
            pages.push(`--- PAGE ${p} ---\n${text}`);
        }
        return pages.join("\n\n");
    }
    return await file.text();
}

async function handleUploadAndProcess() {
    const title = $("upTitle").value.trim();
    const file = $("upFile").files?.[0] || null;
    const manualText = $("upManualText").value.trim();

    if (!title) return Swal.fire("تنبيه", "يرجى إدخال اسم المستند.", "warning");
    if (!file && !manualText) return Swal.fire("تنبيه", "يرجى اختيار ملف أو لصق نص المستند.", "warning");

    let ext = "txt";
    let extractedRaw = manualText;
    let fileSize = new Blob([manualText]).size;
    let contentHash = "";
    let storagePath = "";

    if (file) {
        const buf = await file.arrayBuffer();
        const headerBytes = new Uint8Array(buf.slice(0, 8));
        const val = validateKnowledgeFile({ fileName: file.name, sizeBytes: file.size, headerBytes });
        if (!val.valid) return Swal.fire({ title: "ملف مرفوض", html: val.errors.map(esc).join("<br>"), icon: "error" });
        ext = val.ext;
        fileSize = file.size;
        contentHash = await sha256Hex(buf);

        // Duplicate warning
        const dup = state.documents.find(d => d.content_hash === contentHash);
        if (dup) {
            const ok = await Swal.fire({ title: "مستند مكرر", text: `يوجد مستند مطابق بالفعل ("${dup.title}"). هل تريد المتابعة؟`, icon: "warning", showCancelButton: true });
            if (!ok.isConfirmed) return;
        }

        // Upload original file to PRIVATE Supabase Storage bucket (Signed URLs only)
        storagePath = `${state.companyId}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { error: upErr } = await supabase.storage.from("vexa_kb_private").upload(storagePath, file, { upsert: false });
        if (upErr) console.warn("Private storage upload skipped/warning:", upErr.message);

        extractedRaw = await extractTextFromFile(file, ext);
    } else {
        contentHash = await sha256Hex(new TextEncoder().encode(manualText));
    }

    const catId = $("upCategory").value || null;
    const catName = state.categories.find(c => c.id === catId)?.name_ar || "عام";

    // Create Document in Pending Review state (NEVER auto-approved!)
    const { data: docRow, error: docErr } = await supabase.from("kb_documents").insert({
        company_id: state.companyId,
        category_id: catId,
        title,
        description: $("upDesc").value.trim(),
        file_name: file ? file.name : `${title}.txt`,
        file_type: ext,
        mime_type: file?.type || "text/plain",
        file_size_bytes: fileSize,
        storage_path: storagePath,
        content_hash: contentHash,
        current_version: 1,
        approval_status: "pending_review",
        processing_status: "extracting",
        visibility: $("upVisibility").value,
        allowed_department: $("upDept").value.trim(),
        effective_from: $("upEffFrom").value || "",
        effective_to: $("upEffTo").value || "",
        uploaded_by: state.user.id,
        uploaded_by_name: state.user.email || ""
    }).select("*").single();

    if (docErr) return Swal.fire("خطأ", docErr.message, "error");

    // Version record
    await supabase.from("kb_document_versions").insert({
        company_id: state.companyId, document_id: docRow.id, version_number: 1,
        file_name: docRow.file_name, storage_path: storagePath, content_hash: contentHash,
        approval_status: "pending_review", uploaded_by: state.user.id
    });

    // Assess text quality (rejects scanned PDFs without OCR!)
    const quality = assessExtractedTextQuality(extractedRaw, ext);
    if (!quality.ok) {
        await supabase.from("kb_documents").update({ processing_status: "failed", error_message: quality.reason }).eq("id", docRow.id);
        await supabase.from("kb_processing_jobs").insert({
            company_id: state.companyId, document_id: docRow.id, version_number: 1,
            status: "failed", chunks_created: 0, error_message: quality.reason, completed_at: Date.now()
        });
        await loadAll();
        return Swal.fire("تعذر استخراج النص", quality.reason, "warning");
    }

    // Structure-aware chunking
    const chunks = chunkDocumentText(quality.cleaned, { categoryName: catName });

    // Optional server-side Embeddings via vexa-kb-embed Edge Function (graceful fallback to keyword-hybrid)
    let embeddings = null;
    let embModel = "keyword-hybrid-v1";
    try {
        const { data: embRes } = await supabase.functions.invoke("vexa-kb-embed", {
            body: { texts: chunks.map(c => c.extracted_text), provider: "gemini", mode: "index" }
        });
        if (embRes?.ok && Array.isArray(embRes.embeddings) && embRes.embeddings.length === chunks.length) {
            embeddings = embRes.embeddings;
            embModel = embRes.model || "text-embedding-004";
        }
    } catch {
        // Fallback cleanly to PostgreSQL Hybrid FTS
    }

    // Upsert chunks idempotently
    const chunkRows = chunks.map((c, idx) => ({
        company_id: state.companyId,
        document_id: docRow.id,
        version_number: 1,
        chunk_index: c.chunk_index,
        page_number: c.page_number,
        section_title: c.section_title,
        category_name: c.category_name,
        extracted_text: c.extracted_text,
        embedding: embeddings?.[idx]?.length === 768 ? `[${embeddings[idx].join(",")}]` : null,
        embedding_model: embModel
    }));

    if (chunkRows.length) {
        await supabase.from("kb_chunks").upsert(chunkRows, { onConflict: "document_id,version_number,chunk_index" });
    }

    await supabase.from("kb_documents").update({
        processing_status: "completed",
        chunks_count: chunkRows.length,
        updated_at: Date.now()
    }).eq("id", docRow.id);

    await supabase.from("kb_processing_jobs").insert({
        company_id: state.companyId, document_id: docRow.id, version_number: 1,
        status: "completed", chunks_created: chunkRows.length, completed_at: Date.now()
    });

    $("upTitle").value = "";
    $("upDesc").value = "";
    $("upManualText").value = "";
    $("upFile").value = "";
    Swal.fire("تمت الفهرسة بنجاح", `تم تقسيم المستند إلى ${chunkRows.length} مقطع (${embModel}). الحالة الحالية: بانتظار الاعتماد (Pending Review).`, "success");
    await loadAll();
}

function bindEvents() {
    document.querySelectorAll(".tab-btn").forEach(btn => btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`));
    }));
    $("companySelect").addEventListener("change", async (e) => { state.companyId = e.target.value; await loadAll(); });
    $("docSearch").addEventListener("input", renderDocuments);
    $("docCatFilter").addEventListener("change", renderDocuments);
    $("docStatusFilter").addEventListener("change", renderDocuments);
    $("upVisibility").addEventListener("change", (e) => {
        $("upDeptWrap").style.display = e.target.value === "department_specific" ? "flex" : "none";
    });
    $("uploadProcessBtn").addEventListener("click", handleUploadAndProcess);

    $("addCatBtn").addEventListener("click", async () => {
        const ar = $("newCatAr").value.trim();
        const en = $("newCatEn").value.trim() || ar;
        if (!ar) return;
        const slug = en.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Date.now().toString().slice(-4);
        const { error } = await supabase.from("kb_categories").insert({
            company_id: state.companyId, slug, name_ar: ar, name_en: en, created_by: state.user.id
        });
        if (error) return Swal.fire("خطأ", error.message, "error");
        $("newCatAr").value = "";
        $("newCatEn").value = "";
        await loadAll();
    });

    $("logoutBtn").addEventListener("click", async (e) => {
        e.preventDefault();
        await supabase.auth.signOut();
        window.location.href = "login.html";
    });

    document.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-kb-action]");
        if (!btn) return;
        const action = btn.dataset.kbAction;
        if (action === "approve") window.kbApprove(btn.dataset.id, btn.dataset.status);
        else if (action === "download") window.kbDownload(btn.dataset.path);
        else if (action === "delete-doc") window.kbDeleteDoc(btn.dataset.id, btn.dataset.path);
        else if (action === "delete-cat") window.kbDeleteCat(btn.dataset.id);
    });
}

window.kbApprove = async (docId, status) => {
    const { error } = await supabase.rpc("kb_set_document_approval", { p_document_id: docId, p_status: status });
    if (error) return Swal.fire("خطأ", error.message, "error");
    Swal.fire("تم التحديث", `تم تغيير حالة المستند إلى (${status}).`, "success");
    await loadAll();
};

window.kbDownload = async (path) => {
    const { data, error } = await supabase.storage.from("vexa_kb_private").createSignedUrl(path, 120);
    if (error || !data?.signedUrl) return Swal.fire("خطأ", error?.message || "تعذر إنشاء رابط تحميل مؤقت.", "error");
    const safeSigned = validateSafeUrl(data.signedUrl);
    if (!safeSigned) return Swal.fire("رابط غير آمن", "تم حظر فتح الرابط لأسباب أمنية.", "error");
    window.open(safeSigned, "_blank", "noopener,noreferrer");
};

window.kbDeleteDoc = async (docId, path) => {
    const ok = await Swal.fire({ title: "حذف المستند؟", icon: "warning", showCancelButton: true, confirmButtonText: "حذف", cancelButtonText: "إلغاء" });
    if (!ok.isConfirmed) return;
    if (path) await supabase.storage.from("vexa_kb_private").remove([path]);
    await supabase.from("kb_documents").delete().eq("id", docId);
    await loadAll();
};

window.kbDeleteCat = async (catId) => {
    await supabase.from("kb_categories").delete().eq("id", catId);
    await loadAll();
};

init();
