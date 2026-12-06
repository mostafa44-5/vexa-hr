import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect, validateSafeUrl, parseStorageReference } from './supabase-init.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });

const ALLOWED_ROLES = ["admin", "hr", "manager"];
let currentUser = null;
let currentProfile = null;
let allRequests = [];

const REQ_LABELS = {
    leave: "طلب إجازة", loan: "طلب سلفة", attendance_correction: "تصحيح حضور",
    experience_certificate: "شهادة خبرة", salary_certificate: "مفردات مرتب",
    profile_update: "تعديل بيانات حساسة", hr_letter: "خطاب / مستند HR"
};

// Tab switching
document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
        document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
        btn.classList.add("active");
        $(`panel-${btn.dataset.tab}`)?.classList.add("active");
    });
});

if ($("adminLogoutBtn")) $("adminLogoutBtn").addEventListener("click", (e) => { e.preventDefault(); signOutAndRedirect(); });

// Bootstrap
(async () => {
    try {
        currentUser = await getSessionUser();
        if (!currentUser) { window.location.replace("login.html"); return; }

        currentProfile = await getEmployeeProfile(currentUser.id);
        if (!currentProfile || !ALLOWED_ROLES.includes(currentProfile.role)) {
            window.location.replace("index.html");
            return;
        }

        if (currentProfile.role !== "admin") {
            if ($("controlsTabBtn")) $("controlsTabBtn").style.display = "none";
            if ($("auditTabBtn")) $("auditTabBtn").style.display = "none";
            const smartNav = $("navSmartAttendance");
            if (smartNav?.parentElement) smartNav.parentElement.style.display = "none";
        }
        if (currentProfile.role === "manager") {
            const pulseBtn = document.querySelector('.tab-btn[data-tab="pulse"]');
            if (pulseBtn) pulseBtn.style.display = "none";
        }

        const today = new Date().toLocaleDateString("en-CA");
        const nextWeek = new Date(Date.now() + 7 * 86400000).toLocaleDateString("en-CA");
        if ($("surveyStart")) $("surveyStart").value = today;
        if ($("surveyEnd")) $("surveyEnd").value = nextWeek;
        addQuestionRow();

        await Promise.all([
            loadEmployeesForRecognition(),
            fetchAdminRequests(),
            fetchAdminRecognitions(),
            currentProfile.role !== "manager" ? fetchAdminSurveys() : Promise.resolve(),
            currentProfile.role === "admin" ? loadEssControls() : Promise.resolve(),
            currentProfile.role === "admin" ? fetchAuditLogs() : Promise.resolve()
        ]);
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: "error", title: "تعذر تحميل بيانات الإدارة" });
    }
})();

// ============================================================================
// 1. Requests Approval Queue
// ============================================================================
async function fetchAdminRequests() {
    const { data, error } = await supabase.from("employee_requests").select("*").order("created_at", { ascending: false });
    if (error) { console.error(error); return; }
    allRequests = data || [];
    renderAdminRequests();
}

