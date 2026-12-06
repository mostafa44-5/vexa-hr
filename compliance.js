import {
    supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect, uploadFileAndGetUrl,
    validateSafeUrl, parseStorageReference
} from './supabase-init.js';
import { runFullComplianceAudit } from './compliance-engine.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3200, timerProgressBar: true });

const ALLOWED_ROLES = ["admin", "hr"];
let currentUser = null;
let currentProfile = null;
let companies = [];
let selectedCompanyId = "default-company";
let allData = { rules: [], employees: [], attendance: [], leaves: [], contracts: [], socialInsurance: [], payrolls: [], complianceDocs: [], trackedDocs: [], dbAlerts: [], correctiveActions: [] };
let lastAudit = null;
let compChart = null;
let currentLang = localStorage.getItem("vexa_lang") || "ar";

const I18N = {
    ar: {
        page_title: "Vexa Compliance — الامتثال لقوانين العمل المصرية",
        btn_refresh: "تحديث الفحص",
        legal_disclaimer: "تنبيه قانوني: Vexa Compliance أداة مساعدة لإدارة الامتثال وفق قانون العمل رقم 14 لسنة 2025 وقانون التأمينات 148 لسنة 2019، وليست بديلاً عن المحامي أو المستشار القانوني ولا تصدر أحكاماً قانونية نهائية.",
        t_dash: "لوحة الامتثال", t_alerts: "التنبيهات الذكية", t_contracts: "عقود العمل",
        t_insurance: "التأمينات الاجتماعية", t_docs: "مركز المستندات", t_actions: "الإجراءات التصحيحية",
        t_rules: "القواعد والتحديثات القانونية", t_reports: "التقارير وإعدادات الشركة", score_lbl: "مؤشر الامتثال"
    },
    en: {
        page_title: "Vexa Compliance — Egyptian Labor Law Compliance",
        btn_refresh: "Refresh Audit",
        legal_disclaimer: "Legal Notice: Vexa Compliance is an HR compliance assistant aligned with Egypt Labor Law No. 14/2025 & Social Insurance Law No. 148/2019. It is NOT legal advice and does not issue final legal rulings.",
        t_dash: "Dashboard", t_alerts: "Smart Alerts", t_contracts: "Contracts",
        t_insurance: "Social Insurance", t_docs: "Documents", t_actions: "Corrective Actions",
        t_rules: "Legal Rules & Updates", t_reports: "Reports & Company Config", score_lbl: "Compliance Score"
    }
};

function applyLang(lang) {
    currentLang = lang === "en" ? "en" : "ar";
    localStorage.setItem("vexa_lang", currentLang);
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === "en" ? "ltr" : "rtl";
    document.querySelectorAll("[data-i18n]").forEach(el => {
        const v = I18N[currentLang][el.getAttribute("data-i18n")];
        if (v) el.textContent = v;
    });
    if ($("compLangLabel")) $("compLangLabel").textContent = currentLang === "ar" ? "EN" : "AR";
}

function switchTab(tab) {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `panel-${tab}`));
}

document.querySelectorAll(".tab-btn").forEach(b => b.addEventListener("click", () => switchTab(b.dataset.tab)));
document.querySelectorAll(".kpi-card[data-jump]").forEach(c => c.addEventListener("click", () => {
    if (c.dataset.cat && $("alertCatFilter")) { $("alertCatFilter").value = c.dataset.cat; renderAlerts(); }
    switchTab(c.dataset.jump);
}));
if ($("compLangBtn")) $("compLangBtn").addEventListener("click", () => applyLang(currentLang === "ar" ? "en" : "ar"));
if ($("adminLogoutBtn")) $("adminLogoutBtn").addEventListener("click", (e) => { e.preventDefault(); signOutAndRedirect(); });

// Bootstrap
(async () => {
    applyLang(currentLang);
    try {
        currentUser = await getSessionUser();
        if (!currentUser) { window.location.replace("login.html"); return; }
        currentProfile = await getEmployeeProfile(currentUser.id);
        if (!currentProfile || !ALLOWED_ROLES.includes(currentProfile.role)) {
            await Swal.fire({ icon: "error", title: "غير مصرح", text: "وحدة الامتثال متاحة لمسؤول النظام وفريق HR فقط." });
            window.location.replace("index.html");
            return;
        }
        if (currentProfile.role !== "admin") {
            if ($("addRuleBtn")) $("addRuleBtn").style.display = "none";
            if ($("companyConfigPanel")) $("companyConfigPanel").style.display = "none";
            if ($("navSmartAttendance")?.parentElement) $("navSmartAttendance").parentElement.style.display = "none";
        }
        await loadAllAndAudit();
    } catch (err) {
        console.error("Compliance bootstrap error:", err);
        Toast.fire({ icon: "error", title: "تعذر تحميل وحدة الامتثال (تأكد من تشغيل باتش SQL)" });
    }
})();

