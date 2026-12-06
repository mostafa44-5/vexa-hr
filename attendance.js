import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect } from './supabase-init.js';

const ALLOWED_ROLES = ["admin", "manager"];
const NO_ACCESS_REDIRECT = "index.html";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const Toast = Swal.mixin({
    toast: true,
    position: 'top-end',
    showConfirmButton: false,
    timer: 3000,
    timerProgressBar: true
});

const filterDateInput = document.getElementById("filterDate");
const searchInput = document.getElementById("searchInput");
const tableBody = document.getElementById("attendanceTableBody");
const dailyCount = document.getElementById("dailyCount");
const absentCountEl = document.getElementById("absentCount");
const logoutBtn = document.getElementById("adminLogoutBtn");

let currentUserRole = "";
let currentUserDept = "";
let empMap = {};
let totalActiveEmps = 0;
let allAttendance = [];
let fetchCounter = 0;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const toMillis = (t) => {
    if (!t) return 0;
    if (t instanceof Date) return t.getTime();
    const n = Number(t);
    return Number.isFinite(n) ? n : 0;
};

const setMessageRow = (text, kind = "") => {
    if (tableBody) tableBody.innerHTML = `<tr><td colspan="6" class="empty-cell ${kind}">${esc(text)}</td></tr>`;
};

function validationBadgeHtml(status, distance) {
    if (status === "VERIFIED_GPS") {
        const distLabel = Number.isFinite(Number(distance)) ? ` (${Math.round(Number(distance))} م)` : "";
        return `<span class="gps-verified-badge"><i class="fa-solid fa-location-dot"></i> موثّق GPS${esc(distLabel)}</span>`;
    }
    if (status === "SMART_ATTENDANCE_DISABLED") {
        return `<span class="gps-legacy-badge"><i class="fa-regular fa-clock"></i> حضور عادي</span>`;
    }
    return `<span class="gps-legacy-badge">مسجل</span>`;
}

// 1. التحقق من الصلاحيات
(async () => {
    try {
        const user = await getSessionUser();
        if (!user) {
            window.location.replace("login.html");
            return;
        }

        const userData = await getEmployeeProfile(user.id);
        if (!userData) {
            await signOutAndRedirect();
            return;
        }

        currentUserRole = userData.role;
        currentUserDept = userData.department || "";

        if (!ALLOWED_ROLES.includes(currentUserRole)) {
            await Swal.fire({
                icon: 'error',
                title: 'غير مصرح',
                text: 'ليس لديك صلاحية لعرض هذه الصفحة.',
                confirmButtonText: 'حسناً'
            });
            window.location.replace(NO_ACCESS_REDIRECT);
            return;
        }

        if (currentUserRole === "manager") {
            document.querySelectorAll('.nav-links a').forEach((link) => {
                if ((link.href.includes('payroll.html') || link.href.includes('smart-attendance-settings.html')) && link.parentElement) {
                    link.parentElement.style.display = 'none';
                }
            });
        }

        if (currentUserRole === "manager" && !currentUserDept) {
            setMessageRow("قسمك غير محدد في بياناتك، يرجى مراجعة مسؤول النظام.", "error");
            if (dailyCount) dailyCount.textContent = "0";
            if (absentCountEl) absentCountEl.textContent = "0";
            return;
        }

        await loadEmployees();

        const today = new Date().toLocaleDateString('en-CA');
        if (filterDateInput) filterDateInput.value = today;

        fetchAttendance(today);
    } catch (e) {
        console.error("خطأ في التحقق من الصلاحيات: ", e);
        setMessageRow("حدث خطأ أثناء التحقق من الصلاحيات!", "error");
    }
})();

// 2. تسجيل الخروج
if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
        e.preventDefault();
        signOutAndRedirect();
    });
}

// 3. جلب الموظفين (مرة واحدة)
async function loadEmployees() {
    empMap = {};
    totalActiveEmps = 0;

    let q = supabase.from("employees_directory").select("id, department, role");
    if (currentUserRole === "manager") {
        q = q.eq("department", currentUserDept);
    }

    const { data, error } = await q;
    if (error) throw error;

    (data || []).forEach((emp) => {
        empMap[emp.id] = {
            dept: emp.department || "غير محدد",
            role: emp.role
        };
        if (emp.role === "admin") return;
        totalActiveEmps++;
    });
}

