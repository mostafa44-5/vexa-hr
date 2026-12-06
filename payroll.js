import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect, isPermissionError } from './supabase-init.js';
import { loadCompanyPolicy, getCompanyWorkingDates, getCompanyLeaveDates, DEFAULT_COMPANY_POLICY } from './company-policy-engine.js';

const ALLOWED_ROLES = ["admin", "hr"];
const NO_ACCESS_REDIRECT = "index.html";

const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });
const $ = (id) => document.getElementById(id);

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

const payrollMonthInput = $("payrollMonth");
const generatePayrollBtn = $("generatePayrollBtn");
const savePayrollBtn = $("savePayrollBtn");
const exportExcelBtn = $("exportExcelBtn");
const searchInput = $("searchInput");
const tableBody = $("payrollTableBody");
const loader = $("loader");

const totalBasicEl = $("totalBasic");
const totalDeductionsEl = $("totalDeductions");
const totalNetEl = $("totalNet");

let currentUserRole = "";
let payrollData = [];
let currentMonthStr = "";
let dirtyIds = new Set();
let isSaving = false;
let isGenerating = false;
let currentPayrollPolicySnapshot = null;
let currentPayrollPolicyVersion = null;

// Fetch every PostgREST page; the server's default row cap must never truncate payroll inputs.
async function fetchAllRows(buildQuery, pageSize = 1000) {
    const rows = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;
        const batch = data || [];
        rows.push(...batch);
        if (batch.length < pageSize) break;
    }
    return rows;
}

