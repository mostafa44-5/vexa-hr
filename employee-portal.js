import { loadCompanyPolicy, isCompanyWorkingDay, DEFAULT_COMPANY_POLICY } from './company-policy-engine.js';
import {
    supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect, uploadFileAndGetUrl,
    validateSafeUrl, parseStorageReference, getSignedStorageUrl
} from './supabase-init.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3200, timerProgressBar: true });

// ============================================================================
// 1. Bilingual i18n Dictionary (AR / EN + RTL / LTR)
// ============================================================================
const I18N = {
    ar: {
        portal_badge: "بوابة الموظف", admin_panel: "لوحة الإدارة", logout: "خروج",
        tab_dashboard: "الرئيسية", tab_attendance: "حضوري", tab_leaves: "إجازاتي",
        tab_payroll: "رواتبي", tab_requests: "طلباتي", tab_notifications: "الإشعارات",
        tab_profile: "ملفي الشخصي", tab_pulse: "Vexa Pulse", tab_recognition: "التقدير",
        portal_disabled_title: "بوابة الموظفين متوقفة مؤقتاً",
        portal_disabled_desc: "قام مسؤول النظام بتعطيل الوصول إلى بوابة الخدمة الذاتية حالياً. يرجى مراجعة قسم الموارد البشرية.",
        join_date_lbl: "تاريخ التعيين:", kpi_leave_balance: "رصيد الإجازات المتبقي",
        kpi_net_salary: "صافي الراتب الأخير", kpi_pending_requests: "طلبات قيد المراجعة",
        kpi_unread_notifs: "إشعارات غير مقروءة", decisions_title: "القرارات الإدارية والتعميمات",
        perf_title: "تقييم الأداء الشهري", latest_eval: "أحدث تقييم", strengths: "نقاط القوة / الملاحظات:",
        weaknesses: "التقدير / التحسين:", smart_att_title: "الحضور والانصراف الذكي",
        my_docs_title: "مستنداتي الرسمية", my_att_title: "سجل حضوري الشهري",
        req_att_fix: "طلب تصحيح حضور", att_present: "أيام الحضور", att_absent: "أيام الغياب",
        att_late: "مرات التأخير", att_hours: "ساعات العمل / الإضافي", att_leaves_hols: "إجازات وعطلات",
        col_date: "التاريخ", col_checkin: "الحضور", col_checkout: "الانصراف", col_hours: "الساعات",
        col_status: "الحالة", col_action: "إجراء", col_type: "النوع", col_period: "الفترة",
        col_month: "الشهر", col_req_no: "رقم الطلب", bal_annual: "رصيد الاعتيادية (السنوية)",
        bal_casual: "رصيد العارضة", bal_sick: "رصيد المرضية", new_leave_title: "تقديم طلب إجازة جديد",
        leave_type: "نوع الإجازة", from_date: "من تاريخ", to_date: "إلى تاريخ",
        reason: "السبب / الملاحظات", attachment_opt: "مرفق (اختياري — حتى 5MB)",
        submit_leave: "إرسال طلب الإجازة", leave_history: "سجل طلبات الإجازة",
        my_payroll_title: "تفاصيل الراتب الشهري (للعرض فقط)", download_payslip: "تحميل مفردات المرتب PDF",
        pay_basic: "الراتب الأساسي", pay_bonus: "البدلات والحوافز (+)", pay_deductions: "الخصومات والسلف (-)",
        pay_net: "صافي الاستلام", pay_history_title: "سجل الرواتب السابقة",
        new_req_title: "تقديم طلب HR جديد", req_type: "نوع الطلب", req_subject: "عنوان الطلب",
        req_details: "تفاصيل الطلب", submit_req: "إرسال الطلب", my_reqs_list: "سجل طلباتي",
        notifs_title: "مركز الإشعارات والتنبيهات", mark_all_read: "تحديد الكل كمقروء",
        editable_profile_title: "البيانات المسموح بتعديلها مباشرة", prof_avatar: "تحديث الصورة الشخصية (اختياري)",
        prof_phone: "رقم الهاتف", prof_address: "العنوان", prof_em_name: "اسم جهة اتصال الطوارئ",
        prof_em_phone: "هاتف الطوارئ", save_profile: "حفظ التعديلات",
        hr_profile_title: "البيانات الوظيفية (تتطلب موافقة HR)", req_sensitive_change: "طلب تعديل بيانات",
        prof_name: "الاسم الكامل", prof_email: "البريد الإلكتروني", prof_dept: "القسم",
        prof_title: "المسمى الوظيفي", change_password: "تغيير كلمة المرور",
        pulse_title: "Vexa Pulse — استطلاعات قياس الرضا", my_recog_title: "سجل تقديراتي وشاراتي",
        leaderboard_title: "الأكثر حصولاً على التقدير"
    },
    en: {
        portal_badge: "Employee Portal", admin_panel: "Admin Panel", logout: "Logout",
        tab_dashboard: "Dashboard", tab_attendance: "My Attendance", tab_leaves: "My Leaves",
        tab_payroll: "My Payroll", tab_requests: "My Requests", tab_notifications: "Notifications",
        tab_profile: "My Profile", tab_pulse: "Vexa Pulse", tab_recognition: "Recognition",
        portal_disabled_title: "Employee Portal Temporarily Disabled",
        portal_disabled_desc: "The system administrator has temporarily disabled Self-Service access. Please contact HR.",
        join_date_lbl: "Join Date:", kpi_leave_balance: "Remaining Leave Balance",
        kpi_net_salary: "Latest Net Salary", kpi_pending_requests: "Pending Requests",
        kpi_unread_notifs: "Unread Notifications", decisions_title: "Announcements & Decisions",
        perf_title: "Monthly Performance", latest_eval: "Latest Review", strengths: "Strengths / Notes:",
        weaknesses: "Grade / Improvements:", smart_att_title: "Smart Attendance (GPS)",
        my_docs_title: "My Official Documents", my_att_title: "My Monthly Attendance",
        req_att_fix: "Request Attendance Fix", att_present: "Present Days", att_absent: "Absent Days",
        att_late: "Late Arrivals", att_hours: "Worked / Overtime", att_leaves_hols: "Leaves & Holidays",
        col_date: "Date", col_checkin: "Check-In", col_checkout: "Check-Out", col_hours: "Hours",
        col_status: "Status", col_action: "Action", col_type: "Type", col_period: "Period",
        col_month: "Month", col_req_no: "Request #", bal_annual: "Annual Leave Balance",
        bal_casual: "Casual Leave Balance", bal_sick: "Sick Leave Balance", new_leave_title: "New Leave Request",
        leave_type: "Leave Type", from_date: "Start Date", to_date: "End Date",
        reason: "Reason / Notes", attachment_opt: "Attachment (Optional — Max 5MB)",
        submit_leave: "Submit Leave Request", leave_history: "Leave History",
        my_payroll_title: "Monthly Salary Breakdown (Read-Only)", download_payslip: "Download Payslip PDF",
        pay_basic: "Basic Salary", pay_bonus: "Allowances & Bonus (+)", pay_deductions: "Deductions & Loans (-)",
        pay_net: "Net Pay", pay_history_title: "Payroll History",
        new_req_title: "New HR Request", req_type: "Request Type", req_subject: "Subject",
        req_details: "Request Details", submit_req: "Submit Request", my_reqs_list: "My Requests",
        notifs_title: "Notifications Center", mark_all_read: "Mark All Read",
        editable_profile_title: "Self-Editable Information", prof_avatar: "Update Profile Photo (Optional)",
        prof_phone: "Phone Number", prof_address: "Address", prof_em_name: "Emergency Contact Name",
        prof_em_phone: "Emergency Phone", save_profile: "Save Changes",
        hr_profile_title: "HR-Managed Info (Requires Approval)", req_sensitive_change: "Request Info Change",
        prof_name: "Full Name", prof_email: "Email", prof_dept: "Department",
        prof_title: "Job Title", change_password: "Change Password",
        pulse_title: "Vexa Pulse — Employee Surveys", my_recog_title: "My Recognition & Badges",
        leaderboard_title: "Top Recognized Employees"
    }
};

