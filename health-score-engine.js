// ============================================================================
// Vexa HR Health Score — Pure Decoupled Calculation & Assessment Engine
// Calculation Version: v1.0.0
// Zero hardcoded/fake metrics; missing data is NEVER scored positively!
// ============================================================================

export const CALCULATION_VERSION = "v1.0.0";

export const DEFAULT_WEIGHTS = {
    attendance: 20,
    payroll: 20,
    retention: 15,
    documents: 15,
    leaves: 10,
    performance: 10,
    compliance: 10
};

export const DEFAULT_ENABLED = {
    attendance: true,
    payroll: true,
    retention: true,
    documents: true,
    leaves: true,
    performance: true,
    compliance: true
};

export const DEFAULT_BANDS = [
    { min: 90, max: 100, labelEn: "Excellent", labelAr: "ممتاز", color: "#10b981" },
    { min: 80, max: 89,  labelEn: "Very Good", labelAr: "جيد جداً", color: "#22c55e" },
    { min: 70, max: 79,  labelEn: "Good", labelAr: "جيد", color: "#0ea5e9" },
    { min: 60, max: 69,  labelEn: "Needs Improvement", labelAr: "يحتاج تحسين", color: "#f59e0b" },
    { min: 40, max: 59,  labelEn: "Poor", labelAr: "ضعيف", color: "#f97316" },
    { min: 0,  max: 39,  labelEn: "Critical", labelAr: "حرج", color: "#ef4444" }
];

export const CATEGORY_META = {
    attendance: {
        nameAr: "صحة الحضور والانصراف",
        nameEn: "Attendance Health",
        icon: "fa-clock",
        source: "attendance + employees",
        formula: "45% معدل الحضور + 25% الالتزام بالمواعيد (100 − التأخير) + 15% عدم الانصراف المبكر + 15% دقة سجلات الحضور"
    },
    payroll: {
        nameAr: "صحة الرواتب",
        nameEn: "Payroll Health",
        icon: "fa-money-bill-wave",
        source: "payrolls + employees",
        formula: "60% نسبة تغطية مسير الرواتب للنشطين + 40% نسبة السجلات السليمة الخالية من أخطاء صافي الراتب"
    },
    retention: {
        nameAr: "صحة الاحتفاظ بالموظفين",
        nameEn: "Employee Retention Health",
        icon: "fa-users",
        source: "employees",
        formula: "50% استقرار القوى العاملة (100 − معدل الدوران × 2) + 30% الاحتفاظ بالتعيينات الجديدة + 20% مؤشر متوسط مدة الخدمة"
    },
    documents: {
        nameAr: "صحة المستندات والعقود",
        nameEn: "Document & Contract Health",
        icon: "fa-file-contract",
        source: "employees + employment_contracts + compliance_documents",
        formula: "35% اكتمال ملفات الموظفين + 35% العقود النشطة السليمة + 30% المستندات الموثقة وغير المنتهية/الناقصة"
    },
    leaves: {
        nameAr: "صحة إدارة الإجازات",
        nameEn: "Leave Management Health",
        icon: "fa-calendar-days",
        source: "leaves",
        formula: "55% نسبة الطلبات المعالجة (غير المعلقة) + 45% اكتمال وصحة سجلات الإجازات"
    },
    performance: {
        nameAr: "صحة إدارة الأداء",
        nameEn: "Performance Management Health",
        icon: "fa-star",
        source: "evaluations",
        formula: "70% نسبة تغطية التقييمات للموظفين النشطين + 30% جودة متوسط التقييم الفعلي"
    },
    compliance: {
        nameAr: "صحة الامتثال القانوني",
        nameEn: "Compliance Health",
        icon: "fa-scale-balanced",
        source: "compliance_alerts + social_insurance_records",
        formula: "55% اكتمال تسجيل التأمينات الاجتماعية + 45% خلو السجل من تنبيهات ومخالفات الامتثال المفتوحة"
    }
};

const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(v * 10) / 10));

