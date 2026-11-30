// ============================================================================
// Vexa Intelligence — Pure Decoupled HR Analytics & Workforce Insights Engine
// Zero DOM dependencies / Zero external AI API calls (100% Privacy-Safe)
// ============================================================================

export const KPI_FORMULAS = {
    attendanceRate:      "(سجلات الحضور الفعلية ÷ أيام العمل المتوقعة للموظفين) × 100",
    absenteeismRate:     "100% − معدل الحضور",
    lateArrivalRate:     "(حالات التأخير > 15 دقيقة ÷ إجمالي سجلات الحضور) × 100",
    monthlyTurnoverRate: "(المغادرون خلال الشهر ÷ متوسط عدد الموظفين) × 100",
    annualTurnoverRate:  "(المغادرون خلال العام ÷ إجمالي الموظفين) × 100",
    leaveUtilization:    "(أيام الإجازات المعتمدة سنوياً ÷ إجمالي الرصيد السنوي المتاح) × 100",
    averageSalary:       "إجمالي الرواتب الأساسية للنشطين ÷ عدد الموظفين النشطين"
};

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const pctDelta = (cur, prev) => {
    const c = Number(cur) || 0, p = Number(prev) || 0;
    if (p === 0) return c > 0 ? 100 : 0;
    return round1(((c - p) / p) * 100);
};

// 1. Unified Executive KPI Computation
export function computeExecutiveKpis(snapshot) {
    const wf = snapshot?.workforce || {};
    const attC = snapshot?.attendance_current || {};
    const attP = snapshot?.attendance_prev || {};
    const lv = snapshot?.leaves || {};
    const pf = snapshot?.performance || {};
    const py = snapshot?.payroll || null;

    const totalEmployees = Number(wf.total_employees) || 0;
    const activeEmployees = Number(wf.active_employees) || 0;
    const newHires = Number(wf.new_hires_month) || 0;
    const exitsMonth = Number(wf.exits_month) || 0;
    const exitsYear = Number(wf.exits_year) || 0;

    const monthlyTurnoverRate = totalEmployees > 0 ? round1((exitsMonth / totalEmployees) * 100) : 0;
    const annualTurnoverRate = totalEmployees > 0 ? round1((exitsYear / totalEmployees) * 100) : 0;

    const expectedDays = Math.max(1, Number(attC.expected_person_days) || 1);
    const presentCur = Number(attC.records_count) || 0;
    const presentPrev = Number(attP.records_count) || 0;

    const attendanceRate = activeEmployees > 0 ? Math.min(100, round1((presentCur / expectedDays) * 100)) : 0;
    const absenteeismRate = activeEmployees > 0 ? round1(Math.max(0, 100 - attendanceRate)) : 0;

    const lateCur = Number(attC.late_count) || 0;
    const latePrev = Number(attP.late_count) || 0;
    const lateArrivalRate = presentCur > 0 ? round1((lateCur / presentCur) * 100) : 0;
    const prevLateRate = presentPrev > 0 ? round1((latePrev / presentPrev) * 100) : 0;

    const totalLeaveDays = Number(lv.total_approved_days) || 0;
    const totalAnnualCapacity = Math.max(1, activeEmployees * 21);
    const leaveUtilizationRate = activeEmployees > 0 ? Math.min(100, round1((totalLeaveDays / totalAnnualCapacity) * 100)) : 0;

    const perfScore = Number(pf.avg_score_current) || 0;
    const perfPrev = Number(pf.avg_score_prev) || 0;

    const totalPayrollCost = py ? Number(py.total_base_payroll) || 0 : null;
    const averageSalary = py ? Number(py.avg_salary) || 0 : null;

    let payrollMoMDelta = null;
    if (py && Array.isArray(py.monthly_series) && py.monthly_series.length >= 2) {
        const last = py.monthly_series[py.monthly_series.length - 1];
        const prev = py.monthly_series[py.monthly_series.length - 2];
        payrollMoMDelta = pctDelta(last.total_net, prev.total_net);
    }

    return {
        totalEmployees,
        activeEmployees,
        newHires,
        monthlyTurnoverRate,
        annualTurnoverRate,
        attendanceRate,
        absenteeismRate,
        lateArrivalRate,
        lateMoMDelta: round1(lateArrivalRate - prevLateRate),
        attendanceMoMDelta: pctDelta(presentCur, presentPrev),
        totalPayrollCost,
        averageSalary,
        payrollMoMDelta,
        leaveUtilizationRate,
        totalLeaveDays,
        performanceScore: perfScore,
        performanceDelta: round1(perfScore - perfPrev),
        avgTenureYears: Number(wf.avg_tenure_years) || 0,
        expiringContracts30d: Number(snapshot?.expiring_contracts_30d) || 0
    };
}

