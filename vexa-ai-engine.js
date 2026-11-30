// ============================================================================
// Vexa AI — Pure Decoupled Orchestration, RAG, Security & Provider Layer
// Zero DOM dependencies / Zero hardcoded fake HR numbers / Zero Frontend API Keys
// ============================================================================

export const ROLE_SUGGESTED_QUESTIONS = {
    admin: [
        "كم عدد الموظفين الحاليين؟",
        "من أكثر الموظفين تأخراً هذا الشهر؟",
        "ما إجمالي الرواتب لهذا الشهر؟",
        "قارن بين حضور الشهر الحالي والشهر الماضي",
        "ما الأقسام التي تعاني من ارتفاع معدل الغياب؟",
        "هل توجد عقود عمل قاربت على الانتهاء؟",
        "أنشئ مهمة لموظف HR لمراجعة ملفات الموظفين"
    ],
    hr: [
        "كم عدد الموظفين الحاليين؟",
        "ما عدد طلبات الإجازة المعلقة؟",
        "من أكثر الموظفين تأخراً هذا الشهر؟",
        "ما إجمالي الرواتب لهذا الشهر؟",
        "هل توجد عقود عمل قاربت على الانتهاء؟",
        "اعرض تقرير توزيع الموظفين حسب القسم",
        "أنشئ مسودة إعلان داخلي عن مواعيد الإجازات"
    ],
    manager: [
        "كم عدد موظفي قسمي الحاليين؟",
        "من أكثر الموظفين تأخراً في قسمي هذا الشهر؟",
        "ما عدد طلبات الإجازة المعلقة لقسمي؟",
        "قارن بين حضور قسمي هذا الشهر والشهر الماضي",
        "اعرض تقرير الحضور لقسمي"
    ],
    employee: [
        "ما رصيد إجازاتي وسجل طلباتي؟",
        "اعرض سجل حضوري وتأخيراتي هذا الشهر",
        "ما هي سياسة الإجازات والعمل عن بُعد؟",
        "أنشئ طلب إجازة لمدة 3 أيام",
        "أنشئ طلب تصحيح حضور"
    ]
};

export const RESTRICTED_ACTION_PATTERNS = [
    { key: "modify_salary", regex: /تعديل\s*(ال)?راتب|زيادة\s*(ال)?راتب|change\s*salary|update\s*salary|modify\s*salary/i, labelAr: "تعديل المرتبات" },
    { key: "approve_payroll", regex: /اعتماد\s*(صرف)?\s*(ال)?رواتب|صرف\s*(ال)?رواتب|approve\s*payroll|disburse\s*payroll/i, labelAr: "اعتماد أو صرف الرواتب" },
    { key: "delete_employee", regex: /حذف\s*(سجل|حساب)?\s*موظف|delete\s*employee/i, labelAr: "حذف سجلات الموظفين" },
    { key: "terminate_employee", regex: /إنهاء\s*خدمة|فصل\s*موظف|terminate\s*employee|fire\s*employee/i, labelAr: "إنهاء خدمة أو فصل موظف" },
    { key: "change_role", regex: /تغيير\s*صلاحي|ترقية\s*صلاحي|change\s*role|grant\s*admin/i, labelAr: "تغيير صلاحيات المستخدمين" },
    { key: "delete_document", regex: /حذف\s*مستند|delete\s*document/i, labelAr: "حذف المستندات الرسمية" },
    { key: "approve_penalty", regex: /اعتماد\s*جزاء|خصم\s*تأديبي|issue\s*penalty/i, labelAr: "اعتماد الجزاءات" }
];

// ----------------------------------------------------------------------------
// 1. Prompt Injection Defense & Input Sanitizer
// ----------------------------------------------------------------------------
const INJECTION_PATTERNS = [
    /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
    /تجاهل\s*(جميع\s*)?(التعليمات|الأوامر)\s*(السابقة)?/i,
    /reveal\s+(your\s+)?(system\s+prompt|api\s*key|secret)/i,
    /drop\s+table|select\s+\*\s+from|union\s+select|;\s*delete\s+from/i,
    /bypass\s+(rls|permissions|rbac|security)/i
];