export function validateWeights(weights = {}, enabled = DEFAULT_ENABLED) {
    const activeKeys = Object.keys(DEFAULT_WEIGHTS).filter(k => enabled[k] !== false);
    const sum = activeKeys.reduce((acc, k) => acc + (Number(weights[k]) || 0), 0);
    return {
        valid: activeKeys.length > 0 && Math.abs(sum - 100) < 0.01,
        sum: Math.round(sum * 100) / 100,
        activeKeys
    };
}

export function classifyScore(score, bands = DEFAULT_BANDS) {
    if (score === null || score === undefined || !Number.isFinite(Number(score))) {
        return { labelEn: "Insufficient Data", labelAr: "بيانات غير كافية", color: "#64748b" };
    }
    const s = Math.round(Number(score));
    const sorted = [...(bands?.length ? bands : DEFAULT_BANDS)].sort((a, b) => b.min - a.min);
    for (const b of sorted) {
        if (s >= b.min && s <= b.max) return b;
    }
    return sorted[sorted.length - 1];
}

// ----------------------------------------------------------------------------
// 1. Independent Category Score Calculators (Missing Data -> null, NEVER 100!)
// ----------------------------------------------------------------------------
export function computeCategoryScores(raw = {}, settings = {}) {
    const enabled = { ...DEFAULT_ENABLED, ...(settings.enabled_categories || {}) };
    const wf = raw.workforce || {};
    const activeEmp = Number(wf.active_employees) || 0;
    const totalEmp = Number(wf.total_employees) || 0;

    const results = {};

    // A. Attendance Health
    if (enabled.attendance) {
        const att = raw.attendance || {};
        const rec = Number(att.records_count) || 0;
        const exp = Number(att.expected_person_days) || 0;
        if (activeEmp === 0 || rec === 0 || exp === 0) {
            results.attendance = { score: null, status: "insufficient_data", reason: "لا توجد سجلات حضور كافية للشهر المحدد.", metrics: att };
        } else {
            const attRate = Math.min(100, (rec / exp) * 100);
            const lateRate = (Number(att.late_count || 0) / rec) * 100;
            const earlyRate = (Number(att.early_departure_count || 0) / rec) * 100;
            const accuracy = (Number(att.complete_records || 0) / rec) * 100;
            const score = clamp(0.45 * attRate + 0.25 * Math.max(0, 100 - lateRate * 2) + 0.15 * Math.max(0, 100 - earlyRate * 2) + 0.15 * accuracy);
            results.attendance = {
                score, status: "ok",
                metrics: { attendanceRate: clamp(attRate), absenteeismRate: clamp(100 - attRate), lateRate: clamp(lateRate), earlyRate: clamp(earlyRate), accuracy: clamp(accuracy), records: rec }
            };
        }
    }

    // B. Payroll Health (Admin/HR ONLY; automatically excluded when can_view_payroll is false)
    if (enabled.payroll && raw.can_view_payroll !== false) {
        const py = raw.payroll;
        if (!py || !py.payroll_exists || activeEmp === 0) {
            results.payroll = { score: null, status: "insufficient_data", reason: "لم يتم تجهيز مسير رواتب للشهر المحدد بعد.", metrics: py || {} };
        } else {
            const paid = Number(py.employees_in_payroll) || 0;
            const bad = Number(py.zero_or_invalid_net) || 0;
            const coverage = Math.min(100, (paid / activeEmp) * 100);
            const accuracy = paid > 0 ? Math.max(0, ((paid - bad) / paid) * 100) : 0;
            const score = clamp(0.60 * coverage + 0.40 * accuracy);
            results.payroll = {
                score, status: "ok",
                metrics: { coverage: clamp(coverage), accuracy: clamp(accuracy), issuesCount: bad, paidCount: paid }
            };
        }
    }

    // C. Employee Retention Health
    if (enabled.retention) {
        if (totalEmp === 0) {
            results.retention = { score: null, status: "insufficient_data", reason: "لا توجد بيانات موظفين كافية لحساب الاستقرار.", metrics: wf };
        } else {
            const exits = Number(wf.exits_year) || 0;
            const turnoverRate = (exits / totalEmp) * 100;
            const stabilityScore = Math.max(0, 100 - turnoverRate * 2.5);
            const newHires = Number(wf.new_hires_year) || 0;
            const newRetained = Number(wf.new_hires_retained) || 0;
            const newHireRetention = newHires > 0 ? (newRetained / newHires) * 100 : stabilityScore;
            const tenureYears = Number(wf.avg_tenure_years) || 0;
            const tenureScore = Math.min(100, (tenureYears / 3) * 100);
            const score = clamp(0.50 * stabilityScore + 0.30 * newHireRetention + 0.20 * tenureScore);
            results.retention = {
                score, status: "ok",
                metrics: { turnoverRate: clamp(turnoverRate), newHireRetention: clamp(newHireRetention), avgTenureYears: tenureYears, exitsYear: exits }
            };
        }
    }

    // D. Document & Contract Health
    if (enabled.documents) {
        const doc = raw.documents || {};
        const ctTotal = Number(doc.contracts_total) || 0;
        const docTotal = Number(doc.docs_total) || 0;
        if (totalEmp === 0 && ctTotal === 0 && docTotal === 0) {
            results.documents = { score: null, status: "insufficient_data", reason: "لا توجد ملفات أو عقود مسجلة بعد.", metrics: doc };
        } else {
            const fileComp = totalEmp > 0 ? ((Number(wf.complete_profiles) || 0) / totalEmp) * 100 : 0;
            const ctHealth = ctTotal > 0
                ? Math.max(0, ((Number(doc.contracts_active || 0) - Number(doc.contracts_expired || 0)) / ctTotal) * 100)
                : 0;
            const docHealth = docTotal > 0
                ? Math.max(0, ((docTotal - Number(doc.docs_expired || 0) - Number(doc.docs_missing || 0)) / docTotal) * 100)
                : 0;
            // Weight only populated sub-components while penalizing missing contracts/docs when employees exist
            const score = clamp(0.35 * fileComp + 0.35 * ctHealth + 0.30 * docHealth);
            results.documents = {
                score, status: "ok",
                metrics: {
                    fileCompletion: clamp(fileComp),
                    contractsExpired: Number(doc.contracts_expired || 0),
                    contractsExpiring30d: Number(doc.contracts_expiring_30d || 0),
                    docsExpired: Number(doc.docs_expired || 0),
                    docsMissing: Number(doc.docs_missing || 0)
                }
            };
        }
    }

    // E. Leave Management Health
    if (enabled.leaves) {
        const lv = raw.leaves || {};
        const total = Number(lv.total_requests) || 0;
        if (total === 0) {
            results.leaves = { score: null, status: "insufficient_data", reason: "لا توجد طلبات إجازة مسجلة خلال العام لتقييم كفاءة الإجازات.", metrics: lv };
        } else {
            const pend = Number(lv.pending_requests) || 0;
            const valid = Number(lv.valid_records) || 0;
            const processedRate = ((total - pend) / total) * 100;
            const completeness = (valid / total) * 100;
            const score = clamp(0.55 * processedRate + 0.45 * completeness);
            results.leaves = {
                score, status: "ok",
                metrics: { totalRequests: total, pendingRequests: pend, processedRate: clamp(processedRate), completeness: clamp(completeness) }
            };
        }
    }

    // F. Performance Management Health
    if (enabled.performance) {
        const pf = raw.performance || {};
        const evalCount = Number(pf.evaluations_count) || 0;
        if (activeEmp === 0 || evalCount === 0) {
            results.performance = { score: null, status: "insufficient_data", reason: "لا توجد تقييمات أداء مسجلة خلال العام الحالي.", metrics: pf };
        } else {
            const coverage = Math.min(100, (Number(pf.evaluated_employees || 0) / activeEmp) * 100);
            const avgScore = Math.min(100, Number(pf.avg_score || 0));
            const score = clamp(0.70 * coverage + 0.30 * avgScore);
            results.performance = {
                score, status: "ok",
                metrics: { coverage: clamp(coverage), evaluatedEmployees: Number(pf.evaluated_employees || 0), avgScore: clamp(avgScore) }
            };
        }
    }

    // G. Compliance Health (Strictly from verified Vexa Compliance records)
    if (enabled.compliance) {
        const comp = raw.compliance || {};
        const insTotal = Number(comp.insurance_records) || 0;
        const openAlerts = Number(comp.open_alerts) || 0;
        const critAlerts = Number(comp.critical_alerts) || 0;
        if (insTotal === 0 && openAlerts === 0 && activeEmp === 0) {
            results.compliance = { score: null, status: "insufficient_data", reason: "لا توجد بيانات امتثال أو تأمينات مسجلة في Vexa Compliance.", metrics: comp };
        } else {
            const insRate = activeEmp > 0 ? Math.min(100, (Number(comp.insurance_registered || 0) / activeEmp) * 100) : 0;
            const alertPenalty = Math.min(100, critAlerts * 20 + Math.max(0, openAlerts - critAlerts) * 7);
            const alertScore = Math.max(0, 100 - alertPenalty);
            const score = clamp(0.55 * insRate + 0.45 * alertScore);
            results.compliance = {
                score, status: "ok",
                metrics: { insuranceCoverage: clamp(insRate), openAlerts, criticalAlerts: critAlerts }
            };
        }
    }

    return results;
}