async function loadAllAndAudit() {
    const [compRes, rulesRes, empRes, attRes, lvRes, ctRes, siRes, payRes, cdRes, tdRes, alRes, caRes] = await Promise.all([
        supabase.from("compliance_companies").select("*").order("id"),
        supabase.from("compliance_rules").select("*").order("obligation_type"),
        supabase.from("employees").select("*"),
        supabase.from("attendance").select("emp_id, date, time, check_out_time").order("timestamp", { ascending: false }).limit(1500),
        supabase.from("leaves").select("*").order("timestamp", { ascending: false }).limit(500),
        supabase.from("employment_contracts").select("*").order("updated_at", { ascending: false }),
        supabase.from("social_insurance_records").select("*").order("updated_at", { ascending: false }),
        supabase.from("payrolls").select("*").order("month", { ascending: false }).limit(6),
        supabase.from("compliance_documents").select("*").order("updated_at", { ascending: false }),
        supabase.from("tracked_docs").select("*"),
        supabase.from("compliance_alerts").select("*").order("detected_at", { ascending: false }),
        supabase.from("corrective_actions").select("*").order("created_at", { ascending: false })
    ]);

    companies = compRes.data || [{ id: "default-company", name: "الشركة الرئيسية" }];
    if (!companies.some(c => c.id === selectedCompanyId)) selectedCompanyId = companies[0].id;

    allData = {
        rules: rulesRes.data || [],
        employees: empRes.data || [],
        attendance: attRes.data || [],
        leaves: lvRes.data || [],
        contracts: ctRes.data || [],
        socialInsurance: siRes.data || [],
        payrolls: payRes.data || [],
        complianceDocs: cdRes.data || [],
        trackedDocs: tdRes.data || [],
        dbAlerts: alRes.data || [],
        correctiveActions: caRes.data || []
    };

    populateCompanySelector();
    populateEmployeeDropdowns();
    await runAuditAndSync();
}

function getSelectedCompany() {
    return companies.find(c => c.id === selectedCompanyId) || companies[0] || { id: "default-company", name: "الشركة الرئيسية" };
}

function populateCompanySelector() {
    const sel = $("companySelector");
    if (!sel) return;
    sel.innerHTML = companies.map(c => `<option value="${esc(c.id)}" ${c.id === selectedCompanyId ? "selected" : ""}>${esc(c.name)}</option>`).join("");
    const comp = getSelectedCompany();
    if ($("cfgCompName")) $("cfgCompName").value = comp.name || "";
    if ($("cfgCompReg")) $("cfgCompReg").value = comp.commercial_reg || "";
    if ($("cfgDailyH")) $("cfgDailyH").value = comp.daily_work_hours || 8;
    if ($("cfgWeeklyH")) $("cfgWeeklyH").value = comp.weekly_work_hours || 40;
    if ($("cfgStartTime")) $("cfgStartTime").value = comp.work_start_time || "09:00";
    if ($("cfgExtraLeave")) $("cfgExtraLeave").value = comp.extra_annual_leave_days || 0;
}

if ($("companySelector")) {
    $("companySelector").addEventListener("change", (e) => {
        selectedCompanyId = e.target.value;
        populateCompanySelector();
        populateEmployeeDropdowns();
        runAuditAndSync();
    });
}
if ($("runAuditBtn")) $("runAuditBtn").addEventListener("click", () => loadAllAndAudit());

