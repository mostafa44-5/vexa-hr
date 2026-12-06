import {
    supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect, isPermissionError
} from './supabase-init.js';
import { loadCompanyPolicy, getCompanyLeaveDates } from './company-policy-engine.js';

const ALLOWED_ROLES = ["admin", "hr", "manager", "employee"];
const NO_ACCESS_REDIRECT = "index.html";
const DEFAULT_ANNUAL_LEAVES = 21;
const DEFAULT_CASUAL_LEAVES = 6;

const STATUS = {
    pendingManager: "بانتظار موافقة المدير",
    pendingHR: "بانتظار موافقة HR",
    approved: "مقبول نهائياً",
    rejected: "مرفوض"
};

const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });
const $ = (id) => document.getElementById(id);

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

const tableBody = $("leavesTableBody");
const searchInput = $("searchInput");
const filterTabs = document.querySelectorAll(".tab-btn");

const leaveModal = $("leaveModal");
const openLeaveModalBtn = $("openLeaveModalBtn");
const closeModalBtn = $("closeModalBtn");
const leaveForm = $("leaveForm");
const leaveEmpSelect = $("leaveEmp");
const balanceBox = $("balanceBox");

let currentUserRole = "";
let currentUserDept = "";
let currentUserId = "";
let currentUserName = "";
let allLeaves = [];
let deptEmpIds = [];
let currentStatusFilter = "all";
let isSubmitting = false;

const isManager = () => currentUserRole === "manager";
const isEmployee = () => currentUserRole === "employee";
const isHRAdmin = () => currentUserRole === "hr" || currentUserRole === "admin";