// 4. جلب بيانات الحضور وحساب الغياب (بدون جلب الإحداثيات الخام لحماية خصوصية الموظفين)
async function fetchAttendance(dateStr) {
    if (!tableBody) return;

    if (!DATE_RE.test(dateStr || "")) {
        allAttendance = [];
        if (dailyCount) dailyCount.textContent = "0";
        if (absentCountEl) absentCountEl.textContent = String(totalActiveEmps);
        setMessageRow("اختر تاريخاً صحيحاً لعرض البيانات.");
        return;
    }

    const myFetch = ++fetchCounter;
    setMessageRow("جاري تحميل البيانات...");

    try {
        const { data, error } = await supabase
            .from("attendance")
            .select("id, emp_id, emp_name, date, time, check_out_time, distance_meters, validation_status, timestamp")
            .eq("date", dateStr)
            .order("timestamp", { ascending: false });
        if (error) throw error;

        if (myFetch !== fetchCounter) return;

        const presentIds = new Set();
        const records = [];

        (data || []).forEach((row) => {
            const empId = row.emp_id;
            const emp = empMap[empId];

            if (currentUserRole === "manager" && !emp) return;

            records.push({
                empName: row.emp_name || "بدون اسم",
                dept: emp ? emp.dept : "غير محدد",
                date: row.date,
                time: row.time || "--",
                checkOutTime: row.check_out_time || "",
                distanceMeters: row.distance_meters,
                validationStatus: row.validation_status,
                timestamp: row.timestamp
            });

            if (emp && emp.role !== "admin") presentIds.add(empId);
        });

        records.sort((a, b) => toMillis(b.timestamp) - toMillis(a.timestamp));
        allAttendance = records;

        if (dailyCount) dailyCount.textContent = presentIds.size;
        if (absentCountEl) absentCountEl.textContent = Math.max(0, totalActiveEmps - presentIds.size);

        applySearch();
    } catch (error) {
        if (myFetch !== fetchCounter) return;
        console.error("خطأ في جلب البيانات:", error);
        setMessageRow("حدث خطأ أثناء جلب البيانات!", "error");
        Toast.fire({ icon: 'error', title: 'تعذر جلب بيانات الحضور' });
    }
}

// 5. رسم الجدول
function renderTable(data) {
    if (!tableBody) return;

    if (data.length === 0) {
        setMessageRow(allAttendance.length === 0 ? "لا توجد سجلات حضور لهذا اليوم." : "لا توجد نتائج مطابقة للبحث.");
        return;
    }

    tableBody.innerHTML = data.map((record) => `
        <tr>
            <td style="font-weight: 800; color: var(--primary);">${esc(record.empName)}</td>
            <td>${esc(record.dept)}</td>
            <td dir="ltr" style="font-weight: 700;">${esc(record.date)}</td>
            <td>
                <span class="time-badge">
                    <i class="fa-regular fa-clock"></i> ${esc(record.time)}
                </span>
            </td>
            <td>
                ${record.checkOutTime
                    ? `<span class="time-badge checkout-badge"><i class="fa-solid fa-right-from-bracket"></i> ${esc(record.checkOutTime)}</span>`
                    : `<span style="color: var(--text-muted); font-size: 13px;">--</span>`}
            </td>
            <td>${validationBadgeHtml(record.validationStatus, record.distanceMeters)}</td>
        </tr>
    `).join("");
}

// 6. البحث والفلترة
function applySearch() {
    const term = (searchInput ? searchInput.value : "").trim().toLowerCase();
    if (!term) {
        renderTable(allAttendance);
        return;
    }

    const filtered = allAttendance.filter((record) =>
        String(record.empName ?? "").toLowerCase().includes(term) ||
        String(record.dept ?? "").toLowerCase().includes(term)
    );
    renderTable(filtered);
}

if (filterDateInput) {
    filterDateInput.addEventListener("change", (e) => {
        fetchAttendance(e.target.value);
    });
}

if (searchInput) {
    searchInput.addEventListener("input", applySearch);
}
