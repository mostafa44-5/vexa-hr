import {
    supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect,
    isPermissionError, isDuplicateError
} from './supabase-init.js';

const ALLOWED_ROLES = ["admin", "hr", "manager", "employee"];
const CAN_ADD_ROLES = ["admin", "hr", "manager"];
const NO_ACCESS_REDIRECT = "index.html";
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const GRADE_TIERS = [
    { min: 90, label: 'ممتاز',              badge: 'score-excellent', color: '#059669', border: '#D1FAE5' },
    { min: 75, label: 'جيد جداً',           badge: 'score-good',      color: '#4338CA', border: '#E0E7FF' },
    { min: 60, label: 'جيد',                badge: 'score-avg',       color: '#D97706', border: '#FEF3C7' },
    { min: 0,  label: 'ضعيف (بحاجة لتطوير)', badge: 'score-poor',      color: '#DC2626', border: '#FEE2E2' }
];
function gradeFor(percent) { return GRADE_TIERS.find(t => percent >= t.min); }

const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });
const $ = (id) => document.getElementById(id);

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

function getCurrentMonth() {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
}

const tableBody = $("evalTableBody");
const searchInput = $("searchInput");
const filterMonthInput = $("filterMonth");

const evalModal = $("evalModal");
const openEvalModalBtn = $("openEvalModalBtn");
const closeModalBtn = $("closeModalBtn");
const evalForm = $("evalForm");
const evalEmpSelect = $("evalEmp");

const viewModal = $("viewModal");
const closeViewBtn = $("closeViewBtn");
const viewContent = $("viewContent");

const sliderIds = { productivity: "scoreProd", time: "scoreTime", quality: "scoreQual", behavior: "scoreBehav" };
const valueIds  = { productivity: "valProd",  time: "valTime",  quality: "valQual",  behavior: "valBehav" };

let currentUserRole = "";
let currentUserDept = "";
let currentUserName = "";
let currentUserId = "";
let allEvaluations = [];
let deptEmpIds = [];
let isSubmitting = false;

const canAdd = () => CAN_ADD_ROLES.includes(currentUserRole);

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
        currentUserName = data.name || "";

        if (!ALLOWED_ROLES.includes(currentUserRole)) {
            await Swal.fire({ icon: 'error', title: 'غير مصرح', text: 'ليس لديك صلاحية لعرض هذه الصفحة.', confirmButtonText: 'حسناً' });
            window.location.replace(NO_ACCESS_REDIRECT);
            return;
        }

        if (currentUserRole === "manager" || currentUserRole === "employee") {
            document.querySelectorAll('.nav-links a').forEach(link => {
                if (link.href.includes('payroll.html') && link.parentElement) link.parentElement.style.display = 'none';
            });
        }

        if (!canAdd() && openEvalModalBtn) openEvalModalBtn.style.display = 'none';

        if (currentUserRole === "manager") {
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

        const currentMonth = getCurrentMonth();
        if (filterMonthInput) filterMonthInput.value = currentMonth;

        if (canAdd()) fetchEmployeesForSelect();
        fetchEvaluations(currentMonth);
    } catch (e) {
        console.error("Evaluation page initialization error:", e);
        showMessage("تعذر تحميل الصفحة، حاول تحديثها.", "error");
        Toast.fire({ icon: 'error', title: 'تعذر تحميل بيانات المستخدم' });
    }
})();

const logoutBtn = $("adminLogoutBtn");
if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
        e.preventDefault();
        signOutAndRedirect();
    });
}

// 2. أشرطة التقييم (Sliders)
function getScores() {
    const clamp = (v) => Math.min(10, Math.max(0, parseInt(v, 10) || 0));
    const productivity = clamp($(sliderIds.productivity).value);
    const time = clamp($(sliderIds.time).value);
    const quality = clamp($(sliderIds.quality).value);
    const behavior = clamp($(sliderIds.behavior).value);
    const total = productivity + time + quality + behavior;
    const percent = Math.round((total / 40) * 100);
    return { productivity, time, quality, behavior, percent };
}

