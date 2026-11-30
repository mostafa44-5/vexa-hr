// ============================================================================
// Vexa Workflow Automation — Pure Decoupled Engine & Registries (ES Module)
// Components:
//   1. TRIGGER_REGISTRY (Extensible 8-category library)
//   2. CONDITION_OPERATORS & ConditionEvaluator (13 operators + AND/OR/NOT)
//   3. ACTION_REGISTRY (7-category library + Sensitive Action Human-Approval Guard)
//   4. WORKFLOW_TEMPLATES (8 Ready-to-Use HR Automation Templates)
//   5. WorkflowValidator (Infinite Loop / Cycle Guard, Max Steps, Security Checks)
//   6. WorkflowEngine (Real Idempotent Step Execution, Branching, Safe Failed-Step Retry)
//   7. ApprovalEngine (Single / Sequential / Parallel / Delegation / Escalation)
//   8. AutomationAnalytics (Dashboard KPIs + Configurable Time Saved Estimate)
// ============================================================================

export const MAX_WORKFLOW_STEPS = 25;

// ----------------------------------------------------------------------------
// 1. Extensible Trigger Registry (33 Built-in Events across 8 Categories)
// ----------------------------------------------------------------------------
export const TRIGGER_REGISTRY = [
    // Employee Events
    { id: "employee.created", category: "employee", labelAr: "إضافة موظف جديد", labelEn: "Employee Created" },
    { id: "employee.updated", category: "employee", labelAr: "تحديث بيانات موظف", labelEn: "Employee Updated" },
    { id: "employee.activated", category: "employee", labelAr: "تفعيل حساب موظف", labelEn: "Employee Activated" },
    { id: "employee.deactivated", category: "employee", labelAr: "إيقاف حساب موظف", labelEn: "Employee Deactivated" },
    { id: "employee.resigned", category: "employee", labelAr: "استقالة موظف", labelEn: "Employee Resigned" },
    { id: "employee.terminated", category: "employee", labelAr: "إنهاء خدمة موظف", labelEn: "Employee Terminated" },
    // Attendance Events
    { id: "attendance.checked_in", category: "attendance", labelAr: "تسجيل حضور موظف", labelEn: "Employee Checked In" },
    { id: "attendance.checked_out", category: "attendance", labelAr: "تسجيل انصراف موظف", labelEn: "Employee Checked Out" },
    { id: "attendance.late", category: "attendance", labelAr: "تأخير موظف", labelEn: "Employee Late" },
    { id: "attendance.absent", category: "attendance", labelAr: "غياب موظف", labelEn: "Employee Absent" },
    { id: "attendance.overtime_recorded", category: "attendance", labelAr: "تسجيل ساعات إضافية", labelEn: "Overtime Recorded" },
    { id: "attendance.correction_requested", category: "attendance", labelAr: "طلب تصحيح حضور", labelEn: "Attendance Correction Requested" },
    // Leave Events
    { id: "leave.created", category: "leave", labelAr: "إنشاء طلب إجازة", labelEn: "Leave Request Created" },
    { id: "leave.approved", category: "leave", labelAr: "اعتماد طلب إجازة", labelEn: "Leave Request Approved" },
    { id: "leave.rejected", category: "leave", labelAr: "رفض طلب إجازة", labelEn: "Leave Request Rejected" },
    { id: "leave.balance_threshold", category: "leave", labelAr: "وصول رصيد الإجازات لقيمة محددة", labelEn: "Leave Balance Reached Value" },
    // Contract Events
    { id: "contract.created", category: "contract", labelAr: "إنشاء عقد عمل", labelEn: "Contract Created" },
    { id: "contract.updated", category: "contract", labelAr: "تحديث عقد عمل", labelEn: "Contract Updated" },
    { id: "contract.expiring_soon", category: "contract", labelAr: "قرب انتهاء عقد عمل", labelEn: "Contract Expiring Soon" },
    { id: "contract.expired", category: "contract", labelAr: "انتهاء عقد عمل", labelEn: "Contract Expired" },
    // Payroll Events
    { id: "payroll.created", category: "payroll", labelAr: "تجهيز مسير رواتب", labelEn: "Payroll Created" },
    { id: "payroll.approved", category: "payroll", labelAr: "اعتماد مسير رواتب", labelEn: "Payroll Approved" },
    { id: "payroll.published", category: "payroll", labelAr: "نشر مسير الرواتب", labelEn: "Payroll Published" },
    { id: "payroll.payment_updated", category: "payroll", labelAr: "تحديث حالة صرف الرواتب", labelEn: "Payroll Payment Status Updated" },
    // Recruitment Events
    { id: "recruitment.application_received", category: "recruitment", labelAr: "استلام طلب توظيف", labelEn: "Job Application Received" },
    { id: "recruitment.status_changed", category: "recruitment", labelAr: "تغيير مرحلة مرشح", labelEn: "Candidate Status Changed" },
    { id: "recruitment.interview_scheduled", category: "recruitment", labelAr: "جدولة مقابلة عمل", labelEn: "Interview Scheduled" },
    { id: "recruitment.candidate_accepted", category: "recruitment", labelAr: "قبول مرشح", labelEn: "Candidate Accepted" },
    { id: "recruitment.candidate_rejected", category: "recruitment", labelAr: "رفض مرشح", labelEn: "Candidate Rejected" },
    // Document Events
    { id: "document.uploaded", category: "document", labelAr: "رفع مستند جديد", labelEn: "Document Uploaded" },
    { id: "document.expiring_soon", category: "document", labelAr: "قرب انتهاء مستند", labelEn: "Document Expiring Soon" },
    { id: "document.expired", category: "document", labelAr: "انتهاء صلاحية مستند", labelEn: "Document Expired" },
    { id: "document.missing", category: "document", labelAr: "مستند ناقص", labelEn: "Document Missing" },
    // System Events
    { id: "system.specific_date", category: "system", labelAr: "الوصول لتاريخ محدد", labelEn: "Specific Date Reached" },
    { id: "system.scheduled_time", category: "system", labelAr: "موعد مجدول تلقائياً", labelEn: "Scheduled Time Reached" },
    { id: "system.manual", category: "system", labelAr: "تشغيل يدوي للعملية", labelEn: "Workflow Manually Triggered" }
];

