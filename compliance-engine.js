// ============================================================================
// Vexa Compliance — Decoupled Egyptian Labor Law & HR Compliance Engine
// Pure ES Module (Browser & Node.js compatible — Zero DOM / Zero DB mutations)
// Advisory tool only; does NOT constitute final legal judgment or legal advice.
// ============================================================================

export function parseTimeToMinutes(tStr) {
    if (!tStr) return null;
    const m = String(tStr).match(/(\d{1,2}):(\d{2})/);
    if (!m) return null;
    let h = parseInt(m[1], 10), min = parseInt(m[2], 10);
    if (String(tStr).includes("م") || /pm/i.test(tStr)) { if (h < 12) h += 12; }
    if (String(tStr).includes("ص") || /am/i.test(tStr)) { if (h === 12) h = 0; }
    return h * 60 + min;
}

export function yearsBetween(startDateStr, asOfDateStr) {
    if (!startDateStr || !asOfDateStr) return 0;
    const s = new Date(`${startDateStr}T00:00:00`);
    const e = new Date(`${asOfDateStr}T00:00:00`);
    if (isNaN(s) || isNaN(e) || e < s) return 0;
    return (e - s) / (365.25 * 86400000);
}

export function daysUntil(targetDateStr, asOfDateStr) {
    if (!targetDateStr || !asOfDateStr) return null;
    const t = new Date(`${targetDateStr}T00:00:00`);
    const a = new Date(`${asOfDateStr}T00:00:00`);
    if (isNaN(t) || isNaN(a)) return null;
    return Math.round((t - a) / 86400000);
}

// 1. Filter rules by approval_status === 'approved' AND effective date range
export function getActiveRulesForDate(rules = [], asOfDate) {
    const refDate = asOfDate || new Date().toLocaleDateString("en-CA");
    return (rules || []).filter((r) => {
        if (r.approval_status !== "approved") return false;
        if (r.effective_from && refDate < r.effective_from) return false;
        if (r.effective_to && refDate > r.effective_to) return false;
        return true;
    });
}

function findRule(activeRules, obligationType, fallbackCode = null) {
    if (fallbackCode) {
        const exact = activeRules.find(r => r.rule_id === fallbackCode);
        if (exact) return exact;
    }
    return activeRules.find(r => r.obligation_type === obligationType) || null;
}

