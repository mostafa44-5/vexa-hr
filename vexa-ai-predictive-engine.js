// ============================================================================
// Vexa AI – Phase 5: Predictive Analytics, Anomaly Detection, Explainable Risks,
// Smart Recommendations, What-If Simulation & Proactive Briefing Engine
// Model Version: vexa-stat-v1.0 (Pure Statistical ES Module — Zero LLM Math!)
// ============================================================================

export const MODEL_VERSION = "vexa-stat-v1.0";
export const MIN_HISTORICAL_POINTS = 4;
export const MAX_ACCEPTABLE_MAPE = 35; // Auto-suppress forecast if walk-forward MAPE > 35%

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

// ----------------------------------------------------------------------------
// 1. Time-Based Walk-Forward Validation & OLS Forecasting (vs Naive Baseline)
// NEVER outputs fabricated predictions or fake LLM confidence percentages!
// ----------------------------------------------------------------------------
export function timeBasedValidateAndForecast(series = [], {
    periodsAhead = 3,
    minPoints = MIN_HISTORICAL_POINTS,
    maxMape = MAX_ACCEPTABLE_MAPE,
    clampMax = null
} = {}) {
    const clean = (series || []).filter(p => Number.isFinite(Number(p.value)));
    if (clean.length < minPoints) {
        return {
            sufficient: false,
            modelVersion: MODEL_VERSION,
            availablePoints: clean.length,
            minRequired: minPoints,
            confidenceLevel: "Insufficient Historical Data",
            reason: `Insufficient Historical Data — المتوفر ${clean.length} أشهر فقط (الحد الأدنى الموثوق للتحقق الزمني ${minPoints} أشهر).`,
            forecasts: [],
            validation: null
        };
    }

    const fitOLS = (ys) => {
        const n = ys.length;
        const meanX = (n + 1) / 2;
        const meanY = ys.reduce((a, b) => a + b, 0) / n;
        let num = 0, den = 0;
        for (let i = 0; i < n; i++) {
            const x = i + 1;
            num += (x - meanX) * (ys[i] - meanY);
            den += (x - meanX) ** 2;
        }
        const slope = den === 0 ? 0 : num / den;
        const intercept = meanY - slope * meanX;
        return { slope, intercept };
    };

    const allY = clean.map(p => Number(p.value));

    // Walk-Forward Time-Based Validation on holdout (last point predicted strictly from prior points)
    const trainY = allY.slice(0, -1);
    const holdoutActual = allY[allY.length - 1];
    const trainModel = fitOLS(trainY);
    const olsHoldoutPred = trainModel.intercept + trainModel.slope * (trainY.length + 1);
    const naiveBaselinePred = trainY[trainY.length - 1]; // Last-value baseline

    const olsMae = Math.abs(holdoutActual - olsHoldoutPred);
    const baseMae = Math.abs(holdoutActual - naiveBaselinePred);
    const denom = Math.max(1, Math.abs(holdoutActual));
    const olsMape = round1((olsMae / denom) * 100);
    const baseMape = round1((baseMae / denom) * 100);
    const beatsBaseline = olsMape <= baseMape;

    // Auto-suppress forecast if model accuracy degrades beyond acceptable ceiling
    if (olsMape > maxMape) {
        return {
            sufficient: false,
            suppressedForLowAccuracy: true,
            modelVersion: MODEL_VERSION,
            availablePoints: clean.length,
            confidenceLevel: "Insufficient Historical Data",
            reason: `تم إيقاف عرض التوقع تلقائياً لأن خطأ التحقق الزمني (MAPE = ${olsMape}%) تجاوز الحد المقبول (${maxMape}%).`,
            forecasts: [],
            validation: { olsMape, baseMape, olsMae: round1(olsMae), baseMae: round1(baseMae), beatsBaseline }
        };
    }

    // Fit full series for forward projection
    const full = fitOLS(allY);
    let ssRes = 0;
    for (let i = 0; i < allY.length; i++) {
        const pred = full.intercept + full.slope * (i + 1);
        ssRes += (allY[i] - pred) ** 2;
    }
    const stdErr = allY.length > 2 ? Math.sqrt(ssRes / (allY.length - 2)) : olsMae;

    const forecasts = [];
    for (let k = 1; k <= periodsAhead; k++) {
        let pred = full.intercept + full.slope * (allY.length + k);
        pred = Math.max(0, clampMax !== null ? Math.min(clampMax, pred) : pred);
        let low = Math.max(0, pred - stdErr);
        let high = clampMax !== null ? Math.min(clampMax, pred + stdErr) : pred + stdErr;
        forecasts.push({ step: `+${k} شهر`, predicted: round1(pred), low: round1(low), high: round1(high) });
    }

    const confidenceLevel = olsMape <= 10 && clean.length >= 6 ? "High"
        : olsMape <= 20 ? "Medium" : "Low";

    return {
        sufficient: true,
        modelVersion: MODEL_VERSION,
        availablePoints: clean.length,
        trainedRange: `${clean[0].label} → ${clean[clean.length - 1].label}`,
        slope: round1(full.slope),
        confidenceLevel,
        validation: { olsMape, baseMape, olsMae: round1(olsMae), baseMae: round1(baseMae), beatsBaseline },
        forecasts,
        limitations: "توقعات إحصائية تقديرية مبنية على الاتجاه التاريخي فقط (OLS) وليست أرقاماً قطعية ولا تعكس التغيرات المفاجئة."
    };
}