export function registerCustomTrigger(triggerDef) {
    if (!triggerDef?.id || TRIGGER_REGISTRY.some(t => t.id === triggerDef.id)) return false;
    TRIGGER_REGISTRY.push(triggerDef);
    return true;
}

// ----------------------------------------------------------------------------
// 2. Condition Operators & Evaluator (13 Operators + AND / OR / NOT)
// ----------------------------------------------------------------------------
export const CONDITION_OPERATORS = [
    { id: "equals", labelAr: "يساوي (=)", labelEn: "Equals" },
    { id: "not_equals", labelAr: "لا يساوي (≠)", labelEn: "Not Equals" },
    { id: "gt", labelAr: "أكبر من (>)", labelEn: "Greater Than" },
    { id: "lt", labelAr: "أصغر من (<)", labelEn: "Less Than" },
    { id: "gte", labelAr: "أكبر من أو يساوي (≥)", labelEn: "Greater Than or Equal" },
    { id: "lte", labelAr: "أصغر من أو يساوي (≤)", labelEn: "Less Than or Equal" },
    { id: "contains", labelAr: "يحتوي على", labelEn: "Contains" },
    { id: "not_contains", labelAr: "لا يحتوي على", labelEn: "Does Not Contain" },
    { id: "is_empty", labelAr: "فارغ", labelEn: "Is Empty" },
    { id: "is_not_empty", labelAr: "غير فارغ", labelEn: "Is Not Empty" },
    { id: "between", labelAr: "بين قيمتين", labelEn: "Between" },
    { id: "before", labelAr: "قبل تاريخ", labelEn: "Before" },
    { id: "after", labelAr: "بعد تاريخ", labelEn: "After" }
];

function getFieldValue(payload, path) {
    if (!payload || !path) return undefined;
    return String(path).split(".").reduce((acc, k) => (acc != null ? acc[k] : undefined), payload);
}

export function evaluateRule(rule, payload) {
    const actual = getFieldValue(payload, rule.field);
    const op = rule.operator;
    const target = rule.value;
    const target2 = rule.value2;

    switch (op) {
        case "equals":
            return String(actual ?? "").toLowerCase() === String(target ?? "").toLowerCase();
        case "not_equals":
            return String(actual ?? "").toLowerCase() !== String(target ?? "").toLowerCase();
        case "gt":
            return Number(actual) > Number(target);
        case "lt":
            return Number(actual) < Number(target);
        case "gte":
            return Number(actual) >= Number(target);
        case "lte":
            return Number(actual) <= Number(target);
        case "contains":
            return String(actual ?? "").toLowerCase().includes(String(target ?? "").toLowerCase());
        case "not_contains":
            return !String(actual ?? "").toLowerCase().includes(String(target ?? "").toLowerCase());
        case "is_empty":
            return actual === undefined || actual === null || String(actual).trim() === "";
        case "is_not_empty":
            return actual !== undefined && actual !== null && String(actual).trim() !== "";
        case "between": {
            const num = Number(actual);
            return Number.isFinite(num) && num >= Number(target) && num <= Number(target2);
        }
        case "before": {
            const d1 = Date.parse(actual), d2 = Date.parse(target);
            return Number.isFinite(d1) && Number.isFinite(d2) && d1 < d2;
        }
        case "after": {
            const d1 = Date.parse(actual), d2 = Date.parse(target);
            return Number.isFinite(d1) && Number.isFinite(d2) && d1 > d2;
        }
        default:
            return false;
    }
}