// 2. Verifiable Data-Backed Smart Insights Engine
export function generateSmartInsights(snapshot, kpis, settings = {}) {
    const insights = [];
    const period = snapshot?.period || "";
    const wf = snapshot?.workforce || {};
    const pf = snapshot?.performance || {};
    const py = snapshot?.payroll || null;

    // Attendance / Lateness Insight
    if ((snapshot?.attendance_current?.records_count || 0) > 0 && kpis.lateMoMDelta >= 5) {
        insights.push({
            key: `att_late_up_${period}`,
            category: "attendance",
            title: `ارتفاع معدل التأخير بمقدار +${kpis.lateMoMDelta}%`,
            description: `ارتفع معدل التأخير إلى ${kpis.lateArrivalRate}% خلال ${period} مقارنة بالفترة السابقة (${snapshot.prev_period}) بناءً على ${snapshot.attendance_current.records_count} سجل حضور.`,
            metric: "Late Arrival Rate",
            period,
            dataSource: "attendance",
            importance: kpis.lateMoMDelta >= 15 ? "high" : "medium",
            suggestedAction: "مراجعة أسباب التأخير الصباحي مع مديري الأقسام وتقييم مرونة مواعيد الحضور."
        });
    }

    // Payroll Growth Insight (Admin/HR ONLY!)
    if (snapshot?.can_view_payroll && py && kpis.payrollMoMDelta !== null && Math.abs(kpis.payrollMoMDelta) >= 8) {
        insights.push({
            key: `pay_delta_${period}`,
            category: "payroll",
            title: kpis.payrollMoMDelta > 0
                ? `ارتفاع تكلفة الرواتب بنسبة +${kpis.payrollMoMDelta}%`
                : `انخفاض تكلفة الرواتب بنسبة ${kpis.payrollMoMDelta}%`,
            description: `تغيرت التكلفة الإجمالية للرواتب بمقدار ${kpis.payrollMoMDelta}% مقارنة بالشهر السابق وفق سجلات مسير الرواتب المعتمدة.`,
            metric: "Total Payroll Cost",
            period,
            dataSource: "payrolls",
            importance: Math.abs(kpis.payrollMoMDelta) >= 15 ? "high" : "medium",
            suggestedAction: "مراجعة بنود المكافآت والإضافي والتعيينات الجديدة في مسير الشهر."
        });
    }

    // Performance Insight (Strictly from evaluations — never attendance!)
    if ((pf.eval_count_current || 0) > 0 && (pf.avg_score_prev || 0) > 0 && Math.abs(kpis.performanceDelta) >= 3) {
        insights.push({
            key: `perf_delta_${period}`,
            category: "performance",
            title: kpis.performanceDelta > 0
                ? `تحسن متوسط تقييم الأداء (+${kpis.performanceDelta} نقطة)`
                : `تراجع متوسط تقييم الأداء (${kpis.performanceDelta} نقطة)`,
            description: `بلغ متوسط التقييم ${kpis.performanceScore}% مقارنة بـ ${pf.avg_score_prev}% في ${snapshot.prev_period} (بناءً على ${pf.eval_count_current} تقييم).`,
            metric: "Employee Performance Score",
            period,
            dataSource: "evaluations",
            importance: kpis.performanceDelta < 0 ? "high" : "low",
            suggestedAction: kpis.performanceDelta < 0
                ? "مراجعة خطط التدريب والدعم المهني مع الأقسام التي شهدت تراجعاً."
                : "مشاركة أفضل الممارسات وتقدير الفرق المتفوقة عبر Employee Recognition."
        });
    }

    // Retention / Turnover Insight (Department level, from real exits only)
    const exitsByDept = wf.exits_by_department || {};
    const topExitDept = Object.entries(exitsByDept).sort((a, b) => b[1] - a[1])[0];
    if (topExitDept && topExitDept[1] > 0) {
        insights.push({
            key: `ret_dept_${topExitDept[0]}_${period}`,
            category: "retention",
            title: `أعلى معدل مغادرة في قسم ${topExitDept[0]} (${topExitDept[1]} موظف)`,
            description: `سجّل قسم ${topExitDept[0]} أعلى عدد حالات مغادرة مسجلة في النظام.`,
            metric: "Department Turnover",
            period,
            dataSource: "employees",
            importance: "high",
            suggestedAction: "مراجعة سياسات الاحتفاظ ومقابلات إنهاء الخدمة (Exit Interviews) لهذا القسم."
        });
    }

    // Staffing Gap Insight ONLY when target_headcount_by_dept is explicitly configured
    const targets = settings?.target_headcount_by_dept || {};
    const actualByDept = wf.by_department || {};
    Object.entries(targets).forEach(([dept, target]) => {
        const t = Number(target) || 0;
        const actual = Number(actualByDept[dept]) || 0;
        if (t > 0 && actual < t) {
            insights.push({
                key: `wf_gap_${dept}`,
                category: "workforce",
                title: `فجوة توظيف في قسم ${dept} (${actual}/${t})`,
                description: `يوجد نقص بمقدار ${t - actual} موظف في قسم ${dept} مقارنة بالعدد المستهدف المحدد في الإعدادات.`,
                metric: "Headcount vs Target",
                period,
                dataSource: "employees + intelligence_settings",
                importance: "medium",
                suggestedAction: "مراجعة خطة التوظيف المفتوحة في وحدة ATS لهذا القسم."
            });
        }
    });

    // Expiring Contracts Insight
    if (kpis.expiringContracts30d > 0) {
        insights.push({
            key: `ct_expiring_${period}`,
            category: "workforce",
            title: `${kpis.expiringContracts30d} عقود عمل تنتهي خلال 30 يوماً`,
            description: `توجد ${kpis.expiringContracts30d} عقود تقترب من تاريخ الانتهاء وتحتاج إلى قرار تجديد أو إخطار.`,
            metric: "Expiring Contracts",
            period,
            dataSource: "employment_contracts",
            importance: "high",
            suggestedAction: "مراجعة وحدة الامتثال القانوني (Vexa Compliance) لاتخاذ قرار التجديد."
        });
    }

    return insights;
}