// ----------------------------------------------------------------------------
// 2. Statistical Anomaly Detection (Z-Score vs Historical Baseline)
// ----------------------------------------------------------------------------
export function detectStatisticalAnomalies(series = [], metricName = "Metric", zThreshold = 2.0) {
    const clean = (series || []).filter(p => Number.isFinite(Number(p.value)));
    if (clean.length < 4) return [];

    const baseline = clean.slice(0, -1).map(p => Number(p.value));
    const latest = clean[clean.length - 1];
    const mean = baseline.reduce((a, b) => a + b, 0) / baseline.length;
    const variance = baseline.reduce((a, v) => a + (v - mean) ** 2, 0) / baseline.length;
    const stdDev = Math.sqrt(variance);

    if (stdDev === 0) {
        if (Math.abs(Number(latest.value) - mean) > Math.max(1, Math.abs(mean) * 0.15)) {
            return [{
                metric: metricName,
                period: latest.label,
                currentValue: round1(latest.value),
                baselineMean: round1(mean),
                stdDev: 0,
                zScore: 99,
                direction: Number(latest.value) > mean ? "spike" : "drop",
                statisticalReason: `تغيّر ملحوظ عن خط الأساس الثابت (${round1(mean)}) إلى ${round1(latest.value)} في ${latest.label}.`,
                note: "ملاحظة إحصائية فقط — لا تعني تلقائياً وجود مخالفة دون مراجعة بشرية."
            }];
        }
        return [];
    }

    const z = (Number(latest.value) - mean) / stdDev;
    if (Math.abs(z) >= zThreshold) {
        return [{
            metric: metricName,
            period: latest.label,
            currentValue: round1(latest.value),
            baselineMean: round1(mean),
            stdDev: round1(stdDev),
            zScore: round1(z),
            direction: z > 0 ? "spike" : "drop",
            statisticalReason: `انحراف إحصائي (Z-Score = ${round1(z)}) عن المتوسط التاريخي (${round1(mean)} ± ${round1(stdDev)}).`,
            note: "ملاحظة إحصائية فقط — يرجى التحقق من السياق التشغيلي والموسمية قبل أي إجراء."
        }];
    }
    return [];
}