function populateEmployeeDropdowns() {
    const scoped = allData.employees.filter(e => e.role !== "admin" && (e.company_id || "default-company") === selectedCompanyId);
    const opts = '<option value="">-- اختر الموظف --</option>' + scoped.map(e => `<option value="${esc(e.id)}">${esc(e.name)} (${esc(e.department || "-")})</option>`).join("");
    ["ctEmp", "siEmp", "cdEmp"].forEach(id => { if ($(id)) $(id).innerHTML = opts; });
    if ($("caEmp")) $("caEmp").innerHTML = '<option value="">-- عام / مستوى الشركة --</option>' + scoped.map(e => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join("");
}

async function runAuditAndSync() {
    const company = getSelectedCompany();
    lastAudit = runFullComplianceAudit({
        company,
        rules: allData.rules,
        employees: allData.employees,
        attendance: allData.attendance,
        leaves: allData.leaves,
        contracts: allData.contracts,
        socialInsurance: allData.socialInsurance,
        payrolls: allData.payrolls,
        complianceDocs: allData.complianceDocs,
        trackedDocs: allData.trackedDocs
    });

    // Upsert newly detected alerts without overwriting Resolved/Dismissed statuses
    const existingKeys = new Set(allData.dbAlerts.filter(a => a.company_id === company.id).map(a => a.alert_key));
    const newAlerts = lastAudit.alerts
        .filter(a => !existingKeys.has(a.alert_key))
        .map(a => ({ ...a, company_id: company.id, status: "Pending", detected_at: Date.now() }));

    if (newAlerts.length > 0) {
        const { error } = await supabase.from("compliance_alerts").upsert(newAlerts, { onConflict: "company_id,alert_key", ignoreDuplicates: true });
        if (!error) {
            const { data } = await supabase.from("compliance_alerts").select("*").order("detected_at", { ascending: false });
            allData.dbAlerts = data || allData.dbAlerts;
        }
    }

    renderDashboard();
    renderAlerts();
    renderContracts();
    renderInsurance();
    renderDocuments();
    renderCorrectiveActions();
    renderRules();
}

// ============================================================================
// 1. Dashboard Renderer
// ============================================================================
function renderDashboard() {
    if (!lastAudit) return;
    const { scoreSummary, domains } = lastAudit;
    $("overallScoreVal").textContent = `${scoreSummary.score}%`;
    $("scoreMetaText").textContent = `تم فحص ${scoreSummary.checkedAreas.length} محاور | غير مفحوص: ${scoreSummary.uncheckedAreas.length} | حالات تستدعي المراجعة: ${scoreSummary.reviewCount}`;

    $("scoreReasonsBox").innerHTML = scoreSummary.penaltyReasons.length
        ? scoreSummary.penaltyReasons.map(r => `<span class="badge" style="background:rgba(255,255,255,0.18); color:#fff;">${esc(r.domain)}: ${r.score}% (${r.alertsCount} تنبيه)</span>`).join("")
        : `<span class="badge" style="background:rgba(16,185,129,0.3); color:#D1FAE5;">لا توجد مخالفات محتملة حالياً</span>`;

    $("scWH").textContent = `${domains.working_hours.score}%`;
    $("kpiWH").textContent = domains.working_hours.dailyViolations + domains.working_hours.weeklyViolations;
    $("scLV").textContent = `${domains.leaves.score}%`;
    $("kpiLV").textContent = domains.leaves.reviewCount;
    $("scCT").textContent = `${domains.contracts.score}%`;
    $("kpiCT").textContent = domains.contracts.expiredCount + domains.contracts.missingCount + domains.contracts.expiringCount;
    $("scSI").textContent = `${domains.social_insurance.score}%`;
    $("kpiSI").textContent = `${domains.social_insurance.insuredCount} / ${domains.social_insurance.missingDataCount}`;
    $("scPR").textContent = `${domains.payroll.score}%`;
    $("kpiPR").textContent = domains.payroll.belowMinWageCount + domains.payroll.reviewCount;
    $("scDOC").textContent = `${domains.documents.score}%`;
    $("kpiDOC").textContent = domains.documents.missingCount + domains.documents.expiredCount;

    const ctx = $("complianceChart")?.getContext("2d");
    if (ctx) {
        if (compChart) compChart.destroy();
        compChart = new Chart(ctx, {
            type: "bar",
            data: {
                labels: ["ساعات العمل", "الإجازات", "العقود", "التأمينات", "الرواتب", "المستندات"],
                datasets: [{
                    label: "نسبة الامتثال %",
                    data: [domains.working_hours.score, domains.leaves.score, domains.contracts.score, domains.social_insurance.score, domains.payroll.score, domains.documents.score],
                    backgroundColor: ["#4F46E5", "#06B6D4", "#8B5CF6", "#10B981", "#F59E0B", "#EC4899"],
                    borderRadius: 8
                }]
            },
            options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } }, plugins: { legend: { display: false } } }
        });
    }
}