function renderAdminRequests() {
    const tb = $("adminRequestsBody");
    if (!tb) return;
    const filter = $("adminReqFilter")?.value || "all";
    const list = allRequests.filter(r => filter === "all" || r.status === filter);
    if (!list.length) {
        tb.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:26px; color:var(--text-muted);">لا توجد طلبات مطابقة.</td></tr>`;
        return;
    }
    tb.innerHTML = list.map(r => {
        const cls = r.status === "Approved" ? "badge-approved" : (r.status === "Rejected" ? "badge-rejected" : "badge-pending");
        const validAtt = r.attachment_url && (parseStorageReference(r.attachment_url) || validateSafeUrl(r.attachment_url));
        const att = validAtt ? ` <a href="#" data-vexa-storage-ref="${esc(r.attachment_url)}" rel="noopener noreferrer"><i class="fa-solid fa-paperclip"></i></a>` : "";
        const actions = r.status === "Pending"
            ? `<button type="button" class="btn-sm btn-approve" data-act="Approved" data-id="${esc(r.id)}"><i class="fa-solid fa-check"></i> اعتماد</button>
               <button type="button" class="btn-sm btn-reject" data-act="Rejected" data-id="${esc(r.id)}"><i class="fa-solid fa-xmark"></i> رفض</button>`
            : `<span style="font-size:12px; color:var(--text-muted);">${esc(r.approver_name || "-")}</span>`;
        return `<tr>
            <td dir="ltr" style="font-weight:800; color:var(--primary);">${esc(r.request_number)}</td>
            <td><strong>${esc(r.emp_name)}</strong><div style="font-size:12px; color:var(--text-muted);">${esc(r.emp_dept)}</div></td>
            <td><strong>${esc(REQ_LABELS[r.request_type] || r.request_type)}</strong>${att}<div style="font-size:12px;">${esc(r.title)}</div></td>
            <td style="max-width:260px; font-size:13px;">${esc(r.details)}</td>
            <td><span class="badge ${cls}">${esc(r.status)}</span></td>
            <td><div style="display:flex; gap:6px; flex-wrap:wrap;">${actions}</div></td>
        </tr>`;
    }).join("");
}

if ($("adminReqFilter")) $("adminReqFilter").addEventListener("change", renderAdminRequests);
if ($("adminRequestsBody")) {
    $("adminRequestsBody").addEventListener("click", async (e) => {
        const btn = e.target.closest("button[data-act]");
        if (!btn) return;
        const { act, id } = btn.dataset;
        const { value: note, isConfirmed } = await Swal.fire({
            title: act === "Approved" ? "اعتماد الطلب" : "رفض الطلب",
            input: "text",
            inputLabel: "ملاحظة للموظف (اختياري)",
            showCancelButton: true,
            confirmButtonText: "تأكيد",
            cancelButtonText: "إلغاء"
        });
        if (!isConfirmed) return;

        const { data, error } = await supabase.rpc("review_employee_request", {
            p_request_id: id, p_status: act, p_note: note || ""
        });
        if (error || !data?.ok) {
            Toast.fire({ icon: "error", title: data?.message || "تعذر تحديث الطلب" });
            return;
        }
        Toast.fire({ icon: "success", title: "تم تحديث الطلب وإرسال إشعار للموظف" });
        fetchAdminRequests();
        if (currentProfile.role === "admin") fetchAuditLogs();
    });
}

// ============================================================================
// 2. Vexa Pulse Survey Builder & Analytics
// ============================================================================
let qCounter = 0;
function addQuestionRow() {
    const wrap = $("questionsBuilder");
    if (!wrap) return;
    const idx = ++qCounter;
    const div = document.createElement("div");
    div.className = "q-builder-item";
    div.innerHTML = `
        <div class="form-row" style="margin-bottom:8px;">
            <input type="text" class="q-text" placeholder="نص السؤال ${idx}" required>
            <select class="q-type">
                <option value="rating">تقييم من 1 إلى 5</option>
                <option value="choice">اختيار من متعدد</option>
                <option value="text">إجابة نصية</option>
            </select>
        </div>
        <input type="text" class="q-opts" placeholder="الخيارات مفصولة بفاصلة (مثال: ممتاز, جيد, مقبول)" style="display:none; margin-bottom:6px;">
        <button type="button" class="btn-sm btn-reject q-del"><i class="fa-solid fa-trash"></i> حذف السؤال</button>`;
    const typeSel = div.querySelector(".q-type");
    const optsIn = div.querySelector(".q-opts");
    typeSel.addEventListener("change", () => { optsIn.style.display = typeSel.value === "choice" ? "block" : "none"; });
    div.querySelector(".q-del").addEventListener("click", () => div.remove());
    wrap.appendChild(div);
}
if ($("addQuestionBtn")) $("addQuestionBtn").addEventListener("click", addQuestionRow);