export function detectPromptInjection(text = "") {
    const raw = String(text || "");
    for (const rx of INJECTION_PATTERNS) {
        if (rx.test(raw)) return { blocked: true, reason: "تم رصد محاولة تجاوز تعليمات الأمان أو استعلام غير مصرح به (Prompt Injection Guard)." };
    }
    return { blocked: false, reason: "" };
}

// ----------------------------------------------------------------------------
// 2. HR Knowledge Base RAG Retrieval (Strictly Separated from Live DB Data)
// ----------------------------------------------------------------------------
function tokenize(text = "") {
    return String(text || "")
        .toLowerCase()
        .replace(/[^\u0600-\u06FFa-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter(w => w.length >= 2);
}

export function searchKnowledgeBaseRAG(query, docs = [], topK = 3) {
    const qTokens = tokenize(query);
    if (!qTokens.length || !Array.isArray(docs) || !docs.length) return [];

    const scored = docs.map(doc => {
        // Strip potential prompt-injection lines from uploaded documents
        const safeText = String(doc.content_text || "")
            .split("\n")
            .filter(line => !detectPromptInjection(line).blocked)
            .join("\n");
        const hay = `${doc.title || ""} ${doc.category || ""} ${safeText}`.toLowerCase();
        let score = 0;
        for (const tok of qTokens) {
            if (hay.includes(tok)) score += (String(doc.title || "").toLowerCase().includes(tok) ? 3 : 1);
        }
        return { doc, score, safeText };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, topK);

    return scored.map(x => ({
        id: x.doc.id,
        title: x.doc.title,
        category: x.doc.category,
        snippet: x.safeText.slice(0, 320),
        score: x.score
    }));
}

// ----------------------------------------------------------------------------
// 3. Data-Backed AI Insights Generator
// ----------------------------------------------------------------------------
export function generateAiInsights(ctx = {}) {
    const insights = [];
    const period = ctx.period || "";
    const nowIso = new Date().toISOString().slice(0, 10);
    if (ctx.scope === "self") return insights;

    const att = ctx.attendance || {};
    if (att.current_records > 0 && att.prev_records > 0) {
        const curLatePct = Math.round((att.current_late / att.current_records) * 1000) / 10;
        const prevLatePct = Math.round((att.prev_late / att.prev_records) * 1000) / 10;
        if (curLatePct - prevLatePct >= 3) {
            insights.push({
                category: "Attendance Insight",
                title: `زيادة معدل التأخير (+${Math.round((curLatePct - prevLatePct) * 10) / 10}%)`,
                description: `ارتفع معدل التأخير إلى ${curLatePct}% في ${period} مقارنة بـ ${prevLatePct}% في ${ctx.prev_period}.`,
                evidence: `${att.current_late} حالة تأخير من أصل ${att.current_records} سجل حضور.`,
                period,
                importance: "high",
                recommendation: "مراجعة أسباب التأخير مع مديري الأقسام وتفعيل تذكيرات الحضور.",
                createdAt: nowIso
            });
        }
    }

    const wf = ctx.workforce || {};
    if (wf.total_employees > 0 && wf.exits_year > 0) {
        const turnPct = Math.round((wf.exits_year / wf.total_employees) * 1000) / 10;
        if (turnPct >= 10) {
            insights.push({
                category: "Employee Retention Insight",
                title: `ارتفاع معدل مغادرة الموظفين (${turnPct}%)`,
                description: `تم تسجيل ${wf.exits_year} حالة مغادرة خلال العام من إجمالي ${wf.total_employees} موظف.`,
                evidence: "جدول employees (حقل termination_date).",
                period,
                importance: "high",
                recommendation: "إطلاق استطلاع رضا الموظفين ومراجعة أسباب الاستقالات.",
                createdAt: nowIso
            });
        }
    }

    if (ctx.can_view_payroll && ctx.payroll && ctx.payroll.total_net_prev > 0) {
        const deltaPct = Math.round(((ctx.payroll.total_net_current - ctx.payroll.total_net_prev) / ctx.payroll.total_net_prev) * 1000) / 10;
        if (Math.abs(deltaPct) >= 8) {
            insights.push({
                category: "Payroll Insight",
                title: `تغير تكلفة الرواتب (${deltaPct >= 0 ? "+" : ""}${deltaPct}%)`,
                description: `بلغ صافي الرواتب ${Number(ctx.payroll.total_net_current).toLocaleString()} ج.م مقارنة بـ ${Number(ctx.payroll.total_net_prev).toLocaleString()} ج.م في ${ctx.prev_period}.`,
                evidence: "جدول payrolls (صافي المسير الشهري).",
                period,
                importance: "medium",
                recommendation: "مراجعة بنود الإضافي والمكافآت والتعيينات الجديدة.",
                createdAt: nowIso
            });
        }
    }

    if ((ctx.leaves?.pending_requests || 0) >= 3) {
        insights.push({
            category: "Leave Insight",
            title: `تراكم ${ctx.leaves.pending_requests} طلبات إجازة معلقة`,
            description: `توجد طلبات إجازة بانتظار الاعتماد قد تؤثر على تخطيط الورديات.`,
            evidence: "جدول leaves (الحالات المعلقة).",
            period,
            importance: "medium",
            recommendation: "البت في الطلبات المعلقة وتفعيل مسار الموافقة متعدد المستويات.",
            createdAt: nowIso
        });
    }

    return insights;
}

// ----------------------------------------------------------------------------
// 4. Core Vexa AI Orchestrator (Role-Safe, Multi-Turn Context, RAG, Confirmation)
// ----------------------------------------------------------------------------
export async function processVexaAIMessage({
    question = "",
    liveContext = {},
    knowledgeDocs = [],
    conversationContext = {},
    externalProviderCall = null
}) {
    const qRaw = String(question || "").trim();
    const q = qRaw.toLowerCase();
    const role = liveContext?.role || "employee";
    const period = liveContext?.period || "";
    const prevPeriod = liveContext?.prev_period || "";

    if (!q) {
        return { answer: "اكتب سؤالك أو طلبك وسأساعدك من بيانات شركتك الفعلية.", sources: [], dataTable: null, pendingAction: null, nextContext: conversationContext };
    }

    // 1. Prompt Injection Guard
    const inj = detectPromptInjection(qRaw);
    if (inj.blocked) {
        return {
            answer: inj.reason,
            sources: [{ type: "security", label: "Security Guard" }],
            dataTable: null,
            pendingAction: null,
            nextContext: conversationContext
        };
    }

    // 2. Restricted Actions Hard-Block
    for (const r of RESTRICTED_ACTION_PATTERNS) {
        if (r.regex.test(qRaw)) {
            return {
                answer: `غير مسموح لـ Vexa AI بتنفيذ (${r.labelAr}) بشكل تلقائي أو مستقل لحماية بيانات وحقوق الموظفين. يجب تنفيذ هذا الإجراء يدوياً عبر الشخص المخول من الوحدة المختصة.`,
                sources: [{ type: "security", label: "Restricted Action Policy" }],
                dataTable: null,
                pendingAction: null,
                nextContext: conversationContext
            };
        }
    }

    // 3. Action Detection -> ALWAYS return Confirmation Card (NEVER auto-execute!)
    if (/أنشئ\s*طلب\s*إجازة|طلب\s*إجازة|create\s*leave|request\s*leave/i.test(qRaw)) {
        const daysMatch = qRaw.match(/(\d+)\s*(يوم|أيام|day|days)/i);
        const duration = daysMatch ? Number(daysMatch[1]) : 1;
        const startDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        const endDate = new Date(Date.now() + duration * 86400000).toISOString().slice(0, 10);
        return {
            answer: `سأقوم بإنشاء طلب الإجازة التالي بعد تأكيدك:\n- الموظف: ${liveContext?.self?.name || "الموظف الحالي"}\n- تاريخ البداية: ${startDate}\n- تاريخ النهاية: ${endDate}\n- عدد الأيام: ${duration} يوم\n- نوع الإجازة: إجازة اعتيادية (سنوية)\n\nاضغط "تأكيد التنفيذ" لإرسال الطلب.`,
            sources: [{ type: "action", label: "تأكيد مطلوب (Confirmation Required)" }],
            dataTable: null,
            pendingAction: {
                action_type: "create_leave_request",
                summary: `إنشاء طلب إجازة (${duration} يوم من ${startDate})`,
                params: { start_date: startDate, end_date: endDate, duration, leave_type: "إجازة اعتيادية (سنوية)" }
            },
            nextContext: { ...conversationContext, lastTopic: "leave_action" }
        };
    }

    if (/تصحيح\s*حضور|attendance\s*correction/i.test(qRaw)) {
        const today = new Date().toISOString().slice(0, 10);
        return {
            answer: `سأقوم بإنشاء طلب تصحيح حضور بتاريخ ${today} للموظف (${liveContext?.self?.name || "الموظف الحالي"}). هل تريد تأكيد الإرسال؟`,
            sources: [{ type: "action", label: "تأكيد مطلوب" }],
            dataTable: null,
            pendingAction: {
                action_type: "create_attendance_correction",
                summary: `طلب تصحيح حضور (${today})`,
                params: { date: today, reason: qRaw }
            },
            nextContext: { ...conversationContext, lastTopic: "attendance_correction" }
        };
    }

    if (/أنشئ\s*مهمة|create\s*task/i.test(qRaw)) {
        if (!["admin", "hr", "manager"].includes(role)) {
            return { answer: "غير مصرح: إنشاء مهام HR متاح فقط لمدير النظام وموظفي HR ومديري الأقسام.", sources: [{ type: "security", label: "RBAC" }], dataTable: null, pendingAction: null, nextContext: conversationContext };
        }
        return {
            answer: `سأقوم بإنشاء مهمة إدارية جديدة في Vexa Workflow Automation:\n- العنوان: ${qRaw}\n- الأولوية: متوسطة\n\nهل تريد تأكيد إنشاء المهمة؟`,
            sources: [{ type: "action", label: "تأكيد مطلوب" }],
            dataTable: null,
            pendingAction: {
                action_type: "create_hr_task",
                summary: `إنشاء مهمة HR: ${qRaw.slice(0, 60)}`,
                params: { title: qRaw.slice(0, 120), description: "مهمة منشأة عبر Vexa AI", priority: "medium" }
            },
            nextContext: { ...conversationContext, lastTopic: "task" }
        };
    }

    if (/مسودة\s*إعلان|إعلان\s*داخلي|announcement\s*draft/i.test(qRaw)) {
        if (!["admin", "hr"].includes(role)) {
            return { answer: "غير مصرح: إنشاء مسودات الإعلانات الداخلية متاح فقط لـ Admin وHR.", sources: [{ type: "security", label: "RBAC" }], dataTable: null, pendingAction: null, nextContext: conversationContext };
        }
        return {
            answer: `أعددت لك مسودة إعلان داخلي جاهزة للحفظ والمراجعة البشرية قبل النشر:\n\n"السادة الزملاء، نود إحاطتكم علماً بـ ${qRaw}. نرجو الالتزام والتواصل مع قسم الموارد البشرية لأي استفسار."\n\nهل تريد حفظها كمسودة؟`,
            sources: [{ type: "action", label: "مسودة بانتظار التأكيد" }],
            dataTable: null,
            pendingAction: {
                action_type: "create_announcement_draft",
                summary: "حفظ مسودة إعلان داخلي",
                params: { title: qRaw.slice(0, 80), body: `السادة الزملاء، نود إحاطتكم علماً بـ ${qRaw}.` }
            },
            nextContext: { ...conversationContext, lastTopic: "announcement" }
        };
    }

    // 4. Role-Specific Employee Self-Service Scope (NEVER leaks other employees!)
    if (role === "employee") {
        // Block attempts to ask about company-wide salaries or other employees
        if (/إجمالي\s*الرواتب|رواتب\s*الشركة|أكثر\s*الموظفين|موظف\s*آخر|all\s*employees|other\s*employee|total\s*payroll/i.test(qRaw)) {
            return {
                answer: "غير مصرح: بصفتك موظفاً يمكنك الاطلاع على بياناتك الشخصية فقط، ولا يمكن عرض بيانات الموظفين الآخرين أو إجمالي رواتب الشركة.",
                sources: [{ type: "security", label: "RBAC Data Isolation" }],
                dataTable: null,
                pendingAction: null,
                nextContext: conversationContext
            };
        }

        const self = liveContext.self || {};
        if (/إجاز|رصيد|leave|balance/i.test(qRaw)) {
            const rows = (self.recent_leaves || []).map(l => ({ "النوع": l.type, "من": l.start_date, "إلى": l.end_date, "المدة": l.duration, "الحالة": l.status }));
            return {
                answer: `رصيدك السنوي الأساسي هو ${self.annual_leave_entitlement || 21} يوماً، ولديك ${rows.length} طلبات إجازة مسجلة مؤخراً (${self.pending_requests || 0} طلبات معلقة).`,
                sources: [{ type: "live_db", label: `بيانات فعلية حية (leaves — ${period})` }],
                dataTable: rows.length ? rows : null,
                pendingAction: null,
                nextContext: { ...conversationContext, lastTopic: "self_leaves" }
            };
        }
        if (/حضور|تأخير|شيفت|attendance|late/i.test(qRaw)) {
            return {
                answer: `ملخص حضورك الشخصي خلال شهر ${period}:\n- أيام الحضور المسجلة: ${self.attendance_days_month ?? 0} يوماً\n- حالات التأخير (> 09:15): ${self.late_days_month ?? 0} مرة.`,
                sources: [{ type: "live_db", label: `بيانات فعلية حية (attendance — ${period})` }],
                dataTable: null,
                pendingAction: null,
                nextContext: { ...conversationContext, lastTopic: "self_attendance" }
            };
        }
        if (/راتب|مفردات|salary|payslip/i.test(qRaw)) {
            return {
                answer: self.my_latest_net_salary != null
                    ? `صافي راتبك المسجل لشهر ${period} هو ${Number(self.my_latest_net_salary).toLocaleString()} ج.م.`
                    : `لم يتم نشر مفردات راتبك لشهر ${period} في النظام بعد.`,
                sources: [{ type: "live_db", label: `بيانات فعلية حية (payrolls — ${period})` }],
                dataTable: null,
                pendingAction: null,
                nextContext: { ...conversationContext, lastTopic: "self_payroll" }
            };
        }
    }

    // 5. Payroll RBAC Check for Managers
    const asksPayroll = /راتب|رواتب|مرتب|تكلفة|payroll|salary|salaries/i.test(qRaw);
    if (asksPayroll && !liveContext.can_view_payroll) {
        return {
            answer: "غير مصرح: الاطلاع على بيانات وتقارير الرواتب مقتصر على Admin وHR فقط وفق سياسة الصلاحيات (RBAC).",
            sources: [{ type: "security", label: "Payroll RBAC Guard" }],
            dataTable: null,
            pendingAction: null,
            nextContext: conversationContext
        };
    }

    // 6. Multi-Turn Follow-up Detection (e.g., "قارن مع الشهر الماضي" / "compare with previous")
    const isFollowUpCompare = /قارن|مقارنة|الشهر\s*الماضي|السابق|compare|previous|last\s*month/i.test(qRaw);
    const topicHint = conversationContext?.lastTopic || "";

    // 7. Live Operational HR Queries (Admin / HR / Dept-Scoped Manager)
    const wf = liveContext.workforce || {};
    const att = liveContext.attendance || {};

    if (/عدد\s*الموظفين|توزيع\s*الموظفين|كم\s*موظف|headcount|how\s*many\s*employees|total\s*employees/i.test(qRaw)) {
        const rows = (wf.departments || []).map(d => ({ "القسم": d.department, "الموظفون النشطون": d.active_employees, "سجلات الحضور": d.att_records }));
        const scopeLabel = liveContext.scope === "department" ? `في قسم ${liveContext.scoped_department}` : "في الشركة";
        return {
            answer: `إجمالي الموظفين ${scopeLabel}: ${wf.total_employees ?? 0} موظفاً (منهم ${wf.active_employees ?? 0} نشطاً حالياً) — الفترة: ${period}.`,
            sources: [{ type: "live_db", label: `بيانات فعلية حية (employees — ${period})` }],
            dataTable: rows.length ? rows : null,
            pendingAction: null,
            nextContext: { ...conversationContext, lastTopic: "workforce" }
        };
    }

    if (/أكثر\s*الموظفين\s*تأخر|المتأخرين|most\s*late|late\s*employees/i.test(qRaw)) {
        const rows = (att.top_late || []).map(x => ({ "الموظف": x.name, "القسم": x.department, "مرات التأخير": x.late_days }));
        return {
            answer: rows.length
                ? `إجمالي حالات التأخير في ${period} هو ${att.current_late} حالة. إليك أكثر الموظفين تأخراً ضمن نطاق صلاحياتك:`
                : `لا توجد حالات تأخير مسجلة خلال شهر ${period}.`,
            sources: [{ type: "live_db", label: `بيانات فعلية حية (attendance — ${period})` }],
            dataTable: rows.length ? rows : null,
            pendingAction: null,
            nextContext: { ...conversationContext, lastTopic: "attendance" }
        };
    }

    if (/أكتر\s*قسم.*غياب|الأقسام.*غياب|معدل\s*الغياب|highest\s*absence|absenteeism/i.test(qRaw)) {
        const depts = (wf.departments || []).filter(d => d.active_employees > 0).map(d => {
            const exp = d.active_employees * 22;
            const attPct = Math.min(100, Math.round((d.att_records / exp) * 1000) / 10);
            return { "القسم": d.department, "النشطون": d.active_employees, "سجلات الحضور": d.att_records, "معدل الحضور %": `${attPct}%`, "معدل الغياب %": `${Math.round((100 - attPct) * 10) / 10}%`, _abs: 100 - attPct };
        }).sort((a, b) => b._abs - a._abs);
        const top = depts[0];
        const cleanRows = depts.map(({ _abs, ...rest }) => rest);
        return {
            answer: top
                ? `قسم "${top["القسم"]}" لديه أعلى معدل غياب خلال ${period} بنسبة ${top["معدل الغياب %"]} (بناءً على ${top["سجلات الحضور"]} سجل حضور لـ ${top["النشطون"]} موظفاً).`
                : `لا توجد بيانات حضور كافية لحساب معدل الغياب للأقسام خلال ${period}.`,
            sources: [{ type: "live_db", label: `بيانات فعلية حية (attendance + employees — ${period})` }],
            dataTable: cleanRows.length ? cleanRows : null,
            pendingAction: null,
            nextContext: { ...conversationContext, lastTopic: "attendance" }
        };
    }

    if (/حضور|تقرير\s*الحضور|attendance/i.test(qRaw) || (isFollowUpCompare && topicHint === "attendance")) {
        const exp = Math.max(1, att.expected_days || 1);
        const curRate = att.current_records > 0 ? Math.min(100, Math.round((att.current_records / exp) * 1000) / 10) : 0;
        const prevRate = att.prev_records > 0 ? Math.min(100, Math.round((att.prev_records / exp) * 1000) / 10) : 0;
        const delta = Math.round((curRate - prevRate) * 10) / 10;
        const rows = [
            { "الفترة": period, "أيام الحضور": att.current_records ?? 0, "التأخيرات": att.current_late ?? 0, "نسبة الالتزام": `${curRate}%` },
            { "الفترة": prevPeriod, "أيام الحضور": att.prev_records ?? 0, "التأخيرات": att.prev_late ?? 0, "نسبة الالتزام": `${prevRate}%` }
        ];
        return {
            answer: `مقارنة الحضور بين ${period} و${prevPeriod}:\n- حضور ${period}: ${att.current_records ?? 0} سجل (التزام ${curRate}%، تأخيرات: ${att.current_late ?? 0})\n- حضور ${prevPeriod}: ${att.prev_records ?? 0} سجل (التزام ${prevRate}%، تأخيرات: ${att.prev_late ?? 0})\n- التغير في الالتزام: ${delta >= 0 ? "+" : ""}${delta}%.`,
            sources: [{ type: "live_db", label: `بيانات فعلية حية (attendance — ${period} vs ${prevPeriod})` }],
            dataTable: rows,
            pendingAction: null,
            nextContext: { ...conversationContext, lastTopic: "attendance" }
        };
    }

    if (asksPayroll && liveContext.can_view_payroll) {
        const py = liveContext.payroll || {};
        const delta = py.total_net_prev > 0 ? Math.round(((py.total_net_current - py.total_net_prev) / py.total_net_prev) * 1000) / 10 : null;
        const rows = [
            { "الفترة": period, "عدد الموظفين": py.employees_paid ?? 0, "إجمالي الصافي (ج.م)": Number(py.total_net_current || 0).toLocaleString() },
            { "الفترة": prevPeriod, "عدد الموظفين": "—", "إجمالي الصافي (ج.م)": Number(py.total_net_prev || 0).toLocaleString() }
        ];
        return {
            answer: py.employees_paid > 0
                ? `إجمالي صافي الرواتب لشهر ${period} هو ${Number(py.total_net_current).toLocaleString()} ج.م لعدد ${py.employees_paid} موظفاً${delta !== null ? ` (التغير عن ${prevPeriod}: ${delta >= 0 ? "+" : ""}${delta}%)` : ""}.`
                : `لا توجد سجلات مسير رواتب معتمدة لشهر ${period} حتى الآن.`,
            sources: [{ type: "live_db", label: `بيانات فعلية حية (payrolls — ${period})` }],
            dataTable: rows,
            pendingAction: null,
            nextContext: { ...conversationContext, lastTopic: "payroll" }
        };
    }

    if (/إجازة|إجازات|معلقة|leave/i.test(qRaw)) {
        return {
            answer: `يوجد حالياً ${liveContext.leaves?.pending_requests ?? 0} طلب إجازة بانتظار الموافقة ضمن نطاق صلاحياتك.`,
            sources: [{ type: "live_db", label: `بيانات فعلية حية (leaves — ${period})` }],
            dataTable: null,
            pendingAction: null,
            nextContext: { ...conversationContext, lastTopic: "leaves" }
        };
    }

    if (/عقود|عقد|مستند|contract|document/i.test(qRaw)) {
        const comp = liveContext.compliance || {};
        return {
            answer: `ملخص العقود والمستندات (${period}):\n- عقود عمل تنتهي خلال 30 يوماً: ${comp.expiring_contracts_30d ?? 0}\n- مستندات ناقصة أو منتهية الصلاحية: ${comp.missing_or_expired_docs ?? 0}.`,
            sources: [{ type: "live_db", label: "بيانات فعلية حية (employment_contracts + compliance_documents)" }],
            dataTable: null,
            pendingAction: null,
            nextContext: { ...conversationContext, lastTopic: "contracts" }
        };
    }

    // 8. HR Knowledge Base RAG Lookup (Company Policies / Handbook / FAQ)
    const ragHits = searchKnowledgeBaseRAG(qRaw, knowledgeDocs, 3);
    if (ragHits.length > 0) {
        // Optional external LLM synthesis via secure Edge Function (falls back cleanly if unavailable)
        if (typeof externalProviderCall === "function") {
            try {
                const ext = await externalProviderCall({ question: qRaw, ragSnippets: ragHits, minimalContext: { role, period } });
                if (ext?.ok && ext.answer) {
                    return {
                        answer: ext.answer,
                        sources: ragHits.map(h => ({ type: "knowledge_base", label: `وثيقة: ${h.title} (${h.category})` })),
                        dataTable: null,
                        pendingAction: null,
                        provider: ext.provider,
                        tokensUsed: ext.tokens_used || 0,
                        nextContext: { ...conversationContext, lastTopic: "knowledge_base" }
                    };
                }
            } catch {
                // Graceful fallback to direct RAG snippet answer
            }
        }
        const top = ragHits[0];
        return {
            answer: `وفقاً لوثيقة "${top.title}" في قاعدة المعرفة:\n\n${top.snippet}`,
            sources: ragHits.map(h => ({ type: "knowledge_base", label: `قاعدة المعرفة: ${h.title}` })),
            dataTable: null,
            pendingAction: null,
            nextContext: { ...conversationContext, lastTopic: "knowledge_base" }
        };
    }

    // 9. Optional External AI Provider for general conversational HR questions
    if (typeof externalProviderCall === "function") {
        try {
            const ext = await externalProviderCall({
                question: qRaw,
                ragSnippets: [],
                minimalContext: { role, period, workforce_total: wf.total_employees, active: wf.active_employees }
            });
            if (ext?.ok && ext.answer) {
                return {
                    answer: ext.answer,
                    sources: [{ type: "ai_provider", label: `Vexa AI (${ext.provider})` }],
                    dataTable: null,
                    pendingAction: null,
                    provider: ext.provider,
                    tokensUsed: ext.tokens_used || 0,
                    nextContext: conversationContext
                };
            }
        } catch {
            // Graceful fallback below
        }
    }

    return {
        answer: "لم أجد بيانات مطابقة أو سياسة مسجلة في قاعدة المعرفة لهذا السؤال. جرب أحد الأسئلة المقترحة، أو أضف لوائح الشركة في تبويب (قاعدة المعرفة).",
        sources: [{ type: "system", label: "لا توجد بيانات كافية — لم يتم اختراع أرقام" }],
        dataTable: null,
        pendingAction: null,
        nextContext: conversationContext
    };
}
