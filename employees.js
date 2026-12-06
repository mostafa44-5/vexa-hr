import {
    supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect,
    createAuthUser, isPermissionError
} from './supabase-init.js';

const ALLOWED_ROLES = ["admin", "hr", "manager"];
const NO_ACCESS_REDIRECT = "index.html";
const MIN_PASSWORD_LEN = 8;

const ROLE_META = {
    admin:    { label: 'مسؤول نظام', badge: 'badge-admin' },
    manager:  { label: 'مدير قسم',   badge: 'badge-manager' },
    hr:       { label: 'موظف HR',    badge: 'badge-hr' },
    employee: { label: 'موظف',       badge: 'badge-emp' }
};

const ROLE_OPTIONS = [
    { value: 'employee', label: 'موظف (مستخدم عادي)' },
    { value: 'hr',       label: 'موظف موارد بشرية (HR)' },
    { value: 'manager',  label: 'مدير قسم' },
    { value: 'admin',    label: 'مسؤول نظام (إدارة عليا)', adminOnly: true }
];

const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });
const $ = (id) => document.getElementById(id);

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

const fmtMoney = (n) => Number(n || 0).toLocaleString();

function authErrorMessage(err) {
    const code = String(err?.code || "");
    const msg = String(err?.message || "").toLowerCase();
    if (code === 'user_already_exists' || msg.includes('already registered') || msg.includes('already been registered')) {
        return 'هذا البريد الإلكتروني مستخدم بالفعل';
    }
    if (msg.includes('invalid email') || msg.includes('unable to validate email')) {
        return 'صيغة البريد الإلكتروني غير صحيحة';
    }
    if (msg.includes('password') && (msg.includes('short') || msg.includes('weak') || msg.includes('at least'))) {
        return `كلمة المرور ضعيفة، استخدم ${MIN_PASSWORD_LEN} أحرف على الأقل`;
    }
    return 'حدث خطأ أثناء إنشاء حساب الدخول';
}

function roleBadgeHtml(role) {
    const meta = ROLE_META[role] || ROLE_META.employee;
    return `<span class="badge ${meta.badge}">${esc(meta.label)}</span>`;
}

function populateRoleSelect(selectEl, includeAdminOption) {
    selectEl.innerHTML = ROLE_OPTIONS
        .filter(o => !o.adminOnly || includeAdminOption)
        .map(o => `<option value="${o.value}">${esc(o.label)}</option>`)
        .join("");
}

const tableBody = $("employeesTableBody");
const searchInput = $("searchInput");
const filterBtns = document.querySelectorAll(".filter-btn");

const employeeModal = $("employeeModal");
const openAddModalBtn = $("openAddModalBtn");
const closeModalBtn = $("closeModalBtn");
const employeeForm = $("employeeForm");
const passwordGroup = $("passwordGroup");
const emailHint = $("emailHint");
const modalTitle = $("modalTitle");

let currentUserId = null;
let currentUserRole = "";
let currentUserDept = "";
let allEmployees = [];
let currentRoleFilter = "all";
let isSubmitting = false;

const isAdmin = () => currentUserRole === "admin";
const isHR = () => currentUserRole === "hr";
const isManager = () => currentUserRole === "manager";
const canCreateOrEdit = () => isAdmin() || isHR();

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

        currentUserId = user.id;
        currentUserRole = data.role;
        currentUserDept = data.department || "";

        if (!ALLOWED_ROLES.includes(currentUserRole)) {
            await Swal.fire({ icon: 'error', title: 'غير مصرح', text: 'ليس لديك صلاحية لعرض هذه الصفحة.', confirmButtonText: 'حسناً' });
            window.location.replace(NO_ACCESS_REDIRECT);
            return;
        }

        if (isManager()) {
            document.querySelectorAll('.nav-links a').forEach(link => {
                if (link.href.includes('payroll.html') && link.parentElement) link.parentElement.style.display = 'none';
            });
            if (openAddModalBtn) openAddModalBtn.style.display = 'none';
            document.querySelector('.table-section table')?.classList.add('hide-salary');
        }

        if (isManager() && !currentUserDept) {
            showMessage("قسمك غير محدد في بياناتك، يرجى مراجعة مسؤول النظام.", "error");
            return;
        }

        fetchEmployees();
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
function openAddModal() {
    if (!canCreateOrEdit()) return;
    employeeForm.reset();
    $("empId").value = "";
    $("empEmail").disabled = false;
    emailHint.style.display = "none";
    passwordGroup.style.display = "block";
    $("empPassword").required = true;
    populateRoleSelect($("empRole"), isAdmin());
    modalTitle.textContent = "إضافة موظف جديد";
    employeeModal.style.display = "flex";
    $("empName").focus();
}