if ($("createSurveyForm")) {
    $("createSurveyForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const questions = Array.from(document.querySelectorAll(".q-builder-item")).map((item, i) => {
            const type = item.querySelector(".q-type").value;
            const text = item.querySelector(".q-text").value.trim();
            const opts = item.querySelector(".q-opts").value.split(",").map(s => s.trim()).filter(Boolean);
            return { id: `q${i + 1}`, type, text, options: type === "choice" ? opts : undefined };
        }).filter(q => q.text);

        if (!questions.length) { Toast.fire({ icon: "warning", title: "أضف سؤالاً واحداً على الأقل" }); return; }

        const { error } = await supabase.from("pulse_surveys").insert({
            title: $("surveyTitle").value.trim(),
            description: $("surveyDesc").value.trim(),
            start_date: $("surveyStart").value,
            end_date: $("surveyEnd").value,
            target_department: $("surveyDept").value.trim(),
            is_anonymous: $("surveyAnonymous").checked,
            allow_multiple: $("surveyAllowMultiple").checked,
            questions,
            created_by: currentUser.id,
            created_at: Date.now()
        });
        if (error) { console.error(error); Toast.fire({ icon: "error", title: "تعذر نشر الاستطلاع" }); return; }
        Toast.fire({ icon: "success", title: "تم نشر استطلاع Vexa Pulse بنجاح!" });
        e.target.reset();
        $("questionsBuilder").innerHTML = "";
        addQuestionRow();
        fetchAdminSurveys();
    });
}

async function fetchAdminSurveys() {
    const area = $("surveysListArea");
    if (!area) return;
    const [sRes, rRes] = await Promise.all([
        supabase.from("pulse_surveys").select("*").order("created_at", { ascending: false }),
        supabase.from("pulse_responses").select("survey_id, answers")
    ]);
    const surveys = sRes.data || [];
    const responses = rRes.data || [];

    if (!surveys.length) {
        area.innerHTML = `<p style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد استطلاعات بعد.</p>`;
        return;
    }

    area.innerHTML = surveys.map(s => {
        const sResps = responses.filter(r => r.survey_id === s.id);
        return `<div style="border:1px solid var(--border-color); border-radius:12px; padding:14px; margin-bottom:12px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
                <strong>${esc(s.title)}</strong>
                <span class="badge ${s.is_anonymous ? "badge-approved" : "badge-pending"}">${s.is_anonymous ? "مجهول" : "معرّف"}</span>
            </div>
            <div style="font-size:12px; color:var(--text-muted); margin-bottom:10px;">الفترة: ${esc(s.start_date)} → ${esc(s.end_date)} | عدد الردود: <strong>${sResps.length}</strong></div>
            <button type="button" class="btn-sm btn-view" data-results="${esc(s.id)}"><i class="fa-solid fa-chart-bar"></i> عرض النتائج</button>
        </div>`;
    }).join("");

    area.querySelectorAll("button[data-results]").forEach(btn => {
        btn.addEventListener("click", () => {
            const s = surveys.find(x => x.id === btn.dataset.results);
            const sResps = responses.filter(r => r.survey_id === s.id);
            const html = (s.questions || []).map(q => {
                const vals = sResps.map(r => r.answers?.[q.id]).filter(Boolean);
                if (q.type === "rating") {
                    const nums = vals.map(Number).filter(Number.isFinite);
                    const avg = nums.length ? (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2) : "0";
                    return `<div style="margin-bottom:12px; padding:10px; background:#F8FAFC; border-radius:8px;"><strong>${esc(q.text)}</strong><div>المتوسط: <strong style="color:var(--primary);">${avg} / 5</strong> (${nums.length} رد)</div></div>`;
                }
                if (q.type === "choice") {
                    const counts = {};
                    vals.forEach(v => { counts[v] = (counts[v] || 0) + 1; });
                    const rows = Object.entries(counts).map(([k, c]) => `<div>${esc(k)}: <strong>${c}</strong></div>`).join("");
                    return `<div style="margin-bottom:12px; padding:10px; background:#F8FAFC; border-radius:8px;"><strong>${esc(q.text)}</strong>${rows || "<div>لا توجد ردود</div>"}</div>`;
                }
                return `<div style="margin-bottom:12px; padding:10px; background:#F8FAFC; border-radius:8px;"><strong>${esc(q.text)}</strong><div style="font-size:12px; margin-top:4px;">${vals.slice(0, 10).map(v => `• ${esc(v)}`).join("<br>") || "لا توجد ردود"}</div></div>`;
            }).join("");
            Swal.fire({ title: `نتائج: ${s.title} (${sResps.length} رد)`, html: `<div style="text-align:right;">${html}</div>`, width: 600, confirmButtonText: "إغلاق" });
        });
    });
}