const REQUEST_TYPE_LABELS = {
    leave:                 { ar: "طلب إجازة",             en: "Leave Request" },
    loan:                  { ar: "طلب سلفة مالية",        en: "Loan / Advance" },
    attendance_correction: { ar: "طلب تصحيح حضور",        en: "Attendance Correction" },
    experience_certificate:{ ar: "طلب شهادة خبرة",        en: "Experience Certificate" },
    salary_certificate:    { ar: "طلب مفردات مرتب",       en: "Salary Certificate" },
    profile_update:        { ar: "طلب تعديل بيانات حساسة", en: "Sensitive Profile Update" },
    hr_letter:             { ar: "طلب خطاب / مستند HR",   en: "HR Letter / Document" }
};

let currentLang = localStorage.getItem("vexa_lang") || "ar";

function applyLanguage(lang) {
    currentLang = lang === "en" ? "en" : "ar";
    localStorage.setItem("vexa_lang", currentLang);
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === "en" ? "ltr" : "rtl";
    const dict = I18N[currentLang];
    document.querySelectorAll("[data-i18n]").forEach((el) => {
        const key = el.getAttribute("data-i18n");
        if (dict[key]) el.textContent = dict[key];
    });
    const langLabel = $("langLabel");
    if (langLabel) langLabel.textContent = currentLang === "ar" ? "EN" : "AR";
    populateRequestTypes();
}

// ============================================================================
// 2. Global State
// ============================================================================
let currentUserId = null;
let currentProfile = null;
let essSettings = {
    portal_enabled: true,
    enabled_sections: { dashboard: true, attendance: true, leaves: true, payroll: true, requests: true, notifications: true, profile: true, pulse: true, recognition: true },
    editable_profile_fields: ["phone", "address", "emergency_contact_name", "emergency_contact_phone", "avatar_url"],
    enabled_request_types: Object.keys(REQUEST_TYPE_LABELS),
    pulse_enabled: true,
    recognition_enabled: true,
    show_recognition_leaderboard: true,
    work_start_time: "09:00",
    standard_work_hours: 8
};
let smartConfig = { enabled: false, company_lat: null, company_lng: null, radius_meters: 100, max_accuracy_meters: 150 };
let todayAttendance = null;
let lastGps = null;
let isCheckingGps = false;
let isSubmittingAttendance = false;
let myLeaves = [];
let myRequests = [];
let myNotifications = [];
let payrollHistory = [];
let currentSalaryData = { base: 0, bonus: 0, deduction: 0, loan: 0, net: 0, monthLabel: "" };

const formattedDate = new Date().toLocaleDateString("en-CA");
const currentMonthStr = formattedDate.slice(0, 7);

// ============================================================================
// 3. Navigation, Theme, Language & Logout
// ============================================================================
function switchTab(tabName) {
    document.querySelectorAll(".ess-tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tabName));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === `panel-${tabName}`));
    window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll(".ess-tab-btn").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});
document.querySelectorAll(".kpi-card[data-jump]").forEach(card => {
    card.addEventListener("click", () => switchTab(card.dataset.jump));
});
if ($("essNotifBellBtn")) $("essNotifBellBtn").addEventListener("click", () => switchTab("notifications"));
if ($("essLangToggleBtn")) $("essLangToggleBtn").addEventListener("click", () => applyLanguage(currentLang === "ar" ? "en" : "ar"));
if ($("essThemeBtn")) {
    const syncThemeIcon = () => {
        const dark = document.documentElement.getAttribute("data-theme") === "dark";
        $("essThemeBtn").innerHTML = dark ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
    };
    syncThemeIcon();
    $("essThemeBtn").addEventListener("click", () => {
        const dark = document.documentElement.getAttribute("data-theme") === "dark";
        if (dark) { document.documentElement.removeAttribute("data-theme"); localStorage.setItem("vexa_theme", "light"); }
        else { document.documentElement.setAttribute("data-theme", "dark"); localStorage.setItem("vexa_theme", "dark"); }
        syncThemeIcon();
    });
}
if ($("logoutBtn")) $("logoutBtn").addEventListener("click", (e) => { e.preventDefault(); signOutAndRedirect(); });

// ============================================================================
// 4. Bootstrap Session, Settings & Profile
// ============================================================================
(async () => {
    applyLanguage(currentLang);
    if ($("todayDate")) {
        $("todayDate").textContent = new Date().toLocaleDateString(currentLang === "en" ? "en-US" : "ar-EG", {
            weekday: "long", year: "numeric", month: "long", day: "numeric"
        });
    }

    try {
        const user = await getSessionUser();
        if (!user) { window.location.replace("login.html"); return; }

        currentUserId = user.id;
        currentProfile = await getEmployeeProfile(currentUserId);
        if (!currentProfile) { await signOutAndRedirect(); return; }

        if (["admin", "hr", "manager"].includes(currentProfile.role)) {
            if ($("backToAdminBtn")) $("backToAdminBtn").style.display = "inline-flex";
        }

        await loadEssSettings();
        if (!essSettings.portal_enabled && currentProfile.role !== "admin") {
            $("essTabsWrap").style.display = "none";
            $("essMainContainer").style.display = "none";
            $("portalDisabledView").style.display = "block";
            return;
        }

        applySectionVisibility();
        renderHeaderAndProfile();

        if ($("attMonthPicker")) $("attMonthPicker").value = currentMonthStr;

        await Promise.all([
            initSmartAttendance(),
            loadMyAttendanceMonth(currentMonthStr),
            fetchMyLeaves(),
            fetchMyPayroll(),
            fetchMyRequests(),
            fetchMyNotifications(),
            fetchDecisions(),
            fetchMyEvaluations(),
            fetchMyTrackedDocs(),
            fetchPulseSurveys(),
            fetchRecognitions()
        ]);
    } catch (err) {
        console.error("ESS bootstrap error:", err);
        Toast.fire({ icon: "error", title: "حدث خطأ أثناء تحميل البوابة" });
    }
})();

async function loadEssSettings() {
    const { data, error } = await supabase.from("employee_experience_settings").select("*").eq("id", 1).maybeSingle();
    if (!error && data) {
        essSettings = { ...essSettings, ...data };
    }
}

function applySectionVisibility() {
    const sec = essSettings.enabled_sections || {};
    const toggles = {
        attendance: sec.attendance !== false,
        leaves: sec.leaves !== false,
        payroll: sec.payroll !== false,
        requests: sec.requests !== false,
        notifications: sec.notifications !== false,
        profile: sec.profile !== false,
        pulse: sec.pulse !== false && essSettings.pulse_enabled !== false,
        recognition: sec.recognition !== false && essSettings.recognition_enabled !== false
    };
    Object.entries(toggles).forEach(([tab, visible]) => {
        const btn = document.querySelector(`.ess-tab-btn[data-tab="${tab}"]`);
        if (btn) btn.style.display = visible ? "inline-flex" : "none";
    });
    if (!essSettings.show_recognition_leaderboard && $("leaderboardCard")) {
        $("leaderboardCard").style.display = "none";
    }
    populateRequestTypes();
}

function renderHeaderAndProfile() {
    const name = currentProfile.name || "موظف";
    $("empName").textContent = currentLang === "en" ? `Welcome, ${name}` : `مرحباً، ${name}`;
    $("empDept").textContent = currentProfile.department || "--";
    $("empJobTitle").textContent = currentProfile.job_title || currentProfile.title || "--";
    $("empJoinDate").textContent = currentProfile.join_date || "--";
    $("empWorkStatus").textContent = currentProfile.work_status || currentProfile.status || "نشط";

    const avatarEl = $("empAvatar");
    avatarEl.textContent = name.charAt(0);
    if (currentProfile.avatar_url) {
        const mountAvatar = (url) => {
            const safeImgUrl = validateSafeUrl(url);
            if (!safeImgUrl) return;
            const img = document.createElement("img");
            img.src = safeImgUrl;
            img.alt = name;
            avatarEl.textContent = "";
            avatarEl.appendChild(img);
        };
        if (parseStorageReference(currentProfile.avatar_url)) {
            getSignedStorageUrl(currentProfile.avatar_url, null, 300).then(mountAvatar).catch(() => {});
        } else {
            mountAvatar(currentProfile.avatar_url);
        }
    }

    // Profile tab fields
    $("profPhone").value = currentProfile.phone || "";
    $("profAddress").value = currentProfile.address || "";
    $("profEmergencyName").value = currentProfile.emergency_contact_name || "";
    $("profEmergencyPhone").value = currentProfile.emergency_contact_phone || "";

    const allowed = Array.isArray(essSettings.editable_profile_fields) ? essSettings.editable_profile_fields : [];
    $("profPhone").disabled = !allowed.includes("phone");
    $("profAddress").disabled = !allowed.includes("address");
    $("profEmergencyName").disabled = !allowed.includes("emergency_contact_name");
    $("profEmergencyPhone").disabled = !allowed.includes("emergency_contact_phone");
    $("profAvatarFile").disabled = !allowed.includes("avatar_url");

    $("roName").value = currentProfile.name || "";
    $("roEmail").value = currentProfile.email || "";
    $("roDept").value = currentProfile.department || "";
    $("roTitle").value = currentProfile.job_title || currentProfile.title || "";
    $("roJoinDate").value = currentProfile.join_date || "";
}