export function evaluateConditionGroup(group, payload) {
    if (!group) return true;
    const rules = Array.isArray(group.rules) ? group.rules : [];
    const groups = Array.isArray(group.groups) ? group.groups : [];
    if (rules.length === 0 && groups.length === 0) return true;

    const results = [
        ...rules.map(r => evaluateRule(r, payload)),
        ...groups.map(g => evaluateConditionGroup(g, payload))
    ];

    const logic = String(group.logic || "AND").toUpperCase();
    let passed = logic === "OR" ? results.some(Boolean) : results.every(Boolean);
    if (group.negate || logic === "NOT") passed = !passed;
    return passed;
}

// ----------------------------------------------------------------------------
// 3. Action Registry (7 Categories + Sensitive Action Guard)
// ----------------------------------------------------------------------------
export const ACTION_REGISTRY = [
    // Notification Actions
    { id: "notify.in_app", category: "notification", labelAr: "إرسال إشعار داخل النظام", labelEn: "Send In-App Notification", sensitive: false },
    { id: "notify.hr_manager", category: "notification", labelAr: "إشعار مدير الموارد البشرية (HR)", labelEn: "Notify HR Manager", sensitive: false },
    { id: "notify.dept_manager", category: "notification", labelAr: "إشعار مدير القسم", labelEn: "Notify Department Manager", sensitive: false },
    { id: "notify.employee", category: "notification", labelAr: "إشعار الموظف", labelEn: "Notify Employee", sensitive: false },
    { id: "notify.email", category: "notification", labelAr: "إرسال بريد إلكتروني (سجل/قالب)", labelEn: "Send Email Notification", sensitive: false },
    // Task Actions
    { id: "task.create", category: "task", labelAr: "إنشاء مهمة إدارية (Task)", labelEn: "Create Administrative Task", sensitive: false },
    // Employee Actions
    { id: "employee.add_note", category: "employee", labelAr: "إضافة ملاحظة بسجل الموظف", labelEn: "Add Employee Note", sensitive: false },
    { id: "employee.assign_owner", category: "employee", labelAr: "تعيين مسؤول متابعة للموظف", labelEn: "Assign Follow-Up Owner", sensitive: false },
    { id: "employee.update_safe_field", category: "employee", labelAr: "تحديث حقل مسموح بملف الموظف", labelEn: "Update Allowed Employee Field", sensitive: false },
    // Leave Actions
    { id: "leave.create_review_task", category: "leave", labelAr: "إنشاء مهمة مراجعة طلب إجازة", labelEn: "Create Leave Review Task", sensitive: false },
    { id: "leave.request_documents", category: "leave", labelAr: "طلب مستندات إضافية للإجازة", labelEn: "Request Leave Documents", sensitive: false },
    { id: "leave.approval_reminder", category: "leave", labelAr: "تذكير بتأخر اعتماد الإجازة", labelEn: "Send Leave Approval Reminder", sensitive: false },
    // Contract Actions
    { id: "contract.expiry_alert", category: "contract", labelAr: "تنبيه بقرب انتهاء العقد", labelEn: "Send Contract Expiry Alert", sensitive: false },
    { id: "contract.renewal_task", category: "contract", labelAr: "إنشاء مهمة تجديد ومراجعة العقد", labelEn: "Create Contract Renewal Task", sensitive: false },
    // Recruitment Actions
    { id: "recruitment.ack_applicant", category: "recruitment", labelAr: "رسالة تأكيد استلام طلب التوظيف", labelEn: "Acknowledge Job Application", sensitive: false },
    { id: "recruitment.cv_review_task", category: "recruitment", labelAr: "مهمة مراجعة السيرة الذاتية", labelEn: "Create CV Review Task", sensitive: false },
    // Document Actions
    { id: "document.expiry_alert", category: "document", labelAr: "تنبيه بانتهاء صلاحية مستند", labelEn: "Send Document Expiry Alert", sensitive: false },
    { id: "document.upload_task", category: "document", labelAr: "إنشاء مهمة رفع مستند محدث", labelEn: "Create Document Upload Task", sensitive: false },
    // Approval Step (Multi-Level)
    { id: "approval.request", category: "approval", labelAr: "مسار موافقة بشري (مستوى أو أكثر)", labelEn: "Human Approval Step", sensitive: false },
    // Sensitive Actions (STRICTLY require preceding human approval step!)
    { id: "payroll.publish_notice", category: "payroll", labelAr: "إخطار الموظفين بنشر الرواتب (يتطلب اعتماداً بشرياً)", labelEn: "Publish Payroll Notice (Requires Approval)", sensitive: true },
    { id: "employee.offboarding_checklist", category: "employee", labelAr: "بدء قائمة إنهاء الخدمة (بدون حذف الحساب تلقائياً)", labelEn: "Start Offboarding Checklist (No Auto-Delete)", sensitive: true }
];

