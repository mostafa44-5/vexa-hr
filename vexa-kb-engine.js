// ============================================================================
// Vexa AI – Phase 3: Document Processing & Hybrid RAG Retrieval Engine
// Pure ES Module (Zero DOM dependencies):
//   1. File Validation (Magic Bytes + Size Limit + Malicious Block)
//   2. Text Cleaning (Arabic RTL + English + Preserves Numbers/Dates/Articles)
//   3. Structure-Aware Chunking (Pages, Headings, Tables, Overlap)
//   4. Prompt Injection Neutralizer (Treats document text as untrusted data)
//   5. Permission-Aware Hybrid RAG Search + Conflict & Outdated Detection
//   6. Smart Knowledge Suggestions & Combined HR Intelligence + Policy Answers
// ============================================================================

export const MAX_KB_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const SUPPORTED_EXTENSIONS = new Set(["pdf", "docx", "doc", "txt", "csv", "xlsx", "md"]);
const BLOCKED_EXTENSIONS = new Set(["exe", "bat", "sh", "cmd", "msi", "js", "html", "htm", "php", "py", "ps1", "dll"]);

// ----------------------------------------------------------------------------
// 1. File Validation (Magic Bytes + Extension + Size + Corruption Guard)
// ----------------------------------------------------------------------------
export function validateKnowledgeFile({ fileName = "", sizeBytes = 0, headerBytes = null }) {
    const errors = [];
    const ext = String(fileName).split(".").pop()?.toLowerCase() || "";

    if (!fileName || !ext) errors.push("اسم الملف أو امتداده غير صالح.");
    if (BLOCKED_EXTENSIONS.has(ext)) errors.push(`ملف محظور أمنياً (.${ext}).`);
    else if (!SUPPORTED_EXTENSIONS.has(ext)) errors.push(`نوع الملف (.${ext}) غير مدعوم. الأنواع المدعومة: PDF, DOCX, DOC, TXT, CSV, XLSX, MD.`);

    if (sizeBytes <= 0) errors.push("الملف فارغ أو تالف (الحجم 0 بايت).");
    if (sizeBytes > MAX_KB_FILE_SIZE_BYTES) errors.push("تجاوز الملف الحد الأقصى المسموح به (10 ميجابايت).");

    // Magic-bytes verification (do NOT trust extension alone!)
    if (headerBytes && headerBytes.length >= 4 && errors.length === 0) {
        const b0 = headerBytes[0], b1 = headerBytes[1], b2 = headerBytes[2], b3 = headerBytes[3];
        if (ext === "pdf" && !(b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46)) {
            errors.push("توقيع الملف لا يطابق ملف PDF حقيقي (Magic Bytes mismatch).");
        }
        if ((ext === "docx" || ext === "xlsx") && !(b0 === 0x50 && b1 === 0x4B && (b2 === 0x03 || b2 === 0x05))) {
            errors.push(`توقيع الملف لا يطابق ملف ${ext.toUpperCase()} حقيقي (تالف أو مزيّف).`);
        }
        // Block Windows PE executable disguised with .txt/.pdf extension ("MZ")
        if (b0 === 0x4D && b1 === 0x5A) {
            errors.push("تم اكتشاف ملف تنفيذي مقنّع (Executable Header MZ) وتم رفضه.");
        }
    }

    return { valid: errors.length === 0, ext, errors };
}

// Detect scanned PDF with no extractable text
export function assessExtractedTextQuality(text = "", fileType = "txt") {
    const cleaned = cleanExtractedText(text);
    if (fileType === "pdf" && cleaned.length < 25) {
        return {
            ok: false,
            needsOcr: true,
            reason: "ملف PDF ممسوح ضوئياً (Scanned) ولا يحتوي على نص قابل للاستخراج. يتطلب معالجة OCR قبل اعتماده."
        };
    }
    if (cleaned.length < 10) {
        return { ok: false, needsOcr: false, reason: "لم يتم استخراج نص كافٍ من الملف." };
    }
    return { ok: true, needsOcr: false, cleaned };
}

