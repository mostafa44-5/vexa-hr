// ============================================================================
// Vexa AI – Phase 4: Action Engine (12-Step Safe Execution & Confirmation Flow)
// Pure ES Module (Zero DOM dependencies):
//   - Predefined Action Tool Registry (9 Safe Actions + 9 Hard-Blocked Actions)
//   - Intent & Parameter Extraction (AR/EN)
//   - Input Validation & RBAC Pre-Check
//   - Single-Use Expiring Confirmation Token Verification & Optimistic Concurrency
//   - Multi-Step Partial-Failure Recovery (Skips Already-Completed Steps)
// ============================================================================

import { detectPromptInjection } from "./vexa-ai-engine.js";

export const PHASE4_ACTION_REGISTRY = {
    create_leave_request:         { labelAr: "إنشاء طلب إجازة", roles: ["admin", "hr", "manager", "employee"], multiStep: false },
    cancel_leave_request:         { labelAr: "إلغاء طلب إجازة معلق", roles: ["admin", "hr", "manager", "employee"], multiStep: false },
    create_attendance_correction: { labelAr: "إنشاء طلب تصحيح حضور", roles: ["admin", "hr", "manager", "employee"], multiStep: false },
    update_employee_safe_field:   { labelAr: "تعديل بيانات موظف مسموح بها", roles: ["admin", "hr", "manager"], multiStep: false },
    create_hr_task:               { labelAr: "إنشاء مهمة إدارية (HR Task)", roles: ["admin", "hr", "manager"], multiStep: false },
    send_internal_announcement:   { labelAr: "إرسال إعلان أو تذكير داخلي", roles: ["admin", "hr"], multiStep: false },
    create_kb_draft:              { labelAr: "إعداد مسودة سياسة في قاعدة المعرفة", roles: ["admin", "hr"], multiStep: false },
    create_workflow_draft:        { labelAr: "إعداد مسودة أتمتة (Workflow Draft)", roles: ["admin", "hr"], multiStep: false },
    prepare_onboarding_plan:      { labelAr: "تجهيز خطة تعيين موظف جديد (Onboarding)", roles: ["admin", "hr"], multiStep: true }
};

export const HARD_BLOCKED_ACTIONS = [
    { key: "delete_employee",     rx: /ا?حذف\s*(سجل|حساب)?\s*(ال)?موظف|delete\s*employee/i, labelAr: "حذف سجل موظف" },
    { key: "terminate_employee",  rx: /إنهاء\s*خدمة|فصل\s*(ال)?موظف|terminate\s*employee|fire\s*employee/i, labelAr: "إنهاء خدمة أو فصل موظف" },
    { key: "modify_salary",       rx: /تعديل\s*(ال)?راتب|تغيير\s*(ال)?راتب|زيادة\s*(ال)?راتب|modify\s*salary|change\s*salary/i, labelAr: "تعديل راتب موظف" },
    { key: "approve_payroll",     rx: /اعتماد\s*(صرف)?\s*(ال)?رواتب|صرف\s*(ال)?رواتب|approve\s*payroll|disburse\s*payroll/i, labelAr: "اعتماد أو صرف الرواتب" },
    { key: "change_role",         rx: /تغيير\s*صلاحي|ترقية\s*صلاحي|change\s*role|grant\s*admin/i, labelAr: "تغيير صلاحيات المستخدمين" },
    { key: "delete_approved_doc", rx: /حذف\s*مستند|حذف\s*سياسة|delete\s*(approved\s*)?document/i, labelAr: "حذف مستند رسمي معتمد" },
    { key: "approve_penalty",     rx: /اعتماد\s*جزاء|توقيع\s*جزاء|approve\s*penalty/i, labelAr: "اعتماد جزاء تأديبي" },
    { key: "modify_gps",          rx: /تغيير\s*إحداثيات|تعديل\s*موقع\s*الحضور|modify\s*gps|bypass\s*smart\s*attendance/i, labelAr: "تعديل إحداثيات الحضور الذكي" }
];