// ============================================================================
// 5. Smart Attendance (GPS Geofencing) — Check-In & Check-Out
// ============================================================================
function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * (Math.sin(dLon / 2) ** 2);
    return Math.round(R * 2 * Math.asin(Math.min(1, Math.sqrt(Math.max(0, a)))) * 10) / 10;
}

function formatDistance(m) {
    if (m === null || m === undefined || !Number.isFinite(Number(m))) return "--";
    const v = Math.round(Number(m));
    return v >= 1000 ? `${(v / 1000).toFixed(2)} km` : `${v.toLocaleString()} m`;
}

async function initSmartAttendance() {
    const [cfgRes, attRes] = await Promise.all([
        supabase.from("smart_attendance_settings").select("*").eq("id", 1).maybeSingle(),
        supabase.from("attendance").select("id, time, check_out_time, distance_meters, validation_status").eq("emp_id", currentUserId).eq("date", formattedDate).order("timestamp", { ascending: false }).limit(1)
    ]);
    if (!cfgRes.error && cfgRes.data) smartConfig = cfgRes.data;
    todayAttendance = (!attRes.error && attRes.data?.length) ? attRes.data[0] : null;
    renderSmartAttendanceWidget();
    if (smartConfig.enabled && (!todayAttendance || !todayAttendance.check_out_time)) {
        await requestEmployeeLocation();
    }
}

function getFreshPosition() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) { reject({ code: "NOT_SUPPORTED", message: "المتصفح لا يدعم GPS." }); return; }
        navigator.geolocation.getCurrentPosition(resolve, (err) => {
            if (err.code === err.PERMISSION_DENIED) reject({ code: "PERMISSION_DENIED", message: "تم رفض إذن الموقع الجغرافي. يرجى السماح للمتصفح وتحديث الموقع." });
            else if (err.code === err.TIMEOUT) reject({ code: "TIMEOUT", message: "انتهت مهلة تحديد الموقع. حاول مرة أخرى." });
            else reject({ code: "POSITION_UNAVAILABLE", message: "تعذر تحديد الموقع الجغرافي حالياً." });
        }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
}

async function requestEmployeeLocation() {
    if (isCheckingGps) return null;
    isCheckingGps = true;
    renderSmartAttendanceWidget();
    try {
        if (smartConfig.company_lat === null || smartConfig.company_lng === null) {
            lastGps = { errorCode: "COMPANY_LOCATION_NOT_SET", errorMsg: "لم يحدد مسؤول النظام موقع الشركة بعد." };
            return null;
        }
        const pos = await getFreshPosition();
        const lat = pos.coords.latitude, lng = pos.coords.longitude;
        const accuracy = Math.round(pos.coords.accuracy || 0);
        const distance = haversineMeters(lat, lng, smartConfig.company_lat, smartConfig.company_lng);
        lastGps = {
            lat, lng, accuracy, distance,
            accuracyOk: accuracy > 0 && accuracy <= (smartConfig.max_accuracy_meters || 150),
            inRange: distance <= (smartConfig.radius_meters || 100),
            errorCode: null, errorMsg: null
        };
        return lastGps;
    } catch (err) {
        lastGps = { errorCode: err.code || "GPS_ERROR", errorMsg: err.message || "تعذر تحديد الموقع." };
        return null;
    } finally {
        isCheckingGps = false;
        renderSmartAttendanceWidget();
    }
}

function renderSmartAttendanceWidget() {
    const area = $("attendanceStatusArea");
    if (!area) return;

    const checkedIn = Boolean(todayAttendance?.time);
    const checkedOut = Boolean(todayAttendance?.check_out_time);

    let summary = "";
    if (checkedIn && checkedOut) {
        summary = `<div class="smart-done-box"><div><i class="fa-solid fa-circle-check"></i> الحضور: <strong dir="ltr">${esc(todayAttendance.time)}</strong></div><div style="margin-top:4px;"><i class="fa-solid fa-right-from-bracket"></i> الانصراف: <strong dir="ltr">${esc(todayAttendance.check_out_time)}</strong></div></div>`;
    } else if (checkedIn) {
        summary = `<div class="smart-checkin-box"><i class="fa-solid fa-check-circle"></i> تم تسجيل الحضور الساعة <strong dir="ltr">${esc(todayAttendance.time)}</strong></div>`;
    }

    if (!smartConfig.enabled) {
        const btn = !checkedIn
            ? `<button type="button" class="btn-action btn-attend" id="smartCheckInBtn"><i class="fa-regular fa-clock"></i> تسجيل الحضور الآن</button>`
            : (!checkedOut ? `<button type="button" class="btn-action btn-checkout" id="smartCheckOutBtn"><i class="fa-solid fa-right-from-bracket"></i> تسجيل الانصراف الآن</button>` : "");
        area.innerHTML = `<div class="smart-meta-row"><span>GPS:</span><span class="gps-pill gps-disabled">Disabled</span></div>${summary}${btn}`;
        bindSmartBtns();
        return;
    }

    let gpsBadge = `<span class="gps-pill gps-enabled">Enabled</span>`;
    let rangeBadge = `<span class="gps-pill gps-neutral">جاري الفحص...</span>`;
    let alertHtml = "";
    let canSubmit = false;

    if (checkedIn && checkedOut) rangeBadge = `<span class="gps-pill gps-ok">اكتمل اليوم</span>`;
    else if (isCheckingGps) rangeBadge = `<span class="gps-pill gps-neutral"><i class="fa-solid fa-spinner fa-spin"></i> جاري التحديد...</span>`;
    else if (!lastGps) rangeBadge = `<span class="gps-pill gps-neutral">اضغط تحديث الموقع</span>`;
    else if (lastGps.errorCode) {
        gpsBadge = `<span class="gps-pill gps-err">غير متاح</span>`;
        rangeBadge = `<span class="gps-pill gps-err">تعذر التحقق</span>`;
        alertHtml = `<div class="smart-alert err">${esc(lastGps.errorMsg)}</div>`;
    } else if (!lastGps.accuracyOk) {
        rangeBadge = `<span class="gps-pill gps-warn">دقة GPS ضعيفة</span>`;
        alertHtml = `<div class="smart-alert warn">دقة GPS (±${esc(lastGps.accuracy)}m) أضعف من الحد المسموح (±${esc(smartConfig.max_accuracy_meters)}m).</div>`;
    } else if (!lastGps.inRange) {
        rangeBadge = `<span class="gps-pill gps-err">خارج النطاق</span>`;
        alertHtml = `<div class="smart-alert err">أنت خارج نطاق الشركة. المسافة الحالية: <strong>${esc(formatDistance(lastGps.distance))}</strong> (المسموح: ${esc(smartConfig.radius_meters)}m).</div>`;
    } else {
        rangeBadge = `<span class="gps-pill gps-ok"><i class="fa-solid fa-check"></i> داخل النطاق</span>`;
        canSubmit = true;
    }

    const btn = !checkedIn
        ? `<button type="button" class="btn-action btn-attend" id="smartCheckInBtn" ${(!canSubmit || isSubmittingAttendance) ? "disabled" : ""}><i class="fa-regular fa-clock"></i> تسجيل الحضور الآن</button>`
        : (!checkedOut ? `<button type="button" class="btn-action btn-checkout" id="smartCheckOutBtn" ${(!canSubmit || isSubmittingAttendance) ? "disabled" : ""}><i class="fa-solid fa-right-from-bracket"></i> تسجيل الانصراف الآن</button>` : "");

    const refreshBtn = !(checkedIn && checkedOut) ? `<button type="button" class="btn-refresh-gps" id="refreshGpsBtn" ${isCheckingGps ? "disabled" : ""}><i class="fa-solid fa-rotate ${isCheckingGps ? "fa-spin" : ""}"></i> تحديث الموقع</button>` : "";

    area.innerHTML = `
        <div class="smart-gps-panel">
            <div class="smart-meta-row"><span>الموقع الجغرافي:</span>${gpsBadge}</div>
            <div class="smart-meta-row"><span>حالة النطاق:</span>${rangeBadge}</div>
            <div class="smart-meta-grid">
                <div class="smart-metric"><span>المسافة</span><strong>${esc(lastGps && !lastGps.errorCode ? formatDistance(lastGps.distance) : "--")}</strong></div>
                <div class="smart-metric"><span>المسموح</span><strong>${esc(smartConfig.radius_meters)}m</strong></div>
                <div class="smart-metric"><span>الدقة</span><strong dir="ltr">${esc(lastGps && !lastGps.errorCode ? "±" + lastGps.accuracy + "m" : "--")}</strong></div>
            </div>
            ${refreshBtn}
        </div>
        ${alertHtml}${summary}${btn}`;
    bindSmartBtns();
}

