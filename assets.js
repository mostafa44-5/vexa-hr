import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect } from './supabase-init.js';

const $ = (id) => document.getElementById(id);
const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

const todayStr = () => new Date().toLocaleDateString('en-CA');
const RETURNED = "تم الرد";
const WITH_EMP = "مع الموظف";

const assetModal = $("assetModal");
const openAssetModalBtn = $("openAssetModalBtn");
const closeAssetModal = $("closeAssetModal");
const assetForm = $("assetForm");
const assetEmpSelect = $("assetEmp");
const tableBody = $("assetsTableBody");
const searchInput = $("searchInput");
const statusFilter = $("statusFilter");

let currentUserId = null;
let currentUserName = "";
let currentUserRole = "";
let currentUserDept = "";
let employees = [];
let deptEmpIds = new Set();
let assets = [];
let isSubmitting = false;

const isManager = () => currentUserRole === "manager";
const isAdminOrHR = () => currentUserRole === "admin" || currentUserRole === "hr";
const canAccessAssets = () => isAdminOrHR() || isManager();

// 1. التحقق من الصلاحيات
(async () => {
    try {
        const user = await getSessionUser();
        if (!user) { window.location.replace("login.html"); return; }

        const data = await getEmployeeProfile(user.id);
        if (!data) {
            showMessage("لا توجد صلاحية للوصول لهذه الصفحة.", "error");
            if (openAssetModalBtn) openAssetModalBtn.disabled = true;
            return;
        }

        currentUserId = user.id;
        currentUserName = data.name || "";
        currentUserRole = data.role;
        currentUserDept = data.department || "";

        if (!canAccessAssets()) {
            window.location.replace("index.html");
            return;
        }

        const canSeePayroll = ["admin", "hr"].includes(currentUserRole);
        if (!canSeePayroll) {
            document.querySelectorAll('.nav-links a').forEach(link => {
                if (link.href.includes('payroll.html') && link.parentElement) link.parentElement.style.display = 'none';
            });
        }

        if ($("assetDate")) $("assetDate").value = todayStr();

        await loadEmployees();
        await fetchAssets();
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
function openModal() {
    assetModal.style.display = "flex";
    if (assetEmpSelect) assetEmpSelect.focus();
}
function closeModal() { assetModal.style.display = "none"; }

if (openAssetModalBtn) openAssetModalBtn.addEventListener("click", openModal);
if (closeAssetModal) closeAssetModal.addEventListener("click", closeModal);
window.addEventListener("click", (e) => { if (e.target === assetModal) closeModal(); });
window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

// 3. الموظفين
async function loadEmployees() {
    try {
        let q = supabase.from("employees_directory").select("id, name, department, role");
        if (isManager()) q = q.eq("department", currentUserDept);

        const { data, error } = await q;
        if (error) throw error;

        employees = [];
        deptEmpIds = new Set();

        (data || []).forEach(emp => {
            if (emp.role === "admin") return;
            if (isManager() && emp.department === currentUserDept) deptEmpIds.add(emp.id);
            if (isManager() && emp.department !== currentUserDept) return;
            employees.push({ id: emp.id, name: emp.name || "بدون اسم" });
        });

        employees.sort((a, b) => a.name.localeCompare(b.name, 'ar'));

        assetEmpSelect.innerHTML = '<option value="">-- اختر الموظف --</option>' +
            employees.map(e => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join("");
    } catch (e) {
        console.error(e);
        assetEmpSelect.innerHTML = '<option value="">تعذر تحميل الموظفين</option>';
    }
}

// 4. إضافة عهدة جديدة
if (assetForm) {
    assetForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (isSubmitting) return;

        const emp = employees.find(x => x.id === assetEmpSelect.value);
        const type = $("assetType").value;
        const desc = $("assetDesc").value.trim();
        const date = $("assetDate").value;

        if (!emp || !desc || !date) {
            Toast.fire({ icon: 'warning', title: 'من فضلك أكمل كل البيانات' });
            return;
        }

        const dup = assets.find(a => a.status !== RETURNED && String(a.desc || "").trim().toLowerCase() === desc.toLowerCase());
        if (dup) {
            Swal.fire({
                icon: 'error',
                title: 'عهدة مسجلة بالفعل',
                text: `هذه العهدة مسجلة على (${dup.empName}) ولم يتم ردها بعد.`,
                confirmButtonText: 'حسناً'
            });
            return;
        }

        const submitBtn = assetForm.querySelector("button[type='submit']");
        isSubmitting = true;
        submitBtn.disabled = true;

        try {
            const payload = {
                emp_id: emp.id,
                emp_name: emp.name,
                type,
                description: desc,
                date,
                status: WITH_EMP,
                created_by: currentUserId,
                created_by_name: currentUserName,
                timestamp: Date.now()
            };

            const { data, error } = await supabase
                .from("assets")
                .insert(payload)
                .select()
                .single();
            if (error) throw error;

            assets.unshift(mapAssetRow(data));

            Toast.fire({ icon: 'success', title: 'تم تسجيل العهدة بنجاح' });
            assetForm.reset();
            $("assetDate").value = todayStr();
            closeModal();
            render();
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء الإضافة' });
        } finally {
            isSubmitting = false;
            submitBtn.disabled = false;
        }
    });
}

function mapAssetRow(row) {
    return {
        id: row.id,
        empId: row.emp_id,
        empName: row.emp_name,
        type: row.type,
        desc: row.description,
        date: row.date,
        status: row.status,
        returnDate: row.return_date,
        createdBy: row.created_by,
        createdByName: row.created_by_name,
        returnedBy: row.returned_by,
        returnedByName: row.returned_by_name,
        timestamp: row.timestamp
    };
}

// 5. جلب وعرض العهد
function showMessage(text, kind = "") {
    if (!tableBody) return;
    tableBody.innerHTML = `<tr><td colspan="6" class="empty-cell ${kind}">${esc(text)}</td></tr>`;
}

async function fetchAssets() {
    showMessage("جاري تحميل البيانات...");
    try {
        const { data, error } = await supabase
            .from("assets")
            .select("*")
            .order("timestamp", { ascending: false });
        if (error) throw error;

        assets = (data || [])
            .map(mapAssetRow)
            .filter(asset => !isManager() || deptEmpIds.has(asset.empId));

        render();
    } catch (e) {
        console.error(e);
        showMessage("حدث خطأ أثناء تحميل العهد!", "error");
    }
}

function getFiltered() {
    const term = searchInput ? searchInput.value.trim().toLowerCase() : "";
    const status = statusFilter ? statusFilter.value : "all";

    return assets.filter(a => {
        const returned = a.status === RETURNED;
        if (status === "active" && returned) return false;
        if (status === "returned" && !returned) return false;
        if (!term) return true;
        return [a.empName, a.type, a.desc].some(v => String(v || "").toLowerCase().includes(term));
    });
}

function updateSummary() {
    const returned = assets.filter(a => a.status === RETURNED).length;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set("statTotal", assets.length);
    set("statActive", assets.length - returned);
    set("statReturned", returned);
}

function render() {
    updateSummary();
    if (!tableBody) return;

    const list = getFiltered();
    if (list.length === 0) {
        showMessage(assets.length === 0 ? "لا توجد عهد مسجلة حتى الآن" : "لا توجد نتائج مطابقة للبحث");
        return;
    }

    tableBody.innerHTML = list.map(asset => {
        const id = esc(asset.id);
        const returned = asset.status === RETURNED;

        const badge = returned
            ? `<span class="badge badge-returned"><i class="fa-solid fa-check"></i> تم الرد للخزينة</span>` +
              (asset.returnDate ? `<div dir="ltr" style="font-size:11px; color:var(--text-muted); margin-top:4px;">${esc(asset.returnDate)}</div>` : "")
            : `<span class="badge badge-active"><i class="fa-solid fa-user-lock"></i> مع الموظف</span>`;

        const returnBtn = returned ? "" :
            `<button type="button" class="btn-return" data-action="return" data-id="${id}" title="تأكيد استلام العهدة من الموظف"><i class="fa-solid fa-rotate-left"></i> استلام</button>`;
        const deleteBtn =
            `<button type="button" class="btn-del" data-action="delete" data-id="${id}" title="حذف السجل"><i class="fa-solid fa-trash"></i></button>`;

        return `
            <tr>
                <td style="font-weight:bold; color:var(--text-main);">${esc(asset.empName)}</td>
                <td>${esc(asset.type)}</td>
                <td dir="ltr" style="font-size:13px;">${esc(asset.desc)}</td>
                <td dir="ltr" style="font-size:13px;">${esc(asset.date)}</td>
                <td>${badge}</td>
                <td class="actions-cell">${returnBtn}${deleteBtn}</td>
            </tr>`;
    }).join("");
}

if (searchInput) searchInput.addEventListener("input", render);
if (statusFilter) statusFilter.addEventListener("change", render);

if (tableBody) {
    tableBody.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-action]");
        if (!btn) return;
        if (btn.dataset.action === "return") returnAsset(btn.dataset.id);
        else if (btn.dataset.action === "delete") deleteAsset(btn.dataset.id);
    });
}