// 1. التحقق من الصلاحيات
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

        if (!ALLOWED_ROLES.includes(currentUserRole)) {
            await Swal.fire({ icon: 'error', title: 'غير مصرح', text: 'ليس لديك صلاحية لعرض هذه الصفحة.', confirmButtonText: 'حسناً' });
            window.location.replace(NO_ACCESS_REDIRECT);
            return;
        }

        const today = new Date();
        const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
        if (payrollMonthInput) payrollMonthInput.value = currentMonth;

        generatePayroll(currentMonth);
    } catch (e) {
        console.error(e);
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

function showMessage(text, kind = "") {
    if (!tableBody) return;
    tableBody.innerHTML = `<tr><td colspan="8" class="empty-cell ${kind}">${esc(text)}</td></tr>`;
}

function markDirty() {
    if (savePayrollBtn) savePayrollBtn.classList.toggle("has-changes", dirtyIds.size > 0);
}

// 2. معالجة الرواتب للشهر المختار
async function generatePayroll(monthStr) {
    if (!monthStr || isGenerating) return;

    if (dirtyIds.size > 0) {
        const result = await Swal.fire({
            icon: 'warning',
            title: 'تعديلات غير محفوظة',
            text: 'لديك تعديلات لم تُحفظ، هل تريد إعادة المعالجة بدون حفظها؟',
            showCancelButton: true,
            confirmButtonText: 'نعم، تجاهل التعديلات',
            cancelButtonText: 'إلغاء'
        });
        if (!result.isConfirmed) return;
    }

    isGenerating = true;
    currentMonthStr = monthStr;
    dirtyIds.clear();
    markDirty();

    tableBody.style.display = 'none';
    loader.style.display = 'block';

    try {
        const [year, month] = monthStr.split('-').map(Number);
        const daysInMonth = new Date(year, month, 0).getDate();
        const rangeStart = `${monthStr}-01`;
        const rangeEnd = `${monthStr}-${String(daysInMonth).padStart(2, '0')}`;

        const [employees, attendanceRows, leaveRows, holidayRows, payrollRes, policyResult] = await Promise.all([
            fetchAllRows(() => supabase.from("employees").select("id, name, department, role, salary").order("id")),
            fetchAllRows(() => supabase.from("attendance").select("emp_id, date").gte("date", rangeStart).lte("date", rangeEnd).order("date").order("emp_id").order("id")),
            fetchAllRows(() => supabase.from("leaves").select("emp_id, start_date, end_date, status, type").eq("status", "مقبول نهائياً").lte("start_date", rangeEnd).gte("end_date", rangeStart)),
            fetchAllRows(() => supabase.from("holidays").select("date").gte("date", rangeStart).lte("date", rangeEnd)),
            supabase.from("payrolls").select("records, policy_snapshot, policy_version").eq("month", monthStr).maybeSingle(),
            loadCompanyPolicy()
        ]);
        if (payrollRes.error) throw payrollRes.error;
        const attendanceByEmployee = new Map();
        attendanceRows.forEach(row => {
            if (!row.emp_id || !row.date) return;
            if (!attendanceByEmployee.has(row.emp_id)) attendanceByEmployee.set(row.emp_id, new Set());
            attendanceByEmployee.get(row.emp_id).add(row.date);
        });
        // If a payroll was previously saved, retain the exact policy used at that time.
        // Otherwise use the company's current policy for this first calculation.
        const savedPolicySnapshot = payrollRes.data?.policy_snapshot || null;
        const activePolicy = savedPolicySnapshot || policyResult.policy || DEFAULT_COMPANY_POLICY;
        const companyHolidays = savedPolicySnapshot?.holidays || [...(policyResult.allHolidays || policyResult.holidays || []), ...(holidayRows || []).map(h => ({ holiday_date: h.date, name: h.name, is_paid: true }))];
        currentPayrollPolicySnapshot = { ...activePolicy, holidays: companyHolidays };
        currentPayrollPolicyVersion = Number(payrollRes.data?.policy_version || activePolicy.version || 1);
        const workingDays = getCompanyWorkingDates(rangeStart, rangeEnd, activePolicy, companyHolidays);
        const approvedLeaveDays = new Map();
        leaveRows.forEach(leave => {
            if (!leave.emp_id || !leave.start_date || !leave.end_date) return;
            const leaveType = String(leave.type || "").trim();
            if (leaveType.includes("بدون مرتب") || leaveType.includes("بدون راتب") || leaveType.toLowerCase().includes("unpaid")) return;
            if (!approvedLeaveDays.has(leave.emp_id)) approvedLeaveDays.set(leave.emp_id, new Set());
            const clippedStart = leave.start_date > rangeStart ? leave.start_date : rangeStart;
            const clippedEnd = leave.end_date < rangeEnd ? leave.end_date : rangeEnd;
            getCompanyLeaveDates(clippedStart, clippedEnd, activePolicy, companyHolidays)
                .forEach(date => approvedLeaveDays.get(leave.emp_id).add(date));
        });

        const emps = [];
        (employees || []).forEach(emp => {
            if (emp.role === 'admin') return;
            emps.push({
                id: emp.id,
                name: emp.name || 'بدون اسم',
                dept: emp.department || "-",
                basicSalary: Number(emp.salary) || 0,
                presentDays: 0,
                absentDays: 0,
                absentDeduction: 0,
                bonus: 0,
                loan: 0,
                penalty: 0,
                netSalary: 0
            });
        });

        const empIndexById = new Map(emps.map((e, i) => [e.id, i]));
        emps.forEach(emp => {
            const present = attendanceByEmployee.get(emp.id) || new Set();
            emp.presentDays = workingDays.filter(date => present.has(date)).length;
        });

        const savedModifications = payrollRes.data?.records || {};

        payrollData = emps.map(emp => {
            const present = attendanceByEmployee.get(emp.id) || new Set();
            const approvedLeave = approvedLeaveDays.get(emp.id) || new Set();
            const absentDays = workingDays.filter(date => !present.has(date) && !approvedLeave.has(date)).length;
            const dayValue = emp.basicSalary / 30;
            const absDeduction = absentDays * dayValue;

            const saved = savedModifications[emp.id] || {};
            emp.absentDays = absentDays;
            emp.absentDeduction = Math.round(absDeduction);
            emp.bonus = Number(saved.bonus) || 0;
            emp.loan = Number(saved.loan) || 0;
            emp.penalty = Number(saved.penalty) || 0;
            emp.netSalary = Math.max(0, emp.basicSalary - emp.absentDeduction - emp.penalty - emp.loan + emp.bonus);

            return emp;
        });

        loader.style.display = 'none';
        tableBody.style.display = 'table-row-group';
        renderTable(payrollData);
    } catch (error) {
        console.error(error);
        loader.style.display = 'none';
        tableBody.style.display = 'table-row-group';
        showMessage("حدث خطأ أثناء معالجة الرواتب!", "error");
    } finally {
        isGenerating = false;
    }
}

// 3. رسم الجدول
function renderTable(data) {
    if (data.length === 0) {
        showMessage("لا توجد بيانات للموظفين.");
        updateStats(data);
        return;
    }

    tableBody.innerHTML = data.map(emp => {
        const id = esc(emp.id);
        const rowClass = dirtyIds.has(emp.id) ? "row-dirty" : "";
        return `
            <tr class="${rowClass}" data-row-id="${id}">
                <td style="font-weight: 800; color: var(--text-main);">${esc(emp.name)}<br><span style="font-size:11px; color:var(--text-muted);">${esc(emp.dept)}</span></td>
                <td style="font-weight: 700;">${fmt(emp.basicSalary)} <span class="currency">ج.م</span></td>
                <td style="text-align: center; color: var(--danger); font-weight: 800;">${esc(emp.absentDays)}</td>
                <td style="color: var(--danger); font-weight: 600;">${fmt(emp.absentDeduction)} <span class="currency">ج.م</span></td>

                <td>
                    <input type="number" min="0" step="0.01" class="money-input input-green"
                           value="${emp.bonus}" data-id="${id}" data-type="bonus">
                </td>
                <td>
                    <input type="number" min="0" step="0.01" class="money-input input-red"
                           value="${emp.loan}" data-id="${id}" data-type="loan">
                </td>
                <td>
                    <input type="number" min="0" step="0.01" class="money-input input-red"
                           value="${emp.penalty}" data-id="${id}" data-type="penalty">
                </td>

                <td><span class="net-salary" id="net_${id}">${fmt(emp.netSalary)}</span> <span class="currency">ج.م</span></td>
            </tr>`;
    }).join("");

    updateStats(data);
}

if (tableBody) {
    tableBody.addEventListener("input", (e) => {
        const input = e.target.closest("input[data-id]");
        if (input) updateNetSalary(input.dataset.id);
    });
    tableBody.addEventListener("focusout", (e) => {
        const input = e.target.closest("input[data-id]");
        if (!input) return;
        if (input.value === "" || Number(input.value) < 0) input.value = 0;
        updateNetSalary(input.dataset.id);
    });
}

function updateNetSalary(empId) {
    const emp = payrollData.find(e => e.id === empId);
    if (!emp) return;

    const bonusInput = tableBody.querySelector(`input[data-id="${CSS.escape(empId)}"][data-type="bonus"]`);
    const loanInput = tableBody.querySelector(`input[data-id="${CSS.escape(empId)}"][data-type="loan"]`);
    const penaltyInput = tableBody.querySelector(`input[data-id="${CSS.escape(empId)}"][data-type="penalty"]`);
    if (!bonusInput || !loanInput || !penaltyInput) return;

    emp.bonus = Number(bonusInput.value) || 0;
    emp.loan = Number(loanInput.value) || 0;
    emp.penalty = Number(penaltyInput.value) || 0;
    emp.netSalary = Math.max(0, emp.basicSalary - emp.absentDeduction - emp.penalty - emp.loan + emp.bonus);

    dirtyIds.add(empId);
    markDirty();

    const netEl = $(`net_${empId}`);
    if (netEl) netEl.textContent = fmt(emp.netSalary);
    const row = tableBody.querySelector(`tr[data-row-id="${CSS.escape(empId)}"]`);
    if (row) row.classList.add("row-dirty");

    updateStats(payrollData);
}

function updateStats(data) {
    let tBasic = 0, tDeductions = 0, tNet = 0;
    data.forEach(emp => {
        tBasic += emp.basicSalary;
        tDeductions += (emp.absentDeduction + emp.penalty + emp.loan);
        tNet += emp.netSalary;
    });

    totalBasicEl.innerHTML = `${fmt(tBasic)} <span class="currency">ج.م</span>`;
    totalDeductionsEl.innerHTML = `${fmt(tDeductions)} <span class="currency">ج.م</span>`;
    totalNetEl.innerHTML = `${fmt(tNet)} <span class="currency">ج.م</span>`;
}

// 4. حفظ التعديلات (دمج ذري عبر PostgreSQL RPC merge_payroll_records)
if (savePayrollBtn) {
    savePayrollBtn.addEventListener("click", async () => {
        if (isSaving) return;
        if (dirtyIds.size === 0) {
            Toast.fire({ icon: 'info', title: 'لا توجد تعديلات لحفظها' });
            return;
        }

        const result = await Swal.fire({
            title: 'حفظ مسير الرواتب؟',
            text: `سيتم حفظ تعديلات ${dirtyIds.size} موظف لشهر ${currentMonthStr}`,
            icon: 'info',
            showCancelButton: true,
            confirmButtonColor: '#4F46E5',
            confirmButtonText: 'حفظ البيانات',
            cancelButtonText: 'إلغاء'
        });
        if (!result.isConfirmed) return;

        isSaving = true;
        savePayrollBtn.disabled = true;

        try {
            const recordsToSave = {};
            dirtyIds.forEach(empId => {
                const emp = payrollData.find(e => e.id === empId);
                if (emp) recordsToSave[empId] = { bonus: emp.bonus, penalty: emp.penalty, loan: emp.loan };
            });

            const { error } = await supabase.rpc("merge_payroll_records", {
                p_month: currentMonthStr,
                p_records: recordsToSave,
                p_updated_at: Date.now()
            });
            if (error) throw error;
            // Store a policy snapshot with the payroll month so later policy changes
            // cannot silently rewrite the basis of a previously processed payroll.
            const snapshotRes = await supabase.from("payrolls").update({
                policy_snapshot: currentPayrollPolicySnapshot || DEFAULT_COMPANY_POLICY,
                policy_version: currentPayrollPolicyVersion || 1,
                calculated_at: new Date().toISOString()
            }).eq("month", currentMonthStr);
            if (snapshotRes.error) throw snapshotRes.error;

            dirtyIds.clear();
            markDirty();
            document.querySelectorAll("tr.row-dirty").forEach(tr => tr.classList.remove("row-dirty"));

            Toast.fire({ icon: 'success', title: 'تم الحفظ بنجاح' });
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: 'error', title: isPermissionError(err) ? 'ليس لديك صلاحية للحفظ' : 'فشل الحفظ' });
        } finally {
            isSaving = false;
            savePayrollBtn.disabled = false;
        }
    });
}