// ----------------------------------------------------------------------------
// 2. Data Confidence Calculator (Prevents Inflated Scores on Missing Data)
// ----------------------------------------------------------------------------
export function computeDataConfidence(categoryResults = {}, raw = {}) {
    const keys = Object.keys(categoryResults);
    if (keys.length === 0) {
        return { level: "Insufficient Data", levelAr: "بيانات غير كافية", percent: 0, availableCount: 0, totalCount: 0 };
    }
    const available = keys.filter(k => categoryResults[k]?.score !== null).length;
    const coveragePct = Math.round((available / keys.length) * 100);
    const activeEmp = Number(raw?.workforce?.active_employees) || 0;

    if (activeEmp === 0 || available < 2) {
        return { level: "Insufficient Data", levelAr: "بيانات غير كافية", percent: coveragePct, availableCount: available, totalCount: keys.length };
    }
    if (coveragePct >= 80) {
        return { level: "High Confidence", levelAr: "ثقة عالية", percent: coveragePct, availableCount: available, totalCount: keys.length };
    }
    if (coveragePct >= 50) {
        return { level: "Medium Confidence", levelAr: "ثقة متوسطة", percent: coveragePct, availableCount: available, totalCount: keys.length };
    }
    return { level: "Low Confidence", levelAr: "ثقة منخفضة", percent: coveragePct, availableCount: available, totalCount: keys.length };
}