// Explicitly forbidden destructive actions (hard-blocked by safety layer)
const FORBIDDEN_ACTIONS = new Set([
    "employee.delete_account",
    "employee.delete_documents",
    "payroll.auto_disburse",
    "disciplinary.auto_penalty",
    "auth.escalate_role"
]);

// ----------------------------------------------------------------------------
// 4. Ready-to-Use Workflow Templates (8 Official Vexa HR Templates)
// ----------------------------------------------------------------------------
export const WORKFLOW_TEMPLATES = [
    {
        key: "tpl_01_onboarding",
        nameAr: "قالب 01 – تعيين موظف جديد (Onboarding)",
        nameEn: "Template 01 – New Employee Onboarding",
        descriptionAr: "تجهيز ملف الموظف، إخطار HR والمدير المباشر، وطلب المستندات المطلوبة تلقائياً عند إضافة موظف.",
        category: "onboarding",
        trigger_type: "employee.created",
        conditions: { logic: "AND", negate: false, rules: [{ field: "status", operator: "equals", value: "active" }] },
        steps: [
            { id: "s1", type: "action", action_type: "task.create", label: "تجهيز ملف الموظف ومراجعة مسوغات التعيين", branch: "always", config: { assigned_role: "hr", priority: "high", due_days: 3 } },
            { id: "s2", type: "action", action_type: "notify.hr_manager", label: "إخطار مدير الموارد البشرية بالتعيين الجديد", branch: "always", config: { message: "تمت إضافة موظف جديد وفتح مهام التجهيز." } },
            { id: "s3", type: "action", action_type: "document.upload_task", label: "إرسال قائمة المستندات المطلوبة للموظف", branch: "always", config: { assigned_role: "employee", priority: "high", due_days: 7 } },
            { id: "s4", type: "action", action_type: "notify.dept_manager", label: "إخطار المدير المباشر بانضمام الموظف", branch: "always", config: { message: "انضم عضو جديد لقسمك، يرجى تجهيز خطة الاستقبال." } }
        ]
    },
    {
        key: "tpl_02_contract_expiration",
        nameAr: "قالب 02 – تنبيه انتهاء العقود (30 يوماً)",
        nameEn: "Template 02 – Contract Expiration",
        descriptionAr: "إرسال تنبيه لـ HR والمدير وإنشاء مهمة مراجعة تجديد العقد قبل الانتهاء بـ 30 يوماً (قابل للتعديل).",
        category: "contracts",
        trigger_type: "contract.expiring_soon",
        schedule_config: { schedule_type: "contract_expiry_offset", offset_days: 30, run_time: "09:00" },
        conditions: { logic: "AND", negate: false, rules: [{ field: "days_until_expiry", operator: "lte", value: 30 }] },
        steps: [
            { id: "s1", type: "action", action_type: "contract.expiry_alert", label: "إرسال تنبيه بقرب انتهاء العقد إلى HR", branch: "always", config: { target_role: "hr" } },
            { id: "s2", type: "action", action_type: "contract.renewal_task", label: "إنشاء مهمة مراجعة وتجديد العقد", branch: "always", config: { assigned_role: "hr", priority: "high", due_days: 10 } },
            { id: "s3", type: "action", action_type: "notify.dept_manager", label: "إخطار المدير المسؤول لاتخاذ قرار التجديد", branch: "always", config: { message: "يرجى إبداء الرأي بشأن تجديد عقد الموظف." } }
        ]
    },
    {
        key: "tpl_03_attendance_alert",
        nameAr: "قالب 03 – تنبيه تكرار التأخير (بدون جزاء تلقائي)",
        nameEn: "Template 03 – Attendance Alert",
        descriptionAr: "اكتشاف التأخير وإرسال تنبيه للموظف وإخطار المدير ومهمة مراجعة بشرية دون إصدار أي جزاء آلي.",
        category: "attendance",
        trigger_type: "attendance.late",
        conditions: { logic: "AND", negate: false, rules: [{ field: "delay_minutes", operator: "gt", value: 15 }, { field: "status", operator: "equals", value: "active" }] },
        steps: [
            { id: "s1", type: "action", action_type: "notify.employee", label: "إرسال تنبيه ودي للموظف بتسجيل التأخير", branch: "always", config: { message: "تم تسجيل تأخير عن موعد الحضور الرسمي." } },
            { id: "s2", type: "action", action_type: "notify.dept_manager", label: "إخطار مدير القسم للمتابعة", branch: "true", config: { message: "يرجى مراجعة حالة التأخير المتكرر للموظف." } },
            { id: "s3", type: "action", action_type: "task.create", label: "مهمة مراجعة إدارية (لا يوجد جزاء آلي)", branch: "true", config: { assigned_role: "hr", priority: "medium", due_days: 2 } }
        ]
    },
    {
        key: "tpl_04_leave_approval",
        nameAr: "قالب 04 – مسار اعتماد الإجازات متعدد المستويات",
        nameEn: "Template 04 – Leave Approval",
        descriptionAr: "استلام طلب الإجازة، توجيهه للمدير المباشر ثم HR Manager بالتتابع، وإخطار الموظف بالقرار.",
        category: "leaves",
        trigger_type: "leave.created",
        conditions: { logic: "AND", negate: false, rules: [{ field: "duration", operator: "gte", value: 1 }] },
        steps: [
            { id: "s1", type: "approval", action_type: "approval.request", label: "موافقة المدير المباشر (المستوى 1)", branch: "always", config: { approval_mode: "sequential", approver_role: "manager", sla_hours: 48, level_order: 1 } },
            { id: "s2", type: "approval", action_type: "approval.request", label: "اعتماد مدير الموارد البشرية (المستوى 2)", branch: "always", config: { approval_mode: "sequential", approver_role: "hr", sla_hours: 48, level_order: 2 } },
            { id: "s3", type: "action", action_type: "notify.employee", label: "إخطار الموظف بالقرار النهائي", branch: "always", config: { message: "تم البت في طلب إجازتك." } }
        ]
    },
    {
        key: "tpl_05_document_expiration",
        nameAr: "قالب 05 – تنبيه انتهاء المستندات",
        nameEn: "Template 05 – Document Expiration",
        descriptionAr: "تنبيه الموظف وHR قبل انتهاء صلاحية المستند وإنشاء مهمة رفع مستند محدث.",
        category: "documents",
        trigger_type: "document.expiring_soon",
        schedule_config: { schedule_type: "document_expiry_offset", offset_days: 30, run_time: "09:00" },
        conditions: { logic: "AND", negate: false, rules: [{ field: "days_until_expiry", operator: "lte", value: 30 }] },
        steps: [
            { id: "s1", type: "action", action_type: "document.expiry_alert", label: "إرسال تنبيه للموظف بقرب انتهاء المستند", branch: "always", config: { target_role: "employee" } },
            { id: "s2", type: "action", action_type: "notify.hr_manager", label: "إخطار الموارد البشرية بانتهاء المستند", branch: "always", config: { message: "يوجد مستند يقترب من تاريخ الانتهاء." } },
            { id: "s3", type: "action", action_type: "document.upload_task", label: "إنشاء مهمة رفع مستند محدث", branch: "always", config: { assigned_role: "employee", priority: "high", due_days: 7 } }
        ]
    },
    {
        key: "tpl_06_offboarding",
        nameAr: "قالب 06 – إنهاء خدمة موظف (Offboarding آمن)",
        nameEn: "Template 06 – Employee Offboarding",
        descriptionAr: "فتح قائمة إنهاء الخدمة، تسليم العهد، والتسوية المالية بعد اعتماد بشري، بدون حذف تلقائي للحساب أو المستندات.",
        category: "offboarding",
        trigger_type: "employee.resigned",
        conditions: { logic: "AND", negate: false, rules: [] },
        steps: [
            { id: "s1", type: "approval", action_type: "approval.request", label: "اعتماد بدء إجراءات إنهاء الخدمة (HR Manager)", branch: "always", config: { approval_mode: "single", approver_role: "hr", sla_hours: 24, level_order: 1 } },
            { id: "s2", type: "action", action_type: "employee.offboarding_checklist", label: "إنشاء قائمة إجراءات إنهاء الخدمة والتسوية", branch: "always", config: { preserve_account: true, preserve_documents: true } },
            { id: "s3", type: "action", action_type: "task.create", label: "مهمة استلام العهد والأصول من الموظف", branch: "always", config: { assigned_role: "hr", priority: "urgent", due_days: 3 } },
            { id: "s4", type: "action", action_type: "notify.hr_manager", label: "إخطار HR لمتابعة المستندات والتسوية المالية", branch: "always", config: { message: "يرجى استكمال التسوية المالية وإغلاق ملف إنهاء الخدمة يدوياً." } }
        ]
    },
    {
        key: "tpl_07_probation_reminder",
        nameAr: "قالب 07 – تذكير انتهاء فترة الاختبار",
        nameEn: "Template 07 – Probation Period Reminder",
        descriptionAr: "تنبيه المدير المباشر وإنشاء مهمة تقييم الموظف وإخطار HR قبل انتهاء فترة الاختبار.",
        category: "probation",
        trigger_type: "system.scheduled_time",
        schedule_config: { schedule_type: "probation_offset", offset_days: 15, run_time: "09:00" },
        conditions: { logic: "AND", negate: false, rules: [] },
        steps: [
            { id: "s1", type: "action", action_type: "notify.dept_manager", label: "إرسال تنبيه للمدير بقرب انتهاء فترة الاختبار", branch: "always", config: { message: "تقترب فترة الاختبار للموظف من الانتهاء، يرجى التقييم." } },
            { id: "s2", type: "action", action_type: "task.create", label: "إنشاء مهمة تقييم فترة الاختبار", branch: "always", config: { assigned_role: "manager", priority: "high", due_days: 5 } },
            { id: "s3", type: "approval", action_type: "approval.request", label: "اعتماد قرار التثبيت أو الإنهاء من HR", branch: "always", config: { approval_mode: "single", approver_role: "hr", sla_hours: 48, level_order: 1 } }
        ]
    },
    {
        key: "tpl_08_payroll_approval",
        nameAr: "قالب 08 – اعتماد مسير الرواتب (بدون صرف آلي)",
        nameEn: "Template 08 – Payroll Approval",
        descriptionAr: "مراجعة واعتماد مسير الرواتب بشرياً ثم إخطار الموظفين عند النشر، دون تنفيذ أي عملية دفع مالي تلقائياً.",
        category: "payroll",
        trigger_type: "payroll.created",
        conditions: { logic: "AND", negate: false, rules: [] },
        steps: [
            { id: "s1", type: "action", action_type: "notify.hr_manager", label: "إشعار HR Manager بجاهزية مسير الرواتب", branch: "always", config: { message: "تم تجهيز مسير الرواتب وهو بانتظار المراجعة." } },
            { id: "s2", type: "action", action_type: "task.create", label: "مهمة مراجعة وتدقيق مسير الرواتب", branch: "always", config: { assigned_role: "hr", priority: "urgent", due_days: 2 } },
            { id: "s3", type: "approval", action_type: "approval.request", label: "اعتماد المسؤول المخول (Admin / HR Manager)", branch: "always", config: { approval_mode: "single", approver_role: "admin", sla_hours: 24, level_order: 1 } },
            { id: "s4", type: "action", action_type: "payroll.publish_notice", label: "إخطار الموظفين بنشر الرواتب (بعد الاعتماد)", branch: "always", config: { auto_pay: false } }
        ]
    }
];