function bindSmartBtns() {
    if ($("refreshGpsBtn")) $("refreshGpsBtn").addEventListener("click", () => requestEmployeeLocation());
    if ($("smartCheckInBtn")) $("smartCheckInBtn").addEventListener("click", () => runSmartRpc("smart_check_in"));
    if ($("smartCheckOutBtn")) $("smartCheckOutBtn").addEventListener("click", () => runSmartRpc("smart_check_out"));
}

async function runSmartRpc(rpcName) {
    if (isSubmittingAttendance) return;
    if (!navigator.onLine) { Toast.fire({ icon: "error", title: "لا يوجد اتصال بالإنترنت" }); return; }
    isSubmittingAttendance = true;
    renderSmartAttendanceWidget();
    try {
        let gps = { lat: null, lng: null, accuracy: null };
        if (smartConfig.enabled) {
            const fresh = await requestEmployeeLocation();
            if (!fresh || fresh.errorCode || !fresh.accuracyOk || !fresh.inRange) {
                Toast.fire({ icon: "error", title: fresh?.errorMsg || "لا يمكن التسجيل خارج النطاق المسموح" });
                return;
            }
            gps = { lat: fresh.lat, lng: fresh.lng, accuracy: fresh.accuracy };
        }
        const timeStr = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
        const { data, error } = await supabase.rpc(rpcName, {
            p_lat: gps.lat, p_lng: gps.lng, p_accuracy: gps.accuracy, p_date: formattedDate, p_time: timeStr
        });
        if (error) throw error;
        if (!data?.ok) {
            Swal.fire({ icon: "error", title: "لم يتم التسجيل", text: data?.message || "تعذر إتمام العملية" });
            return;
        }
        Toast.fire({ icon: "success", title: rpcName === "smart_check_in" ? "تم تسجيل الحضور بنجاح!" : "تم تسجيل الانصراف بنجاح!" });
        await Promise.all([initSmartAttendance(), loadMyAttendanceMonth($("attMonthPicker")?.value || currentMonthStr)]);
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: "error", title: "حدث خطأ أثناء الاتصال بالخادم" });
    } finally {
        isSubmittingAttendance = false;
        renderSmartAttendanceWidget();
    }
}

// ============================================================================
// 6. My Attendance (Monthly Breakdown, Late, Worked Hours, Overtime, Fix Req)
// ============================================================================
function parseTimeToMinutes(tStr) {
    if (!tStr) return null;
    const m = String(tStr).match(/(\d{1,2}):(\d{2})/);
    if (!m) return null;
    let h = parseInt(m[1], 10), min = parseInt(m[2], 10);
    if (String(tStr).includes("م") || /pm/i.test(tStr)) { if (h < 12) h += 12; }
    if (String(tStr).includes("ص") || /am/i.test(tStr)) { if (h === 12) h = 0; }
    return h * 60 + min;
}

async function loadMyAttendanceMonth(monthStr) {
    const tbody = $("myAttendanceTableBody");
    if (!tbody || !monthStr) return;
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px;">جاري التحميل...</td></tr>`;

    try {
        const [year, month] = monthStr.split("-").map(Number);
        const now = new Date();
        const isCur = now.getFullYear() === year && (now.getMonth() + 1) === month;
        const maxDay = isCur ? now.getDate() : new Date(year, month, 0).getDate();

        const [attRes, holRes, leaveRes, policyResult] = await Promise.all([
            supabase.from("attendance").select("date, time, check_out_time, validation_status").eq("emp_id", currentUserId).gte("date", `${monthStr}-01`).lte("date", `${monthStr}-31`),
            supabase.from("holidays").select("date, name"),
            supabase.from("leaves").select("start_date, end_date, status").eq("emp_id", currentUserId).eq("status", "مقبول نهائياً"),
            loadCompanyPolicy()
        ]);

        const attByDate = new Map((attRes.data || []).map(a => [a.date, a]));
        const holByDate = new Map((holRes.data || []).map(h => [h.date, h.name]));
        const approvedLeaves = leaveRes.data || [];

        const startMinThreshold = parseTimeToMinutes(essSettings.work_start_time || "09:00") ?? 540;
        const stdHours = Number(essSettings.standard_work_hours) || Number(policyResult.policy?.standard_work_hours) || 8;

        let present = 0, absent = 0, late = 0, totalMins = 0, overtimeMins = 0, offDays = 0;
        const rows = [];

        for (let d = maxDay; d >= 1; d--) {
            const ds = `${monthStr}-${String(d).padStart(2, "0")}`;
            const rec = attByDate.get(ds);
            const isWeekend = !isCompanyWorkingDay(ds, policyResult.policy || DEFAULT_COMPANY_POLICY);
            const hol = holByDate.get(ds) || (policyResult.allHolidays || policyResult.holidays || []).find(h => h.holiday_date === ds)?.name;
            const onLeave = approvedLeaves.some(l => l.start_date <= ds && ds <= l.end_date);

            let statusHtml = "", hoursText = "--";
            if (rec) {
                present++;
                const inM = parseTimeToMinutes(rec.time);
                const outM = parseTimeToMinutes(rec.check_out_time);
                const isLate = inM !== null && inM > startMinThreshold + 15;
                if (isLate) late++;
                if (inM !== null && outM !== null && outM > inM) {
                    const diff = outM - inM;
                    totalMins += diff;
                    if (diff > stdHours * 60) overtimeMins += (diff - stdHours * 60);
                    hoursText = `${(diff / 60).toFixed(1)}h`;
                }
                statusHtml = isLate
                    ? `<span class="badge badge-pending">حضور (متأخر)</span>`
                    : `<span class="badge badge-approved">حضور</span>`;
            } else if (onLeave) {
                offDays++;
                statusHtml = `<span class="badge badge-info">إجازة معتمدة</span>`;
            } else if (hol) {
                offDays++;
                statusHtml = `<span class="badge badge-info">${esc(hol)}</span>`;
            } else if (isWeekend) {
                offDays++;
                statusHtml = `<span class="badge" style="background:#E2E8F0; color:#475569;">عطلة أسبوعية</span>`;
            } else {
                absent++;
                statusHtml = `<span class="badge badge-rejected">غياب</span>`;
            }

            rows.push(`<tr>
                <td dir="ltr" style="font-weight:700;">${esc(ds)}</td>
                <td dir="ltr">${esc(rec?.time || "--")}</td>
                <td dir="ltr">${esc(rec?.check_out_time || "--")}</td>
                <td dir="ltr">${esc(hoursText)}</td>
                <td>${statusHtml}</td>
                <td><button type="button" class="btn-outline" style="padding:4px 9px; font-size:12px;" data-fix-date="${esc(ds)}"><i class="fa-solid fa-wrench"></i> تصحيح</button></td>
            </tr>`);
        }

        $("attStatPresent").textContent = present;
        $("attStatAbsent").textContent = absent;
        $("attStatLate").textContent = late;
        $("attStatHours").textContent = `${(totalMins / 60).toFixed(1)}h / ${(overtimeMins / 60).toFixed(1)}h`;
        $("attStatOff").textContent = offDays;
        tbody.innerHTML = rows.join("");
    } catch (err) {
        console.error(err);
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--danger);">تعذر تحميل سجل الحضور</td></tr>`;
    }
}