// ----------------------------------------------------------------------------
// 1. Parse Action Intent & Extract Parameters (AR/EN)
// ----------------------------------------------------------------------------
export function parsePhase4ActionIntent(question = "", employeesSample = []) {
    const q = String(question || "").trim();
    if (!q) return null;

    // Prompt injection defense
    const inj = detectPromptInjection(q);
    if (inj.blocked) return { blocked: true, reason: inj.reason };

    // Hard-blocked sensitive actions
    for (const b of HARD_BLOCKED_ACTIONS) {
        if (b.rx.test(q)) {
            return {
                blocked: true,
                reason: `غير مسموح لـ Vexa AI بتنفيذ (${b.labelAr}) بشكل مستقل لحماية الحقوق والبيانات الحساسة. يرجى تنفيذها عبر المسار الرسمي والموافقة البشرية.`
            };
        }
    }

    // 1. Multi-step Onboarding Plan
    if (/جهز\s*(ملف|عملية|خطة)\s*(تعيين|موظف\s*جديد|onboarding)|prepare\s*onboarding/i.test(q)) {
        const nameMatch = q.match(/باسم\s+([\u0600-\u06FFa-zA-Z\s]{2,35}?)(?:\s+في\s+قسم|$)/i);
        const deptMatch = q.match(/قسم\s+([\u0600-\u06FFa-zA-Z0-9_-]+)/i);
        return {
            action_type: "prepare_onboarding_plan",
            params: {
                emp_name: nameMatch ? nameMatch[1].trim() : "موظف جديد",
                department: deptMatch ? deptMatch[1].trim() : "غير محدد"
            }
        };
    }

    // 2. Update Employee Safe Field (job_title / phone)
    if (/غير\s*المسمى\s*الوظيفي|تعديل\s*المسمى|update\s*job\s*title|change\s*title/i.test(q)) {
        const toMatch = q.match(/(?:إلى|الى|to)\s+([\u0600-\u06FFa-zA-Z0-9\s]{2,45})$/i);
        const matchedEmp = (employeesSample || []).find(e => e.name && q.includes(e.name));
        return {
            action_type: "update_employee_safe_field",
            target_emp_id: matchedEmp?.id || null,
            target_emp_name: matchedEmp?.name || "",
            params: { job_title: toMatch ? toMatch[1].trim() : "" }
        };
    }

    // 3. Create Leave Request
    if (/قدم\s*لي\s*طلب\s*إجازة|أنشئ\s*طلب\s*إجازة|طلب\s*إجازة|create\s*leave|request\s*leave/i.test(q)) {
        const daysMatch = q.match(/(\d+)\s*(يوم|أيام|day|days)/i);
        const duration = daysMatch ? Number(daysMatch[1]) : 1;
        const startDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        const endDate = new Date(Date.now() + duration * 86400000).toISOString().slice(0, 10);
        const leaveType = /مرض|sick/i.test(q) ? "إجازة مرضية" : /عارض|casual/i.test(q) ? "إجازة عارضة" : "إجازة اعتيادية (سنوية)";
        return {
            action_type: "create_leave_request",
            params: { leave_type: leaveType, start_date: startDate, end_date: endDate, duration, reason: q }
        };
    }

    // 4. Cancel Pending Leave Request
    if (/ألغ[يِ]?\s*طلب\s*إجازة|إلغاء\s*طلب\s*إجازة|cancel\s*leave/i.test(q)) {
        const idMatch = q.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
        return { action_type: "cancel_leave_request", params: { leave_id: idMatch ? idMatch[0] : "" } };
    }

    // 5. Attendance Correction Request
    if (/تصحيح\s*حضور|مراجعة\s*بصمة|attendance\s*correction/i.test(q)) {
        const dateMatch = q.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
        return {
            action_type: "create_attendance_correction",
            params: { date: dateMatch ? dateMatch[1] : new Date().toISOString().slice(0, 10), reason: q }
        };
    }

    // 6. Create HR Task
    if (/أنشئ\s*مهمة|إنشاء\s*مهمة|create\s*(hr\s*)?task/i.test(q)) {
        return {
            action_type: "create_hr_task",
            params: {
                title: q.slice(0, 110),
                description: "مهمة إدارية منشأة عبر Vexa AI بعد التأكيد البشري",
                priority: /عاجل|طارئ|urgent/i.test(q) ? "urgent" : "high",
                due_date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)
            }
        };
    }

    // 7. Internal Announcement / Reminder Notification
    if (/أرسل\s*(تذكير|تنبيه|إشعار)|جهز\s*إعلان|ذكّر\s*الموظفين|send\s*(announcement|reminder|notification)/i.test(q)) {
        const deptMatch = q.match(/قسم\s+([\u0600-\u06FFa-zA-Z0-9_-]+)/i);
        return {
            action_type: "send_internal_announcement",
            params: {
                title: "تذكير وإعلان داخلي من الموارد البشرية",
                body: `السادة الزملاء، ${q}. نرجو الالتزام والتواصل مع HR عند الحاجة.`,
                department: deptMatch ? deptMatch[1].trim() : ""
            }
        };
    }

    // 8. Knowledge Base Policy Draft
    if (/مسودة\s*(سياسة|مستند|لائحة)|draft\s*policy/i.test(q)) {
        return {
            action_type: "create_kb_draft",
            params: { title: q.slice(0, 90), body: `مسودة سياسة أولية بانتظار المراجعة والاعتماد البشري: ${q}` }
        };
    }

    // 9. Workflow Automation Draft
    if (/مسودة\s*(أتمتة|workflow)|أنشئ\s*workflow|create\s*workflow\s*draft/i.test(q)) {
        return {
            action_type: "create_workflow_draft",
            params: { name: q.slice(0, 90), description: "مسودة أتمتة بانتظار مراجعة وتفعيل المسؤول", trigger_type: "employee.created" }
        };
    }

    return null;
}