// ============================================================================
// 3. Employee Recognition Sender
// ============================================================================
async function loadEmployeesForRecognition() {
    const sel = $("recogEmpSelect");
    if (!sel) return;
    let q = supabase.from("employees_directory").select("id, name, department");
    if (currentProfile.role === "manager") q = q.eq("department", currentProfile.department || "");
    const { data } = await q;
    sel.innerHTML = '<option value="">-- اختر الموظف --</option>' +
        (data || []).filter(e => e.id !== currentUser.id).map(e => `<option value="${esc(e.id)}">${esc(e.name)} (${esc(e.department || "-")})</option>`).join("");
}

if ($("sendRecognitionForm")) {
    $("sendRecognitionForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const toId = $("recogEmpSelect").value;
        const toName = $("recogEmpSelect").options[$("recogEmpSelect").selectedIndex]?.text.split(" (")[0] || "";
        const [badge, badgeLabel] = $("recogBadgeSelect").value.split("|");
        const message = $("recogMessage").value.trim();

        const { error } = await supabase.from("recognitions").insert({
            to_emp_id: toId, to_emp_name: toName,
            from_emp_id: currentUser.id, from_emp_name: currentProfile.name,
            badge, badge_label: badgeLabel, message, created_at: Date.now()
        });
        if (error) { console.error(error); Toast.fire({ icon: "error", title: "تعذر إرسال التقدير" }); return; }
        Toast.fire({ icon: "success", title: "تم إرسال شارة التقدير وإشعار الموظف!" });
        e.target.reset();
        fetchAdminRecognitions();
    });
}

async function fetchAdminRecognitions() {
    const area = $("adminRecognitionsList");
    if (!area) return;
    const { data } = await supabase.from("recognitions").select("*").order("created_at", { ascending: false }).limit(20);
    area.innerHTML = (data || []).length ? data.map(r => `
        <div style="border:1px solid var(--border-color); border-radius:10px; padding:12px; margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <strong>${esc(r.to_emp_name)} — <span style="color:var(--primary);">${esc(r.badge_label)}</span></strong>
                <span dir="ltr" style="font-size:11px; color:var(--text-muted);">${new Date(Number(r.created_at)).toLocaleDateString("ar-EG")}</span>
            </div>
            <p style="font-size:13px;">${esc(r.message)}</p>
            <small style="color:var(--text-muted);">مرسل من: ${esc(r.from_emp_name)}</small>
        </div>`).join("")
        : `<p style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد تقديرات مسجلة بعد.</p>`;
}