// 1. التحقق من الصلاحيات
(async () => {
    try {
        const user = await getSessionUser();
        if (!user) { window.location.replace("login.html"); return; }

        currentUserId = user.id;
        const data = await getEmployeeProfile(user.id);
        if (!data) {
            await signOutAndRedirect();
            return;
        }

        currentUserRole = data.role;
        currentUserDept = data.department || "";
        currentUserName = data.name || "";

        if (!ALLOWED_ROLES.includes(currentUserRole)) {
            await Swal.fire({ icon: 'error', title: 'غير مصرح', text: 'ليس لديك صلاحية لعرض هذه الصفحة.', confirmButtonText: 'حسناً' });
            window.location.replace(NO_ACCESS_REDIRECT);
            return;
        }

        if (isManager() || isEmployee()) {
            document.querySelectorAll('.nav-links a').forEach(link => {
                if (link.href.includes('payroll.html') && link.parentElement) link.parentElement.style.display = 'none';
            });
        }

        if (isManager()) {
            if (!currentUserDept) {
                showMessage("قسمك غير محدد في بياناتك، يرجى مراجعة مسؤول النظام.", "error");
                return;
            }
            const { data: deptEmps, error } = await supabase
                .from("employees_directory")
                .select("id")
                .eq("department", currentUserDept);
            if (error) throw error;
            deptEmpIds = (deptEmps || []).map(d => d.id);
        }

        fetchEmployeesForSelect();
        fetchLeaves();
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

// 2. النافذة المنبثقة
if (openLeaveModalBtn) {
    openLeaveModalBtn.addEventListener("click", () => {
        leaveForm.reset();
        balanceBox.style.display = "none";
        const today = new Date().toLocaleDateString('en-CA');
        $("startDate").value = today;
        $("endDate").value = today;
        if (isEmployee()) {
            leaveEmpSelect.value = currentUserId;
            leaveEmpSelect.dispatchEvent(new Event("change"));
        }
        leaveModal.style.display = "flex";
    });
}
if (closeModalBtn) closeModalBtn.addEventListener("click", () => leaveModal.style.display = "none");
window.addEventListener("click", (e) => { if (e.target === leaveModal) leaveModal.style.display = "none"; });
window.addEventListener("keydown", (e) => { if (e.key === "Escape") leaveModal.style.display = "none"; });

// 3. قائمة الموظفين في نموذج التقديم
async function fetchEmployeesForSelect() {
    if (!leaveEmpSelect) return;

    if (isEmployee()) {
        leaveEmpSelect.innerHTML = `<option value="${esc(currentUserId)}">${esc(currentUserName || 'أنا')}</option>`;
        leaveEmpSelect.value = currentUserId;
        leaveEmpSelect.disabled = true;
        leaveEmpSelect.dispatchEvent(new Event("change"));
        return;
    }

    try {
        let q = supabase.from("employees_directory").select("id, name");
        if (isManager()) q = q.eq("department", currentUserDept);

        const { data, error } = await q;
        if (error) throw error;

        let options = '<option value="">-- اختر الموظف --</option>';
        (data || []).forEach(emp => {
            options += `<option value="${esc(emp.id)}">${esc(emp.name || 'بدون اسم')}</option>`;
        });
        leaveEmpSelect.innerHTML = options;
    } catch (e) {
        console.error(e);
        leaveEmpSelect.innerHTML = '<option value="">تعذر تحميل الموظفين</option>';
    }
}

// 4. حساب الأرصدة المتبقية
if (leaveEmpSelect) {
    leaveEmpSelect.addEventListener("change", () => {
        const empId = leaveEmpSelect.value;
        if (!empId) { balanceBox.style.display = "none"; return; }

        const currentYear = new Date().getFullYear().toString();
        let usedAnnual = 0, usedCasual = 0;

        allLeaves.forEach(leave => {
            if (leave.empId !== empId || leave.status !== STATUS.approved) return;
            if (!String(leave.startDate || "").startsWith(currentYear)) return;
            const duration = Number(leave.duration) || 0;
            if (leave.type === "إجازة اعتيادية (سنوية)") usedAnnual += duration;
            if (leave.type === "إجازة عارضة") usedCasual += duration;
        });

        const remAnnual = DEFAULT_ANNUAL_LEAVES - usedAnnual;
        const remCasual = DEFAULT_CASUAL_LEAVES - usedCasual;

        $("remAnnual").textContent = remAnnual;
        $("remCasual").textContent = remCasual;
        leaveForm.dataset.remAnnual = remAnnual;
        leaveForm.dataset.remCasual = remCasual;

        balanceBox.style.display = "block";
    });
}

// 5. إرسال الطلب لدورة الاعتماد
if (leaveForm) {
    leaveForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (isSubmitting) return;

        const empId = leaveEmpSelect.value;
        const selectedOption = leaveEmpSelect.options[leaveEmpSelect.selectedIndex];
        if (!empId || !selectedOption) { Toast.fire({ icon: 'warning', title: 'من فضلك اختر الموظف' }); return; }

        if (isManager() && !deptEmpIds.includes(empId)) {
            Toast.fire({ icon: 'error', title: 'لا يمكنك تقديم طلب لموظف خارج قسمك' });
            return;
        }
        if (isEmployee() && empId !== currentUserId) {
            Toast.fire({ icon: 'error', title: 'لا يمكنك تقديم طلب إجازة باسم موظف آخر' });
            return;
        }

        const empName = selectedOption.text;
        const leaveType = $("leaveType").value;
        const startDate = $("startDate").value;
        const endDate = $("endDate").value;

        const startObj = new Date(startDate);
        const endObj = new Date(endDate);
        if (!startDate || !endDate || isNaN(startObj) || isNaN(endObj)) {
            Toast.fire({ icon: 'warning', title: 'من فضلك أدخل تواريخ صحيحة' });
            return;
        }
        if (endObj < startObj) {
            Swal.fire({ icon: 'error', title: 'خطأ', text: 'تاريخ النهاية لا يمكن أن يكون قبل البداية!' });
            return;
        }

        const policyResult = await loadCompanyPolicy();
        const durationDays = getCompanyLeaveDates(startDate, endDate, policyResult.policy, policyResult.allHolidays).length;
        if (durationDays < 1) {
            Toast.fire({ icon: 'warning', title: 'الفترة المحددة لا تحتوي على أيام تُحتسب كإجازة وفق سياسة الشركة.' });
            return;
        }
        const parsedAnnual = parseInt(leaveForm.dataset.remAnnual, 10);
        const parsedCasual = parseInt(leaveForm.dataset.remCasual, 10);
        const remAnnual = Number.isNaN(parsedAnnual) ? DEFAULT_ANNUAL_LEAVES : parsedAnnual;
        const remCasual = Number.isNaN(parsedCasual) ? DEFAULT_CASUAL_LEAVES : parsedCasual;

        if (leaveType === "إجازة اعتيادية (سنوية)" && durationDays > remAnnual) {
            Swal.fire({ icon: 'error', title: 'رصيد غير كافٍ', text: `رصيد الإجازات الاعتيادية المتبقي (${remAnnual} يوم) لا يكفي.` });
            return;
        }
        if (leaveType === "إجازة عارضة") {
            if (durationDays > remCasual) {
                Swal.fire({ icon: 'error', title: 'رصيد غير كافٍ', text: `رصيد العارضة المتبقي (${remCasual} أيام) لا يكفي.` });
                return;
            }
            if (durationDays > 2) {
                Swal.fire({ icon: 'error', title: 'مخالفة', text: 'قانون العمل يمنع أكثر من يومين عارضة متصلين.' });
                return;
            }
        }

        const submitBtn = leaveForm.querySelector("button[type='submit']");
        const originalBtnHtml = submitBtn.innerHTML;
        isSubmitting = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "جاري الإرسال...";

        try {
            const { error } = await supabase.from("leaves").insert({
                emp_id: empId,
                emp_name: empName,
                type: leaveType,
                start_date: startDate,
                end_date: endDate,
                duration: durationDays,
                reason: $("leaveReason").value.trim(),
                status: STATUS.pendingManager,
                requested_by: currentUserId,
                timestamp: Date.now()
            });
            if (error) throw error;

            Toast.fire({ icon: 'success', title: 'تم إرسال الطلب لمدير القسم' });
            leaveModal.style.display = "none";
            fetchLeaves();
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: 'error', title: isPermissionError(err) ? 'ليس لديك صلاحية لتنفيذ هذا الإجراء' : 'حدث خطأ أثناء الإرسال' });
        } finally {
            isSubmitting = false;
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalBtnHtml;
        }
    });
}