function openEditModal(id) {
    const emp = allEmployees.find(e => e.id === id);
    if (!emp) return;
    if (emp.role === "admin" && !isAdmin()) {
        Toast.fire({ icon: 'warning', title: 'فقط مسؤول النظام يمكنه تعديل بيانات مسؤولي النظام' });
        return;
    }

    employeeForm.reset();
    $("empId").value = emp.id;
    $("empName").value = emp.name || "";
    $("empEmail").value = emp.email || "";
    $("empEmail").disabled = true;
    emailHint.style.display = "block";
    $("empDepartment").value = emp.department || "";
    $("empJobTitle").value = emp.jobTitle || "";
    $("empSalary").value = emp.salary ?? "";
    passwordGroup.style.display = "none";
    $("empPassword").required = false;
    $("empPassword").value = "";
    populateRoleSelect($("empRole"), isAdmin());
    $("empRole").value = emp.role || "employee";
    modalTitle.textContent = "تعديل بيانات الموظف";
    employeeModal.style.display = "flex";
}

function closeModal() { employeeModal.style.display = "none"; }

if (openAddModalBtn) openAddModalBtn.addEventListener("click", openAddModal);
if (closeModalBtn) closeModalBtn.addEventListener("click", closeModal);
window.addEventListener("click", (e) => { if (e.target === employeeModal) closeModal(); });
window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

// 3. جلب الموظفين
function colCount() { return isManager() ? 6 : 7; }

function showMessage(text, kind = "") {
    if (!tableBody) return;
    tableBody.innerHTML = `<tr><td colspan="${colCount()}" class="empty-cell ${kind}">${esc(text)}</td></tr>`;
}

async function fetchEmployees() {
    if (!tableBody) return;
    showMessage("جاري تحميل البيانات...");

    try {
        const columns = isManager()
            ? "id, name, department, job_title, email, role, created_at"
            : "id, name, department, job_title, email, role, salary, created_at";

        const table = isManager() ? "employees_directory" : "employees";
        let q = supabase.from(table).select(columns).order("created_at", { ascending: false });
        if (isManager()) q = q.eq("department", currentUserDept);

        const { data, error } = await q;
        if (error) throw error;

        allEmployees = (data || []).map(row => {
            const emp = {
                id: row.id,
                name: row.name,
                department: row.department,
                jobTitle: row.job_title,
                email: row.email,
                role: row.role,
                createdAt: row.created_at
            };
            if (!isManager()) emp.salary = row.salary;
            return emp;
        });

        render();
    } catch (e) {
        console.error(e);
        showMessage("حدث خطأ أثناء تحميل البيانات!", "error");
    }
}

// 4. العرض والبحث والفلترة
function getVisibleEmployees() {
    const term = (searchInput ? searchInput.value : "").trim().toLowerCase();
    return allEmployees.filter(emp => {
        if (currentRoleFilter !== "all" && emp.role !== currentRoleFilter) return false;
        if (!term) return true;
        return [emp.name, emp.department, emp.jobTitle, emp.email]
            .some(v => String(v || "").toLowerCase().includes(term));
    });
}