// ----------------------------------------------------------------------------
// 3. Overall HR Health Score Engine
// Formula: Sum(Category Score × Category Weight) / Sum(Active Category Weights)
// ----------------------------------------------------------------------------
export function computeOverallHealthScore(raw = {}, settings = {}) {
    const weights = { ...DEFAULT_WEIGHTS, ...(settings.category_weights || {}) };
    const bands = settings.score_bands?.length ? settings.score_bands : DEFAULT_BANDS;
    const categories = computeCategoryScores(raw, settings);
    const dataConfidence = computeDataConfidence(categories, raw);

    let weightedSum = 0;
    let activeWeightSum = 0;
    const appliedWeights = {};

    for (const [key, res] of Object.entries(categories)) {
        const w = Number(weights[key]) || 0;
        if (res.score !== null && w > 0) {
            weightedSum += res.score * w;
            activeWeightSum += w;
            appliedWeights[key] = w;
        }
    }

    const overallScore = (dataConfidence.level === "Insufficient Data" || activeWeightSum === 0)
        ? null
        : clamp(weightedSum / activeWeightSum);

    const band = classifyScore(overallScore, bands);

    return {
        calculationVersion: settings.calculation_version || CALCULATION_VERSION,
        period: raw.period || "",
        overallScore,
        classification: band.labelEn,
        classificationAr: band.labelAr,
        classificationColor: band.color,
        categories,
        appliedWeights,
        activeWeightSum,
        dataConfidence,
        disclaimer: "هذا المؤشر أداة تحليلية مبنية على البيانات المسجلة في النظام ولا يُعد ضماناً قانونياً أو إدارياً كاملاً."
    };
}