// 6. جلب طلبات الإجازة
function showMessage(text, kind = "") {
    if (!tableBody) return;
    tableBody.innerHTML = `<tr><td colspan="7" class="empty-cell ${kind}">${esc(text)}</td></tr>`;
}

async function fetchLeaves() {
    if (!tableBody) return;
    showMessage("جاري تحميل البيانات...");

    try {
        let q = supabase.from("leaves").select("*").order("timestamp", { ascending: false });

        if (isEmployee()) {
            q = q.eq("emp_id", currentUserId);
        } else if (isManager()) {
            if (deptEmpIds.length === 0) { allLeaves = []; updateCounts(); render(); return; }
            q = q.in("emp_id", deptEmpIds);
        }

        const { data, error } = await q;
        if (error) throw error;

        allLeaves = (data || []).map(row => ({
            id: row.id,
            empId: row.emp_id,
            empName: row.emp_name,
            type: row.type,
            startDate: row.start_date,
            endDate: row.end_date,
            duration: row.duration,
            reason: row.reason,
            status: row.status,
            requestedBy: row.requested_by,
            timestamp: row.timestamp
        }));

        updateCounts();
        render();

        if (leaveModal.style.display === "flex" && leaveEmpSelect.value) {
            leaveEmpSelect.dispatchEvent(new Event("change"));
        }
    } catch (e) {
        console.error(e);
        showMessage("حدث خطأ أثناء تحميل البيانات!", "error");
    }
}

function updateCounts() {
    let pCount = 0, aCount = 0, rCount = 0;
    allLeaves.forEach(leave => {
        if (leave.status === STATUS.pendingManager || leave.status === STATUS.pendingHR) pCount++;
        else if (leave.status === STATUS.approved) aCount++;
        else if (leave.status === STATUS.rejected) rCount++;
    });
    $("countPending").textContent = pCount;
    $("countApproved").textContent = aCount;
    $("countRejected").textContent = rCount;
}

