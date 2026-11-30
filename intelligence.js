import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect } from './supabase-init.js';
import {
    KPI_FORMULAS,
    computeExecutiveKpis,
    generateSmartInsights,
    evaluateWorkforceRisks,
    linearRegressionForecast,
    forecastPayrollScenario,
    answerIntelligenceQuestion
} from './intelligence-engine.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });

let currentUser = null;
let currentProfile = null;
let snapshot = null;
let kpis = null;
let settings = {};
let insightStates = new Map();
let charts = {};
let currentLang = localStorage.getItem("vexa_lang") || "ar";

function applyLang(lang) {
    currentLang = lang === "en" ? "en" : "ar";
    localStorage.setItem("vexa_lang", currentLang);
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === "en" ? "ltr" : "rtl";
    if ($("intelLangLabel")) $("intelLangLabel").textContent = currentLang === "ar" ? "EN" : "AR";
}

document.querySelectorAll(".tab-btn").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(x => x.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
    b.classList.add("active");
    $(`panel-${b.dataset.tab}`)?.classList.add("active");
}));

if ($("intelLangBtn")) $("intelLangBtn").addEventListener("click", () => applyLang(currentLang === "ar" ? "en" : "ar"));
if ($("adminLogoutBtn")) $("adminLogoutBtn").addEventListener("click", (e) => { e.preventDefault(); signOutAndRedirect(); });

// Bootstrap
(async () => {
    applyLang(currentLang);
    try {
        currentUser = await getSessionUser();
        if (!currentUser) { window.location.replace("login.html"); return; }

        currentProfile = await getEmployeeProfile(currentUser.id);
        if (!currentProfile || !["admin", "hr", "manager"].includes(currentProfile.role)) {
            await Swal.fire({ icon: "error", title: "غير مصرح", text: "تحليلات Vexa Intelligence متاحة للإدارة و HR ومديري الأقسام فقط." });
            window.location.replace("employee-portal.html");
            return;
        }

        if (currentProfile.role === "manager") {
            ["tabBtnPayroll", "navPayroll", "navSmartAttendance", "navCompliance"].forEach(id => {
                const el = $(id);
                if (el) (el.closest("li") || el).style.display = "none";
            });
            $("scopeNotice").textContent = `نطاق الصلاحية: قسم ${currentProfile.department || "-"} فقط (بدون بيانات الرواتب)`;
        }

        const now = new Date();
        $("intelMonth").value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

        const { data: comps } = await supabase.from("compliance_companies").select("id, name");
        const compList = comps?.length ? comps : [{ id: "default-company", name: "الشركة الرئيسية" }];
        $("intelCompany").innerHTML = compList.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");

        await loadIntelligence();
        await loadSavedReports();
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: "error", title: "تعذر تحميل Vexa Intelligence (تأكد من تشغيل باتش SQL)" });
    }
})();

async function loadIntelligence() {
    const companyId = $("intelCompany").value || "default-company";
    const month = $("intelMonth").value;
    const dept = $("intelDept").value || null;
    const branch = $("intelBranch").value || null;
    const job = $("intelJob").value || null;

    const [snapRes, cfgRes, stRes] = await Promise.all([
        supabase.rpc("get_intelligence_snapshot", {
            p_company_id: companyId, p_month: month, p_department: dept, p_branch: branch, p_job_title: job
        }),
        supabase.from("intelligence_settings").select("*").eq("company_id", companyId).maybeSingle(),
        supabase.from("intelligence_insight_states").select("insight_key, status").eq("company_id", companyId)
    ]);

    if (snapRes.error || !snapRes.data?.ok) {
        Toast.fire({ icon: "error", title: snapRes.data?.message || "تعذر جلب البيانات التحليلية" });
        return;
    }

    snapshot = snapRes.data;
    settings = cfgRes.data || {};
    insightStates = new Map((stRes.data || []).map(x => [x.insight_key, x.status]));
    kpis = computeExecutiveKpis(snapshot);

    populateDynamicFilters(snapshot.filters);
    renderOverview();
    renderWorkforce();
    renderAttendanceAndLeaves();
    renderPerformance();
    if (snapshot.can_view_payroll) renderPayrollAndForecast();
    renderRisks();
}