// 2. Enforce Statutory Floors (Company policies can NEVER reduce mandatory legal rights)
export function resolveEffectivePolicy(company = {}, activeRules = []) {
    const whRule  = findRule(activeRules, "working_hours", "EG-LL2025-WH-01");
    const lvRule  = findRule(activeRules, "leaves", "EG-LL2025-LV-01");
    const casRule = findRule(activeRules, "leaves", "EG-LL2025-LV-02");
    const ctRule  = findRule(activeRules, "contracts", "EG-LL2025-CT-01");
    const prbRule = findRule(activeRules, "contracts", "EG-LL2025-CT-02");
    const siRule  = findRule(activeRules, "social_insurance", "EG-SI2019-REG-01");
    const payRule = findRule(activeRules, "payroll");
    const docRule = findRule(activeRules, "documents", "EG-LL2025-DOC-01");

    const statutoryMaxDaily   = Number(whRule?.conditions?.max_daily_hours) || 8;
    const statutoryMaxWeekly  = Number(whRule?.conditions?.max_weekly_hours) || 48;
    const statutoryMaxProb    = Number(prbRule?.conditions?.max_probation_days) || 90;
    const statutoryMinWage    = Number(payRule?.conditions?.min_monthly_wage) || 7000;
    const statutoryMinSi      = Number(siRule?.conditions?.min_insurable_wage) || 2700;
    const statutoryMaxSi      = Number(siRule?.conditions?.max_insurable_wage) || 16700;

    // Company policy clamped to never undercut mandatory statutory limits
    const companyDaily  = Math.min(Number(company.daily_work_hours) || statutoryMaxDaily, statutoryMaxDaily);
    const companyWeekly = Math.min(Number(company.weekly_work_hours) || 40, statutoryMaxWeekly);
    const extraLeave    = Math.max(0, Number(company.extra_annual_leave_days) || 0);

    return {
        statutory: {
            maxDailyHours: statutoryMaxDaily,
            maxWeeklyHours: statutoryMaxWeekly,
            minWeeklyRestDays: Number(whRule?.conditions?.min_weekly_rest_days) || 1,
            maxProbationDays: statutoryMaxProb,
            minMonthlyWage: statutoryMinWage,
            minAnnualIncrementPct: Number(payRule?.conditions?.min_annual_increment_pct) || 3,
            minInsurableWage: statutoryMinSi,
            maxInsurableWage: statutoryMaxSi,
            empSharePct: Number(siRule?.conditions?.employee_share_pct) || 11,
            employerSharePct: Number(siRule?.conditions?.employer_share_pct) || 18.75,
            maxCasualAnnual: Number(casRule?.conditions?.max_annual_casual_days) || 7,
            maxCasualConsecutive: Number(casRule?.conditions?.max_consecutive_casual_days) || 2,
            contractExpiryWarnDays: Number(ctRule?.conditions?.expiry_warning_days) || 30,
            docExpiryWarnDays: Number(docRule?.conditions?.expiry_warning_days) || 30,
            leaveConditions: lvRule?.conditions || { year1_days: 15, year2_plus_days: 21, ten_years_or_age50_days: 30, pwd_days: 45, hazardous_extra_days: 7 }
        },
        companyPolicy: {
            dailyWorkHours: companyDaily,
            weeklyWorkHours: companyWeekly,
            workStartTime: company.work_start_time || "09:00",
            workDays: Array.isArray(company.work_days) ? company.work_days : ["Sun", "Mon", "Tue", "Wed", "Thu"],
            requiredDocTypes: Array.isArray(company.required_document_types) ? company.required_document_types : ["contract", "national_id", "insurance_form", "certificates", "hiring_docs"]
        },
        companyBenefits: {
            extraAnnualLeaveDays: extraLeave
        },
        ruleIds: {
            workingHours: whRule?.rule_id || "EG-LL2025-WH-01",
            annualLeave: lvRule?.rule_id || "EG-LL2025-LV-01",
            casualLeave: casRule?.rule_id || "EG-LL2025-LV-02",
            contract: ctRule?.rule_id || "EG-LL2025-CT-01",
            probation: prbRule?.rule_id || "EG-LL2025-CT-02",
            socialInsurance: siRule?.rule_id || "EG-SI2019-REG-01",
            payroll: payRule?.rule_id || "EG-NWC-MW-2025",
            documents: docRule?.rule_id || "EG-LL2025-DOC-01"
        }
    };
}

// 3. Statutory Annual Leave Calculator (Egypt Labor Law No. 14 of 2025, Art. 124)
export function calculateStatutoryAnnualLeave(employee, asOfDate, conditions = {}, extraCompanyDays = 0) {
    const c = {
        year1_days: Number(conditions.year1_days) || 15,
        year2_plus_days: Number(conditions.year2_plus_days) || 21,
        ten_years_or_age50_days: Number(conditions.ten_years_or_age50_days) || 30,
        pwd_days: Number(conditions.pwd_days) || 45,
        hazardous_extra_days: Number(conditions.hazardous_extra_days) || 7
    };

    const currentService = yearsBetween(employee.join_date, asOfDate);
    const totalService = currentService + (Number(employee.service_years_prior) || 0);
    const age = employee.birth_date ? yearsBetween(employee.birth_date, asOfDate) : 0;

    let statutoryBase = c.year2_plus_days;
    let tierReason = "Year 2+ standard";

    if (employee.is_pwd) {
        statutoryBase = c.pwd_days;
        tierReason = "Persons with disabilities (Art. 124)";
    } else if (totalService >= 10 || age >= 50) {
        statutoryBase = c.ten_years_or_age50_days;
        tierReason = age >= 50 ? "Age 50+ (Art. 124)" : "10+ years service (Art. 124)";
    } else if (employee.join_date && currentService < 1) {
        statutoryBase = c.year1_days;
        tierReason = "Year 1 service (Art. 124)";
    }

    const hazardExtra = employee.hazardous_work ? c.hazardous_extra_days : 0;
    const statutoryTotal = statutoryBase + hazardExtra;
    const companyExtra = Math.max(0, Number(extraCompanyDays) || 0);

    return {
        statutoryDays: statutoryTotal,
        companyExtraDays: companyExtra,
        totalEntitlement: statutoryTotal + companyExtra,
        tierReason
    };
}

