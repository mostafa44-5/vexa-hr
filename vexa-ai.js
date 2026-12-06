// ============================================================================
// Vexa AI — Frontend Controller (Conversations, RAG, Reports, Actions, Settings)
// Zero API keys in Frontend; all data reads & actions pass through DB RPCs.
// ============================================================================
import { supabase, requireAuth, isActiveEmployeeProfile, signOutAndRedirect } from "./supabase-init.js";
import {
    ROLE_SUGGESTED_QUESTIONS,
    generateAiInsights,
    processVexaAIMessage
} from "./vexa-ai-engine.js";
import { executePhase2HRQuery } from "./vexa-ai-query-engine.js";
import { buildKnowledgeAnswer, combineLiveHRAndPolicy } from "./vexa-kb-engine.js";
import { parsePhase4ActionIntent } from "./vexa-ai-action-engine.js";

const state = {
    user: null,
    role: "employee",
    companyId: "default-company",
    month: new Date().toISOString().slice(0, 7),
    lang: "ar",
    liveContext: {},
    settings: {
        ai_enabled: true,
        active_provider: "local_deterministic",
        model_name: "gemini-2.5-flash",
        daily_request_limit: 500,
        monthly_budget_usd: 25,
        retention_days: 90
    },
    conversations: [],
    activeConvId: null,
    messages: [],
    knowledgeDocs: [],
    usageLogs: [],
    usageSummary: null,
    actionHistory: [],
    actionSettings: { actions_enabled: true, confirmation_ttl_minutes: 10 }
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

async function init() {
    const auth = await requireAuth();
    if (!auth) return;
    state.user = auth.user;

    const { data: me } = await supabase.from("employees").select("id, role, name, department, status, company_id").eq("id", state.user.id).maybeSingle();
    if (!isActiveEmployeeProfile(me)) {
        await Swal.fire("حساب غير نشط", "حسابك غير مفعل أو غير مسجل كموظف نشط.", "error");
        await signOutAndRedirect("login.html");
        return;
    }
    state.role = me.role || "employee";
    state.companyId = (me.company_id || "").trim() || "default-company";

    // Role-based UI scoping (DB RLS enforces the same rules on backend)
    if (state.role === "employee") {
        $("mainSidebar").style.display = "none";
        document.querySelector(".main-content").style.marginRight = "0";
        document.querySelector(".main-content").style.width = "100%";
        $("backToPortalBtn").style.display = "inline-flex";
        $("kbUploadCard").style.display = "none";
        $("insightsTabBtn").style.display = "none";
        $("settingsTabBtn").style.display = "none";
        $("roleScopeSubtitle").textContent = "المساعد الشخصي للموظف — إجابات خاصة ببياناتك الشخصية وسياسات الشركة فقط";
    } else if (state.role === "manager") {
        $("kbUploadCard").style.display = "none";
        $("settingsTabBtn").style.display = "none";
        $("roleScopeSubtitle").textContent = `مساعد مدير القسم (${me?.department || "قسمك"}) — تحليل بيانات فريقك فقط دون بيانات الرواتب`;
    } else {
        $("roleScopeSubtitle").textContent = "مساعد الإدارة والموارد البشرية — تحليل فوري، تقارير، قاعدة معرفة RAG، ومهام مؤكدة";
    }

    $("monthFilter").value = state.month;
    renderSuggestedQuestions();
    bindEvents();
    await loadCompanies();
    await loadAll();
}

async function loadCompanies() {
    const { data } = await supabase.from("compliance_companies").select("id, name").order("name");
    const list = data?.length ? data : [{ id: state.companyId || "default-company", name: "الشركة الافتراضية" }];
    $("companySelect").innerHTML = list.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
    const preferred = list.find(c => c.id === state.companyId);
    state.companyId = preferred ? preferred.id : list[0].id;
    $("companySelect").value = state.companyId;
}


async function buildDirectFallbackContext() {
    const month = state.month;
    const prevDate = new Date(`${month}-01T00:00:00Z`);
    prevDate.setUTCMonth(prevDate.getUTCMonth() - 1);
    const prevPeriod = prevDate.toISOString().slice(0, 7);

    const [empRes, attRes, lvRes] = await Promise.all([
        (state.role === "admin" || state.role === "hr"
            ? supabase.from("employees").select("id, name, department, job_title, status, role, salary, base_salary").neq("role", "admin")
            : supabase.from("employees_directory").select("id, name, department, job_title, status, role").neq("role", "admin")),
        supabase.from("attendance").select("emp_id, emp_name, date, time").like("date", `${month}%`),
        supabase.from("leaves").select("emp_id, emp_name, type, start_date, duration, status")
    ]);

    const emps = empRes.data || [];
    const activeEmps = emps.filter(e => ["active", "نشط", ""].includes(String(e.status || "نشط")));
    const atts = attRes.data || [];
    const lvs = lvRes.data || [];
    const lateAtts = atts.filter(a => /^\d{2}:\d{2}/.test(a.time || "") && a.time > "09:15");
    const pendingLeaves = lvs.filter(l => /انتظار|pending/i.test(l.status || ""));

    const deptMap = {};
    for (const e of activeEmps) {
        const d = e.department || "غير مصنف";
        if (!deptMap[d]) deptMap[d] = { department: d, active_employees: 0, att_records: 0, late_records: 0 };
        deptMap[d].active_employees++;
    }
    const empDept = Object.fromEntries(emps.map(e => [e.id, e.department || "غير مصنف"]));
    const lateByEmp = {};
    for (const a of atts) {
        const d = empDept[a.emp_id];
        if (d && deptMap[d]) deptMap[d].att_records++;
        if (/^\d{2}:\d{2}/.test(a.time || "") && a.time > "09:15") {
            if (d && deptMap[d]) deptMap[d].late_records++;
            const key = a.emp_name || a.emp_id;
            if (!lateByEmp[key]) lateByEmp[key] = { name: key, department: d || "—", late_days: 0 };
            lateByEmp[key].late_days++;
        }
    }

    const canPayroll = ["admin", "hr"].includes(state.role);
    const totalBase = canPayroll ? activeEmps.reduce((s, e) => s + (Number(e.salary) || Number(e.base_salary) || 0), 0) : null;

    return {
        scope: state.role === "employee" ? "self" : state.role === "manager" ? "department" : "company",
        role: state.role,
        period: month,
        prev_period: prevPeriod,
        can_view_payroll: canPayroll,
        self: { id: state.user?.id, name: state.user?.email || "" },
        workforce: {
            total_employees: emps.length,
            active_employees: activeEmps.length,
            exits_year: 0,
            departments: Object.values(deptMap)
        },
        attendance: {
            current_records: atts.length,
            current_late: lateAtts.length,
            prev_records: 0,
            prev_late: 0,
            expected_days: activeEmps.length * 22,
            top_late: Object.values(lateByEmp).sort((a, b) => b.late_days - a.late_days).slice(0, 8)
        },
        leaves: { pending_requests: pendingLeaves.length },
        compliance: { expiring_contracts_30d: 0, missing_or_expired_docs: 0 },
        payroll: canPayroll ? { employees_paid: activeEmps.length, total_net_current: totalBase, total_net_prev: 0 } : null
    };
}

async function loadAll() {
    const cid = state.companyId;
    const [ctxRes, setRes, convRes, kbRes, usageRes, summaryRes] = await Promise.all([
        supabase.rpc("ai_query_hr_context", { p_company_id: cid, p_month: state.month }),
        supabase.from("ai_settings").select("*").eq("company_id", cid).maybeSingle(),
        supabase.from("ai_conversations").select("*").eq("company_id", cid).order("updated_at", { ascending: false }).limit(40),
        supabase.from("ai_knowledge_docs").select("*").eq("company_id", cid).order("updated_at", { ascending: false }),
        supabase.from("ai_usage_logs").select("*").eq("company_id", cid).order("created_at", { ascending: false }).limit(50),
        supabase.rpc("ai_get_usage_summary", { p_month: state.month })
    ]);

    state.liveContext = ctxRes.data || (await buildDirectFallbackContext());
    if (setRes.data) state.settings = { ...state.settings, ...setRes.data };
    state.conversations = convRes.data || [];
    state.knowledgeDocs = kbRes.data || [];
    state.usageLogs = usageRes.data || [];
    state.usageSummary = (!summaryRes?.error && summaryRes?.data) ? summaryRes.data : null;

    renderConversations();
    renderKnowledgeBase();
    renderInsights();
    renderSettingsAndUsage();
    await loadPhase4Actions();

    if (state.conversations.length && !state.activeConvId) {
        await selectConversation(state.conversations[0].id);
    } else if (!state.conversations.length) {
        renderMessages([]);
    }
}

function renderSuggestedQuestions() {
    const list = ROLE_SUGGESTED_QUESTIONS[state.role] || ROLE_SUGGESTED_QUESTIONS.employee;
    $("suggestedBar").innerHTML = list.map(q => `<button type="button" class="chip-btn" data-ai-action="ask-quick" data-question="${esc(q)}">${esc(q)}</button>`).join("");
}

function renderConversations() {
    const q = ($("convSearch").value || "").trim().toLowerCase();
    const list = state.conversations.filter(c => !q || (c.title || "").toLowerCase().includes(q));
    $("convList").innerHTML = list.length ? list.map(c => `
        <div class="conv-item ${c.id === state.activeConvId ? "active" : ""}" data-ai-action="select-conv" data-id="${esc(c.id)}">
            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(c.title)}</span>
            <button type="button" class="btn btn-outline btn-sm" style="padding:2px 6px;" data-ai-action="delete-conv" data-id="${esc(c.id)}"><i class="fa-solid fa-trash"></i></button>
        </div>
    `).join("") : `<div style="font-size:12px; color:var(--text-muted); text-align:center; padding:12px;">لا توجد محادثات محفوظة بعد.</div>`;
}

async function selectConversation(convId) {
    state.activeConvId = convId;
    renderConversations();
    const { data } = await supabase.from("ai_messages").select("*").eq("conversation_id", convId).order("created_at", { ascending: true });
    state.messages = data || [];
    renderMessages(state.messages);
}

function renderMessages(msgs) {
    const feed = $("messagesFeed");
    if (!msgs.length) {
        feed.innerHTML = `<div style="margin:auto; text-align:center; color:var(--text-muted); max-width:440px;">
            <i class="fa-solid fa-robot" style="font-size:40px; color:var(--vexa-turq); margin-bottom:10px;"></i>
            <h3 style="color:var(--text-dark); margin-bottom:6px;">أهلاً بك في Vexa AI</h3>
            <p style="font-size:13px;">اختر أحد الأسئلة المقترحة أعلاه أو اكتب سؤالك بالعربية أو الإنجليزية للحصول على تحليل فوري من بيانات شركتك الفعلية.</p>
        </div>`;
        return;
    }

    feed.innerHTML = msgs.map((m, idx) => {
        if (m.sender === "user") {
            return `<div class="msg msg-user">${esc(m.content)}</div>`;
        }
        const reportHtml = renderReportMetaHtml(m.report_meta);
        const chartHtml = m.chart_spec ? `<div class="ai-chart-wrap"><canvas id="ai-chart-${idx}" height="150"></canvas></div>` : "";
        const tableHtml = renderDataTableHtml(m.data_table, idx);
        const sourcesHtml = (m.sources || []).map(s => {
            const cls = s.type === "knowledge_base" ? "source-kb" : s.type === "security" ? "source-sec" : "";
            return `<span class="source-badge ${cls}">${esc(s.label)}</span>`;
        }).join("");

        const confirmHtml = m.pending_action && !m.pending_action.executed ? `
            <div class="confirm-card" id="confirm-${esc(m.id || idx)}">
                <div><strong><i class="fa-solid fa-shield-check"></i> تأكيد التنفيذ:</strong> ${esc(m.pending_action.summary)}</div>
                <div style="display:flex; gap:8px;">
                    <button type="button" class="btn btn-success btn-sm" data-ai-action="confirm-action" data-idx="${idx}"><i class="fa-solid fa-check"></i> تأكيد التنفيذ</button>
                    <button type="button" class="btn btn-outline btn-sm" data-ai-action="edit-action" data-idx="${idx}"><i class="fa-solid fa-pen"></i> تعديل التفاصيل</button>
                    <button type="button" class="btn btn-outline btn-sm" data-ai-action="cancel-action" data-idx="${idx}">إلغاء</button>
                </div>
            </div>` : "";

        return `
        <div class="msg msg-assistant" id="ai-msg-${idx}">
            <div>${esc(m.content)}</div>
            ${reportHtml}
            ${chartHtml}
            ${tableHtml}
            ${confirmHtml}
            <div class="msg-meta">
                ${sourcesHtml}
                <button type="button" class="btn btn-outline btn-sm" data-ai-action="copy-msg" data-idx="${idx}"><i class="fa-solid fa-copy"></i> نسخ</button>
                ${m.data_table?.length ? `
                    <button type="button" class="btn btn-outline btn-sm" data-ai-action="export-excel" data-idx="${idx}"><i class="fa-solid fa-file-excel"></i> Excel</button>
                    <button type="button" class="btn btn-outline btn-sm" data-ai-action="export-pdf" data-idx="${idx}"><i class="fa-solid fa-file-pdf"></i> PDF</button>
                ` : ""}
            </div>
        </div>`;
    }).join("");
    if (typeof Chart !== "undefined") {
        msgs.forEach((m, idx) => {
            if (!m.chart_spec) return;
            const canvas = document.getElementById(`ai-chart-${idx}`);
            if (!canvas) return;
            const palette = ["#2563eb", "#06b6d4", "#10b981", "#f59e0b", "#8b5cf6", "#ef4444", "#ec4899"];
            new Chart(canvas.getContext("2d"), {
                type: m.chart_spec.type || "bar",
                data: {
                    labels: m.chart_spec.labels || [],
                    datasets: [{
                        label: m.chart_spec.title || "Vexa AI",
                        data: m.chart_spec.values || [],
                        backgroundColor: m.chart_spec.type === "pie" ? palette : "#2563eb",
                        borderColor: "#06b6d4",
                        borderRadius: 6
                    }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: m.chart_spec.type === "pie" } } }
            });
        });
    }
    feed.scrollTop = feed.scrollHeight;
}



