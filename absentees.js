import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect } from './supabase-init.js';
import { loadCompanyPolicy, isCompanyWorkingDay, DEFAULT_COMPANY_POLICY } from './company-policy-engine.js';

const APPROVED_LEAVE_STATUSES = ["مقبول نهائياً"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_ROLES = ["admin", "hr", "manager"];
const NO_ACCESS_REDIRECT = "index.html";

const $ = (id) => document.getElementById(id);

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

function parseLocalDate(str) {
    const [y, m, d] = str.split("-").map(Number);
    return new Date(y, m - 1, d);
}

const filterDateInput = $("filterDate");
const searchInput = $("searchInput");
const tableBody = $("absenteesTableBody");

let currentUserRole = "";
let currentUserDept = "";
let currentAbsentees = [];
let requestId = 0;
let companyPolicyData = { policy: DEFAULT_COMPANY_POLICY, holidays: [] };

const STATUS_TYPES = {
    absent:  { order: 0 },
    leave:   { order: 1 },
    holiday: { order: 2 },
    weekend: { order: 3 }
};

function statusBadge(type, holidayName) {
    switch (type) {
        case "leave":
            return `<span class="badge badge-leave"><i class="fa-solid fa-plane"></i> إجازة معتمدة</span>`;
        case "holiday":
            return `<span class="badge badge-holiday"><i class="fa-solid fa-flag"></i> ${esc(holidayName)} (عطلة رسمية)</span>`;
        case "weekend":
            return `<span class="badge badge-weekend"><i class="fa-solid fa-bed"></i> عطلة أسبوعية</span>`;
        default:
            return `<span class="badge badge-absent"><i class="fa-solid fa-triangle-exclamation"></i> غياب بدون إذن</span>`;
    }
}

// 1. التحقق من الصلاحيات
(async () => {
    try {
        const user = await getSessionUser();
        if (!user) { window.location.replace("login.html"); return; }

        const data = await getEmployeeProfile(user.id);
        if (!data) {
            await signOutAndRedirect();
            return;
        }

        currentUserRole = data.role;
        currentUserDept = data.department || "";

        if (!ALLOWED_ROLES.includes(currentUserRole)) {
            await Swal.fire({ icon: 'error', title: 'غير مصرح', text: 'ليس لديك صلاحية لعرض هذه الصفحة.', confirmButtonText: 'حسناً' });
            window.location.replace(NO_ACCESS_REDIRECT);
            return;
        }

        if (currentUserRole === "manager") {
            document.querySelectorAll('.nav-links a').forEach(link => {
                if (link.href.includes('payroll.html') && link.parentElement) link.parentElement.style.display = 'none';
            });
        }

        const today = new Date().toLocaleDateString('en-CA');
        if (filterDateInput) filterDateInput.value = today;
        fetchAbsentees(today);
    } catch (e) {
        console.error("خطأ في التحقق من الصلاحيات:", e);
        showMessage("حدث خطأ أثناء التحقق من الصلاحيات!", "error");
    }
})();

const logoutBtn = $("adminLogoutBtn");
if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
        e.preventDefault();
        signOutAndRedirect();
    });
}