// ----------------------------------------------------------------------------
// 5. Workflow Validator (Loop/Cycle Guard, Max Steps, Security Policy)
// ----------------------------------------------------------------------------
export function validateWorkflowDefinition(workflow, maxSteps = MAX_WORKFLOW_STEPS) {
    const errors = [];
    if (!workflow?.name || String(workflow.name).trim().length < 2) {
        errors.push("اسم الـ Workflow مطلوب (حرفان على الأقل).");
    }
    if (!workflow?.trigger_type || !TRIGGER_REGISTRY.some(t => t.id === workflow.trigger_type)) {
        errors.push("يجب اختيار حدث تشغيل (Trigger) صالح من المكتبة.");
    }

    const steps = Array.isArray(workflow?.steps) ? workflow.steps : [];
    if (steps.length === 0) {
        errors.push("يجب إضافة خطوة واحدة على الأقل (Action أو Approval).");
    }
    if (steps.length > maxSteps) {
        errors.push(`تجاوزت الحد الأقصى للخطوات (${maxSteps} خطوة) لمنع الاستهلاك المفرط.`);
    }

    // Detect duplicate step IDs and graph cycles (infinite loop prevention)
    const seenIds = new Set();
    const nextMap = new Map();
    let hasApprovalBeforeSensitive = false;

    for (const s of steps) {
        if (!s.id) errors.push("توجد خطوة بدون معرف فريد (step.id).");
        if (seenIds.has(s.id)) errors.push(`معرف الخطوة مكرر: ${s.id}`);
        seenIds.add(s.id);
        if (s.next_step_id) nextMap.set(s.id, s.next_step_id);

        if (FORBIDDEN_ACTIONS.has(s.action_type)) {
            errors.push(`إجراء محظور أمنياً: ${s.action_type} (لا يُسمح بالحذف التلقائي أو الصرف المالي الآلي أو الجزاء الآلي).`);
        }

        if (s.type === "approval" || s.action_type === "approval.request") {
            hasApprovalBeforeSensitive = true;
        }
        const actionMeta = ACTION_REGISTRY.find(a => a.id === s.action_type);
        if (actionMeta?.sensitive && !hasApprovalBeforeSensitive) {
            errors.push(`الإجراء الحساس (${actionMeta.labelAr}) يتطلب وجود خطوة موافقة بشرية (Approval) قبله.`);
        }
    }

    // Cycle check via DFS on next_step_id links
    for (const startId of nextMap.keys()) {
        const visited = new Set();
        let cur = startId;
        while (cur && nextMap.has(cur)) {
            if (visited.has(cur)) {
                errors.push(`تم اكتشاف حلقة لا نهائية (Cycle) عند الخطوة: ${cur}`);
                break;
            }
            visited.add(cur);
            cur = nextMap.get(cur);
        }
    }

    return { valid: errors.length === 0, errors };
}