function actionsHtml(emp) {
    const canEditThis = isAdmin() || (isHR() && emp.role !== "admin");
    const canDeleteThis = isAdmin() && emp.id !== currentUserId;

    if (!canEditThis && !canDeleteThis) {
        return `<span style="font-size:12px; color:var(--text-muted);">للقراءة فقط</span>`;
    }

    let html = "";
    if (canEditThis) html += `<button type="button" class="btn-icon btn-edit" data-action="edit" data-id="${esc(emp.id)}" title="تعديل"><i class="fa-solid fa-pen-to-square"></i></button>`;
    if (canDeleteThis) html += `<button type="button" class="btn-icon btn-delete" data-action="delete" data-id="${esc(emp.id)}" title="حذف"><i class="fa-solid fa-trash"></i></button>`;
    return html;
}

function renderTable(data) {
    if (!tableBody) return;

    if (data.length === 0) {
        showMessage(allEmployees.length === 0 ? "لا يوجد موظفين مسجلين." : "لا توجد نتائج مطابقة.");
        return;
    }

    tableBody.innerHTML = data.map(emp => `
        <tr>
            <td style="font-weight:bold; color:var(--text-main);">${esc(emp.name)}</td>
            <td>${esc(emp.department || '-')}</td>
            <td>${esc(emp.jobTitle || '-')}</td>
            <td dir="ltr">${esc(emp.email || '-')}</td>
            <td>${roleBadgeHtml(emp.role)}</td>
            ${isManager() ? '' : `<td class="col-salary" dir="ltr" style="color:var(--success); font-weight:bold;">${esc(fmtMoney(emp.salary))}</td>`}
            <td class="actions-cell">${actionsHtml(emp)}</td>
        </tr>`).join("");
}

function render() { renderTable(getVisibleEmployees()); }

if (searchInput) searchInput.addEventListener("input", render);
filterBtns.forEach(btn => {
    btn.addEventListener("click", () => {
        filterBtns.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        currentRoleFilter = btn.getAttribute("data-filter");
        render();
    });
});

if (tableBody) {
    tableBody.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-action]");
        if (!btn) return;
        const { action, id } = btn.dataset;
        if (action === "edit") openEditModal(id);
        else if (action === "delete") handleDelete(id);
    });
}