// 6. استلام وحذف العهدة
async function returnAsset(id) {
    const asset = assets.find(a => a.id === id);
    if (!asset || asset.status === RETURNED) return;

    const result = await Swal.fire({
        title: 'تأكيد الاستلام',
        text: `هل تم استلام العهدة من ${asset.empName} بحالة سليمة؟`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#10B981',
        cancelButtonColor: '#94A3B8',
        confirmButtonText: 'نعم، تم الاستلام',
        cancelButtonText: 'إلغاء'
    });
    if (!result.isConfirmed) return;

    try {
        const dbUpdate = {
            status: RETURNED,
            return_date: todayStr(),
            returned_by: currentUserId,
            returned_by_name: currentUserName
        };
        const { error } = await supabase.from("assets").update(dbUpdate).eq("id", id);
        if (error) throw error;

        Object.assign(asset, {
            status: RETURNED,
            returnDate: dbUpdate.return_date,
            returnedBy: currentUserId,
            returnedByName: currentUserName
        });
        Toast.fire({ icon: 'success', title: 'تم تحديث حالة العهدة' });
        render();
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: 'error', title: 'حدث خطأ' });
    }
}

async function deleteAsset(id) {
    const asset = assets.find(a => a.id === id);
    if (!asset) return;

    const result = await Swal.fire({
        title: 'تأكيد الحذف',
        text: `هل تريد حذف سجل عهدة (${asset.type}) الخاصة بـ ${asset.empName} نهائياً؟`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#EF4444',
        cancelButtonColor: '#94A3B8',
        confirmButtonText: 'نعم، احذف',
        cancelButtonText: 'إلغاء'
    });
    if (!result.isConfirmed) return;

    try {
        const { error } = await supabase.from("assets").delete().eq("id", id);
        if (error) throw error;

        assets = assets.filter(a => a.id !== id);
        Toast.fire({ icon: 'success', title: 'تم الحذف بنجاح' });
        render();
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: 'error', title: 'حدث خطأ' });
    }
}