// 4. Working Hours Compliance Evaluator
export function evaluateWorkingHours(employees, attendanceRows, policy) {
    const alerts = [];
    const findings = [];
    const empById = new Map(employees.map(e => [e.id, e]));
    const weeklyHoursByEmp = new Map();
    const startThreshold = parseTimeToMinutes(policy.companyPolicy.workStartTime) ?? 540;

    let dailyViolations = 0, weeklyViolations = 0, lateCount = 0, overtimeCases = 0;

    (attendanceRows || []).forEach((row) => {
        const emp = empById.get(row.emp_id);
        if (!emp || emp.role === "admin") return;

        const inM = parseTimeToMinutes(row.time);
        const outM = parseTimeToMinutes(row.check_out_time);

        if (inM !== null && inM > startThreshold + 15) lateCount++;
        if (inM === null || outM === null || outM <= inM) return;

        const hours = (outM - inM) / 60;
        const weekKey = `${emp.id}_${String(row.date || "").slice(0, 7)}`;
        weeklyHoursByEmp.set(weekKey, (weeklyHoursByEmp.get(weekKey) || 0) + hours);

        if (!emp.exempt_working_hours && hours > policy.statutory.maxDailyHours) {
            overtimeCases++;
            if (hours > policy.statutory.maxDailyHours + 2) {
                dailyViolations++;
                findings.push({ empId: emp.id, empName: emp.name, date: row.date, hours: Number(hours.toFixed(2)), status: "exceeded_daily" });
                alerts.push({
                    alert_key: `wh_daily_${emp.id}_${row.date}`,
                    category: "working_hours",
                    emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                    title: `تجاوز محتمل لساعات العمل اليومية (${hours.toFixed(1)} ساعة)`,
                    description: `سجّل الموظف ${emp.name} عدد ${hours.toFixed(1)} ساعة عمل يوم ${row.date} متجاوزاً الحد القانوني (${policy.statutory.maxDailyHours} ساعات).`,
                    rule_code: policy.ruleIds.workingHours,
                    severity: "high",
                    classification: "potential_violation",
                    suggested_action: "مراجعة اعتماد ساعات العمل الإضافي وحساب مقابل الأجر الإضافي القانوني."
                });
            }
        }
    });

    // Weekly approximate check (over 48h/week threshold for any 7-day rolling or > 192h/month)
    weeklyHoursByEmp.forEach((totalH, key) => {
        if (totalH > policy.statutory.maxWeeklyHours * 4.2) {
            const empId = key.split("_")[0];
            const emp = empById.get(empId);
            if (!emp || emp.exempt_working_hours) return;
            weeklyViolations++;
            alerts.push({
                alert_key: `wh_monthly_${key}`,
                category: "working_hours",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: `تجاوز محتمل لإجمالي ساعات العمل (${totalH.toFixed(1)} ساعة)`,
                description: `إجمالي ساعات العمل المسجلة للموظف ${emp.name} يتجاوز السقف القياسي (${policy.statutory.maxWeeklyHours} ساعة أسبوعياً).`,
                rule_code: policy.ruleIds.workingHours,
                severity: "medium",
                classification: "needs_review",
                suggested_action: "مراجعة جدول الورديات والراحة الأسبوعية."
            });
        }
    });

    const checked = (attendanceRows || []).length > 0;
    const totalStaff = Math.max(1, employees.filter(e => e.role !== "admin").length);
    const score = checked ? Math.max(0, Math.round(100 - ((dailyViolations + weeklyViolations) / totalStaff) * 50)) : 100;

    return { checked, score, dailyViolations, weeklyViolations, overtimeCases, lateCount, findings, alerts };
}