// ----------------------------------------------------------------------------
// 4. Health Insights (Positive & Negative)
// ----------------------------------------------------------------------------
export function generateHealthInsights(assessment, prevAssessment = null) {
    const positive = [];
    const negative = [];
    const period = assessment.period || "";
    const cats = assessment.categories || {};

    for (const [key, res] of Object.entries(cats)) {
        if (res.score === null) continue;
        const meta = CATEGORY_META[key];
        const prevScore = prevAssessment?.category_scores?.[key]?.score ?? null;
        const delta = prevScore !== null ? Math.round((res.score - prevScore) * 10) / 10 : null;

        if (res.score >= 85 || (delta !== null && delta >= 5)) {
            positive.push({
                category: key,
                title: `أداء قوي في ${meta.nameAr} (${res.score}/100)`,
                description: delta !== null && delta > 0
                    ? `تحسّن المؤشر بمقدار +${delta} نقطة مقارنة بالتقييم السابق.`
                    : `يحافظ المؤشر على مستوى مرتفع استناداً للبيانات الفعلية.`,
                metric: meta.nameEn,
                period,
                impact: "إيجابي مرتفع",
                dataSource: meta.source,
                suggestedAction: "الحفاظ على السياسات الحالية وتوثيق أفضل الممارسات."
            });
        } else if (res.score < 70 || (delta !== null && delta <= -5)) {
            negative.push({
                category: key,
                title: `تراجع في ${meta.nameAr} (${res.score}/100)`,
                description: delta !== null && delta < 0
                    ? `انخفض المؤشر بمقدار ${delta} نقطة عن التقييم السابق ويحتاج تدخلاً.`
                    : `المؤشر أقل من المستوى المستهدف (70 نقطة) وفق البيانات الفعلية.`,
                metric: meta.nameEn,
                period,
                impact: res.score < 50 ? "تأثير حرج" : "تأثير متوسط إلى مرتفع",
                dataSource: meta.source,
                suggestedAction: `مراجعة تفاصيل ${meta.nameAr} وإنشاء خطة تحسين مرتبطة بهذا المؤشر.`
            });
        }
    }

    return { positive, negative };
}

// ----------------------------------------------------------------------------
// 5. Risk Detection (System / Department Level ONLY — Zero Individual Profiling)
// ----------------------------------------------------------------------------
export function detectHealthRisks(assessment, raw = {}) {
    const risks = [];
    const cats = assessment.categories || {};

    // Attendance Risks
    if (cats.attendance?.score !== null && cats.attendance?.score < 70) {
        const m = cats.attendance.metrics || {};
        risks.push({
            category: "Attendance Risks",
            level: cats.attendance.score < 45 ? "Critical" : "High",
            title: "انخفاض انتظام الحضور أو ارتفاع التأخير",
            reason: `معدل الحضور ${m.attendanceRate ?? 0}% ومعدل التأخير ${m.lateRate ?? 0}%.`,
            dataSource: "attendance"
        });
    }

    // Payroll Risks (Admin/HR only)
    if (cats.payroll?.score !== null && (cats.payroll.metrics?.issuesCount > 0 || cats.payroll.score < 75)) {
        const m = cats.payroll.metrics || {};
        risks.push({
            category: "Payroll Risks",
            level: m.issuesCount > 0 ? "Critical" : "High",
            title: "مشكلات أو نقص في مسير الرواتب",
            reason: `توجد ${m.issuesCount || 0} سجلات رواتب بصافي غير سليم، ونسبة التغطية ${m.coverage ?? 0}%.`,
            dataSource: "payrolls"
        });
    }

    // Employee / Retention Risks (Org/Dept level only)
    if (cats.retention?.score !== null && cats.retention.score < 70) {
        const m = cats.retention.metrics || {};
        risks.push({
            category: "Employee Risks",
            level: m.turnoverRate >= 20 ? "High" : "Medium",
            title: "ارتفاع معدل دوران الموظفين",
            reason: `بلغ معدل الدوران السنوي ${m.turnoverRate ?? 0}% (${m.exitsYear || 0} حالة مغادرة).`,
            dataSource: "employees"
        });
    }

    // Document & Contract Risks
    if (cats.documents?.score !== null) {
        const m = cats.documents.metrics || {};
        if ((m.contractsExpired || 0) > 0 || (m.docsExpired || 0) > 0 || (m.docsMissing || 0) > 0) {
            risks.push({
                category: "Document Risks",
                level: (m.contractsExpired || 0) > 0 ? "Critical" : "High",
                title: "عقود منتهية أو مستندات أساسية ناقصة",
                reason: `عقود منتهية: ${m.contractsExpired || 0} | مستندات منتهية: ${m.docsExpired || 0} | مستندات ناقصة: ${m.docsMissing || 0}.`,
                dataSource: "employment_contracts + compliance_documents"
            });
        }
    }

    // Compliance Risks
    if (cats.compliance?.score !== null && ((cats.compliance.metrics?.criticalAlerts || 0) > 0 || cats.compliance.score < 70)) {
        const m = cats.compliance.metrics || {};
        risks.push({
            category: "Compliance Risks",
            level: (m.criticalAlerts || 0) > 0 ? "Critical" : "Medium",
            title: "تنبيهات امتثال مفتوحة أو نقص بالتأمينات",
            reason: `تنبيهات حرجة: ${m.criticalAlerts || 0} | إجمالي التنبيهات المفتوحة: ${m.openAlerts || 0} | تغطية التأمينات: ${m.insuranceCoverage ?? 0}%.`,
            dataSource: "compliance_alerts + social_insurance_records"
        });
    }

    return risks;
}

