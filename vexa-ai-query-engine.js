// ============================================================================
// Vexa AI – Phase 2: HR Query Engine (Natural Language -> Verified Tool Calls)
// 10-Step Pipeline:
//   1. Receive Question -> 2. Detect Language -> 3. Parse Intent & Follow-up
//   4. Map HR Module & Tool -> 5. RBAC Check -> 6. Execute Tool (with TTL Cache)
//   7. Compute Verified Analytics -> 8. Build Visual Chart Spec (when suitable)
//   9. Build Executive Report Metadata -> 10. Return Transparent Verifiable Reply
// ============================================================================

import { detectPromptInjection } from "./vexa-ai-engine.js";

const ARABIC_MONTHS = {
    "يناير": "01", "فبراير": "02", "مارس": "03", "أبريل": "04", "ابريل": "04",
    "مايو": "05", "يونيو": "06", "يوليو": "07", "أغسطس": "08", "اغسطس": "08",
    "سبتمبر": "09", "أكتوبر": "10", "اكتوبر": "10", "نوفمبر": "11", "ديسمبر": "12",
    "january": "01", "february": "02", "march": "03", "april": "04",
    "may": "05", "june": "06", "july": "07", "august": "08",
    "september": "09", "october": "10", "november": "11", "december": "12"
};

// Short-lived in-memory TTL cache (30 seconds) to avoid redundant heavy DB calls
const queryCache = new Map();
const CACHE_TTL_MS = 30_000;

export function clearQueryCache() {
    queryCache.clear();
}

export function detectLanguage(text = "") {
    return /[\u0600-\u06FF]/.test(String(text)) ? "ar" : "en";
}

export function extractMonthsFromQuery(text = "", defaultYear = new Date().getFullYear()) {
    const found = [];
    const lower = String(text).toLowerCase();
    // Explicit YYYY-MM
    for (const m of lower.matchAll(/\b(20\d{2})-(0[1-9]|1[0-2])\b/g)) {
        found.push(`${m[1]}-${m[2]}`);
    }
    // Month names in Arabic or English
    for (const [name, mm] of Object.entries(ARABIC_MONTHS)) {
        if (lower.includes(name)) found.push(`${defaultYear}-${mm}`);
    }
    return [...new Set(found)];
}

export function extractDepartmentFromQuery(text = "", knownDepartments = []) {
    const lower = String(text).toLowerCase();
    for (const dept of knownDepartments || []) {
        if (dept && lower.includes(String(dept).toLowerCase())) return dept;
    }
    const mAr = String(text).match(/قسم\s+([\u0600-\u06FFa-zA-Z0-9_-]+)/);
    if (mAr) return mAr[1].replace(/[؟?!.,]+$/, "");
    const mEn = String(text).match(/(?:in|for|department)\s+([a-zA-Z0-9_-]+)\s+department/i);
    if (mEn) return mEn[1];
    return null;
}