// ----------------------------------------------------------------------------
// 6. Workflow Engine (Idempotent Execution, Branching, Safe Failed-Step Retry)
// ----------------------------------------------------------------------------
export function buildIdempotencyKey(workflowId, triggerEvent, entityId = "", bucket = "") {
    const cleanBucket = bucket || new Date().toISOString().slice(0, 10);
    return `${workflowId}:${triggerEvent}:${entityId || "global"}:${cleanBucket}`;
}

export async function executeWorkflow({
    workflow,
    payload = {},
    actorRole = "admin",
    idempotencyKey = "",
    existingExecutions = new Set(),
    existingStepLogs = [],
    actionHandler = null,
    isDryRun = false,
    maxSteps = MAX_WORKFLOW_STEPS
}) {
    const startedAt = Date.now();

    // RBAC check
    if (!["admin", "hr", "system"].includes(String(actorRole).toLowerCase())) {
        return {
            status: "failed",
            error_details: "غير مصرح: لا تملك صلاحية تشغيل هذا الـ Workflow.",
            steps: [],
            actions_executed: 0,
            failed_actions: 0
        };
    }

    // Validation & safety check
    const validation = validateWorkflowDefinition(workflow, maxSteps);
    if (!validation.valid) {
        return {
            status: "failed",
            error_details: validation.errors.join(" | "),
            steps: [],
            actions_executed: 0,
            failed_actions: 0
        };
    }

    // Execution-level idempotency check (skip duplicate unless retrying existing steps)
    const idemKey = idempotencyKey || buildIdempotencyKey(workflow.id || "draft", workflow.trigger_type, payload.entity_id || payload.emp_id || "");
    const isRetry = Array.isArray(existingStepLogs) && existingStepLogs.length > 0;
    if (!isRetry && !isDryRun && existingExecutions.has(idemKey)) {
        return {
            status: "skipped_duplicate",
            idempotency_key: idemKey,
            error_details: "تم تخطي التنفيذ لمنع التكرار (Idempotency Guard).",
            steps: [],
            actions_executed: 0,
            failed_actions: 0
        };
    }

    // Evaluate top-level conditions
    const conditionMatched = evaluateConditionGroup(workflow.conditions, payload);
    const completedStepKeys = new Set(
        (existingStepLogs || []).filter(s => s.status === "completed").map(s => s.step_idempotency_key)
    );

    const stepResults = [];
    let actionsExecuted = 0;
    let failedActions = 0;
    let waitingApproval = false;
    let stepGuardCounter = 0;

    for (let idx = 0; idx < workflow.steps.length; idx++) {
        stepGuardCounter++;
        if (stepGuardCounter > maxSteps) {
            failedActions++;
            stepResults.push({
                step_id: `guard_${idx}`,
                status: "failed",
                error_message: "تم إيقاف التنفيذ لتجاوز الحد الأقصى للخطوات (Loop Guard)."
            });
            break;
        }

        const step = workflow.steps[idx];
        const branch = step.branch || "always"; // 'always' | 'true' | 'false'
        const stepIdemKey = `${idemKey}::${step.id}`;

        // Conditional branching filter
        if ((branch === "true" && !conditionMatched) || (branch === "false" && conditionMatched)) {
            stepResults.push({
                step_id: step.id,
                step_order: idx + 1,
                step_type: step.type || "action",
                action_type: step.action_type,
                step_label: step.label || step.action_type,
                step_idempotency_key: stepIdemKey,
                status: "skipped",
                result: { reason: `Branch '${branch}' not taken (conditionMatched=${conditionMatched})` }
            });
            continue;
        }

        // Safe retry idempotency: NEVER re-execute a step that already succeeded!
        if (completedStepKeys.has(stepIdemKey)) {
            stepResults.push({
                step_id: step.id,
                step_order: idx + 1,
                step_type: step.type || "action",
                action_type: step.action_type,
                step_label: step.label || step.action_type,
                step_idempotency_key: stepIdemKey,
                status: "completed",
                result: { skipped_retry: true, note: "سبق تنفيذ الخطوة بنجاح — لم يتم تكرارها." }
            });
            continue;
        }

        // Approval step pauses execution safely until human decision
        if (step.type === "approval" || step.action_type === "approval.request") {
            let handlerRes = { approval_created: true, mode: step.config?.approval_mode || "single" };
            if (!isDryRun && typeof actionHandler === "function") {
                handlerRes = await actionHandler(step, payload, { idemKey, stepIdemKey });
            }
            waitingApproval = true;
            actionsExecuted++;
            stepResults.push({
                step_id: step.id,
                step_order: idx + 1,
                step_type: "approval",
                action_type: "approval.request",
                step_label: step.label || "موافقة بشرية",
                step_idempotency_key: stepIdemKey,
                status: "waiting_approval",
                result: handlerRes
            });
            break; // Stop downstream actions until human approval is granted
        }

        // Execute regular action step
        try {
            let res = { dryRun: isDryRun, simulated: true };
            if (!isDryRun && typeof actionHandler === "function") {
                res = await actionHandler(step, payload, { idemKey, stepIdemKey });
            }
            actionsExecuted++;
            stepResults.push({
                step_id: step.id,
                step_order: idx + 1,
                step_type: step.type || "action",
                action_type: step.action_type,
                step_label: step.label || step.action_type,
                step_idempotency_key: stepIdemKey,
                status: "completed",
                result: res || { ok: true }
            });
        } catch (err) {
            failedActions++;
            stepResults.push({
                step_id: step.id,
                step_order: idx + 1,
                step_type: step.type || "action",
                action_type: step.action_type,
                step_label: step.label || step.action_type,
                step_idempotency_key: stepIdemKey,
                status: "failed",
                error_message: err?.message || String(err)
            });
        }
    }

    if (!isDryRun && !isRetry) existingExecutions.add(idemKey);

    let finalStatus = "completed";
    if (failedActions > 0) finalStatus = "failed";
    else if (waitingApproval) finalStatus = "waiting_approval";

    return {
        status: finalStatus,
        idempotency_key: idemKey,
        conditionMatched,
        actions_executed: actionsExecuted,
        failed_actions: failedActions,
        error_details: failedActions > 0 ? stepResults.filter(s => s.status === "failed").map(s => s.error_message).join(" | ") : "",
        steps: stepResults,
        started_at: startedAt,
        completed_at: waitingApproval ? null : Date.now()
    };
}