async function queryPhase3KnowledgeBase(question) {
    try {
        const { data: embeddingResult, error: embeddingError } = await supabase.functions.invoke("vexa-kb-embed", {
            body: { mode: "query", texts: [question] }
        });
        if (embeddingError || !embeddingResult?.ok || !Array.isArray(embeddingResult.embeddings?.[0])) {
            // Keyword retrieval remains available if the embedding provider is temporarily unavailable.
            console.warn("Vexa KB query embedding unavailable; using keyword fallback.", embeddingError || embeddingResult?.error);
        }
        const queryEmbedding = Array.isArray(embeddingResult?.embeddings?.[0]) ? embeddingResult.embeddings[0] : null;
        const { data, error } = await supabase.rpc("kb_hybrid_search", {
            p_company_id: state.companyId,
            p_query: question,
            p_query_embedding: queryEmbedding,
            p_top_k: 5
        });
        if (error || !Array.isArray(data) || !data.length) return { found: false, citations: [] };
        return buildKnowledgeAnswer(question, data);
    } catch {
        return { found: false, citations: [] };
    }
}

async function runPhase2Tool(toolName, params) {
    if (toolName === "get_employee_statistics") {
        const { data, error } = await supabase.rpc("ai_p2_get_employee_statistics", {
            p_company_id: params.company_id, p_month: params.month, p_department: params.department
        });
        if (error) throw error;
        return data;
    }
    if (toolName === "get_attendance_summary") {
        const { data, error } = await supabase.rpc("ai_p2_get_attendance_summary", {
            p_company_id: params.company_id, p_month: params.month, p_department: params.department, p_min_absent: params.min_absent || 3
        });
        if (error) throw error;
        return data;
    }
    if (toolName === "get_leave_statistics") {
        const { data, error } = await supabase.rpc("ai_p2_get_leave_statistics", {
            p_company_id: params.company_id, p_month: params.month, p_department: params.department
        });
        if (error) throw error;
        return data;
    }
    if (toolName === "get_payroll_summary") {
        const { data, error } = await supabase.rpc("ai_p2_get_payroll_summary", {
            p_company_id: params.company_id, p_month: params.month, p_prev_month: params.prev_month
        });
        if (error) throw error;
        return data;
    }
    if (toolName === "compare_periods") {
        const { data, error } = await supabase.rpc("ai_p2_compare_periods", {
            p_company_id: params.company_id, p_mode: params.mode || "month_vs_month",
            p_period_a: params.month, p_period_b: params.prev_month, p_department: params.department
        });
        if (error) throw error;
        return data;
    }
    return null;
}