// ============================================================================
// 2. Smart Alerts Renderer & Actions
// ============================================================================
function renderAlerts() {
    const tb = $("alertsTableBody");
    if (!tb) return;
    const cat = $("alertCatFilter")?.value || "all";
    const st = $("alertStatusFilter")?.value || "all";
    const list = allData.dbAlerts.filter(a => a.company_id === selectedCompanyId && (cat === "all" || a.category === cat) && (st === "all" || a.status === st));
    if (!list.length) {
        tb.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد تنبيهات مطابقة.</td></tr>`;
        return;
    }
    tb.innerHTML = list.map(a => `<tr>
        <td><span class="badge sev-${esc(a.severity)}">${esc(a.severity)}</span></td>
        <td><strong>${esc(a.category)}</strong><div dir="ltr" style="font-size:11px; color:var(--primary);">${esc(a.rule_code)}</div></td>
        <td>${esc(a.emp_name || "-")}</td>
        <td><strong>${esc(a.title)}</strong><div style="font-size:12px; color:var(--text-muted);">${esc(a.description)}</div><div style="font-size:11px; color:var(--success); margin-top:3px;">المقترح: ${esc(a.suggested_action)}</div></td>
        <td><span class="badge ${a.status === "Resolved" ? "st-ok" : "st-pending"}">${esc(a.status)}</span></td>
        <td>
            <div style="display:flex; gap:4px; flex-wrap:wrap;">
                <select class="alert-st-sel" data-id="${esc(a.id)}" style="padding:4px; font-size:11px; border-radius:6px; border:1px solid var(--border-color);">
                    ${["Pending","Under Review","Resolved","Dismissed"].map(s => `<option value="${s}" ${a.status === s ? "selected" : ""}>${s}</option>`).join("")}
                </select>
                <button type="button" class="btn-sm sev-medium" data-to-ca="${esc(a.id)}" title="تحويل لإجراء تصحيحي"><i class="fa-solid fa-wrench"></i></button>
            </div>
        </td>
    </tr>`).join("");
}

if ($("alertCatFilter")) $("alertCatFilter").addEventListener("change", renderAlerts);
if ($("alertStatusFilter")) $("alertStatusFilter").addEventListener("change", renderAlerts);
if ($("alertsTableBody")) {
    $("alertsTableBody").addEventListener("change", async (e) => {
        const sel = e.target.closest(".alert-st-sel");
        if (!sel) return;
        const newStatus = sel.value;
        const upd = { status: newStatus, resolved_by: newStatus === "Resolved" ? currentUser.id : null, resolved_at: newStatus === "Resolved" ? Date.now() : null };
        await supabase.from("compliance_alerts").update(upd).eq("id", sel.dataset.id);
        Toast.fire({ icon: "success", title: "تم تحديث حالة التنبيه" });
        const item = allData.dbAlerts.find(x => x.id === sel.dataset.id);
        if (item) Object.assign(item, upd);
        renderAlerts();
    });
    $("alertsTableBody").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-to-ca]");
        if (!btn) return;
        const a = allData.dbAlerts.find(x => x.id === btn.dataset.toCa);
        if (!a) return;
        $("caAlertId").value = a.id;
        $("caEmp").value = a.emp_id || "";
        $("caIssue").value = `${a.title} — ${a.description}`;
        $("caRequired").value = a.suggested_action || "";
        $("caAssignee").value = currentProfile.name || "";
        switchTab("actions");
    });
}

// ============================================================================
// 3. Contracts, Social Insurance & Documents Forms
// ============================================================================
function renderContracts() {
    const tb = $("contractsTableBody");
    if (!tb) return;
    const list = allData.contracts.filter(c => (c.company_id || "default-company") === selectedCompanyId);
    tb.innerHTML = list.length ? list.map(c => `<tr>
        <td><strong>${esc(c.emp_name)}</strong><div style="font-size:11px; color:var(--text-muted);">${esc(c.job_title)}</div></td>
        <td>${esc(c.contract_type)}</td>
        <td dir="ltr" style="font-size:12px;">${esc(c.start_date)} → ${esc(c.end_date || "غير محدد")}</td>
        <td>${esc(c.probation_days)} يوم</td>
        <td dir="ltr">${Number(c.agreed_salary || 0).toLocaleString()}</td>
        <td><span class="badge ${Number(c.probation_days) > 90 ? "sev-critical" : "st-ok"}">${Number(c.probation_days) > 90 ? "تجاوز اختبار" : esc(c.status)}</span></td>
    </tr>`).join("") : `<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-muted);">لا توجد عقود مسجلة بعد.</td></tr>`;
}

if ($("contractForm")) {
    $("contractForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const empId = $("ctEmp").value;
        const emp = allData.employees.find(x => x.id === empId);
        if (!emp) return;
        const { error } = await supabase.from("employment_contracts").insert({
            company_id: selectedCompanyId, emp_id: empId, emp_name: emp.name,
            contract_type: $("ctType").value, start_date: $("ctStart").value, end_date: $("ctEnd").value || "",
            probation_days: Number($("ctProbation").value) || 0, job_title: $("ctTitle").value.trim(),
            agreed_salary: Number($("ctSalary").value) || 0, weekly_hours: Number($("ctHours").value) || 40,
            employer_name: $("ctEmployer").value.trim(), employee_national_id: $("ctNationalId").value.trim(),
            status: "active", updated_by: currentUser.id, updated_at: Date.now()
        });
        if (error) { console.error(error); Toast.fire({ icon: "error", title: "تعذر حفظ العقد" }); return; }
        Toast.fire({ icon: "success", title: "تم حفظ العقد وتحديث الفحص" });
        e.target.reset();
        await loadAllAndAudit();
    });
}