// 5. إضافة / تعديل موظف
if (employeeForm) {
    employeeForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (isSubmitting) return;

        if (!canCreateOrEdit()) {
            Toast.fire({ icon: 'warning', title: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
            return;
        }

        const id = $("empId").value;
        const name = $("empName").value.trim();
        const department = $("empDepartment").value.trim();
        const jobTitle = $("empJobTitle").value.trim();
        const salary = Number($("empSalary").value);
        const role = $("empRole").value;
        const email = $("empEmail").value.trim();
        const password = $("empPassword").value;

        if (!name || !department || !jobTitle || !email) {
            Toast.fire({ icon: 'warning', title: 'من فضلك أكمل كل الحقول المطلوبة' });
            return;
        }
        if (!Number.isFinite(salary) || salary < 0) {
            Toast.fire({ icon: 'warning', title: 'قيمة الراتب غير صحيحة' });
            return;
        }
        if (role === "admin" && !isAdmin()) {
            Toast.fire({ icon: 'warning', title: 'فقط مسؤول النظام يمكنه منح صلاحية مسؤول النظام' });
            return;
        }
        if (!id && password.length < MIN_PASSWORD_LEN) {
            Toast.fire({ icon: 'warning', title: `كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD_LEN} أحرف` });
            return;
        }

        if (id) {
            const targetForEdit = allEmployees.find(x => x.id === id);
            if (targetForEdit && targetForEdit.role === "admin" && !isAdmin()) {
                Toast.fire({ icon: 'warning', title: 'فقط مسؤول النظام يمكنه تعديل بيانات مسؤولي النظام' });
                return;
            }
        }

        const empData = {
            name,
            department,
            job_title: jobTitle,
            title: jobTitle,
            salary,
            base_salary: salary,
            role,
            updated_at: Date.now()
        };

        const submitBtn = employeeForm.querySelector("button[type='submit']");
        const originalBtnText = submitBtn.textContent;

        isSubmitting = true;
        submitBtn.disabled = true;

        try {
            if (id) {
                submitBtn.textContent = "جاري الحفظ...";
                const { error } = await supabase.from("employees").update(empData).eq("id", id);
                if (error) throw error;
                Toast.fire({ icon: 'success', title: 'تم التحديث بنجاح!' });
            } else {
                submitBtn.textContent = "جاري إنشاء الحساب...";
                let uid;
                try {
                    uid = await createAuthUser(email, password, role);
                } catch (authErr) {
                    console.error(authErr);
                    Toast.fire({ icon: 'error', title: authErrorMessage(authErr) });
                    return;
                }

                submitBtn.textContent = "جاري حفظ البيانات...";
                const insertPayload = {
                    id: uid,
                    ...empData,
                    email,
                    created_at: Date.now(),
                    created_by: currentUserId
                };

                try {
                    const { error } = await supabase.from("employees").insert(insertPayload);
                    if (error) throw error;
                } catch (profileErr) {
                    console.error("insert failed after auth user created, uid:", uid, profileErr);
                    await Swal.fire({
                        icon: 'warning',
                        title: 'تم إنشاء حساب الدخول لكن فشل حفظ الملف الوظيفي',
                        text: `تم إنشاء الحساب بالبريد ${email} لكن حدث خطأ أثناء حفظ بياناته. يرجى مراجعة مسؤول النظام (UID: ${uid}).`
                    });
                    return;
                }

                await Swal.fire({
                    icon: 'success',
                    title: 'تم إنشاء حساب الموظف',
                    html: `شارك بيانات الدخول التالية مع الموظف بأمان:<br><br>
                           <strong>البريد:</strong> <span dir="ltr">${esc(email)}</span><br>
                           <strong>كلمة المرور المؤقتة:</strong> <span dir="ltr">${esc(password)}</span><br><br>
                           <small>لن يتم حفظ كلمة المرور في النظام، فاحرص على نسخها الآن قبل إغلاق هذه الرسالة.</small>`,
                    confirmButtonText: 'تم'
                });
            }

            closeModal();
            fetchEmployees();
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: 'error', title: isPermissionError(err) ? 'ليس لديك صلاحية لتنفيذ هذا الإجراء' : 'حدث خطأ!' });
        } finally {
            isSubmitting = false;
            submitBtn.disabled = false;
            submitBtn.textContent = originalBtnText;
        }
    });
}

// 6. حذف موظف
async function handleDelete(id) {
    const emp = allEmployees.find(e => e.id === id);
    if (!emp) return;

    if (id === currentUserId) {
        Toast.fire({ icon: 'warning', title: 'لا يمكنك حذف حسابك الخاص' });
        return;
    }
    if (emp.role === "admin" && !isAdmin()) {
        Toast.fire({ icon: 'warning', title: 'فقط مسؤول النظام يمكنه حذف مسؤولي النظام' });
        return;
    }

    const result = await Swal.fire({
        title: 'هل أنت متأكد؟',
        text: `سيتم حذف ملف (${emp.name}) من النظام. لن يُحذف حساب دخوله تلقائياً، وسيبقى بإمكانه الدخول حتى تحذفه يدوياً من صفحة Authentication في Supabase.`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#EF4444',
        cancelButtonColor: '#94A3B8',
        confirmButtonText: 'نعم، احذف',
        cancelButtonText: 'إلغاء'
    });
    if (!result.isConfirmed) return;

    try {
        const { error } = await supabase.from("employees").delete().eq("id", id);
        if (error) throw error;

        allEmployees = allEmployees.filter(e => e.id !== id);
        Toast.fire({ icon: 'success', title: 'تم الحذف!' });
        render();
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: 'error', title: isPermissionError(err) ? 'ليس لديك صلاحية للحذف' : 'حدث خطأ أثناء الحذف' });
    }
}