function renderReportMetaHtml(meta) {
    if (!meta) return "";
    const kpisHtml = (meta.kpis || []).length
        ? `<div class="ai-kpi-strip">${meta.kpis.map(k => `<div class="ai-kpi-mini"><div class="k-lbl">${esc(k.label)}</div><div class="k-val">${esc(k.value)}</div></div>`).join("")}</div>`
        : "";
    return `<div class="ai-report-box">
        <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px; font-size:12px;">
            <strong><i class="fa-solid fa-file-lines" style="color:var(--vexa-blue)"></i> ${esc(meta.title)}</strong>
            <span style="color:var(--text-muted);">الفترة: ${esc(meta.period)} | السجلات: ${esc(meta.recordCount ?? "—")}</span>
        </div>
        ${kpisHtml}
        ${meta.method ? `<div style="font-size:11px; color:var(--text-muted); margin-top:6px;">المنهجية: ${esc(meta.method)}</div>` : ""}
    </div>`;
}

function renderDataTableHtml(rows, idx) {
    if (!Array.isArray(rows) || !rows.length) return "";
    const cols = Object.keys(rows[0]);
    return `<div class="table-wrap" id="ai-table-${idx}"><table>
        <thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(r => `<tr>${cols.map(c => `<td>${esc(r[c])}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`;
}

async function sendUserMessage(text) {
    const q = String(text || "").trim();
    if (!q) return;
    if (!state.settings.ai_enabled) {
        return Swal.fire("Vexa AI معطّل", "تم إيقاف المساعد الذكي حالياً من إعدادات الشركة.", "info");
    }

    const t0 = performance.now();
    // Ensure active conversation exists
    if (!state.activeConvId) {
        const { data: conv, error } = await supabase.from("ai_conversations").insert({
            company_id: state.companyId,
            user_id: state.user.id,
            title: q.slice(0, 48)
        }).select("*").single();
        if (error) return Swal.fire("خطأ", error.message, "error");
        state.conversations.unshift(conv);
        state.activeConvId = conv.id;
        renderConversations();
    }

    // Persist user message
    const userMsg = { company_id: state.companyId, conversation_id: state.activeConvId, user_id: state.user.id, sender: "user", content: q };
    await supabase.from("ai_messages").insert(userMsg);
    state.messages.push(userMsg);
    renderMessages(state.messages);

    // Show thinking indicator
    const feed = $("messagesFeed");
    const thinkingEl = document.createElement("div");
    thinkingEl.className = "msg msg-assistant";
    thinkingEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> جاري تحليل بيانات الشركة الفعلية...`;
    feed.appendChild(thinkingEl);
    feed.scrollTop = feed.scrollHeight;

    // Refresh live context so operational data is ALWAYS fresh (never stale memory!)
    const { data: freshCtx } = await supabase.rpc("ai_query_hr_context", { p_company_id: state.companyId, p_month: state.month });
    state.liveContext = freshCtx || (await buildDirectFallbackContext());

    const activeConv = state.conversations.find(c => c.id === state.activeConvId);
    const externalCall = state.settings.active_provider !== "local_deterministic"
        ? async ({ question, ragSnippets, minimalContext }) => {
            const clientRequestId = (globalThis.crypto?.randomUUID
                ? globalThis.crypto.randomUUID()
                : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
            const { data, error } = await supabase.functions.invoke("vexa-ai-proxy", {
                body: {
                    question,
                    minimal_context: minimalContext,
                    rag_snippets: ragSnippets,
                    client_request_id: clientRequestId
                }
            });
            if (error) throw error;
            return data;
        }
        : null;

    // Phase 4: Intelligent Action Proposal with Single-Use Expiring Confirmation Token
    const p4Intent = parsePhase4ActionIntent(q, state.liveContext?.workforce?.directory_sample || []);
    if (p4Intent?.blocked) {
        thinkingEl.remove();
        const secMsg = { company_id: state.companyId, conversation_id: state.activeConvId, user_id: state.user.id, sender: "assistant", content: p4Intent.reason, sources: [{ type: "security", label: "Phase 4 Restricted Action Guard" }] };
        state.messages.push(secMsg);
        renderMessages(state.messages);
        return;
    }
    if (p4Intent?.action_type) {
        try {
            const { data: prop, error: propErr } = await supabase.rpc("ai_p4_propose_action", {
                p_company_id: state.companyId,
                p_action_type: p4Intent.action_type,
                p_target_emp_id: p4Intent.target_emp_id || null,
                p_params: p4Intent.params || {},
                p_idempotency_key: `${p4Intent.action_type}:${state.user.id}:${Date.now()}`
            });
            if (!propErr && prop?.ok) {
                thinkingEl.remove();
                const expTime = new Date(Number(prop.expires_at)).toLocaleTimeString("ar-EG");
                const stepsTxt = (prop.steps_plan || []).length ? "\nالخطوات:\n" + prop.steps_plan.map(s => `${s.step}. ${s.label}`).join("\n") : "";
                const curTxt = Object.keys(prop.current_data || {}).length ? `\nالبيانات الحالية: ${JSON.stringify(prop.current_data)}` : "";
                const aiActionMsg = {
                    company_id: state.companyId, conversation_id: state.activeConvId, user_id: state.user.id, sender: "assistant",
                    content: `ملخص العملية المقترحة (تأكيد مطلوب قبل ${expTime}):\n- العملية: ${prop.action_label}\n- المستهدف: ${prop.target_emp_name || "الحساب/الشركة"}${curTxt}\n- التفاصيل الجديدة: ${JSON.stringify(prop.requested_params)}${stepsTxt}`,
                    sources: [{ type: "action", label: "Phase 4 Single-Use Confirmation Token" }],
                    pending_action: {
                        phase4: true,
                        confirmation_token: prop.confirmation_token,
                        action_type: prop.action_type,
                        summary: prop.action_label,
                        params: prop.requested_params
                    }
                };
                const { data: savedP4 } = await supabase.from("ai_messages").insert(aiActionMsg).select("*").single();
                state.messages.push(savedP4 || aiActionMsg);
                renderMessages(state.messages);
                await loadPhase4Actions();
                return;
            }
        } catch (e) {
            console.warn("[Phase 4 propose fallback]:", e?.message || e);
        }
    }

    const knownDepts = (state.liveContext?.workforce?.departments || []).map(d => d.department);
    const p2Reply = await executePhase2HRQuery({
        question: q,
        role: state.role,
        companyId: state.companyId,
        defaultMonth: state.month,
        conversationContext: activeConv?.context_state || {},
        knownDepartments: knownDepts,
        toolExecutor: runPhase2Tool
    });

    const asksPolicy = /سياسة|لائحة|قواعد|إجراءات|دليل|policy|handbook|procedure|rules/i.test(q);
    let reply = null;

    if (asksPolicy && p2Reply?.handled) {
        // Hybrid Phase 2 (Live HR) + Phase 3 (Approved Company Policy)
        const kbAns = await queryPhase3KnowledgeBase(q);
        const merged = combineLiveHRAndPolicy({ policyResult: kbAns, liveHRResult: p2Reply });
        reply = {
            answer: merged.answer,
            dataTable: merged.dataTable,
            chartSpec: merged.chartSpec,
            reportMeta: p2Reply.reportMeta,
            sources: [
                ...(kbAns.citations || []).map(c => ({ type: "knowledge_base", label: `${c.title} — ص${c.page_number} (v${c.version_number} • ${c.approval_status})` })),
                ...(p2Reply.sources || [])
            ],
            nextContext: p2Reply.nextContext
        };
    } else if (asksPolicy) {
        const kbAns = await queryPhase3KnowledgeBase(q);
        if (kbAns.found) {
            reply = {
                answer: kbAns.answer,
                dataTable: null,
                chartSpec: null,
                reportMeta: null,
                sources: kbAns.citations.map(c => ({ type: "knowledge_base", label: `${c.title} — ص${c.page_number} (v${c.version_number} • ${c.approval_status})` })),
                nextContext: activeConv?.context_state || {}
            };
        }
    }

    if (!reply) {
        reply = p2Reply?.handled ? p2Reply : await processVexaAIMessage({
            question: q,
            liveContext: state.liveContext,
            knowledgeDocs: state.knowledgeDocs,
            conversationContext: activeConv?.context_state || {},
            externalProviderCall: externalCall
        });
    }

    thinkingEl.remove();

    const aiMsg = {
        company_id: state.companyId,
        conversation_id: state.activeConvId,
        user_id: state.user.id,
        sender: "assistant",
        content: reply.answer,
        data_table: reply.dataTable,
        chart_spec: reply.chartSpec || null,
        report_meta: reply.reportMeta || null,
        sources: reply.sources || [],
        pending_action: reply.pendingAction,
        provider: reply.provider || "local_deterministic",
        tokens_used: reply.tokensUsed || 0
    };

    const { data: savedAi } = await supabase.from("ai_messages").insert(aiMsg).select("*").single();
    state.messages.push(savedAi || aiMsg);

    // Update conversation context_state & timestamp
    await supabase.from("ai_conversations").update({
        context_state: reply.nextContext || {},
        updated_at: Date.now()
    }).eq("id", state.activeConvId);

    if (activeConv) activeConv.context_state = reply.nextContext || {};

    // Log zero-cost local telemetry exclusively via locked server-side RPC (B-2)
    if ((reply.provider || "local_deterministic") === "local_deterministic") {
        await supabase.rpc("ai_log_local_telemetry", {
            p_latency_ms: Math.max(0, Math.round(performance.now() - t0))
        });
    }

    renderMessages(state.messages);
}

// ----------------------------------------------------------------------------
// Knowledge Base, Insights, Settings & Usage
// ----------------------------------------------------------------------------
function renderKnowledgeBase() {
    const q = ($("kbSearchInput").value || "").trim().toLowerCase();
    const list = state.knowledgeDocs.filter(d => !q || `${d.title} ${d.category} ${d.content_text}`.toLowerCase().includes(q));
    const canEdit = ["admin", "hr"].includes(state.role);
    $("kbTbody").innerHTML = list.length ? list.map(d => `
        <tr>
            <td><strong>${esc(d.title)}</strong></td>
            <td><span class="source-badge source-kb">${esc(d.category)}</span></td>
            <td style="max-width:340px; font-size:12px; color:var(--text-muted);">${esc((d.content_text || "").slice(0, 140))}...</td>
            <td>${canEdit ? `<button type="button" class="btn btn-danger btn-sm" data-ai-action="delete-kb" data-id="${esc(d.id)}"><i class="fa-solid fa-trash"></i></button>` : "قراءة"}</td>
        </tr>
    `).join("") : `<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">لا توجد وثائق مضافة في قاعدة المعرفة بعد.</td></tr>`;
}

function renderInsights() {
    const list = generateAiInsights(state.liveContext);
    $("aiInsightsContainer").innerHTML = list.length ? list.map(ins => `
        <div style="padding:14px; border:1px solid var(--border-color); border-radius:12px; margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <strong>${esc(ins.title)}</strong>
                <span class="source-badge">${esc(ins.category)} | ${esc(ins.period)}</span>
            </div>
            <p style="font-size:13px; color:var(--text-muted); margin:6px 0;">${esc(ins.description)} (${esc(ins.evidence)})</p>
            <div style="font-size:12px; color:var(--vexa-blue-dark);"><strong>التوصية:</strong> ${esc(ins.recommendation)}</div>
        </div>
    `).join("") : `<div style="color:var(--text-muted); font-size:13px;">لا توجد تنبيهات أو رؤى غير طبيعية في البيانات الحالية.</div>`;
}


async function loadPhase4Actions() {
    try {
        const [histRes, setRes] = await Promise.all([
            supabase.from("ai_action_requests").select("*").eq("company_id", state.companyId).order("requested_at", { ascending: false }).limit(50),
            supabase.from("ai_action_settings").select("*").eq("company_id", state.companyId).maybeSingle()
        ]);
        state.actionHistory = histRes.data || [];
        if (setRes.data) state.actionSettings = setRes.data;
        renderPhase4Dashboard();
    } catch {
        // Phase 4 SQL not applied yet
    }
}

function renderPhase4Dashboard() {
    const list = state.actionHistory || [];
    const kpiBar = $("actionsKpiBar");
    if (kpiBar) {
        const counts = {
            pending: list.filter(x => x.status === "pending_confirmation").length,
            done: list.filter(x => x.status === "completed").length,
            failed: list.filter(x => x.status === "failed").length,
            cancelled: list.filter(x => x.status === "cancelled" || x.status === "expired").length
        };
        kpiBar.innerHTML = `
            <span class="source-badge">بانتظار التأكيد: ${counts.pending}</span>
            <span class="source-badge source-kb">مكتملة: ${counts.done}</span>
            <span class="source-badge source-sec">فاشلة: ${counts.failed}</span>
            <span class="source-badge">ملغاة/منتهية: ${counts.cancelled}</span>
        `;
    }
    const tb = $("actionsHistoryTbody");
    if (tb) {
        tb.innerHTML = list.length ? list.map(a => `
            <tr>
                <td><strong>${esc(a.action_label || a.action_type)}</strong></td>
                <td>${esc(a.user_name || a.user_role)}</td>
                <td>${esc(a.target_emp_name || "—")}</td>
                <td><span class="source-badge ${a.status === "completed" ? "source-kb" : a.status === "failed" ? "source-sec" : ""}">${esc(a.status)}</span></td>
                <td>${new Date(Number(a.requested_at)).toLocaleString("ar-EG")}</td>
                <td style="font-size:11.5px;">${esc(a.error_details || (a.execution_result ? JSON.stringify(a.execution_result).slice(0, 90) : "—"))}</td>
            </tr>
        `).join("") : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">لا توجد عمليات مسجلة بعد.</td></tr>`;
    }
    if ($("setActionsEnabled")) $("setActionsEnabled").value = String(state.actionSettings.actions_enabled !== false);
    if ($("setConfirmTtl")) $("setConfirmTtl").value = state.actionSettings.confirmation_ttl_minutes || 10;
    if ($("actionSettingsCard") && !["admin", "hr"].includes(state.role)) {
        $("actionSettingsCard").style.display = "none";
    }
}

function renderSettingsAndUsage() {
    $("setAiEnabled").value = String(state.settings.ai_enabled !== false);
    $("setProvider").value = state.settings.active_provider || "local_deterministic";
    $("setModel").value = state.settings.model_name || "gemini-2.5-flash";
    $("setDailyLimit").value = state.settings.daily_request_limit || 500;
    $("setMonthlyBudget").value = state.settings.monthly_budget_usd ?? 25;
    $("setRetentionDays").value = state.settings.retention_days || 90;

    const totalReqs = state.usageSummary?.total_requests ?? state.usageLogs.length;
    const totalTokens = state.usageSummary?.total_tokens ?? state.usageLogs.reduce((a, u) => a + (Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0), 0);
    const totalCost = state.usageSummary?.total_cost_usd ?? state.usageLogs.reduce((a, u) => a + (Number(u.estimated_cost_usd) || 0), 0);
    $("usageSummaryBar").innerHTML = `
        <span class="source-badge">الطلبات المسجلة: ${Number(totalReqs).toLocaleString()}</span>
        <span class="source-badge">إجمالي الرموز (Tokens): ${Number(totalTokens).toLocaleString()}</span>
        <span class="source-badge source-kb">التكلفة التقديرية: $${Number(totalCost || 0).toFixed(4)}</span>
    `;

    $("usageTbody").innerHTML = state.usageLogs.length ? state.usageLogs.slice(0, 20).map(u => `
        <tr>
            <td>${esc(u.provider)} / ${esc(u.model)}</td>
            <td>${(Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0)}</td>
            <td>$${Number(u.estimated_cost_usd || 0).toFixed(5)}</td>
            <td>${u.latency_ms} ms</td>
            <td>${esc(u.status)}</td>
        </tr>
    `).join("") : `<tr><td colspan="5" style="text-align:center; color:var(--text-muted);">لا يوجد استهلاك مسجل بعد.</td></tr>`;
}

function bindEvents() {
    document.querySelectorAll(".tab-btn").forEach(btn => btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`));
    }));

    $("companySelect").addEventListener("change", async (e) => { state.companyId = e.target.value; state.activeConvId = null; await loadAll(); });
    $("monthFilter").addEventListener("change", async (e) => { state.month = e.target.value; await loadAll(); });
    $("convSearch").addEventListener("input", renderConversations);
    $("kbSearchInput").addEventListener("input", renderKnowledgeBase);

    $("newConvBtn").addEventListener("click", () => { state.activeConvId = null; state.messages = []; renderConversations(); renderMessages([]); });
    $("sendMsgBtn").addEventListener("click", () => { const v = $("chatInput").value; $("chatInput").value = ""; sendUserMessage(v); });
    $("chatInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { const v = $("chatInput").value; $("chatInput").value = ""; sendUserMessage(v); } });

    $("kbFileInput").addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const text = await file.text();
        $("kbContent").value = text.slice(0, 30000);
        if (!$("kbTitle").value.trim()) $("kbTitle").value = file.name.replace(/\.[^.]+$/, "");
    });

    $("saveKbDocBtn").addEventListener("click", async () => {
        const title = $("kbTitle").value.trim();
        const content = $("kbContent").value.trim();
        if (!title || !content) return Swal.fire("تنبيه", "يرجى إدخال عنوان ومحتوى الوثيقة.", "warning");
        const { error } = await supabase.from("ai_knowledge_docs").insert({
            company_id: state.companyId,
            title,
            category: $("kbCategory").value,
            content_text: content,
            uploaded_by: state.user.id
        });
        if (error) return Swal.fire("خطأ", error.message, "error");
        $("kbTitle").value = "";
        $("kbContent").value = "";
        Swal.fire("تم الحفظ", "تمت إضافة الوثيقة إلى قاعدة المعرفة (RAG) بنجاح.", "success");
        await loadAll();
    });

    $("saveAiSettingsBtn").addEventListener("click", async () => {
        const { error } = await supabase.from("ai_settings").upsert({
            company_id: state.companyId,
            ai_enabled: $("setAiEnabled").value === "true",
            active_provider: $("setProvider").value,
            model_name: $("setModel").value.trim() || "gemini-2.5-flash",
            daily_request_limit: Number($("setDailyLimit").value) || 500,
            monthly_budget_usd: Number($("setMonthlyBudget").value) || 25,
            retention_days: Number($("setRetentionDays").value) || 90,
            updated_by: state.user.id,
            updated_at: Date.now()
        }, { onConflict: "company_id" });
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("تم الحفظ", "تم تحديث إعدادات Vexa AI بنجاح.", "success");
        await loadAll();
    });

    $("refreshActionsBtn")?.addEventListener("click", loadPhase4Actions);
    $("saveActionSettingsBtn")?.addEventListener("click", async () => {
        const { error } = await supabase.from("ai_action_settings").upsert({ company_id: state.companyId, actions_enabled: $("setActionsEnabled").value === "true", confirmation_ttl_minutes: Number($("setConfirmTtl").value) || 10, updated_by: state.user.id, updated_at: Date.now() }, { onConflict: "company_id" });
        if (error) return Swal.fire("خطأ", error.message, "error");
        Swal.fire("تم الحفظ", "تم تحديث إعدادات العمليات بنجاح.", "success");
        await loadPhase4Actions();
    });
    $("langToggleBtn").addEventListener("click", () => {
        state.lang = state.lang === "ar" ? "en" : "ar";
        document.documentElement.lang = state.lang;
        document.documentElement.dir = state.lang === "ar" ? "rtl" : "ltr";
    });

    $("logoutBtn").addEventListener("click", async (e) => {
        e.preventDefault();
        await supabase.auth.signOut();
        window.location.href = "login.html";
    });

    document.addEventListener("click", (e) => {
        const el = e.target.closest("[data-ai-action]");
        if (!el) return;
        const action = el.dataset.aiAction;
        if (action === "ask-quick") window.aiAskQuick(el.dataset.question || "");
        else if (action === "delete-conv") window.aiDeleteConv(el.dataset.id);
        else if (action === "select-conv") window.aiSelectConv(el.dataset.id);
        else if (action === "delete-kb") window.aiDeleteKb(el.dataset.id);
        else if (action === "copy-msg") window.aiCopyMsg(Number(el.dataset.idx));
        else if (action === "export-excel") window.aiExportExcel(Number(el.dataset.idx));
        else if (action === "export-pdf") window.aiExportPdf(Number(el.dataset.idx));
        else if (action === "confirm-action") window.aiConfirmAction(Number(el.dataset.idx));
        else if (action === "edit-action") window.aiEditAction(Number(el.dataset.idx));
        else if (action === "cancel-action") window.aiCancelAction(Number(el.dataset.idx));
    });
}

window.aiAskQuick = (q) => sendUserMessage(q);
window.aiSelectConv = (id) => selectConversation(id);
window.aiDeleteConv = async (id) => {
    await supabase.from("ai_conversations").delete().eq("id", id);
    if (state.activeConvId === id) state.activeConvId = null;
    await loadAll();
};
window.aiDeleteKb = async (id) => {
    await supabase.from("ai_knowledge_docs").delete().eq("id", id);
    await loadAll();
};
window.aiCopyMsg = (idx) => {
    navigator.clipboard?.writeText(state.messages[idx]?.content || "");
    Swal.fire({ toast: true, position: "top-end", icon: "success", title: "تم النسخ", showConfirmButton: false, timer: 1400 });
};
window.aiExportExcel = (idx) => {
    const rows = state.messages[idx]?.data_table;
    if (!rows?.length || typeof XLSX === "undefined") return;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Vexa_AI_Report");
    XLSX.writeFile(wb, `Vexa_AI_Report_${state.month}.xlsx`);
};
window.aiExportPdf = (idx) => {
    const el = document.getElementById(`ai-msg-${idx}`);
    if (!el || typeof html2pdf === "undefined") return;
    html2pdf().from(el).save(`Vexa_AI_Report_${state.month}.pdf`);
};
window.aiConfirmAction = async (idx) => {
    const msg = state.messages[idx];
    if (!msg?.pending_action) return;
    let resData = null, resErr = null;
    if (msg.pending_action.phase4 && msg.pending_action.confirmation_token) {
        const r = await supabase.rpc("ai_p4_confirm_and_execute_action", {
            p_confirmation_token: msg.pending_action.confirmation_token,
            p_edited_params: msg.pending_action.params || null
        });
        resData = r.data; resErr = r.error;
    } else {
        return Swal.fire("تأكيد أمني مطلوب", "تم تعطيل التنفيذ القديم بدون رمز تأكيد. يرجى إعادة طلب الإجراء لإنشاء رمز تأكيد صالح.", "warning");
    }
    if (resErr) return Swal.fire("تعذر التنفيذ", resErr.message, "error");
    msg.pending_action.executed = true;
    if (msg.id) await supabase.from("ai_messages").update({ pending_action: msg.pending_action }).eq("id", msg.id);
    renderMessages(state.messages);
    await loadPhase4Actions();
    Swal.fire("تم التنفيذ والتحقق بنجاح", `تم تنفيذ العملية وتسجيلها في Audit Logs (${JSON.stringify(resData?.result || resData?.record_id || "OK")}).`, "success");
};
window.aiEditAction = async (idx) => {
    const msg = state.messages[idx];
    if (!msg?.pending_action) return;
    const { value: editedJson, isConfirmed } = await Swal.fire({
        title: "تعديل تفاصيل العملية قبل التأكيد",
        input: "textarea",
        inputValue: JSON.stringify(msg.pending_action.params || {}, null, 2),
        showCancelButton: true, confirmButtonText: "حفظ التعديل", cancelButtonText: "إلغاء"
    });
    if (!isConfirmed) return;
    try {
        msg.pending_action.params = JSON.parse(editedJson);
        Swal.fire("تم تحديث التفاصيل", "اضغط (تأكيد التنفيذ) لتطبيق التفاصيل المعدّلة.", "info");
    } catch {
        Swal.fire("صيغة غير صالحة", "يرجى التأكد من صحة صيغة JSON.", "warning");
    }
};
window.aiCancelAction = async (idx) => {
    const msg = state.messages[idx];
    if (!msg?.pending_action) return;
    if (msg.pending_action.phase4 && msg.pending_action.confirmation_token) {
        await supabase.rpc("ai_p4_cancel_action", { p_confirmation_token: msg.pending_action.confirmation_token });
    }
    msg.pending_action.executed = true;
    renderMessages(state.messages);
    await loadPhase4Actions();
};

init();