// 3. Workforce Risk Intelligence (Department/System-level ONLY — never individual flight-risk profiling!)
export function evaluateWorkforceRisks(snapshot, kpis) {
    const risks = [];
    const period = snapshot?.period || "";
    const wf = snapshot?.workforce || {};

    if (kpis.absenteeismRate >= 20 && (snapshot?.attendance_current?.records_count || 0) > 0) {
        risks.push({
            type: "Attendance Risk",
            level: kpis.absenteeismRate >= 35 ? "High" : "Medium",
            reason: `ارتفاع معدل الغياب العام إلى ${kpis.absenteeismRate}% خلال ${period}.`,
            dataBasis: `${snapshot.attendance_current.records_count} سجل حضور من أصل ${snapshot.attendance_current.expected_person_days} يوم عمل متوقع.`,
            period,
            confidence: "متوسطة إلى عالية",
            suggestedAction: "تحليل الغياب حسب القسم ومطابقته مع الإجازات المعتمدة."
        });
    }

    if (kpis.annualTurnoverRate >= 15) {
        risks.push({
            type: "Retention Risk",
            level: kpis.annualTurnoverRate >= 25 ? "High" : "Medium",
            reason: `معدل الدوران السنوي وصل إلى ${kpis.annualTurnoverRate}% على مستوى المنشأة/القسم.`,
            dataBasis: `${wf.exits_year || 0} حالة مغادرة مسجلة من إجمالي ${kpis.totalEmployees} موظف.`,
            period,
            confidence: "عالية (بيانات فعلية)",
            suggestedAction: "إطلاق استطلاع Vexa Pulse لقياس رضا الموظفين ومراجعة هيكل المزايا."
        });
    }

    if (snapshot?.can_view_payroll && kpis.payrollMoMDelta !== null && kpis.payrollMoMDelta >= 15) {
        risks.push({
            type: "Payroll Risk",
            level: kpis.payrollMoMDelta >= 25 ? "High" : "Medium",
            reason: `ارتفاع غير معتاد في إجمالي الرواتب بنسبة +${kpis.payrollMoMDelta}% عن الشهر السابق.`,
            dataBasis: `مقارنة آخر شهرين في سجل payrolls.`,
            period,
            confidence: "عالية",
            suggestedAction: "تدقيق بنود الإضافي والمكافآت قبل اعتماد مسير الشهر القادم."
        });
    }

    // Workforce Concentration Risk (e.g., > 60% of staff in a single department when > 1 dept)
    const depts = Object.entries(wf.by_department || {});
    if (depts.length > 1 && kpis.activeEmployees >= 5) {
        const top = depts.sort((a, b) => b[1] - a[1])[0];
        const share = round1((top[1] / kpis.activeEmployees) * 100);
        if (share >= 65) {
            risks.push({
                type: "Workforce Risk",
                level: "Low",
                reason: `تركّز ${share}% من القوى العاملة في قسم واحد (${top[0]}).`,
                dataBasis: `${top[1]} موظف من أصل ${kpis.activeEmployees} موظف نشط.`,
                period,
                confidence: "عالية",
                suggestedAction: "التأكد من وجود خطة تعاقب وظيفي وتدريب بدلاء للأدوار الحرجة."
            });
        }
    }

    return risks;
}