function updateScoreDisplay() {
    const s = getScores();
    $(valueIds.productivity).textContent = `${s.productivity}/10`;
    $(valueIds.time).textContent = `${s.time}/10`;
    $(valueIds.quality).textContent = `${s.quality}/10`;
    $(valueIds.behavior).textContent = `${s.behavior}/10`;

    const g = gradeFor(s.percent);
    $("totalScorePercent").textContent = `${s.percent}%`;
    const gradeEl = $("totalGrade");
    gradeEl.textContent = g.label;
    gradeEl.style.color = g.color;
    gradeEl.style.borderColor = g.border;
}

function resetSliders() {
    Object.values(sliderIds).forEach(id => { const el = $(id); if (el) el.value = 5; });
    updateScoreDisplay();
}

Object.values(sliderIds).forEach(id => {
    const el = $(id);
    if (el) el.addEventListener("input", updateScoreDisplay);
});

// 3. النافذة المنبثقة
if (openEvalModalBtn) {
    openEvalModalBtn.addEventListener("click", () => {
        if (!canAdd()) return;
        evalForm.reset();
        $("evalMonth").value = filterMonthInput.value || getCurrentMonth();
        resetSliders();
        evalModal.style.display = "flex";
        evalEmpSelect.focus();
    });
}
if (closeModalBtn) closeModalBtn.addEventListener("click", () => evalModal.style.display = "none");
if (closeViewBtn) closeViewBtn.addEventListener("click", () => viewModal.style.display = "none");
window.addEventListener("click", (e) => {
    if (e.target === evalModal) evalModal.style.display = "none";
    if (e.target === viewModal) viewModal.style.display = "none";
});
window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    evalModal.style.display = "none";
    viewModal.style.display = "none";
});

// 4. قائمة الموظفين المتاحين للتقييم
async function fetchEmployeesForSelect() {
    if (!evalEmpSelect || !canAdd()) return;
    try {
        let q = supabase.from("employees_directory").select("id, name, department, role");
        if (currentUserRole === "manager") q = q.eq("department", currentUserDept);

        const { data, error } = await q;
        if (error) throw error;

        let options = '<option value="">-- اختر الموظف --</option>';
        (data || []).forEach(emp => {
            if (emp.role === 'admin' || emp.id === currentUserId) return;
            options += `<option value="${esc(emp.id)}" data-dept="${esc(emp.department || '-')}">${esc(emp.name || 'موظف بدون اسم')}</option>`;
        });
        evalEmpSelect.innerHTML = options;
    } catch (e) {
        console.error("fetchEmployeesForSelect error:", e);
        evalEmpSelect.innerHTML = '<option value="">تعذر تحميل الموظفين</option>';
        Toast.fire({ icon: 'error', title: 'تعذر تحميل قائمة الموظفين' });
    }
}

// 5. إرسال تقييم جديد
if (evalForm) {
    evalForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (isSubmitting) return;
        if (!canAdd()) {
            Toast.fire({ icon: 'error', title: 'ليس لديك صلاحية لإضافة تقييم' });
            return;
        }

        const empId = evalEmpSelect.value;
        const selectedOption = evalEmpSelect.options[evalEmpSelect.selectedIndex];
        const evalMonth = $("evalMonth").value;

        if (!empId || !selectedOption || !MONTH_RE.test(evalMonth)) {
            Toast.fire({ icon: 'warning', title: 'يرجى اختيار الموظف وشهر التقييم' });
            return;
        }
        if (currentUserRole === "manager" && !deptEmpIds.includes(empId)) {
            Toast.fire({ icon: 'error', title: 'لا يمكنك تقييم موظف خارج قسمك' });
            return;
        }

        const empName = selectedOption.textContent.trim();
        const empDept = selectedOption.getAttribute("data-dept") || "-";
        const scores = getScores();
        const grade = gradeFor(scores.percent).label;

        const submitBtn = evalForm.querySelector("button[type='submit']");
        const originalBtnHtml = submitBtn.innerHTML;
        isSubmitting = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "جاري الحفظ...";

        try {
            const evalId = `${empId}_${evalMonth}`;
            const { error } = await supabase.from("evaluations").insert({
                id: evalId,
                emp_id: empId,
                emp_name: empName,
                emp_dept: empDept,
                month: evalMonth,
                evaluator_name: currentUserName,
                evaluator_id: currentUserId,
                scores: {
                    productivity: scores.productivity,
                    time: scores.time,
                    quality: scores.quality,
                    behavior: scores.behavior
                },
                percent: scores.percent,
                grade,
                notes: $("evalNotes").value.trim(),
                timestamp: Date.now()
            });
            if (error) throw error;

            Toast.fire({ icon: 'success', title: 'تم حفظ التقييم بنجاح' });
            evalModal.style.display = "none";
            fetchEvaluations(filterMonthInput.value);
        } catch (err) {
            console.error("Save evaluation error:", err);
            const msg = (isDuplicateError(err) || isPermissionError(err))
                ? 'تم تقييم هذا الموظف في هذا الشهر مسبقاً، أو ليس لديك صلاحية لهذا الإجراء'
                : 'حدث خطأ أثناء حفظ التقييم';
            Toast.fire({ icon: 'error', title: msg });
        } finally {
            isSubmitting = false;
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalBtnHtml;
        }
    });
}