// 2. جلب البيانات وتصنيف الغياب
async function fetchAbsentees(dateStr) {
    if (!tableBody) return;

    if (!DATE_RE.test(dateStr || "")) {
        currentAbsentees = [];
        updateSummary();
        showMessage("اختر تاريخاً صحيحاً لعرض البيانات.");
        return;
    }

    const myRequest = ++requestId;
    showMessage("جاري فحص وتصنيف البيانات...");

    try {
        let empQuery = supabase.from("employees_directory").select("id, name, department, role");
        if (currentUserRole === "manager") {
            empQuery = empQuery.eq("department", currentUserDept);
        }

        const [empRes, attRes, leaveRes, holRes, policyResult] = await Promise.all([
            empQuery,
            supabase.from("attendance").select("emp_id").eq("date", dateStr),
            supabase.from("leaves").select("emp_id, start_date, end_date").in("status", APPROVED_LEAVE_STATUSES),
            supabase.from("holidays").select("date, name").eq("date", dateStr),
            loadCompanyPolicy()
        ]);
        companyPolicyData = policyResult;

        if (empRes.error) throw empRes.error;
        if (attRes.error) throw attRes.error;
        if (leaveRes.error) throw leaveRes.error;
        if (holRes.error) throw holRes.error;

        if (myRequest !== requestId) return;

        const emps = [];
        (empRes.data || []).forEach(emp => {
            if (emp.role === "admin") return;
            if (currentUserRole === "manager" && emp.department !== currentUserDept) return;
            emps.push({ id: emp.id, name: emp.name || "بدون اسم", dept: emp.department || "غير محدد" });
        });

        const presentIds = new Set((attRes.data || []).map(a => a.emp_id));

        const onLeaveIds = new Set();
        (leaveRes.data || []).forEach(l => {
            if (l.start_date && l.end_date && l.start_date <= dateStr && dateStr <= l.end_date) {
                onLeaveIds.add(l.emp_id);
            }
        });

        const companyHoliday = (companyPolicyData.allHolidays || companyPolicyData.holidays || []).find(h => h.holiday_date === dateStr);
        const holidayName = (holRes.data && holRes.data.length > 0)
            ? (holRes.data[0].name || "عطلة رسمية")
            : (companyHoliday?.name || "");

        const isWeekend = !isCompanyWorkingDay(dateStr, companyPolicyData.policy || DEFAULT_COMPANY_POLICY);

        currentAbsentees = [];
        emps.forEach(emp => {
            if (presentIds.has(emp.id)) return;

            let type = "absent";
            if (onLeaveIds.has(emp.id)) type = "leave";
            else if (holidayName) type = "holiday";
            else if (isWeekend) type = "weekend";

            currentAbsentees.push({
                name: emp.name,
                dept: emp.dept,
                dateStr,
                type,
                statusHtml: statusBadge(type, holidayName)
            });
        });

        currentAbsentees.sort((a, b) =>
            STATUS_TYPES[a.type].order - STATUS_TYPES[b.type].order || a.name.localeCompare(b.name, 'ar'));

        updateSummary();
        applyFilter();
    } catch (error) {
        console.error(error);
        if (myRequest !== requestId) return;
        showMessage("حدث خطأ أثناء فحص البيانات!", "error");
    }
}

// 3. العرض (الجدول والملخص)
function showMessage(text, kind = "") {
    if (!tableBody) return;
    tableBody.innerHTML = `<tr><td colspan="4" class="empty-cell ${kind}">${esc(text)}</td></tr>`;
}

function updateSummary() {
    const set = (id, val) => { const el = $(id); if (el) el.textContent = val; };
    set("sumTotal", currentAbsentees.length);
    set("sumAbsent", currentAbsentees.filter(i => i.type === "absent").length);
    set("sumLeave", currentAbsentees.filter(i => i.type === "leave").length);
}

function renderTable(data) {
    if (!tableBody) return;

    if (data.length === 0) {
        tableBody.innerHTML = currentAbsentees.length === 0
            ? `<tr><td colspan="4" class="empty-cell ok"><i class="fa-solid fa-circle-check"></i> لا يوجد موظفين غير متواجدين في هذا اليوم.</td></tr>`
            : `<tr><td colspan="4" class="empty-cell"><i class="fa-solid fa-magnifying-glass"></i> لا توجد نتائج مطابقة للبحث.</td></tr>`;
        return;
    }

    tableBody.innerHTML = data.map(item => `
        <tr>
            <td style="font-weight:800; color:var(--text-main);">${esc(item.name)}</td>
            <td>${esc(item.dept)}</td>
            <td dir="ltr" style="font-weight:700;">${esc(item.dateStr)}</td>
            <td>${item.statusHtml}</td>
        </tr>`).join("");
}

function applyFilter() {
    const term = searchInput ? searchInput.value.trim().toLowerCase() : "";
    const filtered = term
        ? currentAbsentees.filter(i => i.name.toLowerCase().includes(term) || i.dept.toLowerCase().includes(term))
        : currentAbsentees;
    renderTable(filtered);
}

if (filterDateInput) filterDateInput.addEventListener("change", (e) => fetchAbsentees(e.target.value));
if (searchInput) searchInput.addEventListener("input", applyFilter);