function renderInsurance() {
    const tb = $("insuranceTableBody");
    if (!tb) return;
    const list = allData.socialInsurance.filter(s => (s.company_id || "default-company") === selectedCompanyId);
    tb.innerHTML = list.length ? list.map(s => {
        const w = Number(s.insurable_wage) || 0;
        const empS = (w * (Number(s.employee_share_pct) || 11) / 100).toFixed(2);
        const coS  = (w * (Number(s.employer_share_pct) || 18.75) / 100).toFixed(2);
        return `<tr>
            <td><strong>${esc(s.emp_name)}</strong></td>
            <td><span class="badge ${s.insurance_status === "insured" ? "st-ok" : "sev-high"}">${esc(s.insurance_status)}</span></td>
            <td dir="ltr">${esc(s.insurance_number || "--")}</td>
            <td dir="ltr">${w.toLocaleString()} ج.م</td>
            <td dir="ltr">${empS} ج.م</td>
            <td dir="ltr">${coS} ج.م</td>
        </tr>`;
    }).join("") : `<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-muted);">لا توجد سجلات تأمينية بعد.</td></tr>`;
}

if ($("insuranceForm")) {
    $("insuranceForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const empId = $("siEmp").value;
        const emp = allData.employees.find(x => x.id === empId);
        if (!emp) return;
        const { error } = await supabase.from("social_insurance_records").upsert({
            company_id: selectedCompanyId, emp_id: empId, emp_name: emp.name,
            insurance_status: $("siStatus").value, insurance_number: $("siNumber").value.trim(),
            start_date: $("siStart").value || "", insurable_wage: Number($("siWage").value) || 0,
            updated_by: currentUser.id, updated_at: Date.now()
        }, { onConflict: "emp_id" });
        if (error) { console.error(error); Toast.fire({ icon: "error", title: "تعذر حفظ السجل التأميني" }); return; }
        Toast.fire({ icon: "success", title: "تم حفظ السجل التأميني" });
        e.target.reset();
        await loadAllAndAudit();
    });
}

function renderDocuments() {
    const tb = $("compDocsTableBody");
    if (!tb) return;
    const list = allData.complianceDocs.filter(d => (d.company_id || "default-company") === selectedCompanyId);
    tb.innerHTML = list.length ? list.map(d => `<tr>
        <td><strong>${esc(d.emp_name)}</strong></td>
        <td>${esc(d.doc_name)} <small style="color:var(--text-muted);">(${esc(d.doc_type)})</small></td>
        <td dir="ltr">${esc(d.expiry_date || "--")}</td>
        <td><span class="badge ${d.status === "Verified" ? "st-ok" : (d.status === "Expired" ? "sev-critical" : "sev-high")}">${esc(d.status)}</span></td>
        <td>${d.file_url && (parseStorageReference(d.file_url) || validateSafeUrl(d.file_url)) ? `<a href="#" data-vexa-storage-ref="${esc(d.file_url)}" rel="noopener noreferrer">عرض</a>` : "--"}</td>
    </tr>`).join("") : `<tr><td colspan="5" style="text-align:center; padding:20px; color:var(--text-muted);">لا توجد مستندات امتثال مسجلة بعد.</td></tr>`;
}

if ($("compDocForm")) {
    $("compDocForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const empId = $("cdEmp").value;
        const emp = allData.employees.find(x => x.id === empId);
        if (!emp) return;
        let fileUrl = "";
        const file = $("cdFile")?.files?.[0];
        if (file) {
            try {
                const safe = file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_");
                fileUrl = await uploadFileAndGetUrl("documents", `compliance/${empId}/${Date.now()}_${safe}`, file);
            } catch (uploadErr) {
                console.error(uploadErr);
                Toast.fire({ icon: "error", title: uploadErr?.message || "تعذر رفع الملف (تأكد من النوع والحجم ≤ 5MB)" });
                return;
            }
        }
        const { error } = await supabase.from("compliance_documents").insert({
            company_id: selectedCompanyId, emp_id: empId, emp_name: emp.name,
            doc_type: $("cdType").value, doc_name: $("cdName").value.trim(),
            issue_date: $("cdIssue").value || "", expiry_date: $("cdExpiry").value || "",
            status: $("cdStatus").value, file_url: fileUrl,
            reviewed_by: currentUser.id, reviewed_by_name: currentProfile.name, updated_at: Date.now()
        });
        if (error) { console.error(error); Toast.fire({ icon: "error", title: "تعذر حفظ المستند" }); return; }
        Toast.fire({ icon: "success", title: "تم حفظ المستند بنجاح" });
        e.target.reset();
        await loadAllAndAudit();
    });
}