// 6. جلب التقييمات
function showMessage(text, kind = "") {
    if (!tableBody) return;
    tableBody.innerHTML = `<tr><td colspan="7" class="empty-cell ${kind}">${esc(text)}</td></tr>`;
}

async function fetchEvaluations(monthStr) {
    if (!tableBody) return;
    if (!MONTH_RE.test(monthStr || "")) { showMessage("اختر شهراً صحيحاً لعرض البيانات."); return; }

    showMessage("جاري تحميل البيانات...");

    try {
        let q = supabase.from("evaluations").select("*").eq("month", monthStr).order("percent", { ascending: false });

        if (currentUserRole === "employee") {
            q = q.eq("emp_id", currentUserId);
        } else if (currentUserRole === "manager") {
            if (deptEmpIds.length === 0) { allEvaluations = []; render(); return; }
            q = q.in("emp_id", deptEmpIds);
        }

        const { data, error } = await q;
        if (error) throw error;

        allEvaluations = (data || []).map(row => ({
            id: row.id,
            empId: row.emp_id,
            empName: row.emp_name,
            empDept: row.emp_dept,
            month: row.month,
            evaluatorName: row.evaluator_name,
            evaluatorId: row.evaluator_id,
            scores: row.scores || {},
            percent: row.percent,
            grade: row.grade,
            notes: row.notes,
            timestamp: row.timestamp
        }));

        render();
    } catch (e) {
        console.error("fetchEvaluations error:", e);
        showMessage("حدث خطأ أثناء تحميل التقييمات!", "error");
    }
}

// 7. العرض والبحث
function getVisibleEvaluations() {
    const term = (searchInput ? searchInput.value : "").trim().toLowerCase();
    if (!term) return allEvaluations;
    return allEvaluations.filter(ev =>
        String(ev.empName || "").toLowerCase().includes(term) ||
        String(ev.grade || "").toLowerCase().includes(term) ||
        String(ev.empDept || "").toLowerCase().includes(term));
}

function actionsHtml(ev) {
    let html = `<button type="button" class="btn-icon btn-view" data-action="view" data-id="${esc(ev.id)}" title="عرض التفاصيل" aria-label="عرض التفاصيل"><i class="fa-solid fa-eye"></i></button>`;
    if (currentUserRole === "admin" || (currentUserRole === "manager" && ev.evaluatorId === currentUserId)) {
        html += `<button type="button" class="btn-icon btn-delete" data-action="delete" data-id="${esc(ev.id)}" title="حذف التقييم" aria-label="حذف التقييم"><i class="fa-solid fa-trash"></i></button>`;
    }
    return html;
}

function renderTable(data) {
    if (!tableBody) return;
    if (data.length === 0) {
        showMessage(allEvaluations.length === 0 ? "لا توجد تقييمات مسجلة في هذا الشهر." : "لا توجد نتائج مطابقة للبحث.");
        return;
    }

    tableBody.innerHTML = data.map(ev => {
        const percent = Number(ev.percent) || 0;
        const badgeClass = gradeFor(percent).badge;
        return `
            <tr>
                <td style="font-weight: 800; color: var(--text-main);">${esc(ev.empName || '-')}</td>
                <td>${esc(ev.empDept || '-')}</td>
                <td dir="ltr">${esc(ev.month || '-')}</td>
                <td style="text-align: center;"><span class="score-badge ${badgeClass}">${percent}%</span></td>
                <td style="font-weight: 700;">${esc(ev.grade || '-')}</td>
                <td style="font-size: 13px; color: var(--text-muted);"><i class="fa-solid fa-user-pen"></i> ${esc(ev.evaluatorName || '-')}</td>
                <td><div class="actions-cell" style="justify-content: center;">${actionsHtml(ev)}</div></td>
            </tr>`;
    }).join("");
}