// ----------------------------------------------------------------------------
// Intent & Tool Router (Function Calling Registry — Zero Arbitrary SQL!)
// ----------------------------------------------------------------------------
export function parseHRIntent(question = "", conversationContext = {}, knownDepartments = []) {
    const q = String(question || "").trim();
    const lang = detectLanguage(q);
    const months = extractMonthsFromQuery(q);
    const dept = extractDepartmentFromQuery(q, knownDepartments);
    const isReport = /تقرير|جهز\s*تقرير|اعمل\s*تقرير|report/i.test(q);

    // Follow-up department drill-down: "كم منهم في قسم الإنتاج؟" / "وماذا عن قسم الجودة؟"
    const isFollowUpDept = /^(كم\s*منهم|وماذا\s*عن|و\s*قسم|what\s*about|how\s*many\s*in)/i.test(q);
    if (isFollowUpDept && dept) {
        const prevTool = conversationContext?.lastTool || "get_employee_statistics";
        return { lang, tool: prevTool, module: conversationContext?.lastModule || "employees", department: dept, months, isReport: false, subIntent: "department_followup" };
    }

    // Follow-up comparison: "قارن مع سبتمبر" / "compare with last month"
    const isCompare = /قارن|مقارنة|compare|vs\b/i.test(q);
    if (isCompare) {
        if (/رواتب|راتب|payroll|salary/i.test(q) || conversationContext?.lastModule === "payroll") {
            return { lang, tool: "get_payroll_summary", module: "payroll", department: dept, months, isReport, subIntent: "payroll_compare" };
        }
        let mode = "month_vs_month";
        if (/ربع|quarter/i.test(q)) mode = "quarter_vs_quarter";
        else if (/سنة|عام|year/i.test(q)) mode = "year_vs_year";
        return { lang, tool: "compare_periods", module: "attendance", department: dept, months, mode, isReport, subIntent: "period_compare" };
    }

    // Payroll Queries
    if (/رواتب|راتب|مرتب|متوسط\s*الراتب|تكلفة\s*الرواتب|payroll|salary|salaries/i.test(q)) {
        const sub = /قسم|أقسام|department/i.test(q) ? "payroll_by_dept"
            : /فروق|غير\s*معتاد|anomaly|variance/i.test(q) ? "payroll_anomaly"
            : /متوسط|average/i.test(q) ? "payroll_avg" : "payroll_summary";
        return { lang, tool: "get_payroll_summary", module: "payroll", department: dept, months, isReport, subIntent: sub };
    }

    // Attendance Queries
    if (/حضور|غياب|غاب|غابوا|تأخير|تأخر|اتأخر|attendance|absent|late/i.test(q)) {
        const sub = /اليوم|today/i.test(q) ? "today_rate"
            : /غابوا|أكثر\s*من\s*(\d+)|absent\s*more/i.test(q) ? "absent_threshold"
            : /أكتر\s*موظف|أكثر\s*موظف|المتأخر|most\s*late|top\s*late/i.test(q) ? "top_late"
            : /أكثر\s*قسم|الأقسام|department/i.test(q) ? "dept_attendance"
            : "attendance_summary";
        const absMatch = q.match(/(\d+)\s*(أيام|يوم|days|day)/i);
        return { lang, tool: "get_attendance_summary", module: "attendance", department: dept, months, isReport, subIntent: sub, minAbsent: absMatch ? Number(absMatch[1]) : 3 };
    }

    // Leave Queries
    if (/إجازة|إجازات|رصيد\s*إجازات|leave|vacation/i.test(q)) {
        const sub = /معلق|موافقة|pending|approval/i.test(q) ? "pending_leaves"
            : /منخفض|low\s*balance/i.test(q) ? "low_balance"
            : /أقسام|قسم|department/i.test(q) ? "leaves_by_dept"
            : "leave_summary";
        return { lang, tool: "get_leave_statistics", module: "leaves", department: dept, months, isReport, subIntent: sub };
    }

    // Employee & Contract Queries
    if (/موظف|تعيين|جدد|عقود|عقد|دوران|توزيع|employee|hire|contract|turnover|headcount/i.test(q)) {
        const sub = /جدد|تعيين|new\s*hire/i.test(q) ? "new_hires"
            : /30\s*يوم|تنتهي\s*عقود|expiring/i.test(q) ? "expiring_contracts"
            : /انتهت\s*عقود|expired/i.test(q) ? "expired_contracts"
            : /توزيع|أقسام|distribution/i.test(q) ? "dept_distribution"
            : "employee_stats";
        return { lang, tool: "get_employee_statistics", module: "employees", department: dept, months, isReport, subIntent: sub };
    }

    // Ambiguous follow-up without context -> Ask for clarification instead of guessing!
    if (/^(قارن|تفاصيل|أكثر|المزيد|more|details)$/i.test(q)) {
        return { lang, tool: "clarify", module: "general", department: null, months, isReport: false, subIntent: "ambiguous" };
    }

    return null; // Hand off to Phase 1 engine (RAG / Actions / General)
}