// 7. العرض والفلترة والبحث
function getVisibleLeaves() {
    const term = (searchInput ? searchInput.value : "").trim().toLowerCase();
    return allLeaves.filter(leave => {
        if (currentStatusFilter !== "all" && leave.status !== currentStatusFilter) return false;
        if (!term) return true;
        return String(leave.empName || "").toLowerCase().includes(term);
    });
}

function statusBadgeHtml(status) {
    switch (status) {
        case STATUS.pendingManager: return `<span class="status-badge st-pending-mgr"><i class="fa-solid fa-clock"></i> بانتظار المدير</span>`;
        case STATUS.pendingHR:      return `<span class="status-badge st-pending-hr"><i class="fa-solid fa-user-tie"></i> بانتظار HR</span>`;
        case STATUS.approved:       return `<span class="status-badge st-approved"><i class="fa-solid fa-check-double"></i> مقبول نهائياً</span>`;
        case STATUS.rejected:       return `<span class="status-badge st-rejected"><i class="fa-solid fa-xmark"></i> مرفوض</span>`;
        default:                    return `<span class="status-badge">${esc(status || '-')}</span>`;
    }
}

function actionsHtml(leave) {
    const id = esc(leave.id);
    const isOwnLeave = String(leave.empId || "") === String(currentUserId || "");
    let html = `<button type="button" class="btn-icon btn-view" data-action="view" data-id="${id}" title="عرض تفاصيل الطلب"><i class="fa-solid fa-eye"></i></button>`;

    if (isManager() && !isOwnLeave && leave.status === STATUS.pendingManager) {
        html += `<button type="button" class="btn-icon btn-approve" data-action="toHR" data-id="${id}" title="موافقة مبدئية وتحويل للـ HR"><i class="fa-solid fa-check"></i></button>`;
        html += `<button type="button" class="btn-icon btn-reject" data-action="reject" data-id="${id}" title="رفض الطلب"><i class="fa-solid fa-xmark"></i></button>`;
    } else if (isHRAdmin() && (currentUserRole === "admin" || !isOwnLeave) && (leave.status === STATUS.pendingHR || leave.status === STATUS.pendingManager)) {
        html += `<button type="button" class="btn-icon btn-approve" data-action="approve" data-id="${id}" title="اعتماد نهائي (تخصم من الرصيد)"><i class="fa-solid fa-check-double"></i></button>`;
        html += `<button type="button" class="btn-icon btn-reject" data-action="reject" data-id="${id}" title="رفض الطلب"><i class="fa-solid fa-xmark"></i></button>`;
    }

    if (currentUserRole === "admin") {
        html += `<button type="button" class="btn-icon btn-delete" data-action="delete" data-id="${id}" title="حذف السجل نهائياً"><i class="fa-solid fa-trash"></i></button>`;
    }
    return html;
}

function renderTable(data) {
    if (!tableBody) return;
    if (data.length === 0) {
        showMessage(allLeaves.length === 0 ? "لا توجد طلبات إجازة مسجلة." : "لا توجد نتائج مطابقة للبحث.");
        return;
    }

    tableBody.innerHTML = data.map(leave => `
        <tr>
            <td style="font-weight: 800; color: var(--text-main);">${esc(leave.empName)}</td>
            <td style="font-size: 13px;">${esc(leave.type)}</td>
            <td style="text-align: center; font-weight: 800; color: var(--primary);">${esc(leave.duration)}</td>
            <td dir="ltr">${esc(leave.startDate)}</td>
            <td dir="ltr">${esc(leave.endDate)}</td>
            <td>${statusBadgeHtml(leave.status)}</td>
            <td><div class="actions-cell">${actionsHtml(leave)}</div></td>
        </tr>`).join("");
}

function render() { renderTable(getVisibleLeaves()); }

filterTabs.forEach(btn => {
    btn.addEventListener("click", () => {
        filterTabs.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        currentStatusFilter = btn.getAttribute("data-filter");
        render();
    });
});
if (searchInput) searchInput.addEventListener("input", render);