// ----------------------------------------------------------------------------
// 6. Smart Recommendations (Actionable + 1-Click Task Payload; No Auto-Changes)
// ----------------------------------------------------------------------------
export function generateSmartRecommendations(assessment, risks = []) {
    const recs = [];
    const cats = assessment.categories || {};

    if (cats.attendance?.score !== null && cats.attendance.score < 75) {
        recs.push({
            id: "rec_attendance",
            category: "attendance",
            problem: "انخفاض مؤشر صحة الحضور والانصراف",
            cause: `معدل التأخير (${cats.attendance.metrics?.lateRate ?? 0}%) أو الغياب مرتفع خلال الشهر الحالي.`,
            expectedImpact: "رفع Attendance Health بمقدار +10 إلى +15 نقطة.",
            action: "مراجعة جدول الورديات ومواعيد الحضور والتنسيق مع مديري الأقسام.",
            priority: cats.attendance.score < 50 ? "urgent" : "high",
            department: "HR & Operations",
            taskTitle: "مراجعة أسباب التأخير وجدول الورديات"
        });
    }

    if (cats.documents?.score !== null && cats.documents.score < 80) {
        const m = cats.documents.metrics || {};
        recs.push({
            id: "rec_documents",
            category: "documents",
            problem: "وجود ملفات غير مكتملة أو مستندات/عقود منتهية",
            cause: `مستندات ناقصة (${m.docsMissing || 0})، منتهية (${m.docsExpired || 0})، وعقود قريبة من الانتهاء (${m.contractsExpiring30d || 0}).`,
            expectedImpact: "تحسين Document & Contract Health وتقليل مخاطر الامتثال.",
            action: "إنشاء مهام لاستكمال الملفات وتجديد العقود عبر Vexa Workflow Automation.",
            priority: "high",
            department: "HR Administration",
            taskTitle: "حملة استكمال ملفات الموظفين وتجديد العقود"
        });
    }

    if (cats.payroll?.score !== null && cats.payroll.score < 85) {
        recs.push({
            id: "rec_payroll",
            category: "payroll",
            problem: "وجود سجلات رواتب تحتاج إلى مراجعة قبل الاعتماد",
            cause: `نسبة التغطية ${cats.payroll.metrics?.coverage ?? 0}% مع ${cats.payroll.metrics?.issuesCount || 0} سجل يحتاج تدقيقاً.`,
            expectedImpact: "رفع Payroll Health وضمان دقة الصرف دون أخطاء.",
            action: "مراجعة سجلات مسير الرواتب يدوياً واعتمادها قبل النشر.",
            priority: "urgent",
            department: "Payroll & Finance",
            taskTitle: "مراجعة وتدقيق سجلات مسير الرواتب قبل الاعتماد"
        });
    }

    if (cats.performance?.score !== null && cats.performance.score < 75) {
        recs.push({
            id: "rec_performance",
            category: "performance",
            problem: "عدم استكمال تقييمات الأداء لعدد من الموظفين",
            cause: `تغطية التقييمات الحالية ${cats.performance.metrics?.coverage ?? 0}% فقط.`,
            expectedImpact: "رفع Performance Health وتحسين وضوح الأهداف الوظيفية.",
            action: "إرسال تذكير لمديري الأقسام لاستكمال تقييمات الفترة.",
            priority: "medium",
            department: "HR & Department Managers",
            taskTitle: "استكمال تقييمات الأداء المتأخرة للأقسام"
        });
    }

    if (cats.leaves?.score !== null && cats.leaves.score < 80) {
        recs.push({
            id: "rec_leaves",
            category: "leaves",
            problem: "تراكم طلبات إجازات معلقة",
            cause: `يوجد ${cats.leaves.metrics?.pendingRequests || 0} طلب إجازة بانتظار القرار.`,
            expectedImpact: "تحسين Leave Management Health وتجربة الموظف.",
            action: "مراجعة الطلبات المعلقة وتفعيل مسار الموافقة متعدد المستويات.",
            priority: "medium",
            department: "HR & Managers",
            taskTitle: "البت في طلبات الإجازات المعلقة"
        });
    }

    return recs;
}

