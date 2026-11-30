import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect } from './supabase-init.js';

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

const ALLOWED_ROLES = ["admin", "hr", "manager"];
const NO_ACCESS_REDIRECT = "index.html";

let currentUserRole = "";
let currentUserDept = "";
let reportData = [];

let globalAttendance = [];
let globalLeaves = [];
let globalHolidays = {};
let currentSelectedMonth = "";

(async () => {
    try {
        const user = await getSessionUser();
        if (!user) { window.location.replace("login.html"); return; }

        const profile = await getEmployeeProfile(user.id);
        if (!profile) {
            await signOutAndRedirect();
            return;
        }

        currentUserRole = profile.role;
        currentUserDept = profile.department || "";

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

        const today = new Date();
        const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
        document.getElementById('filterMonth').value = currentMonth;
        generateReport(currentMonth);
    } catch (e) { console.error(e); }
})();

const logoutBtn = document.getElementById("adminLogoutBtn");
if (logoutBtn) logoutBtn.addEventListener("click", (e) => { e.preventDefault(); signOutAndRedirect(); });

const filterMonthInput = document.getElementById("filterMonth");
const generateReportBtn = document.getElementById("generateReportBtn");
const searchInput = document.getElementById("searchInput");
const exportExcelBtn = document.getElementById("exportExcelBtn");
const tableBody = document.getElementById("reportTableBody");
const loader = document.getElementById("loader");

const detailsModal = document.getElementById("detailsModal");
const closeModalBtn = document.getElementById("closeModalBtn");
const modalEmpName = document.getElementById("modalEmpName");
const detailsTableBody = document.getElementById("detailsTableBody");

closeModalBtn.addEventListener("click", () => detailsModal.style.display = "none");
window.addEventListener("click", (e) => { if (e.target === detailsModal) detailsModal.style.display = "none"; });

async function generateReport(monthStr) {
    if (!monthStr) return;
    currentSelectedMonth = monthStr;

    tableBody.style.display = 'none';
    loader.style.display = 'block';

    try {
        const [year, month] = monthStr.split('-');
        const dateNow = new Date();
        const isCurrentMonth = (dateNow.getFullYear() == year && (dateNow.getMonth() + 1) == month);
        const daysToCount = isCurrentMonth ? dateNow.getDate() : new Date(year, month, 0).getDate();

        const rangeStart = `${monthStr}-01`;
        const rangeEnd = `${monthStr}-31`;

        let empQuery = supabase.from("employees").select("id, name, department, role");
        if (currentUserRole === "manager") {
            empQuery = empQuery.eq("department", currentUserDept);
        }

        const [empRes, attRes, leaveRes, holRes] = await Promise.all([
            empQuery,
            supabase.from("attendance").select("emp_id, date, time").gte("date", rangeStart).lte("date", rangeEnd),
            supabase.from("leaves").select("emp_id, start_date, end_date").eq("status", "مقبول نهائياً"),
            supabase.from("holidays").select("date, name")
        ]);

        if (empRes.error) throw empRes.error;
        if (attRes.error) throw attRes.error;
        if (leaveRes.error) throw leaveRes.error;
        if (holRes.error) throw holRes.error;

        const emps = [];
        (empRes.data || []).forEach(emp => {
            if (emp.role === 'admin') return;
            if (currentUserRole === "manager" && emp.department !== currentUserDept) return;
            emps.push({ id: emp.id, name: emp.name || "بدون اسم", dept: emp.department || "غير محدد", presentDays: 0, absentDays: 0 });
        });

        const empIndexById = new Map(emps.map((e, i) => [e.id, i]));
        globalAttendance = (attRes.data || []).map(row => {
            const idx = empIndexById.get(row.emp_id);
            if (idx !== undefined) emps[idx].presentDays++;
            return { empId: row.emp_id, date: row.date, time: row.time };
        });

        globalLeaves = (leaveRes.data || []).map(l => ({
            empId: l.emp_id,
            start: l.start_date,
            end: l.end_date
        }));

        globalHolidays = {};
        (holRes.data || []).forEach(h => { globalHolidays[h.date] = h.name; });

        reportData = emps.map(emp => {
            emp.absentDays = Math.max(0, daysToCount - emp.presentDays);
            return emp;
        });

        loader.style.display = 'none';
        tableBody.style.display = 'table-row-group';
        renderTable(reportData);
    } catch (error) {
        console.error(error);
        loader.style.display = 'none';
        tableBody.style.display = 'table-row-group';
        tableBody.innerHTML = "<tr><td colspan='5' style='color:red; text-align:center;'>حدث خطأ!</td></tr>";
    }
}