// ----------------------------------------------------------------------------
// 3. Explainable Workforce Risk Scoring Engine (6 Categories — Zero Individual Profiling)
// ----------------------------------------------------------------------------
export function evaluateExplainableRisks(data = {}, anomalies = []) {
    const risks = [];
    const today = new Date().toISOString().slice(0, 10);
    const wf = data.workforce || {};
    const sig = data.signals || {};
    const depts = Array.isArray(data.departments) ? data.departments : [];

    // 1. Attendance Risk (Department-normalized rates — never raw count bias!)
    for (const d of depts) {
        if ((d.active_employees || 0) < 3 || (d.att_records_month || 0) === 0) continue;
        const latePct = round1(((d.late_records_month || 0) / d.att_records_month) * 100);
        if (latePct >= 20) {
            risks.push({
                risk_key: `att_late_${d.department}_${today.slice(0, 7)}`,
                category: "Attendance Risk",
                level: latePct >= 35 ? "High" : "Medium",
                title: `ارتفاع معدل التأخير في قسم ${d.department} (${latePct}%)`,
                description: `سجّل قسم ${d.department} نسبة تأخير ${latePct}% من إجمالي ${d.att_records_month} سجل حضور.`,
                rule_used: "Late Arrival Rate >= 20% (High >= 35%) للحد الأدنى 3 موظفين",
                supporting_data: { current_value: `${latePct}%`, baseline: "< 15%", records: d.att_records_month, employees: d.active_employees },
                affected_department: d.department,
                confidence_level: "High",
                suggested_action: "مراجعة مواعيد الشيفتات وظروف التشغيل مع مدير القسم قبل اتخاذ أي إجراء إداري.",
                status: "open"
            });
        }
    }

    // 2. Retention Risk (Org/Department level ONLY — never individual flight-risk profiling!)
    const totalEmp = Number(wf.total_employees) || 0;
    const exitsYear = Number(wf.exits_year) || 0;
    const turnRate = totalEmp > 0 ? round1((exitsYear / totalEmp) * 100) : 0;
    if (totalEmp >= 5 && turnRate >= 15) {
        risks.push({
            risk_key: `ret_org_${today.slice(0, 7)}`,
            category: "Retention Risk",
            level: turnRate >= 25 ? "Critical" : "High",
            title: `ارتفاع معدل دوران الموظفين السنوي (${turnRate}%)`,
            description: `بلغ عدد المغادرين ${exitsYear} من إجمالي ${totalEmp} موظف خلال العام الحالي.`,
            rule_used: "Annual Turnover Rate >= 15% (Critical >= 25%)",
            supporting_data: { current_value: `${turnRate}%`, exits_year: exitsYear, total_employees: totalEmp },
            affected_department: data.scoped_department || "",
            confidence_level: "High",
            suggested_action: "تحليل مقابلات الخروج (Exit Interviews) وإطلاق استطلاع Pulse لقياس رضا الفرق.",
            status: "open"
        });
    }

    // 3. Payroll Risk (Admin/HR ONLY)
    const payAnom = (anomalies || []).find(a => a.metric === "Payroll");
    if (data.can_view_payroll && payAnom) {
        risks.push({
            risk_key: `pay_anom_${payAnom.period}`,
            category: "Payroll Risk",
            level: Math.abs(payAnom.zScore) >= 3 ? "High" : "Medium",
            title: `اختلاف غير معتاد في تكلفة الرواتب (${payAnom.period})`,
            description: payAnom.statisticalReason,
            rule_used: "Statistical Z-Score >= 2.0 عن المتوسط التاريخي للرواتب",
            supporting_data: { current_value: payAnom.currentValue, baseline: payAnom.baselineMean, z_score: payAnom.zScore },
            affected_department: "",
            confidence_level: "High",
            suggested_action: "مراجعة بنود العمل الإضافي والمكافآت والتعيينات الجديدة مع الإدارة المالية.",
            status: "open"
        });
    }

    // 4. Documentation Risk
    if ((sig.expiring_contracts_30d || 0) > 0 || (sig.missing_or_expired_docs || 0) > 0) {
        risks.push({
            risk_key: `doc_risk_${today.slice(0, 7)}`,
            category: "Documentation Risk",
            level: (sig.expiring_contracts_30d || 0) >= 5 ? "High" : "Medium",
            title: `عقود قريبة الانتهاء (${sig.expiring_contracts_30d || 0}) أو مستندات ناقصة (${sig.missing_or_expired_docs || 0})`,
            description: "توجد عقود عمل تنتهي خلال 30 يوماً أو مستندات إلزامية تحتاج إلى تحديث.",
            rule_used: "Expiring Contracts (30d) > 0 OR Missing/Expired Documents > 0",
            supporting_data: { expiring_contracts_30d: sig.expiring_contracts_30d || 0, missing_or_expired_docs: sig.missing_or_expired_docs || 0 },
            affected_department: data.scoped_department || "",
            confidence_level: "High",
            suggested_action: "إنشاء مهام تجديد العقود واستكمال المستندات عبر Vexa Workflow Automation.",
            status: "open"
        });
    }

    // 5. Leave Management Risk
    if ((sig.pending_leaves || 0) >= 4) {
        risks.push({
            risk_key: `leave_pend_${today.slice(0, 7)}`,
            category: "Leave Management Risk",
            level: sig.pending_leaves >= 10 ? "High" : "Medium",
            title: `تراكم ${sig.pending_leaves} طلبات إجازة معلقة`,
            description: "ارتفاع عدد الطلبات المعلقة قد يؤثر على تخطيط الورديات وتجربة الموظف.",
            rule_used: "Pending Leave Requests >= 4 (High >= 10)",
            supporting_data: { pending_leaves: sig.pending_leaves },
            affected_department: data.scoped_department || "",
            confidence_level: "High",
            suggested_action: "تفعيل تذكيرات الموافقات ومراجعة الطلبات المتأخرة مع مديري الأقسام.",
            status: "open"
        });
    }

    return risks;
}

