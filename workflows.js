// ============================================================================
// Vexa Workflow Automation — UI Controller & Supabase Integration
// Zero service_role keys; enforces DB RLS & SECURITY DEFINER RPCs
// ============================================================================
import { supabase, requireAuth, isActiveEmployeeProfile, signOutAndRedirect } from "./supabase-init.js";
import {
    TRIGGER_REGISTRY,
    CONDITION_OPERATORS,
    ACTION_REGISTRY,
    WORKFLOW_TEMPLATES,
    validateWorkflowDefinition,
    executeWorkflow,
    buildIdempotencyKey,
    computeAutomationDashboardMetrics
} from "./workflow-engine.js";

const state = {
    user: null,
    role: "employee",
    companyId: "default-company",
    lang: "ar",
    companies: [],
    workflows: [],
    executions: [],
    approvals: [],
    tasks: [],
    settings: {
        automation_enabled: true,
        timezone: "Africa/Cairo",
        max_steps_per_workflow: 25,
        minutes_saved_per_run: 10,
        deduplicate_notifications: true,
        notify_on_failure: true,
        default_approval_sla_hours: 48,
        require_human_approval_sensitive: true
    },
    builderConditions: [],
    builderSteps: [],
    charts: { top: null, status: null }
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

function fmtTime(ms) {
    if (!ms) return "—";
    return new Date(Number(ms)).toLocaleString(state.lang === "ar" ? "ar-EG" : "en-US");
}

function triggerLabel(id) {
    const t = TRIGGER_REGISTRY.find(x => x.id === id);
    return t ? (state.lang === "ar" ? t.labelAr : t.labelEn) : id;
}

function actionLabel(id) {
    const a = ACTION_REGISTRY.find(x => x.id === id);
    return a ? (state.lang === "ar" ? a.labelAr : a.labelEn) : id;
}

// ----------------------------------------------------------------------------
// Initialization
// ----------------------------------------------------------------------------
async function init() {
    const auth = await requireAuth();
    if (!auth) return;
    state.user = auth.user;

    const { data: me } = await supabase
        .from("employees")
        .select("id, role, name, department, status")
        .eq("id", state.user.id)
        .maybeSingle();

    if (!isActiveEmployeeProfile(me)) {
        await Swal.fire("حساب غير نشط", "حسابك غير مفعل أو غير مسجل كموظف نشط.", "error");
        await signOutAndRedirect("login.html");
        return;
    }

    state.role = me.role || "employee";

    // Employees only see their own approvals & tasks; Admin/HR/Manager see full workspace
    if (state.role === "employee") {
        document.querySelectorAll('[data-tab="builder"], [data-tab="templates"], [data-tab="settings"]').forEach(el => el.style.display = "none");
        $("newWorkflowBtn").style.display = "none";
        $("runSchedulerBtn").style.display = "none";
        switchTab("approvals");
    } else if (state.role === "manager") {
        document.querySelectorAll('[data-tab="builder"], [data-tab="settings"]').forEach(el => el.style.display = "none");
        $("newWorkflowBtn").style.display = "none";
    }

    populateTriggerSelect();
    bindEvents();
    await loadCompanies();
    await loadAllData();
}

function populateTriggerSelect() {
    const sel = $("wfTrigger");
    const categories = [...new Set(TRIGGER_REGISTRY.map(t => t.category))];
    sel.innerHTML = categories.map(cat => {
        const opts = TRIGGER_REGISTRY.filter(t => t.category === cat)
            .map(t => `<option value="${t.id}">${escapeHtml(state.lang === "ar" ? t.labelAr : t.labelEn)} (${t.id})</option>`).join("");
        return `<optgroup label="${cat.toUpperCase()}">${opts}</optgroup>`;
    }).join("");
}

async function loadCompanies() {
    const { data } = await supabase.from("compliance_companies").select("id, name").order("name");
    state.companies = data?.length ? data : [{ id: "default-company", name: "الشركة الافتراضية" }];
    $("companySelect").innerHTML = state.companies.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");
    state.companyId = state.companies[0].id;
}

async function loadAllData() {
    const cid = state.companyId;
    const [wfRes, exRes, apRes, tkRes, setRes] = await Promise.all([
        supabase.from("workflows").select("*").eq("company_id", cid).order("updated_at", { ascending: false }),
        supabase.from("workflow_executions").select("*").eq("company_id", cid).order("started_at", { ascending: false }).limit(100),
        supabase.from("workflow_approvals").select("*").eq("company_id", cid).order("created_at", { ascending: false }).limit(100),
        supabase.from("workflow_tasks").select("*").eq("company_id", cid).order("created_at", { ascending: false }).limit(100),
        supabase.from("workflow_settings").select("*").eq("company_id", cid).maybeSingle()
    ]);

    state.workflows = wfRes.data || [];
    state.executions = exRes.data || [];
    state.approvals = apRes.data || [];
    state.tasks = tkRes.data || [];
    if (setRes.data) state.settings = { ...state.settings, ...setRes.data };

    renderDashboard();
    renderWorkflowsList();
    renderTemplates();
    renderApprovalsAndTasks();
    renderHistory();
    renderSettings();
}

// ----------------------------------------------------------------------------
// Tab 1: Dashboard & Workflow Cards
// ----------------------------------------------------------------------------
function renderDashboard() {
    const m = computeAutomationDashboardMetrics({
        workflows: state.workflows,
        executions: state.executions,
        approvals: state.approvals,
        tasks: state.tasks,
        minutesSavedPerRun: state.settings.minutes_saved_per_run
    });

    const cards = [
        { label: "إجمالي العمليات (Total Workflows)", val: m.totalWorkflows, icon: "fa-diagram-project", bg: "#eef2ff", col: "#4f46e5" },
        { label: "العمليات النشطة (Active)", val: m.activeWorkflows, icon: "fa-play", bg: "#dcfce7", col: "#10b981" },
        { label: "المتوقفة / المسودات (Inactive)", val: m.inactiveWorkflows, icon: "fa-pause", bg: "#f1f5f9", col: "#64748b" },
        { label: "التنفيذات الناجحة (Successful)", val: m.successfulExecutions, icon: "fa-circle-check", bg: "#dcfce7", col: "#16a34a" },
        { label: "التنفيذات الفاشلة (Failed)", val: m.failedExecutions, icon: "fa-triangle-exclamation", bg: "#fee2e2", col: "#ef4444" },
        { label: "موافقات قيد الانتظار (Pending)", val: m.pendingApprovals, icon: "fa-hourglass-half", bg: "#fef3c7", col: "#d97706" },
        { label: "مهام منشأة تلقائياً (Tasks)", val: m.tasksCreated, icon: "fa-list-check", bg: "#e0f2fe", col: "#0284c7" },
        { label: "الوقت الموفّر التقديري (Estimate)", val: `${m.timeSavedEstimate.estimatedHours} ساعة`, sub: `تقديري (${m.timeSavedEstimate.minutesPerRun} د/عملية) — ليس قياساً فعلياً`, icon: "fa-clock", bg: "#f3e8ff", col: "#7c3aed" }
    ];

    $("kpiGrid").innerHTML = cards.map(c => `
        <div class="kpi-card">
            <div class="kpi-top">
                <span class="kpi-label">${c.label}</span>
                <div class="kpi-icon" style="background:${c.bg}; color:${c.col};"><i class="fa-solid ${c.icon}"></i></div>
            </div>
            <div class="kpi-value">${c.val}</div>
            ${c.sub ? `<div class="kpi-sub">${c.sub}</div>` : ""}
        </div>
    `).join("");

    // Charts
    if (state.charts.top) state.charts.top.destroy();
    const topCtx = $("topWorkflowsChart").getContext("2d");
    state.charts.top = new Chart(topCtx, {
        type: "bar",
        data: {
            labels: m.topWorkflows.length ? m.topWorkflows.map(x => x[0]) : ["لا توجد بيانات بعد"],
            datasets: [{ label: "عدد التنفيذات", data: m.topWorkflows.length ? m.topWorkflows.map(x => x[1]) : [0], backgroundColor: "#4f46e5", borderRadius: 6 }]
        },
        options: { responsive: true, plugins: { legend: { display: false } } }
    });

    if (state.charts.status) state.charts.status.destroy();
    const stCtx = $("execStatusChart").getContext("2d");
    const waiting = state.executions.filter(e => e.status === "waiting_approval").length;
    state.charts.status = new Chart(stCtx, {
        type: "doughnut",
        data: {
            labels: ["ناجحة", "بانتظار موافقة", "فاشلة"],
            datasets: [{ data: [m.successfulExecutions, waiting, m.failedExecutions], backgroundColor: ["#10b981", "#f59e0b", "#ef4444"] }]
        },
        options: { responsive: true }
    });
}

function renderWorkflowsList() {
    const q = ($("wfSearchInput").value || "").trim().toLowerCase();
    const statusF = $("wfStatusFilter").value;
    const filtered = state.workflows.filter(w => {
        if (statusF !== "all" && w.status !== statusF) return false;
        if (q && !`${w.name} ${w.trigger_type} ${w.category}`.toLowerCase().includes(q)) return false;
        return true;
    });

    if (!filtered.length) {
        $("workflowsGrid").innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:30px; color:var(--text-muted);">لا توجد عمليات مسجلة بعد. ابدأ بإنشاء Workflow جديد أو تفعيل أحد القوالب الجاهزة.</div>`;
        return;
    }

    const canEdit = ["admin", "hr"].includes(state.role);
    $("workflowsGrid").innerHTML = filtered.map(w => `
        <div class="wf-card">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                <div>
                    <div style="font-weight:800; font-size:15px;">${escapeHtml(w.name)}</div>
                    <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${escapeHtml(w.description || "—")}</div>
                </div>
                <span class="badge badge-${w.status}">${w.status}</span>
            </div>
            <div style="font-size:12px; display:flex; gap:8px; flex-wrap:wrap;">
                <span class="badge badge-info"><i class="fa-solid fa-bolt"></i> ${escapeHtml(triggerLabel(w.trigger_type))}</span>
                <span class="badge badge-inactive">${(w.steps || []).length} خطوات</span>
            </div>
            <div style="font-size:11px; color:var(--text-muted);">آخر تعديل: ${fmtTime(w.updated_at)}</div>
            ${canEdit ? `
            <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
                <button type="button" class="btn btn-primary btn-sm" data-wf-action="run-manual" data-id="${escapeHtml(w.id)}"><i class="fa-solid fa-play"></i> تشغيل</button>
                <button type="button" class="btn btn-outline btn-sm" data-wf-action="edit" data-id="${escapeHtml(w.id)}"><i class="fa-solid fa-pen"></i> تعديل</button>
                <button type="button" class="btn btn-outline btn-sm" data-wf-action="toggle" data-id="${escapeHtml(w.id)}" data-status="${escapeHtml(w.status)}"><i class="fa-solid fa-power-off"></i> ${w.status === "active" ? "إيقاف" : "تفعيل"}</button>
                <button type="button" class="btn btn-danger btn-sm" data-wf-action="delete" data-id="${escapeHtml(w.id)}"><i class="fa-solid fa-trash"></i></button>
            </div>` : ""}
        </div>
    `).join("");
}

// ----------------------------------------------------------------------------
// Tab 2: Visual Drag & Drop Workflow Builder
// ----------------------------------------------------------------------------
function renderFlowPreview() {
    const trig = triggerLabel($("wfTrigger").value || "employee.created");
    const condCount = state.builderConditions.length;
    const nodes = [
        `<span class="flow-node"><i class="fa-solid fa-bolt" style="color:var(--primary)"></i> ${escapeHtml(trig)}</span>`
    ];
    if (condCount > 0) {
        nodes.push(`<span class="flow-arrow">→</span><span class="flow-node node-cond"><i class="fa-solid fa-filter" style="color:var(--warning)"></i> ${condCount} شروط (${$("condLogic").value})</span>`);
    }
    state.builderSteps.forEach((s, idx) => {
        const cls = s.type === "approval" ? "node-approval" : "";
        const icon = s.type === "approval" ? "fa-user-check" : "fa-gear";
        const brTag = s.branch && s.branch !== "always" ? ` [${s.branch.toUpperCase()}]` : "";
        nodes.push(`<span class="flow-arrow">→</span><span class="flow-node ${cls}"><i class="fa-solid ${icon}"></i> ${idx + 1}. ${escapeHtml(s.label || actionLabel(s.action_type))}${brTag}</span>`);
    });
    nodes.push(`<span class="flow-arrow">→</span><span class="flow-node node-end"><i class="fa-solid fa-flag-checkered" style="color:var(--success)"></i> End</span>`);
    $("flowPreview").innerHTML = nodes.join("");
}

function renderConditionsBuilder() {
    if (!state.builderConditions.length) {
        $("conditionsContainer").innerHTML = `<div style="font-size:12px; color:var(--text-muted);">لا توجد شروط مضافة (سيتم التنفيذ دائماً عند تحقق الحدث).</div>`;
        renderFlowPreview();
        return;
    }
    $("conditionsContainer").innerHTML = state.builderConditions.map((c, idx) => `
        <div class="cond-row">
            <input type="text" class="form-control" placeholder="الحقل (مثال: department, delay_minutes)" value="${escapeHtml(c.field)}" data-wf-change="cond" data-idx="${idx}" data-key="field">
            <select class="form-control" data-wf-change="cond" data-idx="${idx}" data-key="operator">
                ${CONDITION_OPERATORS.map(op => `<option value="${op.id}" ${c.operator === op.id ? "selected" : ""}>${op.labelAr}</option>`).join("")}
            </select>
            <input type="text" class="form-control" placeholder="القيمة" value="${escapeHtml(c.value)}" data-wf-change="cond" data-idx="${idx}" data-key="value">
            <input type="text" class="form-control" placeholder="القيمة 2 (لـ between)" value="${escapeHtml(c.value2 || "")}" data-wf-change="cond" data-idx="${idx}" data-key="value2">
            <button type="button" class="btn btn-danger btn-sm" data-wf-action="remove-cond" data-idx="${idx}"><i class="fa-solid fa-xmark"></i></button>
        </div>
    `).join("");
    renderFlowPreview();
}

let draggedStepIndex = null;

function renderStepsBuilder() {
    if (!state.builderSteps.length) {
        $("stepsContainer").innerHTML = `<div style="font-size:12px; color:var(--text-muted); padding:10px;">أضف خطوات تنفيذ (Actions) أو موافقات (Approvals) لبناء المسار.</div>`;
        renderFlowPreview();
        return;
    }

    $("stepsContainer").innerHTML = state.builderSteps.map((s, idx) => {
        const isApp = s.type === "approval";
        const actionOpts = ACTION_REGISTRY.filter(a => isApp ? a.category === "approval" : a.category !== "approval")
            .map(a => `<option value="${a.id}" ${s.action_type === a.id ? "selected" : ""}>${escapeHtml(a.labelAr)}</option>`).join("");

        return `
        <div class="step-item" draggable="true" data-idx="${idx}">
            <div class="drag-handle" title="اسحب لتغيير الترتيب"><i class="fa-solid fa-grip-vertical"></i></div>
            <div class="form-grid">
                <div class="form-group">
                    <label>الخطوة #${idx + 1} (${isApp ? "موافقة بشرية" : "إجراء تلقائي"})</label>
                    <select class="form-control" data-wf-change="step" data-idx="${idx}" data-key="action_type">${actionOpts}</select>
                </div>
                <div class="form-group">
                    <label>عنوان الخطوة</label>
                    <input type="text" class="form-control" value="${escapeHtml(s.label || "")}" data-wf-change="step" data-idx="${idx}" data-key="label">
                </div>
                <div class="form-group">
                    <label>المسار الشرطي (Branch)</label>
                    <select class="form-control" data-wf-change="step" data-idx="${idx}" data-key="branch">
                        <option value="always" ${s.branch === "always" ? "selected" : ""}>دائماً (Always)</option>
                        <option value="true" ${s.branch === "true" ? "selected" : ""}>عند تحقق الشروط (IF True)</option>
                        <option value="false" ${s.branch === "false" ? "selected" : ""}>عند عدم تحقق الشروط (ELSE False)</option>
                    </select>
                </div>
                ${isApp ? `
                <div class="form-group">
                    <label>مسؤول الموافقة / النمط</label>
                    <select class="form-control" data-wf-change="step-cfg" data-idx="${idx}" data-key="approver_role">
                        <option value="manager" ${(s.config?.approver_role) === "manager" ? "selected" : ""}>المدير المباشر (Manager)</option>
                        <option value="hr" ${(s.config?.approver_role) === "hr" ? "selected" : ""}>مدير الموارد البشرية (HR)</option>
                        <option value="admin" ${(s.config?.approver_role) === "admin" ? "selected" : ""}>مدير النظام (Admin)</option>
                    </select>
                </div>` : `
                <div class="form-group">
                    <label>المستهدف / الأولوية</label>
                    <select class="form-control" data-wf-change="step-cfg" data-idx="${idx}" data-key="assigned_role">
                        <option value="hr" ${(s.config?.assigned_role) === "hr" ? "selected" : ""}>HR</option>
                        <option value="manager" ${(s.config?.assigned_role) === "manager" ? "selected" : ""}>Department Manager</option>
                        <option value="employee" ${(s.config?.assigned_role) === "employee" ? "selected" : ""}>Employee</option>
                    </select>
                </div>`}
            </div>
            <button type="button" class="btn btn-danger btn-sm" data-wf-action="remove-step" data-idx="${idx}"><i class="fa-solid fa-trash"></i></button>
        </div>`;
    }).join("");

    // Bind HTML5 Drag & Drop reordering
    document.querySelectorAll("#stepsContainer .step-item").forEach(el => {
        el.addEventListener("dragstart", () => {
            draggedStepIndex = Number(el.dataset.idx);
            el.classList.add("dragging");
        });
        el.addEventListener("dragend", () => el.classList.remove("dragging"));
        el.addEventListener("dragover", e => e.preventDefault());
        el.addEventListener("drop", e => {
            e.preventDefault();
            const targetIdx = Number(el.dataset.idx);
            if (draggedStepIndex !== null && draggedStepIndex !== targetIdx) {
                const [moved] = state.builderSteps.splice(draggedStepIndex, 1);
                state.builderSteps.splice(targetIdx, 0, moved);
                renderStepsBuilder();
            }
            draggedStepIndex = null;
        });
    });
    renderFlowPreview();
}

function collectBuilderWorkflow(status) {
    const schedType = $("wfScheduleType").value;
    return {
        id: $("wfEditId").value || undefined,
        company_id: state.companyId,
        name: $("wfName").value.trim(),
        description: $("wfDesc").value.trim(),
        category: $("wfCategory").value,
        status,
        trigger_type: $("wfTrigger").value,
        conditions: {
            logic: $("condLogic").value,
            negate: $("condLogic").value === "NOT",
            rules: state.builderConditions
        },
        steps: state.builderSteps,
        schedule_config: schedType ? {
            schedule_type: schedType,
            offset_days: Number($("wfOffsetDays").value) || 30,
            run_time: $("wfRunTime").value || "09:00"
        } : null,
        updated_at: Date.now()
    };
}

async function saveBuilderWorkflow(status) {
    const wf = collectBuilderWorkflow(status);
    const check = validateWorkflowDefinition(wf, state.settings.max_steps_per_workflow);
    if (!check.valid) {
        return Swal.fire("تحقق من المدخلات والأمان", check.errors.join("<br>"), "warning");
    }

    let savedId = wf.id;
    if (wf.id) {
        const { error } = await supabase.from("workflows").update(wf).eq("id", wf.id);
        if (error) return Swal.fire("خطأ", error.message, "error");
    } else {
        delete wf.id;
        wf.created_by = state.user.id;
        wf.created_by_name = state.user.email || "";
        const { data, error } = await supabase.from("workflows").insert(wf).select("id").single();
        if (error) return Swal.fire("خطأ", error.message, "error");
        savedId = data.id;
    }

    // Sync schedule record if configured
    if (wf.schedule_config && savedId) {
        await supabase.from("workflow_schedules").delete().eq("workflow_id", savedId);
        await supabase.from("workflow_schedules").insert({
            company_id: state.companyId,
            workflow_id: savedId,
            schedule_type: wf.schedule_config.schedule_type,
            offset_days: wf.schedule_config.offset_days,
            run_time: wf.schedule_config.run_time,
            timezone: state.settings.timezone,
            is_active: status === "active"
        });
    }

    // Audit log
    await supabase.from("audit_logs").insert({
        actor_id: state.user.id,
        actor_role: state.role,
        action: wf.id ? "WORKFLOW_UPDATED" : "WORKFLOW_CREATED",
        entity_type: "workflows",
        entity_id: String(savedId),
        metadata: { name: wf.name, status }
    });

    Swal.fire("تم الحفظ", `تم حفظ العملية "${wf.name}" بحالة (${status}).`, "success");
    resetBuilder();
    await loadAllData();
    switchTab("dashboard");
}

async function runDryTest() {
    const wf = collectBuilderWorkflow("draft");
    const res = await executeWorkflow({
        workflow: wf,
        payload: { status: "active", department: "Sales", delay_minutes: 25, duration: 4, days_until_expiry: 15 },
        actorRole: state.role,
        isDryRun: true,
        maxSteps: state.settings.max_steps_per_workflow
    });
    const html = `
        <div style="text-align:right; font-size:13px;">
            <p><strong>الحالة:</strong> ${res.status} | <strong>تطابق الشروط:</strong> ${res.conditionMatched ? "نعم" : "لا"}</p>
            ${res.error_details ? `<p style="color:#dc2626;">${escapeHtml(res.error_details)}</p>` : ""}
            <ul style="margin-top:8px; padding-right:18px;">
                ${res.steps.map(s => `<li><strong>${escapeHtml(s.step_label)}</strong> — <em>${s.status}</em></li>`).join("")}
            </ul>
        </div>`;
    Swal.fire({ title: "نتيجة التجربة الآمنة (Dry-Run)", html, icon: res.status === "failed" ? "error" : "info" });
}

function resetBuilder() {
    $("wfEditId").value = "";
    $("builderHeading").textContent = "إنشاء Workflow جديد";
    $("wfName").value = "";
    $("wfDesc").value = "";
    $("wfCategory").value = "general";
    $("wfScheduleType").value = "";
    $("scheduleOffsetWrap").style.display = "none";
    $("condLogic").value = "AND";
    state.builderConditions = [];
    state.builderSteps = [];
    renderConditionsBuilder();
    renderStepsBuilder();
}

// ----------------------------------------------------------------------------
// Real Action Executor (Connected to Supabase Tables with Idempotency)
// ----------------------------------------------------------------------------
async function executeWorkflowReal(wf, payload = {}, existingStepLogs = [], existingExecId = null) {
    const idemKey = existingExecId
        ? payload._idemKey
        : buildIdempotencyKey(wf.id, wf.trigger_type, payload.entity_id || state.user.id, new Date().toISOString().slice(0, 16));

    const { data: hrUsers } = await supabase.from("employees").select("id, role, name").in("role", ["admin", "hr"]).limit(5);
    const defaultHrId = hrUsers?.[0]?.id || state.user.id;

    let execId = existingExecId;
    if (!execId) {
        const { data: exRow, error: exErr } = await supabase.from("workflow_executions").insert({
            company_id: state.companyId,
            workflow_id: wf.id,
            workflow_name: wf.name,
            trigger_event: wf.trigger_type,
            idempotency_key: idemKey,
            related_emp_id: payload.emp_id || state.user.id,
            related_emp_name: payload.emp_name || state.user.email || "",
            payload,
            status: "running",
            triggered_by: state.user.id
        }).select("id").single();

        if (exErr) {
            if (exErr.code === "23505") {
                return Swal.fire("تم منع التكرار", "تم تنفيذ هذه العملية مسبقاً بنفس مفتاح عدم التكرار (Idempotency Guard).", "info");
            }
            return Swal.fire("خطأ", exErr.message, "error");
        }
        execId = exRow.id;
    }

    const runRes = await executeWorkflow({
        workflow: wf,
        payload,
        actorRole: state.role,
        idempotencyKey: idemKey,
        existingStepLogs,
        maxSteps: state.settings.max_steps_per_workflow,
        actionHandler: async (step, pl, ctx) => {
            if (step.type === "approval" || step.action_type === "approval.request") {
                const slaHours = Number(step.config?.sla_hours || state.settings.default_approval_sla_hours || 48);
                await supabase.from("workflow_approvals").insert({
                    company_id: state.companyId,
                    execution_id: execId,
                    workflow_id: wf.id,
                    step_id: step.id,
                    level_order: Number(step.config?.level_order || 1),
                    approval_mode: step.config?.approval_mode || "single",
                    approver_role: step.config?.approver_role || "hr",
                    approver_id: defaultHrId,
                    related_emp_id: pl.emp_id || state.user.id,
                    related_emp_name: pl.emp_name || state.user.email || "",
                    summary: `${wf.name} — ${step.label}`,
                    status: "pending",
                    due_at: Date.now() + slaHours * 3600000
                });
                return { approval_created: true };
            }

            if (step.action_type.includes("task") || step.action_type === "employee.offboarding_checklist") {
                const dueDays = Number(step.config?.due_days || 3);
                const dueDate = new Date(Date.now() + dueDays * 86400000).toISOString().slice(0, 10);
                await supabase.from("workflow_tasks").upsert({
                    company_id: state.companyId,
                    execution_id: execId,
                    workflow_id: wf.id,
                    title: step.label || actionLabel(step.action_type),
                    description: `مهمة منشأة تلقائياً بواسطة ${wf.name}`,
                    priority: step.config?.priority || "medium",
                    assigned_to: defaultHrId,
                    assigned_role: step.config?.assigned_role || "hr",
                    related_emp_id: pl.emp_id || state.user.id,
                    related_emp_name: pl.emp_name || state.user.email || "",
                    due_date: dueDate,
                    idempotency_key: `task:${ctx.stepIdemKey}`
                }, { onConflict: "company_id,idempotency_key", ignoreDuplicates: true });
                return { task_created: true };
            }

            // Notification / Alert / Email log action
            await supabase.from("notifications").insert({
                user_id: defaultHrId,
                title: step.label || wf.name,
                body: step.config?.message || `تم تنفيذ إجراء (${actionLabel(step.action_type)}) عبر Vexa Workflow Automation.`,
                category: "announcement",
                target_section: "workflows"
            });
            return { notified: true };
        }
    });

    // Persist step logs idempotently
    for (const st of runRes.steps) {
        await supabase.from("workflow_execution_steps").upsert({
            company_id: state.companyId,
            execution_id: execId,
            step_id: st.step_id,
            step_order: st.step_order || 1,
            step_type: st.step_type || "action",
            action_type: st.action_type || "",
            step_label: st.step_label || "",
            step_idempotency_key: st.step_idempotency_key,
            status: st.status,
            result: st.result || {},
            error_message: st.error_message || "",
            completed_at: st.status === "waiting_approval" ? null : Date.now()
        }, { onConflict: "execution_id,step_idempotency_key" });
    }

    await supabase.from("workflow_executions").update({
        status: runRes.status,
        actions_executed: runRes.actions_executed,
        failed_actions: runRes.failed_actions,
        error_details: runRes.error_details || "",
        completed_at: runRes.completed_at
    }).eq("id", execId);

    Swal.fire("اكتمل التنفيذ", `حالة العملية: ${runRes.status} (تم تنفيذ ${runRes.actions_executed} إجراء).`, runRes.status === "failed" ? "error" : "success");
    await loadAllData();
}

// ----------------------------------------------------------------------------
// Tab 3: Templates
// ----------------------------------------------------------------------------
function renderTemplates() {
    $("templatesGrid").innerHTML = WORKFLOW_TEMPLATES.map(t => `
        <div class="wf-card">
            <div style="font-weight:800; font-size:15px;">${escapeHtml(t.nameAr)}</div>
            <div style="font-size:12px; color:var(--text-muted);">${escapeHtml(t.descriptionAr)}</div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <span class="badge badge-info"><i class="fa-solid fa-bolt"></i> ${escapeHtml(triggerLabel(t.trigger_type))}</span>
                <span class="badge badge-inactive">${t.steps.length} خطوات</span>
            </div>
            <div style="display:flex; gap:8px; margin-top:6px;">
                <button type="button" class="btn btn-primary btn-sm" data-wf-action="use-template" data-key="${escapeHtml(t.key)}" data-activate="true"><i class="fa-solid fa-play"></i> تفعيل مباشر</button>
                <button type="button" class="btn btn-outline btn-sm" data-wf-action="use-template" data-key="${escapeHtml(t.key)}" data-activate="false"><i class="fa-solid fa-pen"></i> تخصيص في المنشئ</button>
            </div>
        </div>
    `).join("");
}

// ----------------------------------------------------------------------------
// Tab 4: Approvals & Tasks
// ----------------------------------------------------------------------------
function renderApprovalsAndTasks() {
    $("approvalsTbody").innerHTML = state.approvals.length ? state.approvals.map(a => `
        <tr>
            <td><strong>${escapeHtml(a.summary)}</strong></td>
            <td>${escapeHtml(a.related_emp_name || "—")}</td>
            <td>المستوى ${a.level_order} (${escapeHtml(a.approval_mode)})</td>
            <td>${escapeHtml(a.approver_role)}</td>
            <td><span class="badge badge-${escapeHtml(a.status)}">${escapeHtml(a.status)}</span></td>
            <td>
                ${a.status === "pending" || a.status === "escalated" ? `
                    <button type="button" class="btn btn-success btn-sm" data-wf-action="decide-approval" data-id="${escapeHtml(a.id)}" data-decision="approved">اعتماد</button>
                    <button type="button" class="btn btn-danger btn-sm" data-wf-action="decide-approval" data-id="${escapeHtml(a.id)}" data-decision="rejected">رفض</button>
                ` : `<span style="font-size:11px; color:var(--text-muted);">${escapeHtml(a.decided_by_name || "—")}</span>`}
            </td>
        </tr>
    `).join("") : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">لا توجد طلبات موافقة حالياً.</td></tr>`;

    $("tasksTbody").innerHTML = state.tasks.length ? state.tasks.map(t => `
        <tr>
            <td><strong>${escapeHtml(t.title)}</strong><div style="font-size:11px; color:var(--text-muted);">${escapeHtml(t.description)}</div></td>
            <td>${escapeHtml(t.related_emp_name || "—")}</td>
            <td><span class="badge badge-${t.priority === "urgent" ? "urgent" : "info"}">${escapeHtml(t.priority)}</span></td>
            <td>${escapeHtml(t.due_date || "—")}</td>
            <td><span class="badge badge-${t.status === "completed" ? "completed" : "open"}">${escapeHtml(t.status)}</span></td>
            <td>
                ${t.status !== "completed" ? `<button type="button" class="btn btn-success btn-sm" data-wf-action="complete-task" data-id="${escapeHtml(t.id)}"><i class="fa-solid fa-check"></i> إنجاز</button>` : "مكتملة"}
            </td>
        </tr>
    `).join("") : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">لا توجد مهام تلقائية حالياً.</td></tr>`;
}

// ----------------------------------------------------------------------------
// Tab 5: Execution History & Safe Retry
// ----------------------------------------------------------------------------
function renderHistory() {
    $("historyTbody").innerHTML = state.executions.length ? state.executions.map(e => `
        <tr>
            <td><strong>${escapeHtml(e.workflow_name)}</strong></td>
            <td><span class="badge badge-info">${escapeHtml(e.trigger_event)}</span></td>
            <td>${escapeHtml(e.related_emp_name || "—")}</td>
            <td><span class="badge badge-${escapeHtml(e.status)}">${escapeHtml(e.status)}</span></td>
            <td>${e.actions_executed} / ${e.failed_actions}</td>
            <td>${fmtTime(e.started_at)}</td>
            <td style="display:flex; gap:6px;">
                <button type="button" class="btn btn-outline btn-sm" data-wf-action="view-timeline" data-id="${escapeHtml(e.id)}"><i class="fa-solid fa-timeline"></i> السجل</button>
                ${e.status === "failed" ? `<button type="button" class="btn btn-warning btn-sm" data-wf-action="retry-exec" data-id="${escapeHtml(e.id)}"><i class="fa-solid fa-rotate-right"></i> إعادة آمنة</button>` : ""}
            </td>
        </tr>
    `).join("") : `<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">لا توجد سجلات تنفيذ حتى الآن.</td></tr>`;
}

// ----------------------------------------------------------------------------
// Tab 6: Settings
// ----------------------------------------------------------------------------
function renderSettings() {
    $("setEnabled").value = String(state.settings.automation_enabled);
    $("setTimezone").value = state.settings.timezone || "Africa/Cairo";
    $("setMaxSteps").value = state.settings.max_steps_per_workflow || 25;
    $("setMinsSaved").value = state.settings.minutes_saved_per_run ?? 10;
    $("setSlaHours").value = state.settings.default_approval_sla_hours || 48;
    $("setDedup").value = String(state.settings.deduplicate_notifications);
}

// ----------------------------------------------------------------------------
// Event Binding & Window Handlers
// ----------------------------------------------------------------------------
function switchTab(tabName) {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tabName));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `tab-${tabName}`));
}