// 5. Leave Compliance Evaluator (Read-only — NEVER modifies existing balances)
export function evaluateLeaves(employees, leavesRows, policy, asOfDate) {
    const alerts = [];
    const findings = [];
    const nonAdmin = employees.filter(e => e.role !== "admin");
    let reviewCount = 0;

    nonAdmin.forEach((emp) => {
        const calc = calculateStatutoryAnnualLeave(
            emp, asOfDate, policy.statutory.leaveConditions, policy.companyBenefits.extraAnnualLeaveDays
        );
        const recordedBalance = Number(emp.annual_leave_balance);
        const hasBalance = Number.isFinite(recordedBalance) && recordedBalance > 0;

        if (hasBalance && recordedBalance < calc.statutoryDays) {
            reviewCount++;
            findings.push({ empId: emp.id, empName: emp.name, recorded: recordedBalance, statutory: calc.statutoryDays, reason: calc.tierReason });
            alerts.push({
                alert_key: `lv_balance_${emp.id}`,
                category: "leaves",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: `رصيد الإجازة السنوية أقل من الاستحقاق القانوني`,
                description: `الرصيد المسجل للموظف ${emp.name} هو ${recordedBalance} يوماً بينما الاستحقاق وفق المادة 124 هو ${calc.statutoryDays} يوماً (${calc.tierReason}).`,
                rule_code: policy.ruleIds.annualLeave,
                severity: "high",
                classification: "needs_review",
                suggested_action: "مراجعة رصيد الإجازات واعتماد الترحيل يدوياً من قِبل HR."
            });
        }
    });

    // Check casual leave rules
    (leavesRows || []).forEach((lv) => {
        if (lv.type === "إجازة عارضة" && Number(lv.duration) > policy.statutory.maxCasualConsecutive) {
            reviewCount++;
            alerts.push({
                alert_key: `lv_casual_${lv.id}`,
                category: "leaves",
                emp_id: lv.emp_id, emp_name: lv.emp_name || "", department: "",
                title: `طلب إجازة عارضة يتجاوز الحد الأقصى المتصل (${lv.duration} أيام)`,
                description: `تجاوز طلب الإجازة العارضة للموظف ${lv.emp_name} الحد الأقصى وهو ${policy.statutory.maxCasualConsecutive} يوم متصل.`,
                rule_code: policy.ruleIds.casualLeave,
                severity: "medium",
                classification: "needs_review",
                suggested_action: "مراجعة تصنيف الإجازة وتحويل الأيام الزائدة لإجازة اعتيادية."
            });
        }
    });

    const checked = nonAdmin.length > 0;
    const score = checked ? Math.max(0, Math.round(100 - (reviewCount / Math.max(1, nonAdmin.length)) * 60)) : 100;
    return { checked, score, reviewCount, findings, alerts };
}