function render() { renderTable(getVisibleEvaluations()); }

if (filterMonthInput) {
    filterMonthInput.addEventListener("change", (e) => {
        if (MONTH_RE.test(e.target.value)) fetchEvaluations(e.target.value);
        else showMessage("اختر شهراً صحيحاً لعرض البيانات.");
    });
}
if (searchInput) searchInput.addEventListener("input", render);

if (tableBody) {
    tableBody.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-action]");
        if (!btn) return;
        const { action, id } = btn.dataset;
        if (action === "view") viewEval(id);
        else if (action === "delete") deleteEval(id);
    });
}

// 8. عرض وحذف تقييم
function viewEval(id) {
    const ev = allEvaluations.find(e => e.id === id);
    if (!ev) return;

    $("vEmpName").textContent = ev.empName || "-";
    const scores = ev.scores || {};

    const rows = [
        ["الإنتاجية وإنجاز المهام", scores.productivity],
        ["الالتزام بالمواعيد", scores.time],
        ["جودة ودقة العمل", scores.quality],
        ["السلوك والتعاون", scores.behavior]
    ].map(([label, val]) => `
        <li style="display: flex; justify-content: space-between; padding: 10px; border-bottom: 1px solid var(--border-color);">
            <span>${esc(label)}</span> <strong dir="ltr">${Number(val) || 0}/10</strong>
        </li>`).join("");

    viewContent.innerHTML = `
        <div style="background: #F8FAFC; padding: 20px; border-radius: 12px; margin-bottom: 20px; text-align: center;">
            <div style="font-size: 40px; font-weight: 900; color: var(--primary); direction: ltr;">${Number(ev.percent) || 0}%</div>
            <div style="font-weight: 700; font-size: 16px;">${esc(ev.grade || '-')}</div>
            <p style="font-size: 13px; color: var(--text-muted); margin-top: 5px;">تم التقييم بواسطة: ${esc(ev.evaluatorName || '-')}</p>
        </div>

        <h4 style="margin-bottom: 12px;">تفاصيل الدرجات (من 10):</h4>
        <ul style="list-style: none; padding: 0;">${rows}</ul>

        <div style="margin-top: 20px;">
            <h4 style="margin-bottom: 8px;">ملاحظات المقيّم:</h4>
            <div style="background: #FFFBEB; padding: 15px; border-radius: 8px; font-size: 14px; border: 1px solid #FDE68A; white-space: pre-wrap;">
                ${ev.notes ? esc(ev.notes) : "لا توجد ملاحظات إضافية."}
            </div>
        </div>`;

    viewModal.style.display = "flex";
}

async function deleteEval(id) {
    const ev = allEvaluations.find(e => e.id === id);
    if (!ev) return;

    const canDelete = currentUserRole === "admin" || (currentUserRole === "manager" && ev.evaluatorId === currentUserId);
    if (!canDelete) {
        Toast.fire({ icon: 'error', title: 'ليس لديك صلاحية لحذف هذا التقييم' });
        return;
    }

    const result = await Swal.fire({
        title: 'تأكيد الحذف',
        text: `سيتم حذف تقييم (${ev.empName}) لشهر (${ev.month}) نهائياً ولا يمكن استرجاعه.`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#EF4444',
        confirmButtonText: 'احذف',
        cancelButtonText: 'إلغاء'
    });
    if (!result.isConfirmed) return;

    try {
        const { error } = await supabase.from("evaluations").delete().eq("id", id);
        if (error) throw error;

        allEvaluations = allEvaluations.filter(e => e.id !== id);
        Toast.fire({ icon: 'success', title: 'تم الحذف' });
        render();
    } catch (err) {
        console.error("Delete evaluation error:", err);
        Toast.fire({ icon: 'error', title: isPermissionError(err) ? 'ليس لديك صلاحية للحذف' : 'حدث خطأ أثناء الحذف' });
    }
}