if (generatePayrollBtn) generatePayrollBtn.addEventListener("click", () => generatePayroll(payrollMonthInput.value));

if (searchInput) {
    searchInput.addEventListener("input", (e) => {
        const term = e.target.value.toLowerCase();
        const filtered = payrollData.filter(emp =>
            emp.name.toLowerCase().includes(term) || emp.dept.toLowerCase().includes(term));
        renderTable(filtered);
    });
}

// 5. التصدير للإكسيل
if (exportExcelBtn) {
    exportExcelBtn.addEventListener("click", () => {
        if (typeof XLSX === "undefined") {
            Toast.fire({ icon: 'error', title: 'مكتبة الإكسيل لم تُحمّل، حدّث الصفحة.' });
            return;
        }
        if (payrollData.length === 0) {
            Swal.fire({ icon: 'warning', title: 'عفواً', text: 'لا توجد بيانات' });
            return;
        }

        const excelData = payrollData.map(emp => ({
            "اسم الموظف": emp.name,
            "القسم": emp.dept,
            "الراتب الأساسي": emp.basicSalary,
            "أيام الغياب": emp.absentDays,
            "خصم الغياب": emp.absentDeduction,
            "مكافآت وإضافات (+)": emp.bonus,
            "سلف ومقدمات (-)": emp.loan,
            "جزاءات وخصومات (-)": emp.penalty,
            "صافي الاستلام": emp.netSalary
        }));

        const worksheet = XLSX.utils.json_to_sheet(excelData);
        worksheet["!cols"] = [{ wch: 24 }, { wch: 16 }, { wch: 14 }, { wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];

        const workbook = XLSX.utils.book_new();
        workbook.Workbook = { Views: [{ RTL: true }] };
        XLSX.utils.book_append_sheet(workbook, worksheet, "مسير الرواتب");
        XLSX.writeFile(workbook, `Vexa_Payroll_${currentMonthStr}.xlsx`);
    });
}