if ($("attMonthPicker")) $("attMonthPicker").addEventListener("change", (e) => loadMyAttendanceMonth(e.target.value));
if ($("openAttCorrectionBtn")) $("openAttCorrectionBtn").addEventListener("click", () => openCorrectionRequest(formattedDate));
if ($("myAttendanceTableBody")) {
    $("myAttendanceTableBody").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-fix-date]");
        if (btn) openCorrectionRequest(btn.dataset.fixDate);
    });
}

function openCorrectionRequest(dateStr) {
    switchTab("requests");
    if ($("reqTypeSelect")) {
        $("reqTypeSelect").value = "attendance_correction";
        $("reqTypeSelect").dispatchEvent(new Event("change"));
    }
    if ($("reqTitleInput")) $("reqTitleInput").value = `طلب تصحيح حضور ليوم ${dateStr}`;
    if ($("reqFixDate")) $("reqFixDate").value = dateStr;
}

// ============================================================================
// 7. My Leaves (Balances + Attachments + History)
// ============================================================================
async function fetchMyLeaves() {
    const { data, error } = await supabase.from("leaves").select("*").eq("emp_id", currentUserId).order("timestamp", { ascending: false });
    if (error) { console.error(error); return; }
    myLeaves = data || [];

    const curYear = String(new Date().getFullYear());
    let usedAnnual = 0, usedCasual = 0, usedSick = 0;
    myLeaves.forEach(l => {
        if (l.status !== "مقبول نهائياً" || !String(l.start_date || "").startsWith(curYear)) return;
        const dur = Number(l.duration) || 0;
        if (l.type === "إجازة اعتيادية (سنوية)") usedAnnual += dur;
        else if (l.type === "إجازة عارضة") usedCasual += dur;
        else if (l.type === "إجازة مرضية") usedSick += dur;
    });

    const remAnnual = Math.max(0, (Number(currentProfile?.annual_leave_balance) || 21) - usedAnnual);
    const remCasual = Math.max(0, (Number(currentProfile?.casual_leave_balance) || 6) - usedCasual);
    const remSick = Math.max(0, (Number(currentProfile?.sick_leave_balance) || 10) - usedSick);

    $("balAnnual").textContent = remAnnual;
    $("balCasual").textContent = remCasual;
    $("balSick").textContent = remSick;
    $("kpiLeaveBalance").textContent = `${remAnnual + remCasual} يوم`;

    renderLeavesTable();
}

function renderLeavesTable() {
    const tb = $("myLeavesTableBody");
    if (!tb) return;
    const filter = $("leaveStatusFilter")?.value || "all";
    const list = myLeaves.filter(l => {
        if (filter === "pending") return l.status.includes("بانتظار");
        if (filter === "approved") return l.status === "مقبول نهائياً";
        if (filter === "rejected") return l.status === "مرفوض";
        return true;
    });
    if (!list.length) {
        tb.innerHTML = `<tr><td colspan="3" style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد طلبات إجازة.</td></tr>`;
        return;
    }
    tb.innerHTML = list.map(l => {
        const cls = l.status === "مقبول نهائياً" ? "badge-approved" : (l.status === "مرفوض" ? "badge-rejected" : "badge-pending");
        const validAtt = l.attachment_url && (parseStorageReference(l.attachment_url) || validateSafeUrl(l.attachment_url));
        const att = validAtt ? ` <a href="#" data-vexa-storage-ref="${esc(l.attachment_url)}" rel="noopener noreferrer" title="المرفق"><i class="fa-solid fa-paperclip"></i></a>` : "";
        return `<tr>
            <td><strong>${esc(l.type)}</strong>${att}<div style="font-size:12px; color:var(--text-muted);">${esc(l.reason)}</div></td>
            <td dir="ltr" style="font-size:12px; font-weight:700;">${esc(l.start_date)} → ${esc(l.end_date)} (${esc(l.duration)}d)</td>
            <td><span class="badge ${cls}">${esc(l.status)}</span></td>
        </tr>`;
    }).join("");
}

if ($("leaveStatusFilter")) $("leaveStatusFilter").addEventListener("change", renderLeavesTable);

if ($("leaveRequestForm")) {
    $("leaveRequestForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const type = $("leaveType").value;
        const startDate = $("leaveStart").value;
        const endDate = $("leaveEnd").value;
        const reason = $("leaveReason").value.trim();
        const file = $("leaveAttachment")?.files?.[0];

        const s = new Date(startDate), en = new Date(endDate);
        if (!startDate || !endDate || en < s) { Toast.fire({ icon: "error", title: "تواريخ الإجازة غير صحيحة" }); return; }
        const duration = Math.round((en - s) / 86400000) + 1;
        if (type === "إجازة عارضة" && duration > 2) { Toast.fire({ icon: "error", title: "الحد الأقصى للعارضة المتصلة يومان" }); return; }

        const btn = e.target.querySelector("button[type='submit']");
        btn.disabled = true;
        try {
            let attachmentUrl = "";
            if (file) {
                if (file.size > 5 * 1024 * 1024) { Toast.fire({ icon: "error", title: "الحد الأقصى للملف 5 ميجابايت" }); return; }
                const safe = file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_");
                attachmentUrl = await uploadFileAndGetUrl("employee_attachments", `${currentUserId}/leaves/${Date.now()}_${safe}`, file);
            }
            const { error } = await supabase.from("leaves").insert({
                emp_id: currentUserId, emp_name: currentProfile.name, type,
                start_date: startDate, end_date: endDate, duration, reason,
                attachment_url: attachmentUrl, status: "بانتظار موافقة المدير",
                requested_by: currentUserId, timestamp: Date.now()
            });
            if (error) throw error;
            e.target.reset();
            await fetchMyLeaves();
            Toast.fire({ icon: "success", title: "تم إرسال طلب الإجازة بنجاح!" });
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: "error", title: "تعذر إرسال طلب الإجازة" });
        } finally {
            btn.disabled = false;
        }
    });
}