// ============================================================================
// 4. Corrective Actions
// ============================================================================
function renderCorrectiveActions() {
    const tb = $("correctiveTableBody");
    if (!tb) return;
    const list = allData.correctiveActions.filter(c => c.company_id === selectedCompanyId);
    tb.innerHTML = list.length ? list.map(c => `<tr>
        <td><strong>${esc(c.issue_description)}</strong><div style="font-size:12px; color:var(--text-muted);">${esc(c.required_action)}</div></td>
        <td>${esc(c.assignee_name)}</td>
        <td dir="ltr">${esc(c.due_date || "--")}</td>
        <td><span class="badge ${c.status === "Closed" || c.status === "Completed" ? "st-ok" : "st-pending"}">${esc(c.status)}</span></td>
        <td>
            <select class="ca-st-sel" data-id="${esc(c.id)}" style="padding:4px; font-size:11px; border-radius:6px; border:1px solid var(--border-color);">
                ${["Open","In Progress","Completed","Closed"].map(s => `<option value="${s}" ${c.status === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
        </td>
    </tr>`).join("") : `<tr><td colspan="5" style="text-align:center; padding:20px; color:var(--text-muted);">لا توجد إجراءات تصحيحية مسجلة.</td></tr>`;
}

if ($("correctiveForm")) {
    $("correctiveForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const empId = $("caEmp").value || null;
        const emp = empId ? allData.employees.find(x => x.id === empId) : null;
        const now = Date.now();
        const { error } = await supabase.from("corrective_actions").insert({
            company_id: selectedCompanyId, alert_id: $("caAlertId").value || null,
            emp_id: empId, emp_name: emp?.name || "", department: emp?.department || "",
            issue_description: $("caIssue").value.trim(), required_action: $("caRequired").value.trim(),
            assignee_name: $("caAssignee").value.trim(), due_date: $("caDue").value,
            status: "Open", history: [{ at: now, actor: currentProfile.name, action: "Created" }],
            created_by: currentUser.id, created_at: now, updated_at: now
        });
        if (error) { console.error(error); Toast.fire({ icon: "error", title: "تعذر إنشاء الإجراء التصحيحي" }); return; }
        await supabase.from("audit_logs").insert({ actor_id: currentUser.id, actor_role: currentProfile.role, action: "CORRECTIVE_ACTION_CREATED", entity_type: "corrective_actions", metadata: { issue: $("caIssue").value.trim() } });
        Toast.fire({ icon: "success", title: "تم تسجيل الإجراء التصحيحي" });
        e.target.reset();
        $("caAlertId").value = "";
        await loadAllAndAudit();
    });
}

if ($("correctiveTableBody")) {
    $("correctiveTableBody").addEventListener("change", async (e) => {
        const sel = e.target.closest(".ca-st-sel");
        if (!sel) return;
        const item = allData.correctiveActions.find(x => x.id === sel.dataset.id);
        const now = Date.now();
        const history = [...(Array.isArray(item?.history) ? item.history : []), { at: now, actor: currentProfile.name, action: sel.value }];
        await supabase.from("corrective_actions").update({
            status: sel.value, closed_at: sel.value === "Closed" ? now : null, history, updated_at: now
        }).eq("id", sel.dataset.id);
        Toast.fire({ icon: "success", title: "تم تحديث حالة الإجراء التصحيحي" });
        await loadAllAndAudit();
    });
}

// ============================================================================
// 5. Versioned Legal Rules Manager (Admin-Only Write, Review Before Apply)
// ============================================================================
function renderRules() {
    const tb = $("rulesTableBody");
    if (!tb) return;
    tb.innerHTML = allData.rules.map(r => `<tr>
        <td dir="ltr" style="font-weight:800; color:var(--primary);">${esc(r.rule_id)} <small>(v${esc(r.version_no)})</small></td>
        <td><strong>${esc(r.name_ar)}</strong><div style="font-size:11px; color:var(--text-muted);">${esc(r.law_name)}</div></td>
        <td>${esc(r.article_ref || "-")}</td>
        <td dir="ltr" style="font-size:12px;">${esc(r.effective_from)}${r.effective_to ? " → " + esc(r.effective_to) : ""}</td>
        <td><span class="badge ${r.approval_status === "approved" ? "st-ok" : (r.approval_status === "pending_review" ? "sev-high" : "sev-critical")}">${esc(r.approval_status)}</span></td>
        <td>${validateSafeUrl(r.source_url) ? `<a href="${esc(validateSafeUrl(r.source_url))}" target="_blank" rel="noopener noreferrer">المصدر</a>` : "-"}</td>
        <td>
            ${currentProfile.role === "admin" ? `<button type="button" class="btn-sm sev-medium" data-edit-rule="${esc(r.rule_id)}">تعديل / اعتماد</button>` : "-"}
        </td>
    </tr>`).join("");
}

async function openRuleEditor(existing = null) {
    const { value: formValues, isConfirmed } = await Swal.fire({
        title: existing ? `تعديل القاعدة ${existing.rule_id} (الإصدار التالي v${existing.version_no + 1})` : "إضافة قاعدة قانونية جديدة",
        html: `
            <input id="swRuleId" class="swal2-input" placeholder="Rule ID (مثال: EG-LL2025-NEW-01)" value="${esc(existing?.rule_id || "")}" ${existing ? "readonly" : ""}>
            <input id="swNameAr" class="swal2-input" placeholder="اسم القاعدة بالعربية" value="${esc(existing?.name_ar || "")}">
            <input id="swLaw" class="swal2-input" placeholder="اسم القانون" value="${esc(existing?.law_name || "قانون العمل المصري رقم 14 لسنة 2025")}">
            <input id="swArticle" class="swal2-input" placeholder="رقم المادة" value="${esc(existing?.article_ref || "")}">
            <input id="swFrom" type="date" class="swal2-input" value="${esc(existing?.effective_from || new Date().toLocaleDateString("en-CA"))}">
            <select id="swStatus" class="swal2-input">
                <option value="pending_review" ${existing?.approval_status === "pending_review" ? "selected" : ""}>pending_review (بانتظار الاعتماد)</option>
                <option value="approved" ${existing?.approval_status === "approved" ? "selected" : ""}>approved (معتمد ومفعل)</option>
                <option value="deprecated" ${existing?.approval_status === "deprecated" ? "selected" : ""}>deprecated (متوقف)</option>
            </select>
            <textarea id="swCond" class="swal2-textarea" placeholder='JSON conditions'>${esc(JSON.stringify(existing?.conditions || {}))}</textarea>
            <input id="swReason" class="swal2-input" placeholder="سبب التعديل / المراجعة القانونية">`,
        showCancelButton: true,
        confirmButtonText: "حفظ إصدار جديد",
        cancelButtonText: "إلغاء",
        preConfirm: () => {
            try {
                return {
                    rule_id: $("swRuleId").value.trim(),
                    name_ar: $("swNameAr").value.trim(),
                    law_name: $("swLaw").value.trim(),
                    article_ref: $("swArticle").value.trim(),
                    effective_from: $("swFrom").value,
                    approval_status: $("swStatus").value,
                    conditions: JSON.parse($("swCond").value || "{}"),
                    reason: $("swReason").value.trim()
                };
            } catch {
                Swal.showValidationMessage("صيغة JSON في الشروط غير صحيحة");
                return false;
            }
        }
    });
    if (!isConfirmed || !formValues) return;

    const { data, error } = await supabase.rpc("save_compliance_rule_versioned", {
        p_rule_id: formValues.rule_id,
        p_name_ar: formValues.name_ar,
        p_name_en: existing?.name_en || formValues.name_ar,
        p_description_ar: existing?.description_ar || formValues.name_ar,
        p_obligation_type: existing?.obligation_type || "payroll",
        p_law_name: formValues.law_name,
        p_article_ref: formValues.article_ref,
        p_effective_from: formValues.effective_from,
        p_effective_to: existing?.effective_to || "",
        p_conditions: formValues.conditions,
        p_severity: existing?.severity || "high",
        p_source_title: existing?.source_title || formValues.law_name,
        p_source_url: existing?.source_url || "",
        p_approval_status: formValues.approval_status,
        p_change_reason: formValues.reason
    });
    if (error || !data?.ok) { Toast.fire({ icon: "error", title: data?.message || "تعذر حفظ القاعدة" }); return; }
    Toast.fire({ icon: "success", title: `تم حفظ الإصدار v${data.version_no} مع أرشفة النسخة السابقة!` });
    await loadAllAndAudit();
}

if ($("addRuleBtn")) $("addRuleBtn").addEventListener("click", () => openRuleEditor(null));
if ($("rulesTableBody")) {
    $("rulesTableBody").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-edit-rule]");
        if (!btn) return;
        const r = allData.rules.find(x => x.rule_id === btn.dataset.editRule);
        if (r) openRuleEditor(r);
    });
}

// ============================================================================
// 6. Multi-Company Config & 9 Exportable Reports (Excel + PDF)
// ============================================================================
if ($("companyConfigForm")) {
    $("companyConfigForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const dailyH = Math.min(8, Number($("cfgDailyH").value) || 8);
        const weeklyH = Math.min(48, Number($("cfgWeeklyH").value) || 40);
        const { error } = await supabase.from("compliance_companies").update({
            name: $("cfgCompName").value.trim(),
            commercial_reg: $("cfgCompReg").value.trim(),
            daily_work_hours: dailyH,
            weekly_work_hours: weeklyH,
            work_start_time: $("cfgStartTime").value || "09:00",
            extra_annual_leave_days: Math.max(0, Number($("cfgExtraLeave").value) || 0),
            updated_by: currentUser.id,
            updated_at: Date.now()
        }).eq("id", selectedCompanyId);
        if (error) { Toast.fire({ icon: "error", title: "تعذر حفظ إعدادات الشركة" }); return; }
        Toast.fire({ icon: "success", title: "تم حفظ إعدادات الشركة (مع احترام الحد القانوني الإلزامي)" });
        await loadAllAndAudit();
    });
}

function buildReportRows() {
    const type = $("reportTypeSelect").value;
    const deptFilter = ($("repDeptFilter")?.value || "").trim().toLowerCase();
    const sevFilter = $("repSevFilter")?.value || "all";

    const filterAlert = (a) => a.company_id === selectedCompanyId
        && (!deptFilter || String(a.department || "").toLowerCase().includes(deptFilter))
        && (sevFilter === "all" || a.severity === sevFilter);

    if (type === "overall") {
        return Object.entries(lastAudit.domains).map(([k, v]) => ({ "المحور": k, "نسبة الامتثال %": v.score, "عدد التنبيهات": v.alerts.length, "تم الفحص": v.checked ? "نعم" : "لا" }));
    }
    if (type === "contracts") {
        return allData.contracts.filter(c => (c.company_id || "default-company") === selectedCompanyId).map(c => ({ "الموظف": c.emp_name, "نوع العقد": c.contract_type, "البداية": c.start_date, "النهاية": c.end_date || "غير محدد", "الاختبار (يوم)": c.probation_days, "الأجر": c.agreed_salary, "الحالة": c.status }));
    }
    if (type === "social_insurance") {
        return allData.socialInsurance.filter(s => (s.company_id || "default-company") === selectedCompanyId).map(s => ({ "الموظف": s.emp_name, "الحالة": s.insurance_status, "الرقم التأميني": s.insurance_number, "تاريخ البدء": s.start_date, "الأجر التأميني": s.insurable_wage }));
    }
    if (type === "corrective") {
        return allData.correctiveActions.filter(c => c.company_id === selectedCompanyId).map(c => ({ "المشكلة": c.issue_description, "الإجراء المطلوب": c.required_action, "المسؤول": c.assignee_name, "الموعد النهائي": c.due_date, "الحالة": c.status }));
    }
    // Alerts-based reports: working_hours, leaves, documents, payroll, alerts
    const alerts = allData.dbAlerts.filter(a => filterAlert(a) && (type === "alerts" || a.category === type));
    return alerts.map(a => ({ "المحور": a.category, "القاعدة": a.rule_code, "الموظف": a.emp_name, "المشكلة": a.title, "الأولوية": a.severity, "الحالة": a.status, "الإجراء المقترح": a.suggested_action }));
}

if ($("exportExcelRepBtn")) {
    $("exportExcelRepBtn").addEventListener("click", () => {
        const rows = buildReportRows();
        if (!rows.length) { Toast.fire({ icon: "info", title: "لا توجد سجلات لتصديرها في هذا التقرير" }); return; }
        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        wb.Workbook = { Views: [{ RTL: true }] };
        XLSX.utils.book_append_sheet(wb, ws, "Vexa Compliance");
        XLSX.writeFile(wb, `Vexa_Compliance_${$("reportTypeSelect").value}_${new Date().toLocaleDateString("en-CA")}.xlsx`);
    });
}

if ($("exportPdfRepBtn")) {
    $("exportPdfRepBtn").addEventListener("click", () => {
        const rows = buildReportRows();
        if (!rows.length) { Toast.fire({ icon: "info", title: "لا توجد سجلات لتصديرها في هذا التقرير" }); return; }
        const cols = Object.keys(rows[0]);
        const box = $("pdfReportContainer");
        box.style.display = "block";
        box.innerHTML = `
            <h2 style="color:#4F46E5; margin-bottom:6px;">Vexa Compliance — ${esc($("reportTypeSelect").options[$("reportTypeSelect").selectedIndex].text)}</h2>
            <p style="font-size:12px; color:#64748B; margin-bottom:14px;">الشركة: ${esc(getSelectedCompany().name)} | مؤشر الامتثال: ${lastAudit.scoreSummary.score}% | التاريخ: ${new Date().toLocaleDateString("ar-EG")}</p>
            <table style="width:100%; border-collapse:collapse; font-size:11px;">
                <thead><tr>${cols.map(c => `<th style="border:1px solid #CBD5E1; padding:6px; background:#F1F5F9;">${esc(c)}</th>`).join("")}</tr></thead>
                <tbody>${rows.map(r => `<tr>${cols.map(c => `<td style="border:1px solid #CBD5E1; padding:6px;">${esc(r[c])}</td>`).join("")}</tr>`).join("")}</tbody>
            </table>
            <p style="margin-top:16px; font-size:10px; color:#64748B;">ملاحظة: هذا التقرير استرشادي للمراجعة الداخلية ولا يُعد شهادة قانونية نهائية.</p>`;
        html2pdf().set({ margin: 0.3, filename: `Vexa_Compliance_${$("reportTypeSelect").value}.pdf`, html2canvas: { scale: 2 }, jsPDF: { unit: "in", format: "a4", orientation: "landscape" } })
            .from(box).save().then(() => { box.style.display = "none"; Toast.fire({ icon: "success", title: "تم تصدير تقرير PDF بنجاح!" }); });
    });
}