// 4. Statistical Predictive Analytics (OLS Linear Regression with Minimum-Data Guard)
export function linearRegressionForecast(series = [], periodsAhead = 3, minPoints = 3) {
    const clean = (series || []).filter(p => Number.isFinite(Number(p.value)));
    if (clean.length < minPoints) {
        return {
            sufficient: false,
            minRequired: minPoints,
            availablePoints: clean.length,
            reason: `لا توجد بيانات تاريخية كافية للتنبؤ (المتوفر ${clean.length} أشهر، والحد الأدنى الموثوق ${minPoints} أشهر).`,
            forecasts: []
        };
    }

    const n = clean.length;
    const xs = clean.map((_, i) => i + 1);
    const ys = clean.map(p => Number(p.value));
    const meanX = xs.reduce((a, b) => a + b, 0) / n;
    const meanY = ys.reduce((a, b) => a + b, 0) / n;

    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
        num += (xs[i] - meanX) * (ys[i] - meanY);
        den += (xs[i] - meanX) ** 2;
    }
    const slope = den === 0 ? 0 : num / den;
    const intercept = meanY - slope * meanX;

    // Compute R² and Standard Error of Estimate
    let ssRes = 0, ssTot = 0;
    for (let i = 0; i < n; i++) {
        const pred = intercept + slope * xs[i];
        ssRes += (ys[i] - pred) ** 2;
        ssTot += (ys[i] - meanY) ** 2;
    }
    const r2 = ssTot === 0 ? 1 : Math.max(0, round1((1 - ssRes / ssTot) * 100));
    const stdErr = n > 2 ? Math.round(Math.sqrt(ssRes / (n - 2))) : 0;

    const forecasts = [];
    for (let k = 1; k <= periodsAhead; k++) {
        const x = n + k;
        const val = Math.max(0, Math.round(intercept + slope * x));
        forecasts.push({ step: `+${k} شهر`, predicted: val, low: Math.max(0, val - stdErr), high: val + stdErr });
    }

    return {
        sufficient: true,
        trainedOn: `${clean[0].label} → ${clean[n - 1].label} (${n} أشهر)`,
        slope: Math.round(slope),
        r2Percent: r2,
        marginOfError: stdErr,
        forecasts,
        disclaimer: "توقعات إحصائية تقديرية مبنية على الاتجاه التاريخي فقط وليست أرقاماً مؤكدة."
    };
}