// 6. Contract Compliance Checker (Administrative review — NOT final legal invalidity judgment)
export function evaluateContracts(employees, contracts, policy, asOfDate) {
    const alerts = [];
    const nonAdmin = employees.filter(e => e.role !== "admin");
    const contractByEmp = new Map();
    (contracts || []).forEach(c => contractByEmp.set(c.emp_id, c));

    let activeCount = 0, expiringCount = 0, expiredCount = 0, missingCount = 0, reviewCount = 0;

    nonAdmin.forEach((emp) => {
        const c = contractByEmp.get(emp.id);
        if (!c) {
            missingCount++;
            alerts.push({
                alert_key: `ct_missing_${emp.id}`,
                category: "contracts",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: "لا يوجد عقد عمل مسجل للموظف",
                description: `لم يتم تسجيل بيانات عقد العمل الفردي للموظف ${emp.name} وفق متطلبات المادة 89.`,
                rule_code: policy.ruleIds.contract,
                severity: "critical",
                classification: "needs_review",
                suggested_action: "إضافة بيانات عقد العمل وإرفاق النسخة الموقعة."
            });
            return;
        }

        const missingFields = [];
        if (!c.start_date) missingFields.push("تاريخ البداية");
        if (!c.job_title) missingFields.push("المسمى الوظيفي");
        if (!Number(c.agreed_salary)) missingFields.push("الأجر المتفق عليه");
        if (!c.employer_name) missingFields.push("اسم صاحب العمل");
        if (!c.employee_national_id) missingFields.push("الرقم القومي للعامل");

        if (missingFields.length > 0) {
            reviewCount++;
            alerts.push({
                alert_key: `ct_fields_${c.id}`,
                category: "contracts",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: "بيانات أساسية ناقصة في عقد العمل",
                description: `ينقص عقد الموظف ${emp.name}: ${missingFields.join("، ")}.`,
                rule_code: policy.ruleIds.contract,
                severity: "high",
                classification: "needs_review",
                suggested_action: "استكمال البيانات الإلزامية للعقد ومراجعتها مع المستشار القانوني."
            });
        }

        if (Number(c.probation_days) > policy.statutory.maxProbationDays) {
            reviewCount++;
            alerts.push({
                alert_key: `ct_probation_${c.id}`,
                category: "contracts",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: `فترة اختبار تتجاوز الحد القانوني (${c.probation_days} يوماً)`,
                description: `فترة الاختبار المسجلة لعقد ${emp.name} تتجاوز 3 أشهر (${policy.statutory.maxProbationDays} يوماً — المادة 90).`,
                rule_code: policy.ruleIds.probation,
                severity: "high",
                classification: "potential_violation",
                suggested_action: "مراجعة بند فترة الاختبار وتعديله لئلا يتجاوز 90 يوماً."
            });
        }

        if (c.end_date) {
            const remDays = daysUntil(c.end_date, asOfDate);
            if (remDays !== null && remDays < 0) {
                expiredCount++;
                alerts.push({
                    alert_key: `ct_expired_${c.id}`,
                    category: "contracts",
                    emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                    title: `عقد عمل منتهي الصلاحية (${c.end_date})`,
                    description: `انتهت مدة عقد الموظف ${emp.name} بتاريخ ${c.end_date} ويحتاج لمراجعة التجديد أو التسوية.`,
                    rule_code: policy.ruleIds.contract,
                    severity: "critical",
                    classification: "potential_violation",
                    suggested_action: "تجديد العقد كتابياً أو تحديث حالته في النظام."
                });
            } else if (remDays !== null && remDays <= policy.statutory.contractExpiryWarnDays) {
                expiringCount++;
                alerts.push({
                    alert_key: `ct_expiring_${c.id}`,
                    category: "contracts",
                    emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                    title: `عقد يقترب من الانتهاء خلال ${remDays} يوماً`,
                    description: `ينتهي عقد الموظف ${emp.name} بتاريخ ${c.end_date}.`,
                    rule_code: policy.ruleIds.contract,
                    severity: "medium",
                    classification: "needs_review",
                    suggested_action: "التجهيز لإخطار التجديد أو عدم التجديد قبل انتهاء المدة."
                });
            } else {
                activeCount++;
            }
        } else {
            activeCount++;
        }
    });

    const total = Math.max(1, nonAdmin.length);
    const issues = missingCount + expiredCount + reviewCount;
    const score = nonAdmin.length ? Math.max(0, Math.round(((total - Math.min(total, issues)) / total) * 100)) : 100;
    return { checked: nonAdmin.length > 0, score, activeCount, expiringCount, expiredCount, missingCount, reviewCount, alerts };
}