// ----------------------------------------------------------------------------
// 7. Approval Engine Helper (Multi-Level, Parallel, Delegation & Escalation)
// ----------------------------------------------------------------------------
export function evaluateApprovalChain(approvals = [], nowMs = Date.now()) {
    const overdue = approvals.filter(a => a.status === "pending" && a.due_at && a.due_at < nowMs);
    const rejected = approvals.some(a => a.status === "rejected");
    const pending = approvals.filter(a => a.status === "pending");
    const approved = approvals.filter(a => a.status === "approved");

    let chainStatus = "pending";
    if (rejected) chainStatus = "rejected";
    else if (pending.length === 0 && approved.length > 0) chainStatus = "approved";
    else if (overdue.length > 0) chainStatus = "needs_escalation";

    return {
        chainStatus,
        totalLevels: approvals.length,
        approvedCount: approved.length,
        pendingCount: pending.length,
        overdueIds: overdue.map(a => a.id)
    };
}

// ----------------------------------------------------------------------------
// 8. Automation Dashboard Analytics (with Configurable Time Saved Estimate)
// ----------------------------------------------------------------------------
export function computeAutomationDashboardMetrics({
    workflows = [],
    executions = [],
    approvals = [],
    tasks = [],
    minutesSavedPerRun = 10
}) {
    const totalWorkflows = workflows.length;
    const activeWorkflows = workflows.filter(w => w.status === "active").length;
    const inactiveWorkflows = workflows.filter(w => w.status !== "active").length;

    const realExecs = executions.filter(e => !e.is_dry_run);
    const successfulExecutions = realExecs.filter(e => e.status === "completed").length;
    const failedExecutions = realExecs.filter(e => e.status === "failed").length;
    const pendingApprovals = approvals.filter(a => a.status === "pending").length;
    const tasksCreated = tasks.length;

    const mins = Math.max(0, Number(minutesSavedPerRun) || 0);
    const estimatedMinutesSaved = Math.round(successfulExecutions * mins);
    const estimatedHoursSaved = Math.round((estimatedMinutesSaved / 60) * 10) / 10;

    // Group executions by workflow
    const byWorkflow = {};
    const failedByWorkflow = {};
    for (const ex of realExecs) {
        const key = ex.workflow_name || ex.workflow_id || "Unknown";
        byWorkflow[key] = (byWorkflow[key] || 0) + 1;
        if (ex.status === "failed") {
            failedByWorkflow[key] = (failedByWorkflow[key] || 0) + 1;
        }
    }

    return {
        totalWorkflows,
        activeWorkflows,
        inactiveWorkflows,
        successfulExecutions,
        failedExecutions,
        pendingApprovals,
        tasksCreated,
        timeSavedEstimate: {
            isEstimate: true,
            minutesPerRun: mins,
            estimatedMinutes: estimatedMinutesSaved,
            estimatedHours: estimatedHoursSaved,
            disclaimer: "وقت تقديري محسوب بناءً على متوسط الدقائق القابل للتعديل لكل عملية ناجحة، وليس قياساً فعلياً."
        },
        topWorkflows: Object.entries(byWorkflow).sort((a, b) => b[1] - a[1]).slice(0, 6),
        frequentlyFailing: Object.entries(failedByWorkflow).sort((a, b) => b[1] - a[1]).slice(0, 5)
    };
}