// ----------------------------------------------------------------------------
// 4. Smart Recommendations Engine & Proactive Daily Briefing
// ----------------------------------------------------------------------------
export function generatePhase5Recommendations(risks = []) {
    return (risks || []).map((r, i) => ({
        rec_key: `rec_${r.risk_key}`,
        title: `توصية لمعالجة: ${r.title}`,
        description: r.suggested_action,
        related_insight: r.description,
        priority: r.level === "Critical" ? "critical" : r.level === "High" ? "high" : "medium",
        expected_impact: "تقليل مستوى الخطر وتحسين استقرار مؤشرات HR خلال الدورة القادمة",
        required_effort: r.level === "Critical" ? "مرتفع" : "متوسط",
        suggested_timeline: r.level === "Critical" ? "7 أيام" : "30 يوماً",
        responsible_role: r.category === "Payroll Risk" ? "Payroll & HR Manager" : "HR Manager",
        affected_department: r.affected_department || "",
        status: "new",
        order: i + 1
    }));
}

export function buildProactiveBriefing(risks = [], recs = [], data = {}) {
    const sortedRisks = [...risks].sort((a, b) => {
        const rank = { Critical: 4, High: 3, Medium: 2, Low: 1, Informational: 0 };
        return (rank[b.level] || 0) - (rank[a.level] || 0);
    });
    return {
        greetingAr: "صباح الخير! إليك أهم ما يحتاج انتباهك اليوم",
        greetingEn: "Good Morning! Here's What Needs Your Attention Today.",
        topHighlights: sortedRisks.slice(0, 3),
        totalRisks: sortedRisks.length,
        newRecommendationsCount: recs.length,
        pendingLeaves: data?.signals?.pending_leaves || 0,
        expiringContracts30d: data?.signals?.expiring_contracts_30d || 0
    };
}