// 7. Social Insurance Compliance Evaluator (Law 148/2019 — Internal Audit Only)
export function evaluateSocialInsurance(employees, siRecords, policy) {
    const alerts = [];
    const nonAdmin = employees.filter(e => e.role !== "admin");
    const siByEmp = new Map((siRecords || []).map(r => [r.emp_id, r]));

    let insuredCount = 0, missingDataCount = 0, reviewCount = 0;

    nonAdmin.forEach((emp) => {
        const si = siByEmp.get(emp.id);
        if (!si || si.insurance_status === "uninsured" || si.insurance_status === "pending_registration") {
            missingDataCount++;
            alerts.push({
                alert_key: `si_uninsured_${emp.id}`,
                category: "social_insurance",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: "موظف غير مسجل بالتأمينات الاجتماعية أو قيد التسجيل",
                description: `الموظف ${emp.name} لم يُستكمل قيده التأميني وفق قانون 148 لسنة 2019.`,
                rule_code: policy.ruleIds.socialInsurance,
                severity: "critical",
                classification: "needs_review",
                suggested_action: "استكمال استمارة 1 تأمينات وتسجيل الرقم التأميني."
            });
            return;
        }
        if (si.insurance_status === "exempt") { insuredCount++; return; }

        insuredCount++;
        const wage = Number(si.insurable_wage) || 0;
        if (!si.insurance_number || !si.start_date) {
            reviewCount++;
            alerts.push({
                alert_key: `si_incomplete_${emp.id}`,
                category: "social_insurance",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: "بيانات تأمينية ناقصة (الرقم التأميني / تاريخ البدء)",
                description: `سجل التأمينات للموظف ${emp.name} ينقصه الرقم التأميني أو تاريخ بدء الاشتراك.`,
                rule_code: policy.ruleIds.socialInsurance,
                severity: "high",
                classification: "needs_review",
                suggested_action: "تحديث الرقم التأميني وتاريخ الاشتراك."
            });
        } else if (wage > 0 && (wage < policy.statutory.minInsurableWage || wage > policy.statutory.maxInsurableWage)) {
            reviewCount++;
            alerts.push({
                alert_key: `si_wage_${emp.id}`,
                category: "social_insurance",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: `الأجر التأميني خارج حدود 2026 (${wage.toLocaleString()} ج.م)`,
                description: `الأجر التأميني للموظف ${emp.name} خارج النطاق الساري (${policy.statutory.minInsurableWage.toLocaleString()} – ${policy.statutory.maxInsurableWage.toLocaleString()} ج.م).`,
                rule_code: policy.ruleIds.socialInsurance,
                severity: "medium",
                classification: "needs_review",
                suggested_action: "مراجعة الأجر التأميني ومطابقته بحدود الهيئة القومية للتأمين الاجتماعي."
            });
        }
    });

    const total = Math.max(1, nonAdmin.length);
    const score = nonAdmin.length ? Math.max(0, Math.round(((total - Math.min(total, missingDataCount + reviewCount)) / total) * 100)) : 100;
    return { checked: nonAdmin.length > 0, score, insuredCount, missingDataCount, reviewCount, alerts };
}

// 8. Payroll Compliance Evaluator (Strictly Read-Only — NEVER alters payroll records)
export function evaluatePayroll(employees, payrolls, siRecords, policy) {
    const alerts = [];
    const nonAdmin = employees.filter(e => e.role !== "admin");
    const minWage = policy.statutory.minMonthlyWage;
    let belowMinWageCount = 0, reviewCount = 0;

    nonAdmin.forEach((emp) => {
        const sal = Number(emp.salary || emp.base_salary) || 0;
        if (sal > 0 && sal < minWage) {
            belowMinWageCount++;
            alerts.push({
                alert_key: `pay_minwage_${emp.id}_${policy.ruleIds.payroll}`,
                category: "payroll",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: `الراتب أقل من الحد الأدنى المطبّق (${sal.toLocaleString()} ج.م)`,
                description: `راتب الموظف ${emp.name} (${sal.toLocaleString()} ج.م) أقل من الحد الأدنى المطبّق (${minWage.toLocaleString()} ج.م) وفق ${policy.ruleIds.payroll}.`,
                rule_code: policy.ruleIds.payroll,
                severity: "critical",
                classification: "needs_review",
                suggested_action: "مراجعة هيكل الأجر مع HR والإدارة المالية (لا يتم أي تعديل تلقائي)."
            });
        }
    });

    // Check latest saved payroll month for unusually high penalties (> 25% of salary -> flag for HR review)
    const latestPayroll = Array.isArray(payrolls) && payrolls.length ? payrolls[0] : null;
    if (latestPayroll && latestPayroll.records) {
        nonAdmin.forEach((emp) => {
            const rec = latestPayroll.records[emp.id];
            const sal = Number(emp.salary || emp.base_salary) || 0;
            if (rec && sal > 0 && Number(rec.penalty) > sal * 0.25) {
                reviewCount++;
                alerts.push({
                    alert_key: `pay_penalty_${emp.id}_${latestPayroll.month}`,
                    category: "payroll",
                    emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                    title: `جزاءات مرتفعة تستدعي المراجعة (${latestPayroll.month})`,
                    description: `إجمالي الجزاءات المسجلة للموظف ${emp.name} يتجاوز 25% من الأجر الشهري.`,
                    rule_code: policy.ruleIds.payroll,
                    severity: "high",
                    classification: "needs_review",
                    suggested_action: "مراجعة قرارات الجزاءات والحد الأقصى القانوني للاقتطاع."
                });
            }
        });
    }

    const total = Math.max(1, nonAdmin.length);
    const score = nonAdmin.length ? Math.max(0, Math.round(((total - Math.min(total, belowMinWageCount + reviewCount)) / total) * 100)) : 100;
    return { checked: nonAdmin.length > 0, score, belowMinWageCount, reviewCount, activeMinWage: minWage, alerts };
}

