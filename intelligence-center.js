// ============================================================================
// Vexa AI Intelligence Center — Phase 5 Controller
// Strictly Data-Driven; Zero LLM Forecast Fabrication; DB-Level RBAC Enforced
// ============================================================================
import { supabase, requireAuth, isActiveEmployeeProfile, signOutAndRedirect } from "./supabase-init.js";
import {
    MODEL_VERSION,
    timeBasedValidateAndForecast,
    detectStatisticalAnomalies,
    evaluateExplainableRisks,
    generatePhase5Recommendations,
    buildProactiveBriefing,
    runWhatIfSimulation,
    explainHealthScoreDelta
} from "./vexa-ai-predictive-engine.js";

const state = {
    user: null,
    role: "employee",
    companyId: "default-company",
    monthsBack: 12,
    raw: null,
    attForecast: null,
    payForecast: null,
    anomalies: [],
    risks: [],
    recs: [],
    briefing: null,
    lastSim: null,
    charts: { att: null, pay: null }
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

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
    if (state.role === "employee") {
        await Swal.fire("غير مصرح", "مركز الذكاء التنبؤي متاح للإدارة وHR ومديري الأقسام فقط.", "warning");
        window.location.href = "employee-portal.html";
        return;
    }

    if (state.role === "manager") {
        $("payrollForecastCard").style.display = "none";
        $("deptPayCol").style.display = "none";
        $("savePredictionsBtn").style.display = "none";
        $("saveSimBtn").style.display = "none";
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
    const { data, error } = await supabase.rpc("ai_p5_get_historical_series", {
        p_company_id: state.companyId,
        p_months_back: state.monthsBack
    });
    if (error) return Swal.fire("خطأ في جلب السلاسل التاريخية", error.message, "error");
    state.raw = data || {};

    const attPts = (state.raw.attendance_series || []).map(x => ({ label: x.month, value: Number(x.attendance_rate) }));
    const payPts = (state.raw.payroll_series || []).map(x => ({ label: x.month, value: Number(x.total_net) }));

    state.attForecast = timeBasedValidateAndForecast(attPts, { periodsAhead: 3, clampMax: 100 });
    state.payForecast = state.raw.can_view_payroll
        ? timeBasedValidateAndForecast(payPts, { periodsAhead: 3 })
        : { sufficient: false, confidenceLevel: "Restricted", reason: "تحليلات الرواتب مقتصرة على Admin وHR فقط." };

    state.anomalies = [
        ...detectStatisticalAnomalies(attPts, "Attendance"),
        ...(state.raw.can_view_payroll ? detectStatisticalAnomalies(payPts, "Payroll") : [])
    ];

    state.risks = evaluateExplainableRisks(state.raw, state.anomalies);
    state.recs = generatePhase5Recommendations(state.risks);
    state.briefing = buildProactiveBriefing(state.risks, state.recs, state.raw);

    renderProactiveAndOverview();
    renderForecastChartsAndAnomalies(attPts, payPts);
    renderExplainableRisks();
    renderRecommendations();
    renderDepartmentIntelligence();
    executeSimulation();
}

function renderProactiveAndOverview() {
    const b = state.briefing;
    $("briefingTitle").textContent = b.greetingAr;
    $("briefingSub").textContent = `لديك ${b.totalRisks} مخاطر مرصودة، ${b.newRecommendationsCount} توصيات جديدة، ${b.pendingLeaves} طلبات إجازة معلقة، و${b.expiringContracts30d} عقود تنتهي خلال 30 يوماً.`;

    const cards = [
        {
            title: "توقع الحضور (+1 شهر)",
            val: state.attForecast.sufficient ? `${state.attForecast.forecasts[0].predicted}%` : "Insufficient Historical Data",
            sub: state.attForecast.sufficient
                ? `نطاق: ${state.attForecast.forecasts[0].low}% – ${state.attForecast.forecasts[0].high}% | ثقة: ${state.attForecast.confidenceLevel} | MAPE: ${state.attForecast.validation.olsMape}%`
                : state.attForecast.reason
        },
        {
            title: "توقع الرواتب (+1 شهر)",
            val: state.payForecast.sufficient ? `${Number(state.payForecast.forecasts[0].predicted).toLocaleString()} ج.م` : state.payForecast.confidenceLevel,
            sub: state.payForecast.sufficient
                ? `ثقة: ${state.payForecast.confidenceLevel} | MAPE: ${state.payForecast.validation.olsMape}% (Baseline: ${state.payForecast.validation.baseMape}%)`
                : state.payForecast.reason
        },
        {
            title: "القوى العاملة والاحتفاظ",
            val: `${state.raw.workforce?.active_employees ?? 0} نشط`,
            sub: `حالات المغادرة هذا العام: ${state.raw.workforce?.exits_year ?? 0} (تحليل على مستوى الأقسام فقط)`
        }
    ];

    $("forecastSummaryGrid").innerHTML = cards.map(c => `
        <div class="card" style="margin-bottom:0;">
            <div style="font-size:12px; color:var(--text-muted); font-weight:700;">${c.title}</div>
            <div style="font-size:21px; font-weight:800; color:var(--vexa-blue-dark); margin:6px 0;">${c.val}</div>
            <div style="font-size:11.5px; color:var(--text-muted);">${esc(c.sub)}</div>
        </div>
    `).join("");

    $("proactiveList").innerHTML = b.topHighlights.length ? b.topHighlights.map((r, i) => `
        <div style="padding:12px; border:1px solid var(--border-color); border-radius:10px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div>
                <strong>${esc(r.title)}</strong> <span class="badge badge-${esc(r.level)}">${esc(r.level)}</span>
                <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">${esc(r.description)}</div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" class="btn btn-outline btn-sm" data-p5-action="alert-state" data-key="${esc(r.risk_key)}" data-status="read">تمت القراءة</button>
                <button type="button" class="btn btn-outline btn-sm" data-p5-action="alert-state" data-key="${esc(r.risk_key)}" data-status="snoozed">تأجيل 24س</button>
                <button type="button" class="btn btn-primary btn-sm" data-p5-action="create-task" data-idx="${i}">إنشاء مهمة</button>
            </div>
        </div>
    `).join("") : `<div style="color:var(--text-muted); font-size:13px;">لا توجد تنبيهات استباقية حرجة اليوم.</div>`;

    const hDelta = explainHealthScoreDelta(state.raw.health_snapshots || []);
    $("healthDeltaBox").innerHTML = hDelta.available
        ? `<p style="font-size:14px;"><strong>آخر نتيجة Health Score (${esc(hDelta.latestDate)}):</strong> ${esc(hDelta.latestScore)}/100 ${hDelta.delta !== null ? `(التغير: ${hDelta.delta >= 0 ? "+" : ""}${Number(hDelta.delta)})` : ""} | <span class="badge badge-info">Data Confidence: ${esc(hDelta.dataConfidence)}</span></p>
           <div style="margin-top:8px; font-size:12.5px; color:var(--text-muted);">${hDelta.drivers.length ? "أبرز المؤشرات المؤثرة: " + hDelta.drivers.map(d => `${esc(d.category)} (${d.delta >= 0 ? "+" : ""}${Number(d.delta)})`).join(" • ") : "لا يوجد تغيّر كبير مقارنة بالتقييم السابق."}</div>`
        : `<div style="font-size:13px; color:var(--text-muted);">${esc(hDelta.message)}</div>`;
}

function renderForecastChartsAndAnomalies(attPts, payPts) {
    if (state.charts.att) state.charts.att.destroy();
    const attLabels = [...attPts.map(p => p.label), ...(state.attForecast.forecasts || []).map(f => f.step)];
    const attHist = [...attPts.map(p => p.value), ...(state.attForecast.forecasts || []).map(() => null)];
    const attProj = [...attPts.map(() => null), ...(state.attForecast.forecasts || []).map(f => f.predicted)];

    state.charts.att = new Chart($("attForecastChart").getContext("2d"), {
        type: "line",
        data: {
            labels: attLabels.length ? attLabels : ["لا توجد بيانات"],
            datasets: [
                { label: "الحضور الفعلي %", data: attHist, borderColor: "#2563eb", tension: 0.3 },
                { label: "التوقع الإحصائي %", data: attProj, borderColor: "#06b6d4", borderDash: [6, 4], tension: 0.3 }
            ]
        },
        options: { responsive: true, scales: { y: { min: 0, max: 100 } } }
    });
    $("attValidationMeta").textContent = state.attForecast.sufficient
        ? `Model: ${MODEL_VERSION} | Trained: ${state.attForecast.trainedRange} | Walk-Forward MAPE: ${state.attForecast.validation.olsMape}% vs Baseline ${state.attForecast.validation.baseMape}%`
        : state.attForecast.reason;

    if (state.raw.can_view_payroll) {
        if (state.charts.pay) state.charts.pay.destroy();
        const pLabels = [...payPts.map(p => p.label), ...(state.payForecast.forecasts || []).map(f => f.step)];
        const pHist = [...payPts.map(p => p.value), ...(state.payForecast.forecasts || []).map(() => null)];
        const pProj = [...payPts.map(() => null), ...(state.payForecast.forecasts || []).map(f => f.predicted)];

        state.charts.pay = new Chart($("payForecastChart").getContext("2d"), {
            type: "bar",
            data: {
                labels: pLabels.length ? pLabels : ["لا توجد بيانات"],
                datasets: [
                    { label: "المصروف الفعلي (ج.م)", data: pHist, backgroundColor: "#10b981", borderRadius: 5 },
                    { label: "التوقع التقديري (ج.م)", data: pProj, backgroundColor: "#06b6d4", borderRadius: 5 }
                ]
            },
            options: { responsive: true }
        });
        $("payValidationMeta").textContent = state.payForecast.sufficient
            ? `Model: ${MODEL_VERSION} | Walk-Forward MAPE: ${state.payForecast.validation.olsMape}% vs Baseline ${state.payForecast.validation.baseMape}% | ${state.payForecast.limitations}`
            : state.payForecast.reason;
    }

    $("anomaliesList").innerHTML = state.anomalies.length ? state.anomalies.map(a => `
        <div style="padding:12px; border:1px solid #fde68a; background:#fffbeb; border-radius:10px; margin-bottom:10px;">
            <strong>${esc(a.metric)} (${esc(a.period)}) — Z-Score: ${a.zScore}</strong>
            <div style="font-size:12.5px; margin-top:4px;">${esc(a.statisticalReason)}</div>
            <div style="font-size:11.5px; color:#92400e; margin-top:3px;">${esc(a.note)}</div>
        </div>
    `).join("") : `<div style="font-size:13px; color:var(--text-muted);">لم يتم رصد شذوذ إحصائي (Z-Score ≥ 2.0) في السلاسل المتوفرة.</div>`;
}

function renderExplainableRisks() {
    $("risksContainer").innerHTML = state.risks.length ? state.risks.map((r, i) => `
        <div style="padding:14px; border:1px solid var(--border-color); border-radius:12px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div>
                <strong>${esc(r.title)}</strong> <span class="badge badge-${esc(r.level)}">${esc(r.level)}</span> <span class="badge badge-info">${esc(r.category)}</span>
                <div style="font-size:12.5px; color:var(--text-muted); margin-top:4px;">${esc(r.description)}</div>
            </div>
            <div style="display:flex; gap:6px;">
                <button type="button" class="btn btn-outline btn-sm" data-p5-action="explain-risk" data-idx="${i}"><i class="fa-solid fa-circle-question"></i> لماذا هذا التصنيف؟</button>
                <button type="button" class="btn btn-primary btn-sm" data-p5-action="create-task" data-idx="${i}"><i class="fa-solid fa-plus"></i> تحويل لمهمة</button>
            </div>
        </div>
    `).join("") : `<div style="font-size:13px; color:var(--text-muted);">لا توجد مخاطر مصنّفة حالياً في نطاق بياناتك.</div>`;
}

function renderRecommendations() {
    $("recsContainer").innerHTML = state.recs.length ? state.recs.map((rec, i) => `
        <div style="padding:14px; border:1px solid var(--border-color); border-radius:12px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div>
                <strong>${esc(rec.title)}</strong> <span class="badge badge-${esc(rec.priority)}">${esc(rec.priority)}</span>
                <div style="font-size:12.5px; color:var(--text-muted); margin-top:4px;">${esc(rec.description)}</div>
                <div style="font-size:11.5px; color:var(--vexa-blue-dark); margin-top:3px;">الأثر المتوقع: ${esc(rec.expected_impact)} | المدة المقترحة: ${esc(rec.suggested_timeline)} | المسؤول: ${esc(rec.responsible_role)}</div>
            </div>
            <div style="display:flex; gap:6px;">
                <button type="button" class="btn btn-success btn-sm" data-p5-action="rec-status" data-idx="${i}" data-status="accepted">قبول</button>
                <button type="button" class="btn btn-outline btn-sm" data-p5-action="rec-status" data-idx="${i}" data-status="rejected">رفض</button>
            </div>
        </div>
    `).join("") : `<div style="font-size:13px; color:var(--text-muted);">لا توجد توصيات جديدة حالياً.</div>`;
}

function renderDepartmentIntelligence() {
    const depts = state.raw.departments || [];
    $("deptsTbody").innerHTML = depts.length ? depts.map(d => {
        const active = Number(d.active_employees) || 0;
        const attRate = active > 0 ? Math.min(100, Math.round(((d.att_records_month || 0) / (active * 22)) * 1000) / 10) : 0;
        const lateRate = d.att_records_month > 0 ? Math.round(((d.late_records_month || 0) / d.att_records_month) * 1000) / 10 : 0;
        const turnRate = d.total_employees > 0 ? Math.round(((d.exits_year || 0) / d.total_employees) * 1000) / 10 : 0;
        return `<tr>
            <td><strong>${esc(d.department)}</strong></td>
            <td>${active}</td>
            <td>${attRate}%</td>
            <td>${lateRate}%</td>
            <td>${turnRate}%</td>
            <td>${d.pending_leaves || 0}</td>
            ${state.raw.can_view_payroll ? `<td>${Number(d.payroll_cost || 0).toLocaleString()} ج.م</td>` : ""}
        </tr>`;
    }).join("") : `<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">لا توجد أقسام مسجلة.</td></tr>`;
}

function executeSimulation() {
    const lastPay = (state.raw?.payroll_series || []).slice(-1)[0] || {};
    const lastAtt = (state.raw?.attendance_series || []).slice(-1)[0] || {};
    const sim = runWhatIfSimulation({
        currentHeadcount: state.raw?.workforce?.active_employees || 0,
        currentMonthlyPayroll: state.raw?.can_view_payroll ? (Number(lastPay.total_net) || 0) : 0,
        currentMonthlyOvertime: state.raw?.can_view_payroll ? (Number(lastPay.total_overtime) || 0) : 0,
        currentAbsenceRate: lastAtt.attendance_rate != null ? Math.max(0, 100 - Number(lastAtt.attendance_rate)) : 10,
        headcountGrowthPct: Number($("simHcPct").value) || 0,
        plannedHires: Number($("simHires").value) || 0,
        salaryRaisePct: Number($("simRaisePct").value) || 0,
        overtimeChangePct: Number($("simOtPct").value) || 0,
        absenceReductionPct: Number($("simAbsPct").value) || 0
    });
    state.lastSim = sim;

    $("simOutputBox").innerHTML = `
        <div class="grid-cards" style="margin-bottom:8px;">
            <div class="card" style="margin-bottom:0; background:#f8fafc;">
                <div style="font-size:12px; color:var(--text-muted);">القوى العاملة (الحالي ← المتوقع)</div>
                <div style="font-size:20px; font-weight:800;">${sim.baseline.headcount} ← ${sim.projected.headcount} (+${sim.delta.headcountDelta})</div>
            </div>
            ${state.raw?.can_view_payroll ? `
            <div class="card" style="margin-bottom:0; background:#f8fafc;">
                <div style="font-size:12px; color:var(--text-muted);">التكلفة الشهرية التقديرية</div>
                <div style="font-size:20px; font-weight:800;">${sim.projected.monthlyPayroll.toLocaleString()} ج.م</div>
                <div style="font-size:11px; color:var(--vexa-blue-dark);">الفرق الشهري: ${sim.delta.monthlyPayrollDelta >= 0 ? "+" : ""}${sim.delta.monthlyPayrollDelta.toLocaleString()} ج.م</div>
            </div>` : ""}
            <div class="card" style="margin-bottom:0; background:#f8fafc;">
                <div style="font-size:12px; color:var(--text-muted);">معدل الغياب التقديري</div>
                <div style="font-size:20px; font-weight:800;">${sim.baseline.absenceRate}% ← ${sim.projected.absenceRate}%</div>
            </div>
        </div>
        <div style="font-size:12px; color:var(--text-muted);">${esc(sim.disclaimer)} (مستوى الثقة: ${esc(sim.confidenceLevel)})</div>`;
}

function bindEvents() {
    document.querySelectorAll(".tab-btn").forEach(btn => btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`));
    }));
    $("companySelect").addEventListener("change", async (e) => { state.companyId = e.target.value; await loadAll(); });
    $("monthsRange").addEventListener("change", async (e) => { state.monthsBack = Number(e.target.value) || 12; await loadAll(); });
    $("runSimBtn").addEventListener("click", executeSimulation);

    $("saveSimBtn").addEventListener("click", async () => {
        if (!state.lastSim) return;
        const { error } = await supabase.from("ai_scenarios").insert({
            company_id: state.companyId,
            name: $("simName").value.trim() || "سيناريو What-If",
            assumptions: { hcPct: $("simHcPct").value, hires: $("simHires").value, raisePct: $("simRaisePct").value, otPct: $("simOtPct").value },
            baseline_snapshot: state.lastSim.baseline,
            projected_result: state.lastSim.projected,
            created_by: state.user.id
        });
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("تم حفظ السيناريو", "تم حفظ السيناريو بشكل منفصل تماماً عن البيانات التشغيلية.", "success");
    });

    $("savePredictionsBtn").addEventListener("click", async () => {
        const inserts = [];
        if (state.attForecast?.sufficient) {
            const f = state.attForecast.forecasts[0];
            inserts.push({
                company_id: state.companyId, prediction_type: "attendance", model_version: MODEL_VERSION,
                prediction_period: f.step, predicted_value: f.predicted, range_low: f.low, range_high: f.high,
                confidence_level: state.attForecast.confidenceLevel, mape_error: state.attForecast.validation.olsMape,
                baseline_mape: state.attForecast.validation.baseMape, beats_baseline: state.attForecast.validation.beatsBaseline,
                historical_points: state.attForecast.availablePoints, limitations: state.attForecast.limitations, created_by: state.user.id
            });
        }
        if (state.payForecast?.sufficient) {
            const f = state.payForecast.forecasts[0];
            inserts.push({
                company_id: state.companyId, prediction_type: "payroll", model_version: MODEL_VERSION,
                prediction_period: f.step, predicted_value: f.predicted, range_low: f.low, range_high: f.high,
                confidence_level: state.payForecast.confidenceLevel, mape_error: state.payForecast.validation.olsMape,
                baseline_mape: state.payForecast.validation.baseMape, beats_baseline: state.payForecast.validation.beatsBaseline,
                historical_points: state.payForecast.availablePoints, limitations: state.payForecast.limitations, created_by: state.user.id
            });
        }
        if (!inserts.length) return Swal.fire("بيانات تاريخية غير كافية", "لا توجد توقعات موثوقة كافية للحفظ حالياً (المطلوب ≥ 4 أشهر تاريخية).", "info");
        const { error } = await supabase.from("ai_predictions").insert(inserts);
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("تم الحفظ", `تم حفظ ${inserts.length} لقطة تنبؤية في السجل التاريخي (إصدار ${MODEL_VERSION}).`, "success");
    });

    $("logoutBtn").addEventListener("click", async (e) => {
        e.preventDefault();
        await supabase.auth.signOut();
        window.location.href = "login.html";
    });

    document.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-p5-action]");
        if (!btn) return;
        const action = btn.dataset.p5Action;
        if (action === "alert-state") window.p5AlertState(btn.dataset.key, btn.dataset.status);
        else if (action === "create-task") window.p5CreateTaskFromRisk(Number(btn.dataset.idx));
        else if (action === "explain-risk") window.p5ExplainRisk(Number(btn.dataset.idx));
        else if (action === "rec-status") window.p5SaveRecStatus(Number(btn.dataset.idx), btn.dataset.status);
    });
}

window.p5ExplainRisk = (idx) => {
    const r = state.risks[idx];
    if (!r) return;
    Swal.fire({
        title: `تفسير التصنيف (Explainable AI)`,
        html: `<div style="text-align:right; font-size:13px;">
            <p><strong>الخطر:</strong> ${esc(r.title)}</p>
            <p><strong>قاعدة التصنيف المستخدمة:</strong> ${esc(r.rule_used)}</p>
            <p><strong>البيانات الداعمة:</strong> <code>${esc(JSON.stringify(r.supporting_data))}</code></p>
            <p><strong>مستوى الثقة:</strong> ${esc(r.confidence_level)}</p>
            <p><strong>الإجراء المقترح:</strong> ${esc(r.suggested_action)}</p>
        </div>`
    });
};

window.p5CreateTaskFromRisk = async (idx) => {
    const r = state.risks[idx];
    if (!r) return;
    const { error } = await supabase.from("workflow_tasks").upsert({
        company_id: state.companyId,
        title: `معالجة خطر: ${r.title}`,
        description: `${r.description} — الإجراء: ${r.suggested_action}`,
        priority: r.level === "Critical" ? "urgent" : "high",
        assigned_to: state.user.id,
        assigned_role: "hr",
        due_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        idempotency_key: `p5_risk:${state.companyId}:${r.risk_key}`
    }, { onConflict: "company_id,idempotency_key", ignoreDuplicates: true });
    if (error) return Swal.fire("خطأ", error.message, "error");
    Swal.fire("تم إنشاء المهمة", "تم تحويل الخطر إلى مهمة في Vexa Workflow Automation (مع منع التكرار).", "success");
};

window.p5SaveRecStatus = async (idx, status) => {
    const rec = state.recs[idx];
    if (!rec) return;
    const { error } = await supabase.from("ai_recommendations").upsert({
        company_id: state.companyId, rec_key: rec.rec_key, title: rec.title, description: rec.description,
        related_insight: rec.related_insight, priority: rec.priority, expected_impact: rec.expected_impact,
        required_effort: rec.required_effort, suggested_timeline: rec.suggested_timeline,
        responsible_role: rec.responsible_role, affected_department: rec.affected_department,
        status, reviewed_by: state.user.id, updated_at: Date.now()
    }, { onConflict: "company_id,rec_key" });
    if (error) return Swal.fire("خطأ", error.message, "error");
    Swal.fire("تم التحديث", `تم تحديث حالة التوصية إلى (${status}).`, "success");
};

window.p5AlertState = async (alertKey, status) => {
    await supabase.from("ai_proactive_alerts").upsert({
        company_id: state.companyId, user_id: state.user.id, alert_key: alertKey,
        title: alertKey, status,
        snooze_until: status === "snoozed" ? Date.now() + 86400000 : null,
        updated_at: Date.now()
    }, { onConflict: "company_id,user_id,alert_key" });
    Swal.fire({ toast: true, position: "top-end", icon: "success", title: status === "snoozed" ? "تم التأجيل 24 ساعة" : "تم التحديث", showConfirmButton: false, timer: 1400 });
};

init();