// ----------------------------------------------------------------------------
// Main Phase 2 Query Execution & Formatting Engine
// ----------------------------------------------------------------------------
export async function executePhase2HRQuery({
    question = "",
    role = "employee",
    companyId = "default-company",
    defaultMonth = new Date().toISOString().slice(0, 7),
    conversationContext = {},
    knownDepartments = [],
    toolExecutor // async (toolName, params) => rpcResult
}) {
    // 1. Prompt Injection Defense
    const inj = detectPromptInjection(question);
    if (inj.blocked) {
        return {
            handled: true,
            answer: inj.reason,
            sources: [{ type: "security", label: "Security Guard" }],
            dataTable: null,
            chartSpec: null,
            reportMeta: null,
            nextContext: conversationContext
        };
    }

    const intent = parseHRIntent(question, conversationContext, knownDepartments);
    if (!intent) return { handled: false };

    if (intent.tool === "clarify") {
        return {
            handled: true,
            answer: "السؤال يحتمل أكثر من خيار. هل تقصد تحليل **الحضور والانصراف**، أم **الموظفين والعقود**، أم **الإجازات**، أم **الرواتب**؟ حدد الموضوع والفترة الزمنية وسأعرض لك الأرقام الدقيقة فوراً.",
            sources: [{ type: "system", label: "توضيح مطلوب (Clarification)" }],
            dataTable: null,
            chartSpec: null,
            reportMeta: null,
            nextContext: conversationContext
        };
    }

    // Pre-call RBAC gate (Database RPC enforces the same check independently!)
    if (intent.tool === "get_payroll_summary" && !["admin", "hr"].includes(role)) {
        return {
            handled: true,
            answer: "غير مصرح: تحليلات وتكاليف الرواتب مقتصرة على Admin وHR فقط وفق سياسة الصلاحيات (RBAC).",
            sources: [{ type: "security", label: "Payroll RBAC Guard" }],
            dataTable: null,
            chartSpec: null,
            reportMeta: null,
            nextContext: conversationContext
        };
    }

    const targetMonth = intent.months[0] || conversationContext?.lastMonth || defaultMonth;
    const prevMonth = intent.months[1] || null;
    const toolParams = {
        company_id: companyId,
        month: targetMonth,
        prev_month: prevMonth,
        department: intent.department,
        mode: intent.mode || "month_vs_month",
        min_absent: intent.minAbsent || 3
    };

    // Cached tool execution
    const cacheKey = `${role}:${companyId}:${intent.tool}:${JSON.stringify(toolParams)}`;
    let data = null;
    const cached = queryCache.get(cacheKey);
    if (cached && (Date.now() - cached.ts) < CACHE_TTL_MS) {
        data = cached.data;
    } else {
        try {
            data = await toolExecutor(intent.tool, toolParams);
            if (data && data.authorized !== false) {
                queryCache.set(cacheKey, { ts: Date.now(), data });
            }
        } catch (err) {
            console.warn("[Vexa AI Phase 2 RPC fallback]:", err?.message || err);
            return { handled: false, fallbackReason: err?.message || "RPC unavailable" };
        }
    }

    if (!data || data.authorized === false) {
        return {
            handled: true,
            answer: data?.reason || "غير مصرح بالوصول إلى هذه البيانات وفق صلاحيات دورك.",
            sources: [{ type: "security", label: "DB-Enforced RBAC" }],
            dataTable: null,
            chartSpec: null,
            reportMeta: null,
            nextContext: conversationContext
        };
    }

    const nextContext = {
        ...conversationContext,
        lastTool: intent.tool,
        lastModule: intent.module,
        lastMonth: targetMonth,
        lastDepartment: intent.department || conversationContext?.lastDepartment || null
    };

    const nowStr = new Date().toLocaleString("ar-EG");

    // ------------------------------------------------------------------------
    // Format verified results per tool
    // ------------------------------------------------------------------------
    if (intent.tool === "get_employee_statistics") {
        const dist = data.department_distribution || [];
        let answer = "";
        let dataTable = dist.map(d => ({ "القسم": d.department, "الإجمالي": d.total, "النشطون": d.active }));
        let chartSpec = dist.length > 1 ? {
            type: "pie",
            title: "توزيع الموظفين حسب الأقسام",
            labels: dist.map(d => d.department),
            values: dist.map(d => d.active)
        } : null;

        if (intent.subIntent === "new_hires") {
            const nh = data.new_hires_list || [];
            answer = nh.length
                ? `تم تعيين ${data.new_hires_month} موظفاً جديداً خلال شهر ${data.period}.`
                : `لم يتم تسجيل تعيينات جديدة خلال شهر ${data.period}.`;
            dataTable = nh.map(x => ({ "الاسم": x.name, "القسم": x.department, "المسمى": x.job_title, "تاريخ التعيين": x.join_date }));
            chartSpec = null;
        } else if (intent.subIntent === "expiring_contracts") {
            const list = data.expiring_contracts_list || [];
            answer = `يوجد ${data.expiring_contracts_30d} عقد عمل ينتهي خلال الـ 30 يوماً القادمة (و${data.expired_contracts} عقد منتهي بالفعل).`;
            dataTable = list.map(x => ({ "الموظف": x.emp_name, "القسم": x.department, "تاريخ الانتهاء": x.end_date }));
            chartSpec = null;
        } else if (intent.department) {
            answer = `يوجد ${data.active_employees} موظفاً نشطاً في قسم ${intent.department} (من إجمالي ${data.total_employees} مسجل، وتعيينات الشهر: ${data.new_hires_month}).`;
            chartSpec = null;
        } else {
            answer = `إجمالي الموظفين النشطين: ${data.active_employees} موظفاً (من إجمالي ${data.total_employees}، تعيينات ${data.period}: ${data.new_hires_month}، معدل الدوران السنوي: ${data.turnover_rate_year}%).`;
        }

        return {
            handled: true,
            answer,
            dataTable: dataTable.length ? dataTable : null,
            chartSpec,
            reportMeta: {
                title: intent.isReport ? `تقرير القوى العاملة (${data.period})` : "تحليل الموظفين",
                period: data.period,
                generatedAt: nowStr,
                recordCount: data.total_employees,
                method: "تجميع مباشر من جدولي employees وemployment_contracts",
                kpis: [
                    { label: "النشطون", value: data.active_employees },
                    { label: "تعيينات الشهر", value: data.new_hires_month },
                    { label: "عقود تنتهي (30ي)", value: data.expiring_contracts_30d },
                    { label: "الدوران السنوي", value: `${data.turnover_rate_year}%` }
                ]
            },
            sources: [{ type: "live_db", label: `PostgreSQL RPC: ai_p2_get_employee_statistics (${data.period})` }],
            nextContext
        };
    }

    if (intent.tool === "get_attendance_summary") {
        if (data.scope === "self") {
            return {
                handled: true,
                answer: `ملخص حضورك الشخصي في ${data.period}: ${data.records_count} يوم حضور من أصل ${data.working_days_in_period} يوم عمل (${data.attendance_rate}%)، وحالات التأخير: ${data.late_count}.`,
                dataTable: (data.employee_log || []).map(x => ({ "التاريخ": x.date, "الحضور": x.time, "الانصراف": x.check_out })),
                chartSpec: null,
                reportMeta: { title: `سجل الحضور الشخصي (${data.period})`, period: data.period, generatedAt: nowStr, recordCount: data.records_count, method: "سجلات الحضور الفعلية مقارنة بأيام العمل الفعلية" },
                sources: [{ type: "live_db", label: `بياناتك الحية (${data.period})` }],
                nextContext
            };
        }

        let answer = "";
        let dataTable = [];
        let chartSpec = null;

        if (intent.subIntent === "today_rate") {
            answer = `نسبة الحضور اليوم هي ${data.today_attendance_rate}% (${data.today_present_count} حاضر من أصل ${data.active_employees} موظفاً نشطاً).`;
        } else if (intent.subIntent === "absent_threshold") {
            const list = data.absent_more_than_threshold || [];
            answer = list.length
                ? `يوجد ${list.length} موظفاً تجاوز غيابهم ${intent.minAbsent} أيام خلال ${data.working_days_in_period} يوم عمل منقضي في ${data.period}.`
                : `لا يوجد موظفون تجاوز غيابهم ${intent.minAbsent} أيام في ${data.period}.`;
            dataTable = list.map(x => ({ "الموظف": x.name, "القسم": x.department, "أيام الحضور": x.present_days, "أيام الغياب": x.absent_days }));
        } else if (intent.subIntent === "top_late") {
            const tl = data.top_late || [];
            answer = tl.length
                ? `أكثر الموظفين تأخراً في ${data.period}: ${tl[0].name} (${tl[0].late_days} مرات) من إجمالي ${data.late_count} حالة تأخير (معدل التأخير ${data.late_rate}%).`
                : `لا توجد حالات تأخير مسجلة في ${data.period}.`;
            dataTable = tl.map(x => ({ "الموظف": x.name, "القسم": x.department, "مرات التأخير": x.late_days }));
            if (tl.length > 1) {
                chartSpec = { type: "bar", title: "أكثر الموظفين تأخراً", labels: tl.map(x => x.name), values: tl.map(x => x.late_days) };
            }
        } else {
            const byDept = data.by_department || [];
            answer = `ملخص الحضور لشهر ${data.period} (${data.working_days_in_period} يوم عمل فعلي): معدل الحضور ${data.attendance_rate}% (${data.records_count} سجل)، ومعدل التأخير ${data.late_rate}% (${data.late_count} حالة).`;
            dataTable = byDept.map(d => ({ "القسم": d.department, "النشطون": d.active_employees, "سجلات الحضور": d.records, "التأخيرات": d.late_count }));
            if (byDept.length > 1) {
                chartSpec = { type: "bar", title: "مقارنة الحضور والتأخيرات حسب القسم", labels: byDept.map(d => d.department), values: byDept.map(d => d.late_count) };
            }
        }

        return {
            handled: true,
            answer,
            dataTable: dataTable.length ? dataTable : null,
            chartSpec,
            reportMeta: {
                title: intent.isReport ? `تقرير الحضور والانصراف (${data.period})` : "تحليل الحضور",
                period: data.period,
                generatedAt: nowStr,
                recordCount: data.records_count,
                method: `احتساب السجلات الفعلية ÷ (${data.active_employees} موظف × ${data.working_days_in_period} يوم عمل فعلي)`,
                kpis: [
                    { label: "معدل الحضور", value: `${data.attendance_rate}%` },
                    { label: "حضور اليوم", value: `${data.today_attendance_rate}%` },
                    { label: "معدل التأخير", value: `${data.late_rate}%` },
                    { label: "أيام العمل", value: data.working_days_in_period }
                ]
            },
            sources: [{ type: "live_db", label: `PostgreSQL RPC: ai_p2_get_attendance_summary (${data.period})` }],
            nextContext
        };
    }

    if (intent.tool === "get_leave_statistics") {
        if (data.scope === "self") {
            return {
                handled: true,
                answer: `إجمالي إجازاتك المعتمدة هذا العام: ${data.used_days_year} يوماً، والرصيد السنوي التقديري المتبقي: ${data.remaining_annual_est} يوماً.`,
                dataTable: null, chartSpec: null, reportMeta: null,
                sources: [{ type: "live_db", label: `بيانات إجازاتك الحية (${data.period})` }],
                nextContext
            };
        }

        let answer = "";
        let dataTable = [];
        let chartSpec = null;

        if (intent.subIntent === "low_balance") {
            const lb = data.low_balance_employees || [];
            answer = lb.length
                ? `يوجد ${lb.length} موظفاً لديهم رصيد إجازات منخفض (≤ 5 أيام متبقية).`
                : `لا يوجد موظفون برصيد إجازات منخفض حالياً.`;
            dataTable = lb.map(x => ({ "الموظف": x.name, "القسم": x.department, "المستخدم": x.used_days, "المتبقي": x.remaining_days }));
        } else if (intent.subIntent === "leaves_by_dept") {
            const bd = data.by_department || [];
            answer = bd.length
                ? `أكثر الأقسام طلباً للإجازات: قسم "${bd[0].department}" بواقع ${bd[0].requests} طلب (${bd[0].days} يوماً).`
                : `لا توجد طلبات إجازة مسجلة للمقارنة بين الأقسام.`;
            dataTable = bd.map(d => ({ "القسم": d.department, "عدد الطلبات": d.requests, "إجمالي الأيام": d.days }));
            if (bd.length > 1) chartSpec = { type: "bar", title: "طلبات الإجازات حسب القسم", labels: bd.map(d => d.department), values: bd.map(d => d.requests) };
        } else {
            const pl = data.pending_list || [];
            answer = `يوجد ${data.pending_requests_count} طلب إجازة معلق بانتظار الموافقة، وإجمالي أيام الإجازات المعتمدة في ${data.period} هو ${data.used_days_month} يوماً.`;
            dataTable = pl.map(x => ({ "الموظف": x.emp_name, "القسم": x.department, "النوع": x.type, "البداية": x.start_date, "المدة": x.duration, "الحالة": x.status }));
        }

        return {
            handled: true,
            answer,
            dataTable: dataTable.length ? dataTable : null,
            chartSpec,
            reportMeta: {
                title: intent.isReport ? `تقرير الإجازات (${data.period})` : "تحليل الإجازات",
                period: data.period, generatedAt: nowStr,
                recordCount: data.pending_requests_count + (data.by_department || []).reduce((a, b) => a + b.requests, 0),
                method: "تجميع مباشر من جدول leaves مع استبعاد الحسابات الإدارية"
            },
            sources: [{ type: "live_db", label: `PostgreSQL RPC: ai_p2_get_leave_statistics (${data.period})` }],
            nextContext
        };
    }

    if (intent.tool === "get_payroll_summary") {
        const byDept = data.by_department || [];
        const deltaTxt = data.delta_percent !== null
            ? ` (الفرق عن ${data.prev_period}: ${data.delta_amount >= 0 ? "+" : ""}${Number(data.delta_amount).toLocaleString()} ج.م بنسبة ${data.delta_percent >= 0 ? "+" : ""}${data.delta_percent}%)`
            : "";
        const anomTxt = data.unusual_variance ? "\n⚠️ تنبيه تحليلي: يوجد تغيّر غير معتاد في تكلفة الرواتب يتجاوز ±15% ويستدعي المراجعة." : "";

        const answer = `إجمالي صافي الرواتب لشهر ${data.period}: ${Number(data.total_net_current).toLocaleString()} ج.م لعدد ${data.employees_paid} موظفاً${deltaTxt}. متوسط الراتب الأساسي في الشركة: ${Number(data.average_salary).toLocaleString()} ج.م.${anomTxt}`;
        const dataTable = byDept.map(d => ({ "القسم": d.department, "عدد الموظفين": d.employees, "إجمالي الرواتب (ج.م)": Number(d.total_salary).toLocaleString(), "متوسط الراتب": Number(d.avg_salary).toLocaleString() }));
        const chartSpec = byDept.length > 1 ? { type: "bar", title: "تكلفة الرواتب حسب القسم (ج.م)", labels: byDept.map(d => d.department), values: byDept.map(d => Number(d.total_salary)) } : null;

        return {
            handled: true,
            answer,
            dataTable: dataTable.length ? dataTable : null,
            chartSpec,
            reportMeta: {
                title: intent.isReport ? `تقرير الرواتب حسب الأقسام (${data.period})` : "تحليل تكاليف الرواتب",
                period: data.period, generatedAt: nowStr, recordCount: data.employees_paid,
                method: "تجميع صافي المسير من جدول payrolls والرواتب الأساسية من employees (Admin/HR فقط)",
                kpis: [
                    { label: "صافي المسير", value: `${Number(data.total_net_current).toLocaleString()} ج.م` },
                    { label: "التغير الشهري", value: data.delta_percent !== null ? `${data.delta_percent}%` : "—" },
                    { label: "متوسط الراتب", value: `${Number(data.average_salary).toLocaleString()} ج.م` },
                    { label: "المصروف لهم", value: data.employees_paid }
                ]
            },
            sources: [{ type: "live_db", label: `PostgreSQL RPC: ai_p2_get_payroll_summary (${data.period})` }],
            nextContext
        };
    }

    if (intent.tool === "compare_periods") {
        const a = data.period_a || {};
        const b = data.period_b || {};
        const dirAr = data.direction === "up" ? "تحسّن ↑" : data.direction === "down" ? "تراجع ↓" : "استقرار →";
        const answer = `مقارنة الحضور الموزونة بأيام العمل الفعلية (${data.mode}):\n- الفترة الحالية (${a.start} إلى ${a.end} — ${a.working_days} يوم عمل): معدل الحضور ${a.attendance_rate}% (${a.records} سجل، تأخيرات: ${a.late})\n- الفترة السابقة (${b.start} إلى ${b.end} — ${b.working_days} يوم عمل): معدل الحضور ${b.attendance_rate}% (${b.records} سجل، تأخيرات: ${b.late})\n- الفرق: ${data.rate_delta >= 0 ? "+" : ""}${data.rate_delta}% (${dirAr}).`;
        const dataTable = [
            { "الفترة": `${a.start} → ${a.end}`, "أيام العمل": a.working_days, "سجلات الحضور": a.records, "التأخيرات": a.late, "معدل الحضور %": `${a.attendance_rate}%` },
            { "الفترة": `${b.start} → ${b.end}`, "أيام العمل": b.working_days, "سجلات الحضور": b.records, "التأخيرات": b.late, "معدل الحضور %": `${b.attendance_rate}%` }
        ];
        return {
            handled: true,
            answer,
            dataTable,
            chartSpec: { type: "bar", title: "مقارنة معدل الحضور بين الفترتين (%)", labels: ["الفترة الحالية", "الفترة السابقة"], values: [a.attendance_rate, b.attendance_rate] },
            reportMeta: {
                title: `مقارنة الأداء الزمني (${data.mode})`, period: `${a.start} vs ${b.start}`,
                generatedAt: nowStr, recordCount: (a.records || 0) + (b.records || 0),
                method: "مقارنة معدلات موزونة بعدد أيام العمل الفعلية لكل فترة لمنع التضليل"
            },
            sources: [{ type: "live_db", label: `PostgreSQL RPC: ai_p2_compare_periods (${data.mode})` }],
            nextContext
        };
    }

    return { handled: false };
}