// 9. Document Compliance Evaluator
export function evaluateDocuments(employees, complianceDocs, trackedDocs, policy, asOfDate) {
    const alerts = [];
    const nonAdmin = employees.filter(e => e.role !== "admin");
    const reqTypes = policy.companyPolicy.requiredDocTypes;
    const warnDays = policy.statutory.docExpiryWarnDays;

    const docsByEmp = new Map();
    const addDoc = (empId, d) => {
        if (!docsByEmp.has(empId)) docsByEmp.set(empId, []);
        docsByEmp.get(empId).push(d);
    };

    (complianceDocs || []).forEach(d => addDoc(d.emp_id, d));
    (trackedDocs || []).forEach(d => addDoc(d.emp_id, {
        id: d.id, emp_id: d.emp_id, doc_type: "tracked", doc_name: d.name,
        expiry_date: d.expiry_date, status: "Verified", file_url: d.file_url
    }));

    let completeCount = 0, missingCount = 0, expiredCount = 0, expiringCount = 0;

    nonAdmin.forEach((emp) => {
        const list = docsByEmp.get(emp.id) || [];
        const presentTypes = new Set(list.filter(d => d.status !== "Missing Document").map(d => d.doc_type));

        let empHasMissing = false;
        reqTypes.forEach((reqType) => {
            if (!presentTypes.has(reqType)) {
                empHasMissing = true;
                missingCount++;
            }
        });
        if (empHasMissing) {
            alerts.push({
                alert_key: `doc_missing_${emp.id}`,
                category: "documents",
                emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                title: "مستندات تعيين أساسية ناقصة",
                description: `ملف الموظف ${emp.name} يفتقر لبعض المستندات الإلزامية المحددة في سياسة المنشأة.`,
                rule_code: policy.ruleIds.documents,
                severity: "medium",
                classification: "needs_review",
                suggested_action: "استكمال ورفع المستندات الناقصة في مركز المستندات."
            });
        } else {
            completeCount++;
        }

        list.forEach((d) => {
            if (!d.expiry_date) return;
            const rem = daysUntil(d.expiry_date, asOfDate);
            if (rem !== null && rem < 0) {
                expiredCount++;
                alerts.push({
                    alert_key: `doc_expired_${d.id}`,
                    category: "documents",
                    emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                    title: `مستند منتهي الصلاحية: ${d.doc_name}`,
                    description: `انتهت صلاحية مستند (${d.doc_name}) للموظف ${emp.name} بتاريخ ${d.expiry_date}.`,
                    rule_code: policy.ruleIds.documents,
                    severity: "high",
                    classification: "potential_violation",
                    suggested_action: "طلب تجديد المستند ورفع النسخة السارية."
                });
            } else if (rem !== null && rem <= warnDays) {
                expiringCount++;
                alerts.push({
                    alert_key: `doc_expiring_${d.id}`,
                    category: "documents",
                    emp_id: emp.id, emp_name: emp.name, department: emp.department || "",
                    title: `مستند ينتهي خلال ${rem} يوماً: ${d.doc_name}`,
                    description: `مستند (${d.doc_name}) للموظف ${emp.name} سينتهي بتاريخ ${d.expiry_date}.`,
                    rule_code: policy.ruleIds.documents,
                    severity: "low",
                    classification: "needs_review",
                    suggested_action: "إشعار الموظف لتجديد المستند قبل انتهائه."
                });
            }
        });
    });

    const totalSlots = Math.max(1, nonAdmin.length * reqTypes.length);
    const penaltyRatio = (missingCount + expiredCount * 1.5) / totalSlots;
    const score = nonAdmin.length ? Math.max(0, Math.round(100 - Math.min(100, penaltyRatio * 100))) : 100;
    return { checked: nonAdmin.length > 0, score, completeCount, missingCount, expiredCount, expiringCount, alerts };
}