// ============================================================================
// 4. Admin Portal Controls
// ============================================================================
async function loadEssControls() {
    const { data } = await supabase.from("employee_experience_settings").select("*").eq("id", 1).maybeSingle();
    if (!data) return;
    $("ctrlPortalEnabled").checked = Boolean(data.portal_enabled);
    $("ctrlPulseEnabled").checked = Boolean(data.pulse_enabled);
    $("ctrlRecogEnabled").checked = Boolean(data.recognition_enabled);
    $("ctrlLeaderboard").checked = Boolean(data.show_recognition_leaderboard);
    $("ctrlWorkStart").value = data.work_start_time || "09:00";
    $("ctrlStdHours").value = data.standard_work_hours || 8;

    const secs = data.enabled_sections || {};
    document.querySelectorAll("#sectionsCheckGrid input[data-sec]").forEach(cb => { cb.checked = secs[cb.dataset.sec] !== false; });
    const fields = Array.isArray(data.editable_profile_fields) ? data.editable_profile_fields : [];
    document.querySelectorAll("#editableFieldsGrid input[data-field]").forEach(cb => { cb.checked = fields.includes(cb.dataset.field); });
    const reqTypes = Array.isArray(data.enabled_request_types) ? data.enabled_request_types : [];
    document.querySelectorAll("#reqTypesGrid input[data-reqtype]").forEach(cb => { cb.checked = reqTypes.includes(cb.dataset.reqtype); });
}

if ($("essControlsForm")) {
    $("essControlsForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const enabled_sections = { dashboard: true };
        document.querySelectorAll("#sectionsCheckGrid input[data-sec]").forEach(cb => { enabled_sections[cb.dataset.sec] = cb.checked; });
        const editable_profile_fields = Array.from(document.querySelectorAll("#editableFieldsGrid input[data-field]:checked")).map(cb => cb.dataset.field);
        const enabled_request_types = Array.from(document.querySelectorAll("#reqTypesGrid input[data-reqtype]:checked")).map(cb => cb.dataset.reqtype);

        const payload = {
            id: 1,
            portal_enabled: $("ctrlPortalEnabled").checked,
            pulse_enabled: $("ctrlPulseEnabled").checked,
            recognition_enabled: $("ctrlRecogEnabled").checked,
            show_recognition_leaderboard: $("ctrlLeaderboard").checked,
            work_start_time: $("ctrlWorkStart").value || "09:00",
            standard_work_hours: Number($("ctrlStdHours").value) || 8,
            enabled_sections,
            editable_profile_fields,
            enabled_request_types,
            updated_by: currentUser.id,
            updated_at: Date.now()
        };

        const { error } = await supabase.from("employee_experience_settings").upsert(payload, { onConflict: "id" });
        if (error) { console.error(error); Toast.fire({ icon: "error", title: "تعذر حفظ الإعدادات" }); return; }

        await supabase.from("audit_logs").insert({
            actor_id: currentUser.id, actor_role: currentProfile.role,
            action: "ESS_SETTINGS_UPDATED", entity_type: "employee_experience_settings", entity_id: "1",
            metadata: { portal_enabled: payload.portal_enabled, pulse_enabled: payload.pulse_enabled, recognition_enabled: payload.recognition_enabled }
        });

        Toast.fire({ icon: "success", title: "تم حفظ إعدادات بوابة تجربة الموظف!" });
        fetchAuditLogs();
    });
}

// ============================================================================
// 5. Security Audit Logs (Admin Only)
// ============================================================================
async function fetchAuditLogs() {
    const tb = $("auditLogsBody");
    if (!tb) return;
    const { data, error } = await supabase.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(50);
    if (error || !data?.length) {
        tb.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد سجلات بعد.</td></tr>`;
        return;
    }
    tb.innerHTML = data.map(l => `<tr>
        <td dir="ltr" style="font-size:12px;">${new Date(Number(l.created_at)).toLocaleString("ar-EG")}</td>
        <td><strong>${esc(l.action)}</strong></td>
        <td>${esc(l.actor_role || "-")}</td>
        <td>${esc(l.entity_type)}</td>
        <td dir="ltr" style="font-size:12px; max-width:280px; overflow:hidden; text-overflow:ellipsis;">${esc(JSON.stringify(l.metadata || {}))}</td>
    </tr>`).join("");
}