function bindEvents() {
    document.querySelectorAll(".tab-btn").forEach(btn => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
    $("companySelect").addEventListener("change", async (e) => { state.companyId = e.target.value; await loadAllData(); });
    $("wfSearchInput").addEventListener("input", renderWorkflowsList);
    $("wfStatusFilter").addEventListener("change", renderWorkflowsList);
    $("newWorkflowBtn").addEventListener("click", () => { resetBuilder(); switchTab("builder"); });
    $("resetBuilderBtn").addEventListener("click", resetBuilder);
    $("wfTrigger").addEventListener("change", renderFlowPreview);
    $("condLogic").addEventListener("change", renderFlowPreview);
    $("wfScheduleType").addEventListener("change", (e) => {
        $("scheduleOffsetWrap").style.display = e.target.value ? "flex" : "none";
    });
    $("addConditionBtn").addEventListener("click", () => {
        state.builderConditions.push({ field: "department", operator: "equals", value: "Sales", value2: "" });
        renderConditionsBuilder();
    });
    $("addActionStepBtn").addEventListener("click", () => {
        state.builderSteps.push({ id: `s_${Date.now()}`, type: "action", action_type: "notify.hr_manager", label: "إشعار HR Manager", branch: "always", config: { assigned_role: "hr" } });
        renderStepsBuilder();
    });
    $("addApprovalStepBtn").addEventListener("click", () => {
        state.builderSteps.push({ id: `a_${Date.now()}`, type: "approval", action_type: "approval.request", label: "موافقة المدير المباشر", branch: "always", config: { approval_mode: "sequential", approver_role: "manager", sla_hours: 48, level_order: 1 } });
        renderStepsBuilder();
    });
    $("saveDraftBtn").addEventListener("click", () => saveBuilderWorkflow("draft"));
    $("saveActiveBtn").addEventListener("click", () => saveBuilderWorkflow("active"));
    $("dryRunBtn").addEventListener("click", runDryTest);
    $("refreshHistoryBtn").addEventListener("click", loadAllData);

    $("runSchedulerBtn").addEventListener("click", async () => {
        const { data, error } = await supabase.rpc("run_due_workflow_schedules", { p_company_id: state.companyId });
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("اكتمل تشغيل المجدول", `التاريخ: ${data.run_date} (${data.timezone}) — العمليات المنفذة: ${data.executions_triggered}`, "success");
        await loadAllData();
    });

    $("escalateOverdueBtn").addEventListener("click", async () => {
        const { data, error } = await supabase.rpc("escalate_overdue_approvals", { p_company_id: state.companyId });
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("تم فحص المتأخرات", `تم تصعيد ${data.escalated_count} موافقة متأخرة.`, "info");
        await loadAllData();
    });

    $("saveSettingsBtn").addEventListener("click", async () => {
        const payload = {
            company_id: state.companyId,
            automation_enabled: $("setEnabled").value === "true",
            timezone: $("setTimezone").value,
            max_steps_per_workflow: Number($("setMaxSteps").value) || 25,
            minutes_saved_per_run: Number($("setMinsSaved").value) || 10,
            default_approval_sla_hours: Number($("setSlaHours").value) || 48,
            deduplicate_notifications: $("setDedup").value === "true",
            updated_by: state.user.id,
            updated_at: Date.now()
        };
        const { error } = await supabase.from("workflow_settings").upsert(payload, { onConflict: "company_id" });
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("تم الحفظ", "تم تحديث إعدادات محرك الأتمتة بنجاح.", "success");
        await loadAllData();
    });

    $("langToggleBtn").addEventListener("click", () => {
        state.lang = state.lang === "ar" ? "en" : "ar";
        document.documentElement.lang = state.lang;
        document.documentElement.dir = state.lang === "ar" ? "rtl" : "ltr";
        populateTriggerSelect();
        renderWorkflowsList();
        renderFlowPreview();
    });

    $("logoutBtn").addEventListener("click", async () => {
        await supabase.auth.signOut();
        window.location.href = "login.html";
    });

    document.addEventListener("click", (e) => {
        const el = e.target.closest("[data-wf-action]");
        if (!el) return;
        const action = el.dataset.wfAction;
        if (action === "run-manual") window.wfRunManual(el.dataset.id);
        else if (action === "edit") window.wfEdit(el.dataset.id);
        else if (action === "toggle") window.wfToggle(el.dataset.id, el.dataset.status);
        else if (action === "delete") window.wfDelete(el.dataset.id);
        else if (action === "remove-cond") window.wfRemoveCond(Number(el.dataset.idx));
        else if (action === "remove-step") window.wfRemoveStep(Number(el.dataset.idx));
        else if (action === "use-template") window.wfUseTemplate(el.dataset.key, el.dataset.activate === "true");
        else if (action === "decide-approval") window.wfDecideApproval(el.dataset.id, el.dataset.decision);
        else if (action === "complete-task") window.wfCompleteTask(el.dataset.id);
        else if (action === "view-timeline") window.wfViewTimeline(el.dataset.id);
        else if (action === "retry-exec") window.wfRetryExec(el.dataset.id);
    });

    document.addEventListener("change", (e) => {
        const el = e.target.closest("[data-wf-change]");
        if (!el) return;
        const kind = el.dataset.wfChange;
        const idx = Number(el.dataset.idx);
        const key = el.dataset.key;
        if (kind === "cond") window.wfUpdateCond(idx, key, el.value);
        else if (kind === "step") window.wfUpdateStep(idx, key, el.value);
        else if (kind === "step-cfg") window.wfUpdateStepCfg(idx, key, el.value);
    });
}

window.wfUpdateCond = (idx, key, val) => { state.builderConditions[idx][key] = val; renderFlowPreview(); };
window.wfRemoveCond = (idx) => { state.builderConditions.splice(idx, 1); renderConditionsBuilder(); };
window.wfUpdateStep = (idx, key, val) => { state.builderSteps[idx][key] = val; renderFlowPreview(); };
window.wfUpdateStepCfg = (idx, key, val) => { state.builderSteps[idx].config = { ...(state.builderSteps[idx].config || {}), [key]: val }; };
window.wfRemoveStep = (idx) => { state.builderSteps.splice(idx, 1); renderStepsBuilder(); };

window.wfEdit = (id) => {
    const wf = state.workflows.find(w => w.id === id);
    if (!wf) return;
    $("wfEditId").value = wf.id;
    $("builderHeading").textContent = `تعديل: ${wf.name}`;
    $("wfName").value = wf.name;
    $("wfDesc").value = wf.description || "";
    $("wfCategory").value = wf.category || "general";
    $("wfTrigger").value = wf.trigger_type;
    $("condLogic").value = wf.conditions?.logic || "AND";
    state.builderConditions = JSON.parse(JSON.stringify(wf.conditions?.rules || []));
    state.builderSteps = JSON.parse(JSON.stringify(wf.steps || []));
    if (wf.schedule_config?.schedule_type) {
        $("wfScheduleType").value = wf.schedule_config.schedule_type;
        $("wfOffsetDays").value = wf.schedule_config.offset_days || 30;
        $("wfRunTime").value = wf.schedule_config.run_time || "09:00";
        $("scheduleOffsetWrap").style.display = "flex";
    }
    renderConditionsBuilder();
    renderStepsBuilder();
    switchTab("builder");
};

window.wfToggle = async (id, currentStatus) => {
    const next = currentStatus === "active" ? "inactive" : "active";
    await supabase.from("workflows").update({ status: next, updated_at: Date.now() }).eq("id", id);
    await loadAllData();
};

window.wfDelete = async (id) => {
    const ok = await Swal.fire({ title: "حذف الـ Workflow؟", icon: "warning", showCancelButton: true, confirmButtonText: "حذف", cancelButtonText: "إلغاء" });
    if (!ok.isConfirmed) return;
    await supabase.from("workflows").delete().eq("id", id);
    await loadAllData();
};

window.wfRunManual = async (id) => {
    const wf = state.workflows.find(w => w.id === id);
    if (!wf) return;
    await executeWorkflowReal(wf, { status: "active", emp_id: state.user.id, emp_name: state.user.email });
};

window.wfUseTemplate = async (key, activateNow) => {
    const tpl = WORKFLOW_TEMPLATES.find(t => t.key === key);
    if (!tpl) return;
    if (activateNow) {
        const wf = {
            company_id: state.companyId,
            name: tpl.nameAr,
            description: tpl.descriptionAr,
            category: tpl.category,
            status: "active",
            trigger_type: tpl.trigger_type,
            conditions: tpl.conditions,
            steps: tpl.steps,
            schedule_config: tpl.schedule_config || null,
            is_template_instance: true,
            template_key: tpl.key,
            created_by: state.user.id,
            created_by_name: state.user.email || ""
        };
        const { error } = await supabase.from("workflows").insert(wf);
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("تم تفعيل القالب", `تمت إضافة وتفعيل "${tpl.nameAr}" بنجاح.`, "success");
        await loadAllData();
        switchTab("dashboard");
    } else {
        resetBuilder();
        $("wfName").value = tpl.nameAr;
        $("wfDesc").value = tpl.descriptionAr;
        $("wfCategory").value = tpl.category;
        $("wfTrigger").value = tpl.trigger_type;
        state.builderConditions = JSON.parse(JSON.stringify(tpl.conditions?.rules || []));
        state.builderSteps = JSON.parse(JSON.stringify(tpl.steps || []));
        if (tpl.schedule_config?.schedule_type) {
            $("wfScheduleType").value = tpl.schedule_config.schedule_type;
            $("wfOffsetDays").value = tpl.schedule_config.offset_days || 30;
            $("scheduleOffsetWrap").style.display = "flex";
        }
        renderConditionsBuilder();
        renderStepsBuilder();
        switchTab("builder");
    }
};

window.wfDecideApproval = async (approvalId, decision) => {
    const { value: note, isConfirmed } = await Swal.fire({
        title: decision === "approved" ? "تأكيد الاعتماد" : "تأكيد الرفض",
        input: "text",
        inputPlaceholder: "ملاحظة القرار (اختياري)",
        showCancelButton: true,
        confirmButtonText: "تأكيد",
        cancelButtonText: "إلغاء"
    });
    if (!isConfirmed) return;
    const { error } = await supabase.rpc("decide_workflow_approval", { p_approval_id: approvalId, p_decision: decision, p_note: note || "" });
    if (error) return Swal.fire("خطأ", error.message, "error");
    Swal.fire("تم تسجيل القرار", "تم تحديث حالة الموافقة وإشعار الموظف.", "success");
    await loadAllData();
};

window.wfCompleteTask = async (taskId) => {
    await supabase.from("workflow_tasks").update({ status: "completed", completed_at: Date.now() }).eq("id", taskId);
    await loadAllData();
};

window.wfViewTimeline = async (execId) => {
    const { data: steps } = await supabase.from("workflow_execution_steps").select("*").eq("execution_id", execId).order("step_order");
    const html = (steps || []).length
        ? `<div style="text-align:right; font-size:13px;">${steps.map(s => `<div style="padding:8px; border-bottom:1px solid #e2e8f0;"><strong>#${s.step_order} ${escapeHtml(s.step_label)}</strong> — <span class="badge badge-${s.status}">${s.status}</span>${s.error_message ? `<div style="color:#dc2626; font-size:12px;">${escapeHtml(s.error_message)}</div>` : ""}</div>`).join("")}</div>`
        : "لا توجد تفاصيل خطوات مسجلة.";
    Swal.fire({ title: "السجل الزمني للخطوات (Execution Timeline)", html, width: 620 });
};

window.wfRetryExec = async (execId) => {
    const ex = state.executions.find(e => e.id === execId);
    const wf = state.workflows.find(w => w.id === ex?.workflow_id);
    if (!ex || !wf) return;
    const { data: existingSteps } = await supabase.from("workflow_execution_steps").select("*").eq("execution_id", execId);
    await executeWorkflowReal(wf, { ...(ex.payload || {}), _idemKey: ex.idempotency_key }, existingSteps || [], execId);
};

init();