// 10. Transparent Weighted Compliance Score (0 - 100)
export function computeComplianceScore(domains, weights = {}) {
    const w = {
        documents: Number(weights.documents) || 20,
        contracts: Number(weights.contracts) || 20,
        working_hours: Number(weights.working_hours) || 15,
        leaves: Number(weights.leaves) || 15,
        social_insurance: Number(weights.social_insurance) || 15,
        payroll: Number(weights.payroll) || 15
    };

    const checkedAreas = [];
    const uncheckedAreas = [];
    const penaltyReasons = [];
    let weightedSum = 0;
    let totalWeight = 0;

    Object.entries(w).forEach(([key, weight]) => {
        const res = domains[key];
        if (res && res.checked) {
            checkedAreas.push(key);
            weightedSum += res.score * weight;
            totalWeight += weight;
            if (res.score < 100) {
                penaltyReasons.push({ domain: key, score: res.score, weight, alertsCount: res.alerts.length });
            }
        } else {
            uncheckedAreas.push(key);
        }
    });

    const overall = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
    const reviewCount = Object.values(domains).reduce((acc, d) => acc + (d?.alerts?.length || 0), 0);

    return {
        score: overall,
        checkedAreas,
        uncheckedAreas,
        reviewCount,
        penaltyReasons: penaltyReasons.sort((a, b) => a.score - b.score),
        disclaimer: "مؤشر استرشادي لمستوى استيفاء المتطلبات التي تمت مراجعتها فقط، ولا يُعد شهادة قانونية بالامتثال الكامل."
    };
}

// 11. Full Multi-Company Orchestrator
export function runFullComplianceAudit({
    company = { id: "default-company" },
    rules = [],
    employees = [],
    attendance = [],
    leaves = [],
    contracts = [],
    socialInsurance = [],
    payrolls = [],
    complianceDocs = [],
    trackedDocs = [],
    asOfDate = new Date().toLocaleDateString("en-CA")
}) {
    const companyId = company.id || "default-company";
    // Multi-company strict isolation
    const scopedEmployees = (employees || []).filter(e => (e.company_id || "default-company") === companyId);
    const scopedEmpIds = new Set(scopedEmployees.map(e => e.id));
    const scopedAtt = (attendance || []).filter(a => scopedEmpIds.has(a.emp_id));
    const scopedLeaves = (leaves || []).filter(l => scopedEmpIds.has(l.emp_id));
    const scopedContracts = (contracts || []).filter(c => (c.company_id || "default-company") === companyId && scopedEmpIds.has(c.emp_id));
    const scopedSi = (socialInsurance || []).filter(s => (s.company_id || "default-company") === companyId && scopedEmpIds.has(s.emp_id));
    const scopedDocs = (complianceDocs || []).filter(d => (d.company_id || "default-company") === companyId && scopedEmpIds.has(d.emp_id));
    const scopedTracked = (trackedDocs || []).filter(d => scopedEmpIds.has(d.emp_id));

    const activeRules = getActiveRulesForDate(rules, asOfDate);
    const policy = resolveEffectivePolicy(company, activeRules);

    const domains = {
        working_hours: evaluateWorkingHours(scopedEmployees, scopedAtt, policy),
        leaves: evaluateLeaves(scopedEmployees, scopedLeaves, policy, asOfDate),
        contracts: evaluateContracts(scopedEmployees, scopedContracts, policy, asOfDate),
        social_insurance: evaluateSocialInsurance(scopedEmployees, scopedSi, policy),
        payroll: evaluatePayroll(scopedEmployees, payrolls, scopedSi, policy),
        documents: evaluateDocuments(scopedEmployees, scopedDocs, scopedTracked, policy, asOfDate)
    };

    const scoreSummary = computeComplianceScore(domains, company.score_weights);
    const allAlerts = Object.values(domains).flatMap(d => d.alerts);

    return {
        companyId,
        asOfDate,
        activeRules,
        policy,
        domains,
        scoreSummary,
        alerts: allAlerts
    };
}