// ============================================================================
// 8. My Payroll (Strictly Read-Only via get_my_payroll_history RPC + PDF)
// ============================================================================
async function fetchMyPayroll() {
    const base = Number(currentProfile.base_salary || currentProfile.salary) || 0;
    const defBonus = Number(currentProfile.bonus) || 0;
    const defDed = Number(currentProfile.deduction) || 0;
    const defLoan = Number(currentProfile.loan) || 0;

    const { data, error } = await supabase.rpc("get_my_payroll_history");
    payrollHistory = (!error && Array.isArray(data)) ? data : [];

    const latest = payrollHistory[0];
    const b = latest ? Number(latest.basic_salary) : base;
    const bonus = latest ? Number(latest.bonus) : defBonus;
    const ded = latest ? Number(latest.penalty) : defDed;
    const loan = latest ? Number(latest.loan) : defLoan;
    const net = Math.max(0, b + bonus - ded - loan);

    currentSalaryData = {
        base: b, bonus, deduction: ded, loan, net,
        monthLabel: latest ? latest.month : new Date().toLocaleDateString("ar-EG", { year: "numeric", month: "long" })
    };

    $("baseSalary").textContent = b.toLocaleString();
    $("bonusSalary").textContent = bonus.toLocaleString();
    $("deductionSalary").textContent = (ded + loan).toLocaleString();
    $("netSalary").textContent = `${net.toLocaleString()} ج.م`;
    $("kpiNetSalary").textContent = `${net.toLocaleString()} ج.م`;

    const tb = $("payrollHistoryBody");
    if (!tb) return;
    if (!payrollHistory.length) {
        tb.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد مسيرات رواتب سابقة مسجلة بعد.</td></tr>`;
        return;
    }
    tb.innerHTML = payrollHistory.map((p, idx) => {
        const pNet = Math.max(0, Number(p.basic_salary) + Number(p.bonus) - Number(p.penalty) - Number(p.loan));
        return `<tr>
            <td dir="ltr" style="font-weight:800;">${esc(p.month)}</td>
            <td dir="ltr">${Number(p.basic_salary).toLocaleString()}</td>
            <td dir="ltr" style="color:var(--success);">+${Number(p.bonus).toLocaleString()}</td>
            <td dir="ltr" style="color:var(--danger);">-${(Number(p.penalty) + Number(p.loan)).toLocaleString()}</td>
            <td dir="ltr" style="font-weight:900; color:var(--primary);">${pNet.toLocaleString()} ج.م</td>
            <td><button type="button" class="btn-outline" style="padding:4px 10px; font-size:12px;" data-pdf-idx="${idx}"><i class="fa-solid fa-file-pdf"></i> PDF</button></td>
        </tr>`;
    }).join("");
}

function generatePayslipPdf(info) {
    $("pdfEmpName").textContent = currentProfile.name || "";
    $("pdfEmpDept").textContent = currentProfile.department || "";
    $("pdfMonthYear").textContent = `عن شهر ${info.monthLabel}`;
    $("pdfPrintDate").textContent = new Date().toLocaleDateString("ar-EG");
    $("pdfBase").textContent = info.base.toLocaleString();
    $("pdfBonus").textContent = info.bonus.toLocaleString();
    $("pdfDeduction").textContent = (info.deduction + info.loan).toLocaleString();
    $("pdfNet").textContent = info.net.toLocaleString();

    html2pdf().set({
        margin: 0,
        filename: `Payslip_${(currentProfile.name || "Employee").replace(/\s+/g, "_")}_${info.monthLabel}.pdf`,
        image: { type: "jpeg", quality: 0.98 },
        html2canvas: { scale: 2 },
        jsPDF: { unit: "in", format: "a4", orientation: "portrait" }
    }).from($("payslipTemplate")).save().then(() => Toast.fire({ icon: "success", title: "تم تحميل مفردات المرتب!" }));
}

if ($("downloadPdfBtn")) $("downloadPdfBtn").addEventListener("click", () => generatePayslipPdf(currentSalaryData));
if ($("payrollHistoryBody")) {
    $("payrollHistoryBody").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-pdf-idx]");
        if (!btn) return;
        const p = payrollHistory[Number(btn.dataset.pdfIdx)];
        if (!p) return;
        const net = Math.max(0, Number(p.basic_salary) + Number(p.bonus) - Number(p.penalty) - Number(p.loan));
        generatePayslipPdf({ base: Number(p.basic_salary), bonus: Number(p.bonus), deduction: Number(p.penalty), loan: Number(p.loan), net, monthLabel: p.month });
    });
}

// ============================================================================
// 9. Unified My Requests Center (With Timeline & Attachments)
// ============================================================================
function populateRequestTypes() {
    const sel = $("reqTypeSelect");
    if (!sel) return;
    const enabled = Array.isArray(essSettings.enabled_request_types) ? essSettings.enabled_request_types : Object.keys(REQUEST_TYPE_LABELS);
    sel.innerHTML = enabled.map(k => {
        const meta = REQUEST_TYPE_LABELS[k] || { ar: k, en: k };
        return `<option value="${esc(k)}">${esc(meta[currentLang] || meta.ar)}</option>`;
    }).join("");
    renderExtraRequestFields();
}

function renderExtraRequestFields() {
    const box = $("reqExtraFields");
    if (!box) return;
    const type = $("reqTypeSelect")?.value;
    if (type === "attendance_correction") {
        box.innerHTML = `<div class="form-row"><div class="form-group"><label>التاريخ المطلوب تصحيحه</label><input type="date" id="reqFixDate" value="${formattedDate}" required></div><div class="form-group"><label>الوقت الصحيح</label><input type="time" id="reqFixTime" value="09:00" required></div></div>`;
    } else if (type === "loan") {
        box.innerHTML = `<div class="form-group"><label>مبلغ السلفة المطلوب (ج.م)</label><input type="number" id="reqLoanAmount" min="100" step="50" required placeholder="مثال: 2000"></div>`;
    } else {
        box.innerHTML = "";
    }
}

if ($("reqTypeSelect")) $("reqTypeSelect").addEventListener("change", renderExtraRequestFields);

async function fetchMyRequests() {
    const { data, error } = await supabase.from("employee_requests").select("*").eq("emp_id", currentUserId).order("created_at", { ascending: false });
    if (error) { console.error(error); return; }
    myRequests = data || [];
    $("kpiPendingRequests").textContent = myRequests.filter(r => r.status === "Pending").length;
    renderRequestsTable();
}

function renderRequestsTable() {
    const tb = $("myRequestsTableBody");
    if (!tb) return;
    const filter = $("reqStatusFilter")?.value || "all";
    const list = myRequests.filter(r => filter === "all" || r.status === filter);
    if (!list.length) {
        tb.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:24px; color:var(--text-muted);">لا توجد طلبات مسجلة.</td></tr>`;
        return;
    }
    tb.innerHTML = list.map(r => {
        const meta = REQUEST_TYPE_LABELS[r.request_type] || { ar: r.request_type, en: r.request_type };
        const cls = r.status === "Approved" ? "badge-approved" : (r.status === "Rejected" ? "badge-rejected" : "badge-pending");
        const stLabel = r.status === "Approved" ? "مقبول" : (r.status === "Rejected" ? "مرفوض" : "قيد المراجعة");
        return `<tr>
            <td dir="ltr" style="font-weight:800; color:var(--primary);">${esc(r.request_number)}</td>
            <td><strong>${esc(meta[currentLang] || meta.ar)}</strong><div style="font-size:12px; color:var(--text-muted);">${esc(r.title)}</div></td>
            <td><span class="badge ${cls}">${stLabel}</span></td>
            <td><button type="button" class="btn-outline" style="padding:4px 9px; font-size:12px;" data-req-id="${esc(r.id)}"><i class="fa-solid fa-timeline"></i> التفاصيل</button></td>
        </tr>`;
    }).join("");
}

if ($("reqStatusFilter")) $("reqStatusFilter").addEventListener("change", renderRequestsTable);
if ($("myRequestsTableBody")) {
    $("myRequestsTableBody").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-req-id]");
        if (!btn) return;
        const r = myRequests.find(x => x.id === btn.dataset.reqId);
        if (!r) return;
        const timelineHtml = (Array.isArray(r.timeline) ? r.timeline : []).map(t =>
            `<div style="padding:8px; border-right:3px solid var(--primary); background:#F8FAFC; margin-bottom:8px; border-radius:6px; font-size:13px;">
                <strong>${esc(t.action)}</strong> — ${esc(t.actor)}
                <div style="font-size:11px; color:gray;" dir="ltr">${new Date(Number(t.at)).toLocaleString("ar-EG")}</div>
                ${t.note ? `<div style="margin-top:4px;">${esc(t.note)}</div>` : ""}
            </div>`
        ).join("");
        const validReqAtt = r.attachment_url && (parseStorageReference(r.attachment_url) || validateSafeUrl(r.attachment_url));
        const attHtml = validReqAtt ? `<div style="margin:8px 0;"><a href="#" data-vexa-storage-ref="${esc(r.attachment_url)}" rel="noopener noreferrer" style="color:var(--primary); font-weight:700;"><i class="fa-solid fa-paperclip"></i> عرض المرفق</a></div>` : "";
        Swal.fire({
            title: `${r.request_number} — ${r.title}`,
            html: `<div style="text-align:right; font-size:14px;">
                <p style="margin-bottom:10px;">${esc(r.details)}</p>${attHtml}
                <div style="margin-bottom:10px;"><strong>الحالة:</strong> ${esc(r.status)} ${r.approver_name ? `(${esc(r.approver_name)})` : ""}</div>
                <h4 style="margin:12px 0 8px;">السجل الزمني للطلب:</h4>${timelineHtml || "<p>تم إنشاء الطلب.</p>"}
            </div>`,
            confirmButtonText: "إغلاق"
        });
    });
}