function populateDynamicFilters(f = {}) {
    const fill = (id, label, items) => {
        const el = $(id);
        if (!el) return;
        const cur = el.value;
        el.innerHTML = `<option value="">${label}</option>` + (items || []).map(v => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
    };
    fill("intelDept", "كل الأقسام", f.departments);
    fill("intelBranch", "كل الفروع", f.branches);
    fill("intelJob", "كل المسميات", f.job_titles);
}

["intelCompany", "intelMonth", "intelDept", "intelBranch", "intelJob"].forEach(id => {
    if ($(id)) $(id).addEventListener("change", loadIntelligence);
});
if ($("refreshIntelBtn")) $("refreshIntelBtn").addEventListener("click", loadIntelligence);

function drawChart(key, canvasId, config) {
    const el = $(canvasId);
    if (!el) return;
    if (charts[key]) charts[key].destroy();
    charts[key] = new Chart(el.getContext("2d"), config);
}

// ============================================================================
// 1. Overview & Smart Insights
// ============================================================================
function renderOverview() {
    const cards = [
        { label: "إجمالي الموظفين", val: kpis.totalEmployees, delta: `نشط: ${kpis.activeEmployees}`, formula: "إجمالي الموظفين غير الأدمن" },
        { label: "التعيينات الجديدة", val: kpis.newHires, delta: `الفترة: ${snapshot.period}`, formula: "الموظفون المعينون خلال الشهر" },
        { label: "معدل الدوران الشهري", val: `${kpis.monthlyTurnoverRate}%`, delta: `سنوي: ${kpis.annualTurnoverRate}%`, formula: KPI_FORMULAS.monthlyTurnoverRate },
        { label: "معدل الحضور", val: `${kpis.attendanceRate}%`, delta: `الغياب: ${kpis.absenteeismRate}%`, formula: KPI_FORMULAS.attendanceRate },
        { label: "معدل التأخير", val: `${kpis.lateArrivalRate}%`, delta: `عن السابق: ${kpis.lateMoMDelta >= 0 ? "+" : ""}${kpis.lateMoMDelta}%`, formula: KPI_FORMULAS.lateArrivalRate },
        { label: "استهلاك الإجازات", val: `${kpis.leaveUtilizationRate}%`, delta: `${kpis.totalLeaveDays} يوم معتمد`, formula: KPI_FORMULAS.leaveUtilization },
        { label: "متوسط تقييم الأداء", val: `${kpis.performanceScore}%`, delta: `التغير: ${kpis.performanceDelta >= 0 ? "+" : ""}${kpis.performanceDelta}`, formula: "متوسط evaluations.percent" }
    ];

    if (snapshot.can_view_payroll) {
        cards.push(
            { label: "إجمالي الرواتب الأساسية", val: `${Number(kpis.totalPayrollCost || 0).toLocaleString()} ج.م`, delta: kpis.payrollMoMDelta !== null ? `تغير: ${kpis.payrollMoMDelta}%` : "بدون شهر سابق", formula: "مجموع رواتب الموظفين النشطين" },
            { label: "متوسط الراتب", val: `${Number(kpis.averageSalary || 0).toLocaleString()} ج.م`, delta: "Admin / HR فقط", formula: KPI_FORMULAS.averageSalary }
        );
    }

    $("execKpiGrid").innerHTML = cards.map(c => `
        <div class="kpi-card" title="المعادلة: ${esc(c.formula)}">
            <span>${esc(c.label)}</span>
            <strong>${esc(c.val)}</strong>
            <div><span class="kpi-delta delta-flat">${esc(c.delta)}</span></div>
        </div>`).join("");

    // Smart Insights
    const insights = generateSmartInsights(snapshot, kpis, settings)
        .filter(i => insightStates.get(i.key) !== "Dismissed");
    const area = $("smartInsightsArea");
    area.innerHTML = insights.length ? insights.map(i => {
        const st = insightStates.get(i.key) || "Active";
        return `<div class="insight-card imp-${esc(i.importance)}">
            <div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:6px;">
                <strong>${esc(i.title)}</strong>
                <span class="badge risk-${i.importance === "high" ? "High" : (i.importance === "medium" ? "Medium" : "Low")}">${esc(st)}</span>
            </div>
            <p style="font-size:13px; margin-bottom:6px;">${esc(i.description)}</p>
            <div style="font-size:11px; color:var(--text-muted); margin-bottom:8px;">المصدر: ${esc(i.dataSource)} | الفترة: ${esc(i.period)} | المقترح: ${esc(i.suggestedAction)}</div>
            <div style="display:flex; gap:6px;">
                <button type="button" class="btn-sm" style="background:#EEF2FF; color:#4338CA;" data-ins-key="${esc(i.key)}" data-ins-st="Under Review">قيد المراجعة</button>
                <button type="button" class="btn-sm" style="background:#F1F5F9; color:#475569;" data-ins-key="${esc(i.key)}" data-ins-st="Dismissed">تجاهل</button>
            </div>
        </div>`;
    }).join("") : `<p style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد تغيرات غير طبيعية مكتشفة في هذه الفترة.</p>`;

    const depts = snapshot.workforce?.by_department || {};
    drawChart("wfDept", "wfDeptChart", {
        type: "bar",
        data: { labels: Object.keys(depts), datasets: [{ label: "الموظفين", data: Object.values(depts), backgroundColor: "#4F46E5", borderRadius: 8 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } }
    });
}

if ($("smartInsightsArea")) {
    $("smartInsightsArea").addEventListener("click", async (e) => {
        const btn = e.target.closest("button[data-ins-key]");
        if (!btn) return;
        const { insKey, insSt } = btn.dataset;
        const companyId = $("intelCompany").value || "default-company";
        await supabase.from("intelligence_insight_states").upsert({
            company_id: companyId, insight_key: insKey, status: insSt, updated_by: currentUser.id, updated_at: Date.now()
        }, { onConflict: "company_id,insight_key" });
        insightStates.set(insKey, insSt);
        renderOverview();
        Toast.fire({ icon: "success", title: "تم تحديث حالة الرؤية التحليلية" });
    });
}

// ============================================================================
// 2. Workforce & Turnover
// ============================================================================
function renderWorkforce() {
    const wf = snapshot.workforce || {};
    const types = wf.by_employment_type || {};
    drawChart("wfType", "wfTypeChart", {
        type: "doughnut",
        data: { labels: Object.keys(types), datasets: [{ data: Object.values(types), backgroundColor: ["#4F46E5", "#06B6D4", "#10B981", "#F59E0B"] }] },
        options: { responsive: true, maintainAspectRatio: false }
    });

    $("turnoverSummaryArea").innerHTML = `
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; font-size:13px;">
            <div style="padding:12px; border:1px solid var(--border-color); border-radius:10px;"><span>متوسط مدة الخدمة</span><br><strong style="font-size:20px; color:var(--primary);">${kpis.avgTenureYears} سنة</strong></div>
            <div style="padding:12px; border:1px solid var(--border-color); border-radius:10px;"><span>الدوران السنوي</span><br><strong style="font-size:20px; color:var(--danger);">${kpis.annualTurnoverRate}%</strong></div>
            <div style="padding:12px; border:1px solid var(--border-color); border-radius:10px;"><span>مغادرة طوعية</span><br><strong>${wf.voluntary_exits || 0}</strong></div>
            <div style="padding:12px; border:1px solid var(--border-color); border-radius:10px;"><span>مغادرة غير طوعية</span><br><strong>${wf.involuntary_exits || 0}</strong></div>
        </div>
        <p style="font-size:12px; color:var(--text-muted); margin-top:12px;">يعتمد تحليل الدوران فقط على حالات إنهاء الخدمة المسجلة فعلياً في النظام دون أي تخمين.</p>`;
}

// ============================================================================
// 3. Attendance & Leaves
// ============================================================================
function renderAttendanceAndLeaves() {
    const attDept = snapshot.attendance_current?.by_department || {};
    drawChart("attDept", "attDeptChart", {
        type: "bar",
        data: { labels: Object.keys(attDept), datasets: [{ label: "سجلات الحضور", data: Object.values(attDept), backgroundColor: "#10B981", borderRadius: 8 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
    });

    const lvTypes = snapshot.leaves?.by_type || {};
    drawChart("lvType", "leaveTypeChart", {
        type: "pie",
        data: { labels: Object.keys(lvTypes), datasets: [{ data: Object.values(lvTypes), backgroundColor: ["#4F46E5", "#F59E0B", "#EF4444", "#06B6D4"] }] },
        options: { responsive: true, maintainAspectRatio: false }
    });
}

// ============================================================================
// 4. Performance Intelligence
// ============================================================================
function renderPerformance() {
    const pf = snapshot.performance || {};
    $("perfMetaNote").textContent = `الفترة: ${snapshot.period} | عدد التقييمات: ${pf.eval_count_current || 0} | أداء مرتفع (≥85%): ${pf.high_performers || 0} | يحتاج دعم (<60%): ${pf.needs_support || 0}`;
    const byDept = pf.by_department || {};
    drawChart("perfDept", "perfDeptChart", {
        type: "bar",
        data: { labels: Object.keys(byDept), datasets: [{ label: "متوسط الأداء %", data: Object.values(byDept), backgroundColor: "#8B5CF6", borderRadius: 8 }] },
        options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } }, plugins: { legend: { display: false } } }
    });
}

// ============================================================================
// 5. Payroll Intelligence & Predictive Analytics (Admin/HR Only)
// ============================================================================
function renderPayrollAndForecast() {
    const series = (snapshot.payroll?.monthly_series || []).map(s => ({ label: s.month, value: Number(s.total_net) || 0 }));
    drawChart("payTrend", "payrollTrendChart", {
        type: "line",
        data: {
            labels: series.map(s => s.label),
            datasets: [{ label: "صافي مسير الرواتب (ج.م)", data: series.map(s => s.value), borderColor: "#4F46E5", backgroundColor: "rgba(79,70,229,0.12)", fill: true, tension: 0.35 }]
        },
        options: { responsive: true, maintainAspectRatio: false }
    });

    const fc = linearRegressionForecast(series, 3, Number(settings.min_months_for_forecast) || 3);
    const box = $("predictiveResultBox");
    if (!fc.sufficient) {
        box.innerHTML = `<div style="padding:12px; background:#FFFBEB; border:1px solid #FDE68A; border-radius:10px; font-size:13px; color:#92400E;"><i class="fa-solid fa-circle-info"></i> ${esc(fc.reason)}</div>`;
    } else {
        box.innerHTML = `
            <div style="padding:12px; background:#EEF2FF; border:1px solid #C7D2FE; border-radius:10px; font-size:13px;">
                <strong>توقع الرواتب (OLS Linear Regression):</strong> مبني على ${esc(fc.trainedOn)} | معامل التحديد R² = <strong>${fc.r2Percent}%</strong> | هامش الخطأ: ±${fc.marginOfError.toLocaleString()} ج.م
                <div style="display:flex; gap:8px; margin-top:8px; flex-wrap:wrap;">
                    ${fc.forecasts.map(f => `<span class="badge risk-Low">${esc(f.step)}: ${f.predicted.toLocaleString()} ج.م</span>`).join("")}
                </div>
                <div style="font-size:11px; color:var(--text-muted); margin-top:6px;">${esc(fc.disclaimer)}</div>
            </div>`;
    }
}

if ($("payrollForecastForm")) {
    $("payrollForecastForm").addEventListener("submit", (e) => {
        e.preventDefault();
        if (!snapshot?.can_view_payroll) return;
        const res = forecastPayrollScenario({
            currentMonthlyPayroll: kpis.totalPayrollCost,
            activeEmployees: kpis.activeEmployees,
            averageSalary: kpis.averageSalary,
            plannedHires: $("fcHires").value,
            expectedRaisePct: $("fcRaise").value,
            monthsAhead: $("fcMonths").value
        });
        $("whatIfOutput").innerHTML = `
            <div style="padding:14px; border:1px solid var(--border-color); border-radius:12px; font-size:13px;">
                <div>التكلفة الشهرية المتوقعة (تقديري): <strong style="color:var(--primary); font-size:18px;">${res.projectedMonthlyPayroll.toLocaleString()} ج.م</strong></div>
                <div>الزيادة الشهرية التقديرية: <strong>+${res.monthlyIncrease.toLocaleString()} ج.م</strong></div>
                <div>إجمالي ${res.monthsAhead} أشهر: <strong>${res.projectedPeriodTotal.toLocaleString()} ج.م</strong></div>
                <p style="font-size:11px; color:var(--text-muted); margin-top:6px;">${esc(res.disclaimer)}</p>
            </div>`;
    });
}

// ============================================================================
// 6. Workforce Risk Intelligence
// ============================================================================
function renderRisks() {
    const risks = evaluateWorkforceRisks(snapshot, kpis);
    const area = $("workforceRisksArea");
    area.innerHTML = risks.length ? risks.map(r => `
        <div class="insight-card imp-${r.level.toLowerCase()}">
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
                <strong>${esc(r.type)}</strong>
                <span class="badge risk-${esc(r.level)}">${esc(r.level)}</span>
            </div>
            <p style="font-size:13px; margin-bottom:4px;">${esc(r.reason)}</p>
            <div style="font-size:12px; color:var(--text-muted);">البيانات المستند إليها: ${esc(r.dataBasis)} | درجة الثقة: ${esc(r.confidence)} | المقترح: ${esc(r.suggestedAction)}</div>
        </div>`).join("")
        : `<p style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد مؤشرات خطر مرتفعة ضمن الفترة المحددة.</p>`;
}

// ============================================================================
// 7. Custom Reports (Save + Excel + PDF)
// ============================================================================
async function loadSavedReports() {
    if (!["admin", "hr"].includes(currentProfile?.role)) return;
    const { data } = await supabase.from("intelligence_saved_reports").select("*").order("created_at", { ascending: false }).limit(20);
    const area = $("savedReportsArea");
    if (!area) return;
    area.innerHTML = (data || []).length ? data.map(r => `
        <div style="padding:10px 12px; border:1px solid var(--border-color); border-radius:10px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
            <div><strong>${esc(r.name)}</strong><div style="font-size:11px; color:var(--text-muted);">${new Date(Number(r.created_at)).toLocaleDateString("ar-EG")}</div></div>
            <span class="badge risk-Low">${esc((r.config?.metrics || []).join(", "))}</span>
        </div>`).join("") : `<p style="color:var(--text-muted); font-size:13px;">لا توجد تقارير محفوظة بعد.</p>`;
}

if ($("customReportForm")) {
    $("customReportForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!["admin", "hr"].includes(currentProfile?.role)) { Toast.fire({ icon: "error", title: "الحفظ متاح لـ Admin و HR فقط" }); return; }
        const metrics = Array.from($("crMetricSet").selectedOptions).map(o => o.value);
        await supabase.from("intelligence_saved_reports").insert({
            company_id: $("intelCompany").value || "default-company",
            created_by: currentUser.id,
            name: $("crName").value.trim(),
            config: { metrics, month: $("intelMonth").value, dept: $("intelDept").value },
            created_at: Date.now()
        });
        Toast.fire({ icon: "success", title: "تم حفظ التقرير المخصص!" });
        e.target.reset();
        loadSavedReports();
    });
}

function buildCustomExportRows() {
    const rows = [
        { "المؤشر": "إجمالي الموظفين", "القيمة": kpis.totalEmployees },
        { "المؤشر": "الموظفون النشطون", "القيمة": kpis.activeEmployees },
        { "المؤشر": "معدل الحضور %", "القيمة": kpis.attendanceRate },
        { "المؤشر": "معدل الغياب %", "القيمة": kpis.absenteeismRate },
        { "المؤشر": "معدل التأخير %", "القيمة": kpis.lateArrivalRate },
        { "المؤشر": "معدل الدوران الشهري %", "القيمة": kpis.monthlyTurnoverRate },
        { "المؤشر": "متوسط تقييم الأداء %", "القيمة": kpis.performanceScore },
        { "المؤشر": "استهلاك الإجازات %", "القيمة": kpis.leaveUtilizationRate }
    ];
    if (snapshot.can_view_payroll) {
        rows.push({ "المؤشر": "إجمالي الرواتب الأساسية (ج.م)", "القيمة": kpis.totalPayrollCost });
        rows.push({ "المؤشر": "متوسط الراتب (ج.م)", "القيمة": kpis.averageSalary });
    }
    return rows;
}

if ($("exportIntelExcelBtn")) {
    $("exportIntelExcelBtn").addEventListener("click", () => {
        const ws = XLSX.utils.json_to_sheet(buildCustomExportRows());
        const wb = XLSX.utils.book_new();
        wb.Workbook = { Views: [{ RTL: true }] };
        XLSX.utils.book_append_sheet(wb, ws, "Vexa Intelligence");
        XLSX.writeFile(wb, `Vexa_Intelligence_${snapshot.period}.xlsx`);
    });
}

if ($("exportIntelPdfBtn")) {
    $("exportIntelPdfBtn").addEventListener("click", () => {
        const rows = buildCustomExportRows();
        const box = $("intelPdfContainer");
        box.style.display = "block";
        box.innerHTML = `<h2 style="color:#4F46E5;">Vexa Intelligence Report (${esc(snapshot.period)})</h2>
            <table style="width:100%; border-collapse:collapse; margin-top:12px;">
                <thead><tr><th style="border:1px solid #ccc; padding:8px;">المؤشر</th><th style="border:1px solid #ccc; padding:8px;">القيمة</th></tr></thead>
                <tbody>${rows.map(r => `<tr><td style="border:1px solid #ccc; padding:8px;">${esc(r["المؤشر"])}</td><td style="border:1px solid #ccc; padding:8px; font-weight:bold;">${esc(r["القيمة"])}</td></tr>`).join("")}</tbody>
            </table>`;
        html2pdf().set({ margin: 0.4, filename: `Vexa_Intelligence_${snapshot.period}.pdf`, html2canvas: { scale: 2 }, jsPDF: { unit: "in", format: "a4", orientation: "portrait" } })
            .from(box).save().then(() => { box.style.display = "none"; });
    });
}

// ============================================================================
// 8. Vexa Intelligence Assistant (Local Privacy-Safe Q&A)
// ============================================================================
function askAssistant(question) {
    if (!snapshot || !kpis) return;
    const res = answerIntelligenceQuestion(question, snapshot, kpis);
    const box = $("assistantChatBox");
    const tableHtml = res.rows?.length ? `
        <table style="margin-top:8px; font-size:12px;">
            <thead><tr>${Object.keys(res.rows[0]).map(k => `<th>${esc(k)}</th>`).join("")}</tr></thead>
            <tbody>${res.rows.map(r => `<tr>${Object.values(r).map(v => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>` : "";

    box.insertAdjacentHTML("beforeend", `
        <div style="margin-bottom:12px; padding:10px 14px; background:#EEF2FF; border-radius:10px; font-size:13px;"><strong>أنت:</strong> ${esc(question)}</div>
        <div style="margin-bottom:14px; padding:12px 14px; background:var(--card-bg); border:1px solid var(--border-color); border-radius:10px; font-size:13px;">
            <div style="font-weight:700; margin-bottom:4px;">${esc(res.answer)}</div>
            <div style="font-size:11px; color:var(--text-muted);">طريقة الحساب: ${esc(res.method)}</div>
            ${tableHtml}
        </div>`);
    box.scrollTop = box.scrollHeight;
}

document.querySelectorAll(".chip-btn[data-q]").forEach(btn => btn.addEventListener("click", () => askAssistant(btn.dataset.q)));
if ($("assistantForm")) {
    $("assistantForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const q = $("assistantInput").value.trim();
        if (!q) return;
        askAssistant(q);
        $("assistantInput").value = "";
    });
}