// ----------------------------------------------------------------------------
// 5. Isolated What-If Scenario Simulation (Zero Mutation of Live HR Data!)
// ----------------------------------------------------------------------------
export function runWhatIfSimulation({
    currentHeadcount = 0,
    currentMonthlyPayroll = 0,
    currentMonthlyOvertime = 0,
    currentAbsenceRate = 0,
    headcountGrowthPct = 0,
    plannedHires = 0,
    overtimeChangePct = 0,
    salaryRaisePct = 0,
    absenceReductionPct = 0
}) {
    const hc = Math.max(0, Number(currentHeadcount) || 0);
    const pay = Math.max(0, Number(currentMonthlyPayroll) || 0);
    const ot = Math.max(0, Number(currentMonthlyOvertime) || 0);
    const abs = Math.max(0, Math.min(100, Number(currentAbsenceRate) || 0));
    const avgSalary = hc > 0 ? pay / hc : 0;

    const growthHires = Math.round(hc * ((Number(headcountGrowthPct) || 0) / 100));
    const totalAddedHires = Math.max(0, growthHires + (Number(plannedHires) || 0));
    const projectedHeadcount = hc + totalAddedHires;

    const baseSalaryCost = Math.max(0, pay - ot);
    const projectedBaseCost = (baseSalaryCost + totalAddedHires * avgSalary) * (1 + (Number(salaryRaisePct) || 0) / 100);
    const projectedOvertime = Math.max(0, ot * (1 + (Number(overtimeChangePct) || 0) / 100));
    const projectedMonthlyPayroll = Math.round(projectedBaseCost + projectedOvertime);
    const monthlyDelta = projectedMonthlyPayroll - Math.round(pay);
    const annualDelta = monthlyDelta * 12;
    const projectedAbsenceRate = round1(Math.max(0, abs * (1 - (Number(absenceReductionPct) || 0) / 100)));

    return {
        isSimulationOnly: true,
        baseline: { headcount: hc, monthlyPayroll: Math.round(pay), monthlyOvertime: Math.round(ot), absenceRate: abs },
        projected: {
            headcount: projectedHeadcount,
            addedHires: totalAddedHires,
            monthlyPayroll: projectedMonthlyPayroll,
            monthlyOvertime: Math.round(projectedOvertime),
            absenceRate: projectedAbsenceRate
        },
        delta: { monthlyPayrollDelta: monthlyDelta, annualPayrollDelta: annualDelta, headcountDelta: totalAddedHires },
        confidenceLevel: hc > 0 && pay > 0 ? "Medium (Simulation Estimate)" : "Insufficient Baseline Data",
        disclaimer: "محاكاة تحليلية تقديرية فقط ولا تُعدّل أي بيانات فعلية في النظام ولا تمثل التزاماً مالياً معتمداً."
    };
}

// ----------------------------------------------------------------------------
// 6. Health Score Delta Explainer (Separates Data Confidence from Health Score)
// ----------------------------------------------------------------------------
export function explainHealthScoreDelta(snapshots = []) {
    if (!Array.isArray(snapshots) || snapshots.length === 0) {
        return { available: false, message: "لا توجد تقييمات محفوظة في Vexa HR Health Score بعد." };
    }
    const latest = snapshots[0];
    const prev = snapshots[1] || null;
    if (latest.overall_score == null) {
        return {
            available: false,
            dataConfidence: latest.data_confidence,
            message: `التقييم الأخير (${latest.assessment_date}) بحالة (${latest.data_confidence}) — لا توجد بيانات كافية لتفسير النتيجة.`
        };
    }

    const delta = prev && prev.overall_score != null ? round1(Number(latest.overall_score) - Number(prev.overall_score)) : null;
    const drivers = [];
    if (prev && latest.category_scores && prev.category_scores) {
        for (const [k, v] of Object.entries(latest.category_scores)) {
            const curS = v?.score;
            const prevS = prev.category_scores[k]?.score;
            if (curS != null && prevS != null && Math.abs(curS - prevS) >= 2) {
                drivers.push({ category: k, current: curS, previous: prevS, delta: round1(curS - prevS) });
            }
        }
    }
    drivers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    return {
        available: true,
        latestDate: latest.assessment_date,
        latestScore: Number(latest.overall_score),
        previousScore: prev?.overall_score != null ? Number(prev.overall_score) : null,
        delta,
        dataConfidence: latest.data_confidence, // Strictly separated from Health Score!
        drivers
    };
}