// 5. Interactive Payroll What-If Forecaster (Explicitly Estimated)
export function forecastPayrollScenario({
    currentMonthlyPayroll = 0,
    activeEmployees = 0,
    averageSalary = 0,
    plannedHires = 0,
    expectedRaisePct = 0,
    monthsAhead = 6
}) {
    const base = Number(currentMonthlyPayroll) || 0;
    const avg = Number(averageSalary) || (activeEmployees > 0 ? base / activeEmployees : 0);
    const hires = Math.max(0, Number(plannedHires) || 0);
    const raise = Math.max(0, Number(expectedRaisePct) || 0);
    const months = Math.min(24, Math.max(1, Number(monthsAhead) || 6));

    const projectedMonthly = Math.round((base + hires * avg) * (1 + raise / 100));
    const projectedTotal = projectedMonthly * months;
    const monthlyIncrease = projectedMonthly - base;

    return {
        isEstimate: true,
        currentMonthlyPayroll: Math.round(base),
        projectedMonthlyPayroll: projectedMonthly,
        monthlyIncrease,
        projectedPeriodTotal: projectedTotal,
        monthsAhead: months,
        disclaimer: "هذا التقدير تقريبي يعتمد على المدخلات التقديرية ولا يُعد التزاماً مالياً فعلياً."
    };
}