if ($("unifiedRequestForm")) {
    $("unifiedRequestForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const type = $("reqTypeSelect").value;
        const title = $("reqTitleInput").value.trim();
        const details = $("reqDetailsInput").value.trim();
        const file = $("reqAttachmentInput")?.files?.[0];
        const payload = {};
        if ($("reqFixDate")) payload.target_date = $("reqFixDate").value;
        if ($("reqFixTime")) payload.corrected_time = $("reqFixTime").value;
        if ($("reqLoanAmount")) payload.amount = Number($("reqLoanAmount").value) || 0;

        const btn = e.target.querySelector("button[type='submit']");
        btn.disabled = true;
        try {
            let attachmentUrl = "";
            if (file) {
                if (file.size > 5 * 1024 * 1024) { Toast.fire({ icon: "error", title: "الحد الأقصى للملف 5 ميجابايت" }); return; }
                const safe = file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_");
                attachmentUrl = await uploadFileAndGetUrl("employee_attachments", `${currentUserId}/requests/${Date.now()}_${safe}`, file);
            }
            const now = Date.now();
            const { error } = await supabase.from("employee_requests").insert({
                emp_id: currentUserId, emp_name: currentProfile.name, emp_dept: currentProfile.department || "",
                request_type: type, title, details, payload, attachment_url: attachmentUrl,
                status: "Pending",
                timeline: [{ at: now, actor: currentProfile.name, action: "Submitted", note: title }],
                created_at: now, updated_at: now
            });
            if (error) throw error;
            e.target.reset();
            renderExtraRequestFields();
            await fetchMyRequests();
            Toast.fire({ icon: "success", title: "تم إرسال الطلب بنجاح!" });
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: "error", title: "تعذر إرسال الطلب" });
        } finally {
            btn.disabled = false;
        }
    });
}

// ============================================================================
// 10. Notifications Center
// ============================================================================
async function fetchMyNotifications() {
    const { data, error } = await supabase.from("notifications").select("*").eq("user_id", currentUserId).order("created_at", { ascending: false }).limit(50);
    if (error) { console.error(error); return; }
    myNotifications = data || [];
    const unread = myNotifications.filter(n => !n.is_read).length;

    $("kpiUnreadNotifs").textContent = unread;
    const navB = $("navNotifBadge"), tabP = $("tabNotifPill");
    if (navB) { navB.textContent = unread; navB.style.display = unread > 0 ? "flex" : "none"; }
    if (tabP) { tabP.textContent = unread; tabP.style.display = unread > 0 ? "inline-block" : "none"; }

    const area = $("notificationsListArea");
    if (!area) return;
    if (!myNotifications.length) {
        area.innerHTML = `<div style="text-align:center; padding:36px; color:var(--text-muted);"><i class="fa-regular fa-bell-slash" style="font-size:36px; margin-bottom:8px;"></i><p>لا توجد إشعارات حالياً.</p></div>`;
        return;
    }
    area.innerHTML = myNotifications.map(n => `
        <div class="notif-item ${n.is_read ? "" : "unread"}" data-notif-id="${esc(n.id)}" data-target="${esc(n.target_section || "dashboard")}">
            <div>
                <div style="font-weight:800; font-size:14px; margin-bottom:4px;">${n.is_read ? "" : '<span style="color:var(--primary);">● </span>'}${esc(n.title)}</div>
                <div style="font-size:13px; color:var(--text-muted);">${esc(n.body)}</div>
            </div>
            <span dir="ltr" style="font-size:11px; color:var(--text-muted); white-space:nowrap;">${new Date(Number(n.created_at)).toLocaleString("ar-EG")}</span>
        </div>`).join("");
}

if ($("notificationsListArea")) {
    $("notificationsListArea").addEventListener("click", async (e) => {
        const item = e.target.closest(".notif-item");
        if (!item) return;
        const id = item.dataset.notifId;
        const target = item.dataset.target;
        await supabase.from("notifications").update({ is_read: true }).eq("id", id);
        await fetchMyNotifications();
        if (target && $(`panel-${target}`)) switchTab(target);
    });
}

if ($("markAllReadBtn")) {
    $("markAllReadBtn").addEventListener("click", async () => {
        await supabase.from("notifications").update({ is_read: true }).eq("user_id", currentUserId).eq("is_read", false);
        await fetchMyNotifications();
        Toast.fire({ icon: "success", title: "تم تحديد جميع الإشعارات كمقروءة" });
    });
}

// ============================================================================
// 11. My Profile (Self-Update RPC + Sensitive Data Change Request)
// ============================================================================
if ($("essProfileForm")) {
    $("essProfileForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector("button[type='submit']");
        btn.disabled = true;
        try {
            let avatarUrl = null;
            const file = $("profAvatarFile")?.files?.[0];
            if (file) {
                if (file.size > 3 * 1024 * 1024) { Toast.fire({ icon: "error", title: "الحد الأقصى للصورة 3 ميجابايت" }); return; }
                const safe = file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_");
                avatarUrl = await uploadFileAndGetUrl("employee_attachments", `${currentUserId}/avatar_${Date.now()}_${safe}`, file);
            }
            const { data, error } = await supabase.rpc("update_my_profile", {
                p_phone: $("profPhone").value.trim(),
                p_address: $("profAddress").value.trim(),
                p_emergency_contact_name: $("profEmergencyName").value.trim(),
                p_emergency_contact_phone: $("profEmergencyPhone").value.trim(),
                p_avatar_url: avatarUrl
            });
            if (error || !data?.ok) throw error || new Error(data?.message);
            currentProfile = await getEmployeeProfile(currentUserId);
            renderHeaderAndProfile();
            $("profAvatarFile").value = "";
            Toast.fire({ icon: "success", title: "تم تحديث بياناتك الشخصية بنجاح!" });
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: "error", title: "تعذر تحديث البيانات" });
        } finally {
            btn.disabled = false;
        }
    });
}

if ($("reqSensitiveUpdateBtn")) {
    $("reqSensitiveUpdateBtn").addEventListener("click", () => {
        switchTab("requests");
        if ($("reqTypeSelect")) {
            $("reqTypeSelect").value = "profile_update";
            $("reqTypeSelect").dispatchEvent(new Event("change"));
        }
        if ($("reqTitleInput")) $("reqTitleInput").value = "طلب تعديل بيانات وظيفية/شخصية حساسة";
        if ($("reqDetailsInput")) $("reqDetailsInput").focus();
    });
}