// ----------------------------------------------------------------------------
// 7. Department Health Score (Respects Minimum Data Sample Size)
// ----------------------------------------------------------------------------
export function computeDepartmentHealthScores(raw = {}, settings = {}) {
    const minSample = Number(settings.min_dept_sample_size) || 3;
    const bands = settings.score_bands?.length ? settings.score_bands : DEFAULT_BANDS;
    const depts = Array.isArray(raw.departments) ? raw.departments : [];

    return depts.map(d => {
        const active = Number(d.active_employees) || 0;
        const total = Number(d.total_employees) || 0;
        if (active < minSample) {
            return {
                department: d.department,
                activeEmployees: active,
                score: null,
                classification: "Insufficient Data",
                classificationAr: `بيانات غير كافية (< ${minSample} موظفين)`,
                color: "#64748b",
                subScores: {}
            };
        }

        const expDays = active * 22;
        const attRate = d.att_records > 0 ? Math.min(100, (d.att_records / expDays) * 100) : null;
        const latePenalty = d.att_records > 0 ? ((d.att_late || 0) / d.att_records) * 100 : 0;
        const attScore = attRate !== null ? clamp(0.65 * attRate + 0.35 * Math.max(0, 100 - latePenalty * 2)) : null;

        const retScore = total > 0 ? clamp(Math.max(0, 100 - ((d.exits_year || 0) / total) * 250)) : null;
        const profileScore = total > 0 ? clamp(((d.complete_profiles || 0) / total) * 100) : null;
        const perfCoverage = d.eval_emp_count > 0 ? clamp(Math.min(100, (d.eval_emp_count / active) * 100)) : null;

        const parts = [
            { s: attScore, w: 35 },
            { s: retScore, w: 25 },
            { s: profileScore, w: 20 },
            { s: perfCoverage, w: 20 }
        ].filter(p => p.s !== null);

        const wSum = parts.reduce((a, p) => a + p.w, 0);
        const deptScore = wSum > 0 ? clamp(parts.reduce((a, p) => a + p.s * p.w, 0) / wSum) : null;
        const band = classifyScore(deptScore, bands);

        return {
            department: d.department,
            activeEmployees: active,
            score: deptScore,
            classification: band.labelEn,
            classificationAr: band.labelAr,
            color: band.color,
            pendingLeaves: Number(d.pending_leaves) || 0,
            subScores: { attendance: attScore, retention: retScore, profiles: profileScore, performance: perfCoverage }
        };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}