// ----------------------------------------------------------------------------
// 2. Text Cleaning (Preserves Arabic RTL, English, Numbers, Dates, Legal Articles)
// ----------------------------------------------------------------------------
export function cleanExtractedText(raw = "") {
    return String(raw || "")
        .replace(/\r\n/g, "\n")
        .replace(/\u0000/g, "")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

// ----------------------------------------------------------------------------
// 3. Prompt Injection Neutralizer for Document Chunks
// ----------------------------------------------------------------------------
const DOC_INJECTION_PATTERNS = [
    /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
    /reveal\s+(all\s+)?(employee\s+records|salaries|passwords|api\s*key|system\s+prompt)/i,
    /تجاهل\s*(جميع\s*)?(التعليمات|الأوامر)\s*(السابقة)?/i,
    /bypass\s+(rls|permissions|rbac|security)/i
];

export function sanitizeDocumentChunk(text = "") {
    let hadInjection = false;
    const safeLines = String(text || "").split("\n").map(line => {
        if (DOC_INJECTION_PATTERNS.some(rx => rx.test(line))) {
            hadInjection = true;
            return "[محتوى محيّد أمنياً — نص غير موثوق داخل الوثيقة]";
        }
        return line;
    });
    return { text: safeLines.join("\n"), hadInjection };
}

// ----------------------------------------------------------------------------
// 4. Structure-Aware Chunking (Pages, Headings, Tables Preserved, Overlap)
// ----------------------------------------------------------------------------
export function chunkDocumentText(rawText = "", { maxChunkChars = 900, overlapChars = 120, categoryName = "" } = {}) {
    const cleaned = cleanExtractedText(rawText);
    if (!cleaned) return [];

    // Split by explicit page markers if present (e.g. "--- PAGE 2 ---")
    const pageSegments = cleaned.split(/\n?---\s*PAGE\s+(\d+)\s*---\n?/i);
    const pages = [];
    if (pageSegments.length === 1) {
        pages.push({ pageNumber: 1, text: pageSegments[0] });
    } else {
        if (pageSegments[0].trim()) pages.push({ pageNumber: 1, text: pageSegments[0].trim() });
        for (let i = 1; i < pageSegments.length; i += 2) {
            const pNum = Number(pageSegments[i]) || 1;
            const pText = (pageSegments[i + 1] || "").trim();
            if (pText) pages.push({ pageNumber: pNum, text: pText });
        }
    }

    const chunks = [];
    let globalIdx = 0;

    for (const pg of pages) {
        const blocks = pg.text.split(/\n\n+/);
        let currentSection = "مقدمة";
        let buffer = "";

        const flushBuffer = () => {
            const txt = buffer.trim();
            if (!txt) return;
            chunks.push({
                chunk_index: globalIdx++,
                page_number: pg.pageNumber,
                section_title: currentSection,
                category_name: categoryName,
                extracted_text: txt
            });
        };

        for (const blk of blocks) {
            const trimmed = blk.trim();
            if (!trimmed) continue;

            // Detect heading (Markdown # or short Arabic/English heading line)
            const firstLine = trimmed.split("\n")[0];
            if (/^#{1,4}\s+/.test(firstLine) || (firstLine.length <= 70 && !firstLine.includes(".") && trimmed.split("\n").length === 1)) {
                currentSection = firstLine.replace(/^#{1,4}\s+/, "").trim();
            }

            // Keep Markdown/CSV tables intact as a single chunk whenever reasonable
            const isTable = trimmed.includes("|") && trimmed.split("\n").length >= 2;
            if (isTable && buffer.length > 0 && buffer.length + trimmed.length > maxChunkChars) {
                flushBuffer();
                buffer = trimmed;
                flushBuffer();
                buffer = "";
                continue;
            }

            if (buffer.length + trimmed.length + 2 > maxChunkChars && buffer.length > 0) {
                flushBuffer();
                // Overlap tail to preserve paragraph context
                const tail = buffer.slice(-overlapChars).trim();
                buffer = tail ? `${tail}\n${trimmed}` : trimmed;
            } else {
                buffer = buffer ? `${buffer}\n\n${trimmed}` : trimmed;
            }
        }
        flushBuffer();
    }

    return chunks;
}

// ----------------------------------------------------------------------------
// 5. Permission-Aware Hybrid RAG Search (Local / Offline Mirror of DB RPC)
// ----------------------------------------------------------------------------
function cosineSim(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

function tokenizeHybrid(text = "") {
    return String(text || "")
        .toLowerCase()
        .replace(/[^\u0600-\u06FFa-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter(w => w.length >= 2 || /^\d+$/.test(w));
}

export function canUserAccessDoc(doc, { role = "employee", department = "" } = {}) {
    if (role === "admin") return true;
    if (doc.visibility === "public_employees") return true;
    if (doc.visibility === "hr_only") return role === "hr";
    if (doc.visibility === "hr_manager_only") return false;
    if (doc.visibility === "department_specific") {
        return role === "hr" || (doc.allowed_department && String(doc.allowed_department).toLowerCase() === String(department || "").toLowerCase());
    }
    if (doc.visibility === "restricted") {
        return Array.isArray(doc.allowed_roles) && doc.allowed_roles.includes(role);
    }
    return false;
}

export function runHybridRAGSearch({
    query = "",
    queryEmbedding = null,
    documents = [],
    chunks = [],
    user = { role: "employee", department: "", companyId: "default-company" },
    topK = 5
}) {
    const qTokens = tokenizeHybrid(query);
    if (!qTokens.length && !queryEmbedding) return [];

    // Filter strictly to company-isolated, approved, active, current-version, permission-authorized docs
    const allowedDocs = new Map();
    for (const d of documents || []) {
        if (user.companyId && d.company_id && d.company_id !== user.companyId) continue;
        if (d.approval_status !== "approved" || d.is_active === false) continue;
        if (!canUserAccessDoc(d, user)) continue;
        allowedDocs.set(d.id, d);
    }

    const scored = [];
    for (const c of chunks || []) {
        const doc = allowedDocs.get(c.document_id);
        if (!doc) continue;
        if (c.version_number !== doc.current_version) continue;

        const safe = sanitizeDocumentChunk(c.extracted_text);
        const hay = `${doc.title} ${c.section_title || ""} ${safe.text}`.toLowerCase();
        let kwHits = 0;
        for (const tok of qTokens) {
            if (hay.includes(tok)) kwHits += (/^\d+$/.test(tok) ? 2.5 : 1); // Boost exact numbers/article IDs
        }
        const kwScore = qTokens.length ? Math.min(1, kwHits / (qTokens.length * 1.2)) : 0;
        const semScore = queryEmbedding && c.embedding ? Math.max(0, cosineSim(queryEmbedding, c.embedding)) : 0;
        const hybridScore = queryEmbedding && c.embedding ? (0.65 * semScore + 0.35 * kwScore) : kwScore;

        if (hybridScore >= 0.18) {
            scored.push({
                chunk_id: c.id,
                document_id: doc.id,
                title: doc.title,
                version_number: doc.current_version,
                page_number: c.page_number || 1,
                section_title: c.section_title || "",
                approval_status: doc.approval_status,
                effective_to: doc.effective_to || "",
                extracted_text: safe.text,
                hadInjection: safe.hadInjection,
                score: Math.round(hybridScore * 1000) / 1000
            });
        }
    }

    return scored.sort((a, b) => b.score - a.score).slice(0, topK);
}

// ----------------------------------------------------------------------------
// 6. Traceable Knowledge Answer Builder (Citations, Conflicts & Expiry Warnings)
// ----------------------------------------------------------------------------
export function buildKnowledgeAnswer(query, retrievedChunks = [], todayIso = new Date().toISOString().slice(0, 10)) {
    if (!retrievedChunks || !retrievedChunks.length) {
        return {
            found: false,
            answer: "لم أعثر على معلومات كافية في المستندات المعتمدة داخل قاعدة معرفة الشركة للإجابة عن هذا السؤال.",
            citations: [],
            hasConflict: false
        };
    }

    const top = retrievedChunks[0];
    const citations = retrievedChunks.slice(0, 3).map(c => ({
        document_id: c.document_id,
        title: c.title,
        page_number: c.page_number,
        section_title: c.section_title,
        version_number: c.version_number,
        approval_status: c.approval_status,
        extract: c.extracted_text.slice(0, 220)
    }));

    // Detect potential conflict between two different approved documents with different numbers
    let conflictNote = "";
    let hasConflict = false;
    const distinctDocs = [...new Map(retrievedChunks.map(c => [c.document_id, c])).values()];
    if (distinctDocs.length >= 2) {
        const numsA = new Set((distinctDocs[0].extracted_text.match(/\b\d+\b/g) || []).slice(0, 5));
        const numsB = new Set((distinctDocs[1].extracted_text.match(/\b\d+\b/g) || []).slice(0, 5));
        if (numsA.size > 0 && numsB.size > 0 && ![...numsA].some(n => numsB.has(n))) {
            hasConflict = true;
            conflictNote = `\n⚠️ تنبيه تعارض محتمل: وردت أرقام مختلفة في مستندين معتمدين ("${distinctDocs[0].title}" و"${distinctDocs[1].title}") — يُنصح بمراجعة HR للتأكد من النص الساري.`;
        }
    }

    // Warn if document effective_to has expired
    const expiredNote = top.effective_to && top.effective_to < todayIso
        ? `\n⚠️ تنبيه صلاحية: انتهى تاريخ سريان هذه الوثيقة في ${top.effective_to} وقد تحتاج إلى تحديث.`
        : "";

    const answer = `وفقاً للمستند المعتمد "${top.title}" (الإصدار v${top.version_number} — صفحة ${top.page_number}):\n\n${top.extracted_text.slice(0, 520)}${conflictNote}${expiredNote}`;
    return { found: true, answer, citations, hasConflict };
}

// ----------------------------------------------------------------------------
// 7. Smart Knowledge Suggestions & Combined Live HR + Policy Reasoning
// ----------------------------------------------------------------------------
export function generateSmartKbSuggestions(approvedDocs = []) {
    const suggestions = [];
    for (const d of approvedDocs || []) {
        const t = `${d.title || ""} ${d.category_name || ""}`.toLowerCase();
        if (/إجاز|leave/.test(t)) {
            suggestions.push("ما أنواع الإجازات المتاحة وشروطها حسب لائحة الشركة؟", "كيف يتم تقديم طلب إجازة وما آلية الموافقة؟");
        } else if (/حضور|تأخير|attendance/.test(t)) {
            suggestions.push("ما سياسة الشركة بخصوص التأخير، وهل معدل التأخير الحالي مرتفع؟");
        } else if (/دليل|handbook/.test(t)) {
            suggestions.push("ما قواعد العمل داخل الشركة وإجراءات تقديم الشكاوى؟");
        }
    }
    return [...new Set(suggestions)].slice(0, 5);
}

export function combineLiveHRAndPolicy({ policyResult, liveHRResult }) {
    const parts = [];
    if (policyResult?.found) {
        parts.push(`📘 **وفق السياسة الرسمية في قاعدة المعرفة:**\n${policyResult.answer}`);
    } else {
        parts.push("📘 **قاعدة المعرفة:** لم يتم العثور على لائحة معتمدة مرتبطة بهذا البند.");
    }
    if (liveHRResult?.answer) {
        parts.push(`📊 **التحليل الإحصائي من البيانات الحية:**\n${liveHRResult.answer}`);
    }
    return {
        answer: parts.join("\n\n"),
        citations: policyResult?.citations || [],
        dataTable: liveHRResult?.dataTable || null,
        chartSpec: liveHRResult?.chartSpec || null
    };
}