function renderTable(data) {
    tableBody.innerHTML = "";
    if (data.length === 0) {
        tableBody.innerHTML = "<tr><td colspan='5' style='text-align:center; padding: 40px;'>لا توجد بيانات.</td></tr>";
        return;
    }

    tableBody.innerHTML = data.map(emp => `
        <tr>
            <td style="font-weight: 800; color: var(--text-main);">${esc(emp.name)}</td>
            <td>${esc(emp.dept)}</td>
            <td style="text-align: center;"><span class="num-badge badge-green">${emp.presentDays}</span></td>
            <td style="text-align: center;"><span class="num-badge badge-red">${emp.absentDays}</span></td>
            <td style="text-align: center;">
                <button type="button" class="btn-details" data-action="details" data-id="${esc(emp.id)}" data-name="${esc(emp.name)}"><i class="fa-solid fa-list-check"></i> التفاصيل</button>
            </td>
        </tr>
    `).join("");
}

tableBody.addEventListener("click", (e) => {
    const btn = e.target.closest('button[data-action="details"]');
    if (!btn) return;
    openDetails(btn.dataset.id, btn.dataset.name);
});

function openDetails(empId, empName) {
    modalEmpName.innerText = empName;
    detailsTableBody.innerHTML = "";

    const [year, month] = currentSelectedMonth.split('-');
    const dateNow = new Date();
    const isCurrentMonth = (dateNow.getFullYear() == year && (dateNow.getMonth() + 1) == month);
    const daysToLoop = isCurrentMonth ? dateNow.getDate() : new Date(year, month, 0).getDate();

    for (let day = 1; day <= daysToLoop; day++) {
        const dayStr = String(day).padStart(2, '0');
        const loopDateStr = `${currentSelectedMonth}-${dayStr}`;
        const loopDateObj = new Date(loopDateStr);
        const dayNameAr = loopDateObj.toLocaleDateString('ar-EG', { weekday: 'long' });

        let statusHtml = "";
        let notesHtml = "-";

        const attendanceRecord = globalAttendance.find(a => a.empId === empId && a.date === loopDateStr);

        if (attendanceRecord) {
            statusHtml = `<span class="status-badge s-present"><i class="fa-solid fa-check"></i> حضور</span>`;
            notesHtml = `<strong style="color:var(--success);" dir="ltr">${esc(attendanceRecord.time)}</strong>`;
        } else {
            const isWeekend = (dayNameAr === "الجمعة" || dayNameAr === "السبت");
            const holidayName = globalHolidays[loopDateStr];

            const onLeave = globalLeaves.find(l => {
                return l.empId === empId && l.start && l.end && l.start <= loopDateStr && loopDateStr <= l.end;
            });

            if (onLeave) {
                statusHtml = `<span class="status-badge s-leave"><i class="fa-solid fa-plane"></i> إجازة معتمدة</span>`;
            } else if (holidayName) {
                statusHtml = `<span class="status-badge s-holiday"><i class="fa-solid fa-flag"></i> عطلة رسمية</span>`;
                notesHtml = esc(holidayName);
            } else if (isWeekend) {
                statusHtml = `<span class="status-badge s-weekend"><i class="fa-solid fa-bed"></i> عطلة أسبوعية</span>`;
            } else {
                statusHtml = `<span class="status-badge s-absent"><i class="fa-solid fa-xmark"></i> غياب بدون إذن</span>`;
            }
        }

        detailsTableBody.insertAdjacentHTML('afterbegin', `
            <tr>
                <td dir="ltr" style="font-weight: 700;">${loopDateStr}</td>
                <td>${dayNameAr}</td>
                <td>${statusHtml}</td>
                <td>${notesHtml}</td>
            </tr>
        `);
    }

    detailsModal.style.display = "flex";
}

generateReportBtn.addEventListener("click", () => generateReport(filterMonthInput.value));

searchInput.addEventListener("input", (e) => {
    const term = e.target.value.toLowerCase();
    const filtered = reportData.filter(emp => emp.name.toLowerCase().includes(term) || emp.dept.toLowerCase().includes(term));
    renderTable(filtered);
});

exportExcelBtn.addEventListener("click", () => {
    if (reportData.length === 0) { Swal.fire({ icon: 'warning', title: 'عفواً', text: 'لا توجد بيانات' }); return; }
    const excelData = reportData.map(emp => ({ "اسم الموظف": emp.name, "القسم": emp.dept, "أيام الحضور": emp.presentDays, "أيام الغياب": emp.absentDays }));
    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "كشف الحضور");
    XLSX.writeFile(workbook, `Vexa_Attendance_${currentSelectedMonth}.xlsx`);
});