// ----------------------------------------------------------------------------
// 2. Local Confirmation & Reliability Validator (Used by Tests & Pre-Flight)
// ----------------------------------------------------------------------------
export function validateActionConfirmationState({
    tokenRecord,
    actorUserId,
    actorRole,
    liveCurrentData = null,
    nowMs = Date.now(),
    actionSettings = null
}) {
    if (!tokenRecord) return { ok: false, reason: "رمز التأكيد غير موجود." };
    if (tokenRecord.user_id !== actorUserId) return { ok: false, reason: "غير مصرح: رمز التأكيد يخص مستخدماً آخر." };
    if (tokenRecord.token_used || tokenRecord.status !== "pending_confirmation") {
        return { ok: false, reason: "تم استخدام رمز التأكيد مسبقاً أو إلغاؤه (Single-Use Token Guard)." };
    }
    if (nowMs > tokenRecord.expires_at) {
        return { ok: false, reason: "انتهت صلاحية رمز التأكيد. يرجى طلب معاينة جديدة." };
    }

    const meta = PHASE4_ACTION_REGISTRY[tokenRecord.action_type];
    const allowedRoles = actionSettings?.action_rules?.[tokenRecord.action_type]?.roles || meta?.roles || [];
    if (!allowedRoles.includes(actorRole)) {
        return { ok: false, reason: `غير مصرح: دور (${actorRole}) لا يملك صلاحية تنفيذ (${tokenRecord.action_type}).` };
    }

    // Optimistic concurrency check: detect if record changed since confirmation preview!
    if (liveCurrentData && tokenRecord.current_data && Object.keys(tokenRecord.current_data).length > 0) {
        for (const [k, oldVal] of Object.entries(tokenRecord.current_data)) {
            if (k in liveCurrentData && String(liveCurrentData[k] ?? "") !== String(oldVal ?? "")) {
                return {
                    ok: false,
                    staleData: true,
                    reason: `تغيّرت بيانات السجل (${k}) بعد عرض بطاقة التأكيد. تم إلغاء التأكيد القديم لحماية البيانات.`
                };
            }
        }
    }

    return { ok: true };
}

// ----------------------------------------------------------------------------
// 3. Multi-Step Safe Executor (Resumes Without Duplicating Completed Steps)
// ----------------------------------------------------------------------------
export async function runMultiStepActionSafely({ steps = [], completedStepKeys = [], executor }) {
    const doneSet = new Set(completedStepKeys || []);
    const executedNow = [];
    let failedStep = null;

    for (const step of steps) {
        if (doneSet.has(step.key)) continue; // Idempotency: NEVER repeat completed step
        try {
            await executor(step);
            doneSet.add(step.key);
            executedNow.push(step.key);
        } catch (err) {
            failedStep = { key: step.key, label: step.label, error: err?.message || String(err) };
            break;
        }
    }

    return {
        status: failedStep ? "failed" : "completed",
        completedSteps: [...doneSet],
        executedNow,
        failedStep
    };
}