if (tableBody) {
    tableBody.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-action]");
        if (!btn) return;
        const { action, id } = btn.dataset;
        if (action === "view") viewLeave(id);
        else if (action === "toHR") updateStatus(id, STATUS.pendingHR);
        else if (action === "approve") updateStatus(id, STATUS.approved);
        else if (action === "reject") updateStatus(id, STATUS.rejected);
        else if (action === "delete") deleteLeave(id);
    });
}

// 8. عرض تفاصيل الطلب
function viewLeave(id) {
    const leave = allLeaves.find(l => l.id === id);
    if (!leave) return;

    Swal.fire({
        title: `طلب إجازة: ${leave.empName}`,
        html: `
            <div style="text-align:right; font-size:14px; line-height:1.9;">
                <div><strong>النوع:</strong> ${esc(leave.type)}</div>
                <div><strong>المدة:</strong> ${esc(leave.duration)} يوم</div>
                <div dir="ltr" style="text-align:right;"><strong>من:</strong> ${esc(leave.startDate)} &nbsp; <strong>إلى:</strong> ${esc(leave.endDate)}</div>
                <div><strong>الحالة:</strong> ${esc(leave.status)}</div>
                <div style="margin-top:10px;"><strong>السبب / ملاحظات:</strong></div>
                <div style="background:#F8FAFC; border:1px solid var(--border-color); border-radius:8px; padding:10px; margin-top:4px; white-space:pre-wrap;">
                    ${leave.reason ? esc(leave.reason) : "لا يوجد سبب مذكور."}
                </div>
            </div>`,
        confirmButtonText: 'إغلاق'
    });
}

// 9. تغيير حالة الطلب
async function updateStatus(id, newStatus) {
    let confirmText = "";
    let confirmColor = "";

    if (newStatus === STATUS.pendingHR) {
        confirmText = "موافقة مبدئية وتحويل الطلب لمدير الموارد البشرية (HR)؟";
        confirmColor = "#4338CA";
    } else if (newStatus === STATUS.approved) {
        confirmText = "هل أنت متأكد من الاعتماد النهائي؟ سيتم خصم الأيام من رصيد الموظف.";
        confirmColor = "#10B981";
    } else {
        confirmText = "هل أنت متأكد من رفض طلب الإجازة؟";
        confirmColor = "#EF4444";
    }

    const result = await Swal.fire({
        title: 'تأكيد الإجراء',
        text: confirmText,
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: confirmColor,
        cancelButtonColor: '#94A3B8',
        confirmButtonText: 'نعم، تأكيد',
        cancelButtonText: 'إلغاء'
    });
    if (!result.isConfirmed) return;

    try {
        const { error } = await supabase.from("leaves").update({ status: newStatus }).eq("id", id);
        if (error) throw error;

        Toast.fire({ icon: 'success', title: 'تم تغيير الحالة بنجاح' });
        fetchLeaves();
    } catch (err) {
        console.error(err);
        const msg = isPermissionError(err)
            ? 'تعذر التحديث، ربما تم تغيير حالة الطلب بالفعل — حدّث الصفحة'
            : 'حدث خطأ أثناء تحديث الحالة';
        Toast.fire({ icon: 'error', title: msg });
    }
}

// 10. حذف طلب إجازة
async function deleteLeave(id) {
    const result = await Swal.fire({
        title: 'حذف الطلب',
        text: "لا يمكن التراجع عن هذا الإجراء!",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#EF4444',
        cancelButtonColor: '#94A3B8',
        confirmButtonText: 'نعم، احذف',
        cancelButtonText: 'إلغاء'
    });
    if (!result.isConfirmed) return;

    try {
        const { error } = await supabase.from("leaves").delete().eq("id", id);
        if (error) throw error;

        allLeaves = allLeaves.filter(l => l.id !== id);
        updateCounts();
        Toast.fire({ icon: 'success', title: 'تم الحذف' });
        render();
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: 'error', title: isPermissionError(err) ? 'ليس لديك صلاحية للحذف' : 'حدث خطأ' });
    }
}