// 6. Privacy-Safe Local Bilingual Natural Language Intelligence Assistant (Read-Only)
export function answerIntelligenceQuestion(rawQuestion, snapshot, kpis) {
    const q = String(rawQuestion || "").trim().toLowerCase();
    if (!q) return { answer: "اكتب سؤالك حول بيانات الشركة وسأجيبك مباشرة من البيانات الفعلية.", method: "", rows: [] };

    // Security check: Block any payroll query if user lacks payroll permission!
    const asksPayroll = /راتب|رواتب|مرتب|تكلفة|payroll|salary|salaries|cost/.test(q);
    if (asksPayroll && !snapshot?.can_view_payroll) {
        return {
            answer: "غير مصرح: لا تملك صلاحية الاطلاع على بيانات وتحليلات الرواتب (متاحة لـ Admin و HR فقط).",
            method: "تم المنع عبر صلاحيات الدور (Role-Based Access Control).",
            rows: []
        };
    }

    // 1. Headcount
    if (/كم عدد الموظفين|عدد الموظفين|how many employees|total employees|headcount/.test(q)) {
        const depts = Object.entries(snapshot?.workforce?.by_department || {}).map(([d, c]) => ({ "القسم": d, "عدد الموظفين": c }));
        return {
            answer: `إجمالي الموظفين ضمن نطاق صلاحياتك هو ${kpis.totalEmployees} موظف (منهم ${kpis.activeEmployees} نشط، وتعيينات الشهر: ${kpis.newHires}).`,
            method: "COUNT على جدول employees مع استبعاد حسابات admin وتطبيق نطاق الشركة/القسم.",
            rows: depts
        };
    }

    // 2. Expiring contracts
    if (/عقود|عقد|تنتهي|contract|expir/.test(q)) {
        return {
            answer: `يوجد حالياً ${kpis.expiringContracts30d} عقد عمل سينتهي خلال الـ 30 يوماً القادمة.`,
            method: "فحص حقل end_date في جدول employment_contracts ضمن نطاق 30 يوماً من تاريخ اليوم.",
            rows: []
        };
    }

    // 3. Payroll comparison
    if (asksPayroll) {
        const series = snapshot?.payroll?.monthly_series || [];
        const rows = series.map(s => ({ "الشهر": s.month, "صافي المسير": Number(s.total_net).toLocaleString(), "المكافآت": Number(s.total_bonus).toLocaleString(), "الخصومات والسلف": Number(s.total_deductions).toLocaleString() }));
        const deltaTxt = kpis.payrollMoMDelta !== null ? ` والتغير عن الشهر السابق هو ${kpis.payrollMoMDelta}%` : " (لا يوجد شهر سابق للمقارنة بعد)";
        return {
            answer: `إجمالي الرواتب الأساسية الحالية هو ${Number(kpis.totalPayrollCost || 0).toLocaleString()} ج.م بمتوسط ${Number(kpis.averageSalary || 0).toLocaleString()} ج.م للموظف${deltaTxt}.`,
            method: "تجميع بيانات employees و payrolls لنطاق الشركة المحددة.",
            rows
        };
    }

    // 4. Highest absence / attendance
    if (/غياب|حضور|تأخير|absence|attendance|late/.test(q)) {
        const attByDept = Object.entries(snapshot?.attendance_current?.by_department || {}).map(([d, c]) => ({ "القسم": d, "سجلات الحضور": c }));
        return {
            answer: `معدل الحضور في ${snapshot.period} هو ${kpis.attendanceRate}%، ومعدل الغياب ${kpis.absenteeismRate}%، ومعدل التأخير ${kpis.lateArrivalRate}% (التغير عن الشهر السابق: ${kpis.lateMoMDelta >= 0 ? "+" : ""}${kpis.lateMoMDelta}%).`,
            method: `احتساب سجلات attendance في ${snapshot.period} (${snapshot.attendance_current?.records_count || 0} سجل) مقابل أيام العمل المتوقعة.`,
            rows: attByDept
        };
    }

    // 5. Performance
    if (/أداء|تقييم|performance|evaluation|تحسن/.test(q)) {
        const byDept = Object.entries(snapshot?.performance?.by_department || {}).map(([d, avg]) => ({ "القسم": d, "متوسط الأداء %": avg }));
        return {
            answer: snapshot?.performance?.eval_count_current > 0
                ? `متوسط تقييم الأداء في ${snapshot.period} هو ${kpis.performanceScore}% (التغير عن الشهر السابق: ${kpis.performanceDelta >= 0 ? "+" : ""}${kpis.performanceDelta} نقطة)، وهناك ${snapshot.performance.high_performers} موظف بأداء مرتفع (≥ 85%) و${snapshot.performance.needs_support} يحتاجون لدعم.`
                : `لا توجد تقييمات أداء مسجلة في شهر ${snapshot.period} حتى الآن.`,
            method: "متوسط حقل percent في جدول evaluations (بشكل مستقل عن الحضور).",
            rows: byDept
        };
    }

    // 6. Leaves
    if (/إجازة|إجازات|leave|vacation/.test(q)) {
        const types = Object.entries(snapshot?.leaves?.by_type || {}).sort((a, b) => b[1] - a[1]).map(([t, c]) => ({ "نوع الإجازة": t, "عدد الطلبات": c }));
        const topType = types[0] ? ` وأكثر نوع طلباً هو "${types[0]["نوع الإجازة"]}" (${types[0]["عدد الطلبات"]} طلب)` : "";
        return {
            answer: `إجمالي أيام الإجازات المعتمدة هذا العام هو ${kpis.totalLeaveDays} يوماً (نسبة الاستهلاك ${kpis.leaveUtilizationRate}%)${topType}.`,
            method: "تجميع جدول leaves للطلبات المعتمدة والمقدمة في النطاق المحدد.",
            rows: types
        };
    }

    // 7. Turnover
    if (/دوران|مغادرة|استقالة|turnover|retention/.test(q)) {
        const exits = Object.entries(snapshot?.workforce?.exits_by_department || {}).map(([d, c]) => ({ "القسم": d, "عدد المغادرين": c }));
        return {
            answer: `معدل الدوران الشهري هو ${kpis.monthlyTurnoverRate}% والسنوي ${kpis.annualTurnoverRate}%، ومتوسط مدة الخدمة ${kpis.avgTenureYears} سنة.`,
            method: "احتساب حالات termination_date المسجلة فعلياً في جدول employees.",
            rows: exits
        };
    }

    return {
        answer: "لم أجد مطابقة دقيقة لسؤالك ضمن المؤشرات المتاحة. جرب سؤالي عن: عدد الموظفين، معدل الغياب والحضور، مقارنة الرواتب، العقود القريبة من الانتهاء، تقييم الأداء، الإجازات، أو دوران الموظفين.",
        method: "مساعد تحليلي محلي آمن للقراءة فقط — لا يرسل بيانات خارجية ولا يخترع إجابات.",
        rows: []
    };
}
