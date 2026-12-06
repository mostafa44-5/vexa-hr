// ============================================================================
// Vexa HR Health Score — UI Controller & Real-Data Supabase Integration
// ============================================================================
import { supabase, requireAuth, isActiveEmployeeProfile, signOutAndRedirect } from "./supabase-init.js";
import {
    DEFAULT_WEIGHTS,
    DEFAULT_ENABLED,
    DEFAULT_BANDS,
    CATEGORY_META,
    validateWeights,
    computeOverallHealthScore,
    generateHealthInsights,
    detectHealthRisks,
    generateSmartRecommendations,
    computeDepartmentHealthScores
} from "./health-score-engine.js";

const state = {
    user: null,
    role: "employee",
    companyId: "default-company",
    month: new Date().toISOString().slice(0, 7),
    lang: "ar",
    settings: {
        calculation_version: "v1.0.0",
        category_weights: { ...DEFAULT_WEIGHTS },
        enabled_categories: { ...DEFAULT_ENABLED },
        score_bands: [...DEFAULT_BANDS],
        min_dept_sample_size: 3,
        automation_enabled: true,
        overall_alert_threshold: 65,
        category_alert_threshold: 60
    },
    raw: null,
    assessment: null,
    insights: { positive: [], negative: [] },
    risks: [],
    recommendations: [],
    deptScores: [],
    history: [],
    plans: [],
    trendChart: null
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

async function init() {
    const auth = await requireAuth();
    if (!auth) return;
    state.user = auth.user;

    const { data: me } = await supabase.from("employees").select("id, role, department, status").eq("id", state.user.id).maybeSingle();
    if (!isActiveEmployeeProfile(me)) {
        await Swal.fire("حساب غير نشط", "حسابك غير مفعل أو غير مسجل كموظف نشط.", "error");
        await signOutAndRedirect("login.html");
        return;
    }
    state.role = me.role || "employee";

    if (state.role === "employee") {
        await Swal.fire("غير مصرح", "لوحة مؤشر صحة الموارد البشرية متاحة للإدارة وHR ومديري الأقسام فقط.", "warning");
        window.location.href = "employee-portal.html";
        return;
    }

    if (state.role === "manager") {
        document.querySelector('[data-tab="settings"]').style.display = "none";
        $("saveAssessmentBtn").style.display = "none";
        $("newPlanCard").style.display = "none";
    }

    $("monthFilter").value = state.month;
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
    const [setRes, rawRes, histRes, planRes] = await Promise.all([
        supabase.from("health_score_settings").select("*").eq("company_id", cid).maybeSingle(),
        supabase.rpc("get_health_score_raw_metrics", { p_company_id: cid, p_month: state.month }),
        supabase.from("health_score_assessments").select("*").eq("company_id", cid).order("created_at", { ascending: false }).limit(60),
        supabase.from("health_improvement_plans").select("*").eq("company_id", cid).order("created_at", { ascending: false })
    ]);

    if (setRes.data) state.settings = { ...state.settings, ...setRes.data };
    if (rawRes.error) {
        return Swal.fire("خطأ في جلب البيانات", rawRes.error.message, "error");
    }

    state.raw = rawRes.data || {};
    state.history = histRes.data || [];
    state.plans = planRes.data || [];

    const prev = state.history[0] || null;
    state.assessment = computeOverallHealthScore(state.raw, state.settings);
    state.insights = generateHealthInsights(state.assessment, prev);
    state.risks = detectHealthRisks(state.assessment, state.raw);
    state.recommendations = generateSmartRecommendations(state.assessment, state.risks);
    state.deptScores = computeDepartmentHealthScores(state.raw, state.settings);

    renderDashboard(prev);
    renderDepartments();
    renderInsightsAndRisks();
    renderPlans();
    renderHistory();
    renderSettings();
}

function renderDashboard(prev) {
    const a = state.assessment;
    const score = a.overallScore;
    const circ = 2 * Math.PI * 76;
    const pct = score !== null ? Math.max(0, Math.min(100, score)) : 0;

    $("mainScoreVal").textContent = score !== null ? Math.round(score) : "—";
    const gp = $("gaugeProgress");
    gp.style.stroke = a.classificationColor;
    gp.style.strokeDasharray = String(circ);
    gp.style.strokeDashoffset = String(circ * (1 - pct / 100));

    const bandEl = $("mainBandBadge");
    bandEl.textContent = `${a.classificationAr} (${a.classification})`;
    bandEl.style.background = `${a.classificationColor}22`;
    bandEl.style.color = a.classificationColor;

    const conf = a.dataConfidence;
    const confEl = $("confidenceBadge");
    confEl.textContent = `Data Confidence: ${conf.levelAr} (${conf.percent}%)`;
    confEl.className = `badge ${conf.level === "High Confidence" ? "badge-high" : conf.level === "Medium Confidence" ? "badge-med" : "badge-low"}`;

    $("calcVersionBadge").textContent = `المعادلة: ${a.calculationVersion}`;

    const prevScore = prev?.overall_score != null ? Number(prev.overall_score) : null;
    const delta = (score !== null && prevScore !== null) ? Math.round((score - prevScore) * 10) / 10 : null;
    const critCount = state.risks.filter(r => r.level === "Critical").length;
    const warnCount = state.risks.filter(r => r.level === "High" || r.level === "Medium").length;

    $("summaryKpis").innerHTML = [
        { label: "النتيجة السابقة (Previous)", val: prevScore !== null ? `${prevScore}/100` : "—" },
        { label: "مقدار التغيّر (Score Change)", val: delta !== null ? `${delta >= 0 ? "+" : ""}${delta}` : "—" },
        { label: "آخر تقييم محفوظ", val: prev?.assessment_date || "لم يُحفظ بعد" },
        { label: "مشكلات حرجة (Critical)", val: critCount },
        { label: "تحذيرات (Warnings)", val: warnCount },
        { label: "فرص تحسين (Opportunities)", val: state.recommendations.length }
    ].map(k => `<div class="kpi-card"><span class="kpi-label">${k.label}</span><span class="kpi-val">${k.val}</span></div>`).join("");

    // 7 Category Cards
    const weights = state.settings.category_weights || DEFAULT_WEIGHTS;
    $("categoriesGrid").innerHTML = Object.entries(CATEGORY_META).map(([key, meta]) => {
        const res = a.categories[key];
        const w = weights[key] ?? 0;
        if (!res) {
            return `<div class="cat-card"><div style="display:flex; justify-content:space-between;"><strong><i class="fa-solid ${meta.icon}"></i> ${meta.nameAr}</strong><span class="badge badge-muted">معطّل / محجوب</span></div><div style="font-size:12px; color:var(--text-muted);">تم استبعاده من الحساب وفق الصلاحيات أو الإعدادات.</div></div>`;
        }
        const s = res.score;
        const col = s === null ? "#94a3b8" : s >= 80 ? "#10b981" : s >= 60 ? "#f59e0b" : "#ef4444";
        return `
        <div class="cat-card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <strong><i class="fa-solid ${meta.icon}" style="color:${col}"></i> ${meta.nameAr}</strong>
                <span class="badge badge-muted">الوزن: ${w}%</span>
            </div>
            <div style="font-size:24px; font-weight:800; color:${col};">${s !== null ? `${s} / 100` : "Insufficient Data"}</div>
            <div class="progress-track"><div class="progress-fill" style="width:${s ?? 0}%; background:${col};"></div></div>
            <div style="font-size:11px; color:var(--text-muted);">${s === null ? esc(res.reason) : esc(meta.formula)}</div>
        </div>`;
    }).join("");

    renderTrendChart();
}

function renderTrendChart() {
    const days = Number($("trendRange").value) || 30;
    const cutoff = Date.now() - days * 86400000;
    const filtered = state.history.filter(h => Number(h.created_at) >= cutoff && h.overall_score != null).reverse();

    if (state.trendChart) state.trendChart.destroy();
    const ctx = $("trendChart").getContext("2d");
    state.trendChart = new Chart(ctx, {
        type: "line",
        data: {
            labels: filtered.length ? filtered.map(h => h.assessment_date) : [state.month],
            datasets: [{
                label: "HR Health Score",
                data: filtered.length ? filtered.map(h => Number(h.overall_score)) : [state.assessment?.overallScore ?? 0],
                borderColor: "#4f46e5",
                backgroundColor: "rgba(79,70,229,0.12)",
                fill: true,
                tension: 0.35
            }]
        },
        options: { responsive: true, scales: { y: { min: 0, max: 100 } }, plugins: { legend: { display: false } } }
    });
}

function renderDepartments() {
    const q = ($("deptSearch").value || "").trim().toLowerCase();
    const rows = state.deptScores.filter(d => !q || d.department.toLowerCase().includes(q));
    $("departmentsTbody").innerHTML = rows.length ? rows.map((d, i) => `
        <tr>
            <td><strong>${esc(d.department)}</strong></td>
            <td>${d.activeEmployees}</td>
            <td><strong style="color:${d.color};">${d.score !== null ? `${d.score}/100` : "—"}</strong></td>
            <td><span class="badge" style="background:${d.color}22; color:${d.color};">${esc(d.classificationAr)}</span></td>
            <td>${d.pendingLeaves ?? 0}</td>
            <td><button type="button" class="btn btn-outline btn-sm" data-hs-action="inspect-dept" data-idx="${i}"><i class="fa-solid fa-eye"></i> عرض</button></td>
        </tr>
    `).join("") : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">لا توجد أقسام مسجلة.</td></tr>`;
}

function renderInsightsAndRisks() {
    $("posInsightsList").innerHTML = state.insights.positive.length
        ? state.insights.positive.map(i => `<div style="padding:10px; border-bottom:1px solid var(--border-color);"><strong>${esc(i.title)}</strong><div style="font-size:12px; color:var(--text-muted);">${esc(i.description)} (المصدر: ${esc(i.dataSource)})</div></div>`).join("")
        : `<div style="font-size:13px; color:var(--text-muted);">لا توجد نقاط قوة مسجلة بعد.</div>`;

    $("negInsightsList").innerHTML = state.insights.negative.length
        ? state.insights.negative.map(i => `<div style="padding:10px; border-bottom:1px solid var(--border-color);"><strong>${esc(i.title)}</strong><div style="font-size:12px; color:var(--text-muted);">${esc(i.description)} — <em>${esc(i.suggestedAction)}</em></div></div>`).join("")
        : `<div style="font-size:13px; color:var(--text-muted);">لا توجد نقاط ضعف حرجة حالياً.</div>`;

    $("risksList").innerHTML = state.risks.length
        ? state.risks.map(r => `<div style="padding:12px; border:1px solid var(--border-color); border-radius:10px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;"><div><strong>${esc(r.title)}</strong><div style="font-size:12px; color:var(--text-muted);">${esc(r.reason)} (${esc(r.category)})</div></div><span class="badge ${r.level === "Critical" ? "badge-low" : "badge-med"}">${r.level}</span></div>`).join("")
        : `<div style="font-size:13px; color:var(--text-muted);">لم يتم رصد مخاطر عالية في البيانات الحالية.</div>`;

    $("recsList").innerHTML = state.recommendations.length
        ? state.recommendations.map((rec, idx) => `
            <div style="padding:14px; border:1px solid var(--border-color); border-radius:10px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
                <div>
                    <strong>${esc(rec.problem)}</strong> <span class="badge badge-med">${esc(rec.priority)}</span>
                    <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">السبب: ${esc(rec.cause)} | الإجراء: ${esc(rec.action)}</div>
                    <div style="font-size:11px; color:var(--primary); margin-top:2px;">الأثر المتوقع: ${esc(rec.expectedImpact)} — القسم: ${esc(rec.department)}</div>
                </div>
                <button type="button" class="btn btn-primary btn-sm" data-hs-action="create-task" data-idx="${idx}"><i class="fa-solid fa-plus"></i> إنشاء مهمة (Task)</button>
            </div>`).join("")
        : `<div style="font-size:13px; color:var(--text-muted);">لا توجد توصيات عاجلة حالياً.</div>`;
}

function renderPlans() {
    $("plansTbody").innerHTML = state.plans.length ? state.plans.map(p => `
        <tr>
            <td><strong>${esc(p.issue_title)}</strong><div style="font-size:11px; color:var(--text-muted);">${esc(CATEGORY_META[p.category]?.nameAr || p.category)}</div></td>
            <td>${esc(p.action_plan)}<div style="font-size:11px; color:var(--text-muted);">${esc(p.owner_name || "—")}</div></td>
            <td>${p.baseline_score ?? "—"} ← <strong>${p.target_score}</strong> ← ${p.post_score ?? "—"}</td>
            <td>${p.progress_percent}%</td>
            <td>${esc(p.deadline || "—")}</td>
            <td><button type="button" class="btn btn-outline btn-sm" data-hs-action="update-plan" data-id="${esc(p.id)}" data-prog="${Number(p.progress_percent) || 0}">تحديث</button></td>
        </tr>
    `).join("") : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">لا توجد خطط تحسين مسجلة بعد.</td></tr>`;
}

function renderHistory() {
    $("historyTbody").innerHTML = state.history.length ? state.history.map(h => `
        <tr>
            <td>${esc(h.assessment_date)}</td>
            <td>${esc(h.assessment_period)}</td>
            <td><strong>${h.overall_score != null ? `${h.overall_score}/100` : "Insufficient Data"}</strong></td>
            <td>${esc(h.classification)}</td>
            <td>${esc(h.data_confidence)} (${h.confidence_percent}%)</td>
            <td>${esc(h.calculation_version)}</td>
            <td>${h.critical_count} / ${h.warning_count}</td>
        </tr>
    `).join("") : `<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">اضغط "حفظ تقييم الآن" لبدء تسجيل السجل التاريخي.</td></tr>`;
}

function renderSettings() {
    const w = state.settings.category_weights || DEFAULT_WEIGHTS;
    const en = state.settings.enabled_categories || DEFAULT_ENABLED;
    $("weightsFormGrid").innerHTML = Object.entries(CATEGORY_META).map(([key, meta]) => `
        <div class="form-group">
            <label>
                <input type="checkbox" class="cat-enable-chk" data-key="${key}" ${en[key] !== false ? "checked" : ""}>
                ${meta.nameAr} (%)
            </label>
            <input type="number" class="form-control cat-weight-inp" data-key="${key}" value="${w[key] ?? 0}" min="0" max="100">
        </div>
    `).join("");

    $("setMinDept").value = state.settings.min_dept_sample_size || 3;
    $("setAutoEnabled").value = String(state.settings.automation_enabled !== false);
    $("setOverallAlert").value = state.settings.overall_alert_threshold || 65;
    $("setCatAlert").value = state.settings.category_alert_threshold || 60;

    document.querySelectorAll(".cat-weight-inp, .cat-enable-chk").forEach(el => el.addEventListener("input", updateWeightSumBadge));
    updateWeightSumBadge();
}

function readWeightsFromForm() {
    const weights = {}, enabled = {};
    document.querySelectorAll(".cat-weight-inp").forEach(inp => { weights[inp.dataset.key] = Number(inp.value) || 0; });
    document.querySelectorAll(".cat-enable-chk").forEach(chk => { enabled[chk.dataset.key] = chk.checked; });
    return { weights, enabled };
}

function updateWeightSumBadge() {
    const { weights, enabled } = readWeightsFromForm();
    const check = validateWeights(weights, enabled);
    const b = $("weightSumBadge");
    b.textContent = `المجموع: ${check.sum}%`;
    b.className = `badge ${check.valid ? "badge-high" : "badge-low"}`;
}

function bindEvents() {
    document.querySelectorAll(".tab-btn").forEach(btn => btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`));
    }));

    $("companySelect").addEventListener("change", async (e) => { state.companyId = e.target.value; await loadAll(); });
    $("monthFilter").addEventListener("change", async (e) => { state.month = e.target.value; await loadAll(); });
    $("trendRange").addEventListener("change", renderTrendChart);
    $("deptSearch").addEventListener("input", renderDepartments);

    $("saveAssessmentBtn").addEventListener("click", async () => {
        const a = state.assessment;
        const today = new Date().toISOString().slice(0, 10);
        const idem = `${state.companyId}:${state.month}:${today}:${state.raw?.scoped_department || "all"}`;
        const { error } = await supabase.from("health_score_assessments").upsert({
            company_id: state.companyId,
            assessment_period: state.month,
            assessment_date: today,
            scope_department: state.raw?.scoped_department || "",
            overall_score: a.overallScore,
            classification: a.classification,
            category_scores: a.categories,
            category_weights: a.appliedWeights,
            department_scores: state.deptScores,
            data_confidence: a.dataConfidence.level,
            confidence_percent: a.dataConfidence.percent,
            critical_count: state.risks.filter(r => r.level === "Critical").length,
            warning_count: state.risks.filter(r => r.level === "High" || r.level === "Medium").length,
            opportunity_count: state.recommendations.length,
            issues_detected: state.risks,
            calculation_version: a.calculationVersion,
            idempotency_key: idem,
            assessed_by: state.user.id
        }, { onConflict: "company_id,idempotency_key" });

        if (error) return Swal.fire("خطأ", error.message, "error");

        // Trigger deduplicated Vexa Workflow Automation alerts if below thresholds
        await supabase.rpc("trigger_health_score_automation", {
            p_company_id: state.companyId,
            p_overall_score: a.overallScore,
            p_category_scores: a.categories
        });

        Swal.fire("تم حفظ التقييم", "تم حفظ النسخة التاريخية وتحديث التنبيهات المرتبطة بالأتمتة.", "success");
        await loadAll();
    });

    $("createPlanBtn").addEventListener("click", async () => {
        const cat = $("planCategory").value;
        const issue = $("planIssue").value.trim();
        if (!issue) return Swal.fire("تنبيه", "يرجى إدخال عنوان المشكلة.", "warning");
        const baseline = state.assessment?.categories?.[cat]?.score ?? null;
        const { error } = await supabase.from("health_improvement_plans").insert({
            company_id: state.companyId,
            category: cat,
            issue_title: issue,
            action_plan: $("planAction").value.trim(),
            target_score: Number($("planTarget").value) || 85,
            baseline_score: baseline,
            owner_name: $("planOwner").value.trim(),
            deadline: $("planDeadline").value || "",
            created_by: state.user.id
        });
        if (error) return Swal.fire("خطأ", error.message, "error");
        $("planIssue").value = "";
        $("planAction").value = "";
        Swal.fire("تم الحفظ", "تم إنشاء خطة التحسين وربطها بالنتيجة الحالية (Baseline).", "success");
        await loadAll();
    });

    $("saveSettingsBtn").addEventListener("click", async () => {
        const { weights, enabled } = readWeightsFromForm();
        const check = validateWeights(weights, enabled);
        if (!check.valid) {
            return Swal.fire("خطأ في الأوزان", `يجب أن يكون مجموع أوزان المؤشرات المفعّلة 100% بالضبط (المجموع الحالي: ${check.sum}%).`, "warning");
        }
        const { error } = await supabase.from("health_score_settings").upsert({
            company_id: state.companyId,
            category_weights: weights,
            enabled_categories: enabled,
            min_dept_sample_size: Number($("setMinDept").value) || 3,
            automation_enabled: $("setAutoEnabled").value === "true",
            overall_alert_threshold: Number($("setOverallAlert").value) || 65,
            category_alert_threshold: Number($("setCatAlert").value) || 60,
            updated_by: state.user.id,
            updated_at: Date.now()
        }, { onConflict: "company_id" });
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("تم الحفظ", "تم تحديث الأوزان والإعدادات بنجاح (دون تعديل التقييمات التاريخية السابقة).", "success");
        await loadAll();
    });

    $("langToggleBtn").addEventListener("click", () => {
        state.lang = state.lang === "ar" ? "en" : "ar";
        document.documentElement.lang = state.lang;
        document.documentElement.dir = state.lang === "ar" ? "rtl" : "ltr";
    });

    $("logoutBtn").addEventListener("click", async () => {
        await supabase.auth.signOut();
        window.location.href = "login.html";
    });

    document.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-hs-action]");
        if (!btn) return;
        const action = btn.dataset.hsAction;
        if (action === "inspect-dept") window.hsInspectDept(Number(btn.dataset.idx));
        else if (action === "create-task") window.hsCreateTaskFromRec(Number(btn.dataset.idx));
        else if (action === "update-plan") window.hsUpdatePlan(btn.dataset.id, Number(btn.dataset.prog) || 0);
    });
}

window.hsInspectDept = (idx) => {
    const d = state.deptScores[idx];
    if (!d) return;
    const sub = d.subScores || {};
    Swal.fire({
        title: `تفاصيل صحة قسم: ${esc(d.department)}`,
        html: `<div style="text-align:right; font-size:13px;">
            <p><strong>الموظفون النشطون:</strong> ${Number(d.activeEmployees) || 0}</p>
            <p><strong>النتيجة:</strong> ${d.score !== null ? `${Number(d.score)}/100 (${esc(d.classificationAr)})` : esc(d.classificationAr)}</p>
            <p><strong>الحضور:</strong> ${esc(sub.attendance ?? "—")} | <strong>الاستقرار:</strong> ${esc(sub.retention ?? "—")}</p>
            <p><strong>اكتمال الملفات:</strong> ${esc(sub.profiles ?? "—")} | <strong>تغطية الأداء:</strong> ${esc(sub.performance ?? "—")}</p>
        </div>`
    });
};

window.hsCreateTaskFromRec = async (idx) => {
    const rec = state.recommendations[idx];
    if (!rec) return;
    const today = new Date().toISOString().slice(0, 10);
    const { error } = await supabase.from("workflow_tasks").upsert({
        company_id: state.companyId,
        title: rec.taskTitle,
        description: `${rec.problem} — ${rec.action}`,
        priority: rec.priority === "urgent" ? "urgent" : "high",
        assigned_to: state.user.id,
        assigned_role: "hr",
        due_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        idempotency_key: `hs_rec:${state.companyId}:${rec.id}:${today}`
    }, { onConflict: "company_id,idempotency_key", ignoreDuplicates: true });
    if (error) return Swal.fire("خطأ", error.message, "error");
    Swal.fire("تم إنشاء المهمة", `تمت إضافة "${esc(rec.taskTitle)}" إلى مهام Vexa Workflow Automation.`, "success");
};

window.hsUpdatePlan = async (planId, curProg) => {
    const safeProg = Math.min(100, Math.max(0, Number(curProg) || 0));
    const { value: formValues } = await Swal.fire({
        title: "تحديث خطة التحسين",
        html: `<input id="swProg" type="number" min="0" max="100" value="${safeProg}" class="swal2-input" placeholder="نسبة الإنجاز %">
               <input id="swPost" type="number" min="0" max="100" class="swal2-input" placeholder="النتيجة بعد التنفيذ (اختياري)">`,
        showCancelButton: true,
        preConfirm: () => ({
            progress: Number(document.getElementById("swProg").value) || 0,
            post: document.getElementById("swPost").value ? Number(document.getElementById("swPost").value) : null
        })
    });
    if (!formValues) return;
    await supabase.from("health_improvement_plans").update({
        progress_percent: Math.min(100, Math.max(0, formValues.progress)),
        post_score: formValues.post,
        status: formValues.progress >= 100 ? "completed" : "in_progress",
        updated_at: Date.now()
    }).eq("id", planId);
    await loadAll();
};

init();