// ============================================================================
// 12. Vexa Pulse Surveys (With True Anonymous Submission via RPC)
// ============================================================================
async function fetchPulseSurveys() {
    const area = $("pulseSurveysArea");
    if (!area || !essSettings.pulse_enabled) return;

    const [survRes, ansRes] = await Promise.all([
        supabase.from("pulse_surveys").select("*").eq("is_active", true).order("created_at", { ascending: false }),
        supabase.rpc("get_my_answered_surveys")
    ]);

    const answeredSet = new Set(Array.isArray(ansRes.data) ? ansRes.data : []);
    const active = (survRes.data || []).filter(s => s.start_date <= formattedDate && formattedDate <= s.end_date);

    if (!active.length) {
        area.innerHTML = `<p style="text-align:center; padding:30px; color:var(--text-muted);">لا توجد استطلاعات نشطة حالياً.</p>`;
        return;
    }

    area.innerHTML = active.map(s => {
        const done = answeredSet.has(s.id) && !s.allow_multiple;
        const anonBadge = s.is_anonymous ? `<span class="badge badge-info"><i class="fa-solid fa-user-secret"></i> مجهول الهوية</span>` : "";
        const qHtml = done
            ? `<div class="smart-checkin-box"><i class="fa-solid fa-circle-check"></i> شكراً لمشاركتك! تم استلام ردك بنجاح.</div>`
            : `<form class="pulse-form" data-survey-id="${esc(s.id)}">
                ${(Array.isArray(s.questions) ? s.questions : []).map((q, qi) => {
                    if (q.type === "rating") {
                        return `<div class="form-group"><label>${qi + 1}. ${esc(q.text)}</label>
                            <div class="rating-stars" data-q="${esc(q.id)}">${[5, 4, 3, 2, 1].map(v => `<button type="button" class="star-btn" data-val="${v}">${v}</button>`).join("")}</div>
                            <input type="hidden" name="q_${esc(q.id)}" required></div>`;
                    }
                    if (q.type === "choice") {
                        return `<div class="form-group"><label>${qi + 1}. ${esc(q.text)}</label>
                            <select name="q_${esc(q.id)}" required><option value="">-- اختر --</option>${(q.options || []).map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}</select></div>`;
                    }
                    return `<div class="form-group"><label>${qi + 1}. ${esc(q.text)}</label><textarea name="q_${esc(q.id)}" rows="2" required></textarea></div>`;
                }).join("")}
                <button type="submit" class="btn-action btn-primary"><i class="fa-solid fa-paper-plane"></i> إرسال الإجابات</button>
              </form>`;

        return `<div style="border:1px solid var(--border-color); border-radius:14px; padding:18px; margin-bottom:16px;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                <h3 style="font-size:16px; font-weight:800;">${esc(s.title)}</h3>${anonBadge}
            </div>
            <p style="font-size:13px; color:var(--text-muted); margin-bottom:14px;">${esc(s.description || "")} (حتى ${esc(s.end_date)})</p>
            ${qHtml}
        </div>`;
    }).join("");

    area.querySelectorAll(".star-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            const wrap = btn.closest(".rating-stars");
            const val = btn.dataset.val;
            wrap.querySelectorAll(".star-btn").forEach(b => b.classList.toggle("selected", Number(b.dataset.val) <= Number(val)));
            wrap.parentElement.querySelector("input[type='hidden']").value = val;
        });
    });

    area.querySelectorAll(".pulse-form").forEach(form => {
        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            const surveyId = form.dataset.surveyId;
            const answers = {};
            new FormData(form).forEach((v, k) => { answers[k.replace(/^q_/, "")] = v; });
            if (Object.values(answers).some(v => !String(v).trim())) {
                Toast.fire({ icon: "warning", title: "يرجى الإجابة على جميع الأسئلة" });
                return;
            }
            const { data, error } = await supabase.rpc("submit_pulse_response", { p_survey_id: surveyId, p_answers: answers });
            if (error || !data?.ok) {
                Toast.fire({ icon: "error", title: data?.message || "تعذر إرسال الإجابة" });
                return;
            }
            Toast.fire({ icon: "success", title: "تم إرسال مشاركتك بنجاح!" });
            fetchPulseSurveys();
        });
    });
}

// ============================================================================
// 13. Employee Recognition & Leaderboard
// ============================================================================
async function fetchRecognitions() {
    const myArea = $("myRecognitionsArea");
    const lbArea = $("recognitionLeaderboardArea");
    if (!myArea || !essSettings.recognition_enabled) return;

    const [recRes, lbRes] = await Promise.all([
        supabase.from("recognitions").select("*").eq("to_emp_id", currentUserId).order("created_at", { ascending: false }),
        essSettings.show_recognition_leaderboard ? supabase.rpc("get_recognition_leaderboard") : Promise.resolve({ data: [] })
    ]);

    const recs = recRes.data || [];
    myArea.innerHTML = recs.length ? recs.map(r => `
        <div class="recog-card">
            <div class="recog-badge-icon"><i class="fa-solid fa-award"></i></div>
            <div style="flex:1;">
                <div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:4px;">
                    <strong>${esc(r.badge_label)}</strong>
                    <span dir="ltr" style="font-size:11px; color:var(--text-muted);">${new Date(Number(r.created_at)).toLocaleDateString("ar-EG")}</span>
                </div>
                <p style="font-size:13px; margin-bottom:4px;">${esc(r.message)}</p>
                <span style="font-size:12px; color:var(--text-muted);">من: ${esc(r.from_emp_name)}</span>
            </div>
        </div>`).join("")
        : `<p style="text-align:center; padding:26px; color:var(--text-muted);">لا توجد شارات تقدير مسجلة لك بعد.</p>`;

    if (lbArea && essSettings.show_recognition_leaderboard) {
        const lb = Array.isArray(lbRes.data) ? lbRes.data : [];
        lbArea.innerHTML = lb.length ? lb.map((row, idx) => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 12px; border-bottom:1px solid var(--border-color);">
                <div><strong>#${idx + 1}</strong> ${esc(row.emp_name)}</div>
                <span class="badge badge-approved"><i class="fa-solid fa-star"></i> ${esc(row.total_badges)}</span>
            </div>`).join("")
            : `<p style="text-align:center; padding:20px; color:var(--text-muted);">لا توجد بيانات بعد.</p>`;
    }
}

// ============================================================================
// 14. Dashboard Helpers: Decisions, Evaluations, Personal Expiring Docs
// ============================================================================
async function fetchDecisions() {
    const list = $("decisionsList");
    if (!list) return;
    const { data, error } = await supabase.from("decisions").select("*").order("timestamp", { ascending: false }).limit(8);
    if (error || !data?.length) {
        list.innerHTML = `<p style="text-align:center; padding:20px; color:var(--text-muted);">لا توجد قرارات إدارية جديدة.</p>`;
        return;
    }
    list.innerHTML = data.map(d => `
        <div style="padding:12px; border:1px solid var(--border-color); border-radius:10px; margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                <strong style="color:var(--primary); font-size:14px;">${esc(d.title)}</strong>
                <span dir="ltr" style="font-size:11px; color:var(--text-muted);">${new Date(Number(d.timestamp)).toLocaleDateString("ar-EG")}</span>
            </div>
            <p style="font-size:13px; color:var(--text-main); line-height:1.6;">${esc(d.content)}</p>
        </div>`).join("");
}

async function fetchMyEvaluations() {
    const { data: evals, error } = await supabase.from("evaluations").select("*").eq("emp_id", currentUserId).order("month", { ascending: true });
    if (error || !evals?.length) {
        $("performanceArea").innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:20px; color:var(--text-muted);">لم يتم إصدار تقييمات أداء لك حتى الآن.</div>`;
        return;
    }
    const latest = evals[evals.length - 1];
    $("latestEvalMonth").textContent = latest.month;
    $("latestEvalScore").textContent = `${Number(latest.percent ?? latest.score) || 0}%`;
    $("evalStrengths").textContent = latest.strengths || latest.notes || "لا توجد ملاحظات";
    $("evalWeaknesses").textContent = latest.weaknesses || latest.grade || "-";

    const ctx = $("performanceChart")?.getContext("2d");
    if (!ctx) return;
    if (window.myPerfChart) window.myPerfChart.destroy();
    window.myPerfChart = new Chart(ctx, {
        type: "line",
        data: {
            labels: evals.map(e => e.month),
            datasets: [{ label: "%", data: evals.map(e => Number(e.percent ?? e.score) || 0), borderColor: "#4F46E5", backgroundColor: "rgba(79,70,229,0.12)", borderWidth: 3, fill: true, tension: 0.35 }]
        },
        options: { responsive: true, maintainAspectRatio: false, scales: { y: { min: 0, max: 100 } }, plugins: { legend: { display: false } } }
    });
}

async function fetchMyTrackedDocs() {
    const { data, error } = await supabase.from("tracked_docs").select("*").eq("emp_id", currentUserId).order("expiry_date", { ascending: true });
    if (error || !data?.length) return;
    const card = $("myDocsAlertCard"), list = $("myDocsAlertList");
    if (!card || !list) return;
    card.style.display = "block";
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const soon = new Date(today); soon.setDate(today.getDate() + 30);
    list.innerHTML = data.map(d => {
        const exp = new Date(`${d.expiry_date}T00:00:00`);
        const cls = exp < today ? "badge-rejected" : (exp <= soon ? "badge-pending" : "badge-approved");
        const txt = exp < today ? "منتهية" : (exp <= soon ? "تنتهي قريباً" : "سارية");
        return `<div style="display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid var(--border-color); font-size:13px;">
            <span><strong>${esc(d.name)}</strong> <small dir="ltr">(${esc(d.expiry_date)})</small></span>
            <span class="badge ${cls}">${txt}</span>
        </div>`;
    }).join("");
}
