import {
    supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect, uploadFileAndGetUrl,
    validateSafeUrl, parseStorageReference
} from './supabase-init.js';

// ==========================================
// 0. إعدادات وأدوات مساعدة
// ==========================================
const Toast = Swal.mixin({
    toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true
});

const PENDING_LEAVE_STATUSES = ["قيد الانتظار", "بانتظار موافقة المدير"];
const ALLOWED_ROLES = ["admin", "hr", "manager"];
const NO_ACCESS_REDIRECT = "employee-portal.html";
const MAX_DOC_FILE_SIZE = 5 * 1024 * 1024; // 5 ميجابايت

const $ = (id) => document.getElementById(id);

function setText(ids, value) {
    [].concat(ids).forEach(id => { const el = $(id); if (el) el.textContent = value; });
}
function setDisplay(id, value) { const el = $(id); if (el) el.style.display = value; }

function hideMainLoader() {
    const el = $("mainLoader");
    if (el) el.style.display = "none";
}

function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

function sanitizeFileName(name) {
    return String(name || "file").replace(/[^a-zA-Z0-9.\-_]/g, "_");
}

function setBtnLoading(btn, html) { btn.innerHTML = html; btn.disabled = true; }
function resetBtn(btn, html) { btn.innerHTML = html; btn.disabled = false; }

let currentUserId = null;
let currentUserData = null;
let currentUserRole = "";
let currentUserDept = "";
let deptEmpIds = [];
let pendingLeavesCount = 0;
let documentAlertsCount = 0;
let alertsArray = [];
const charts = {};
setText("currentDateDisplay", new Date().toLocaleDateString('ar-EG', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }));
let dashEmployees = [];

const ROLE_LABELS = {
    admin: "مدير النظام",
    manager: "مدير قسم",
    hr: "موظف HR",
    employee: "موظف"
};

const isManager = () => currentUserRole === "manager";
const isAdminOrHR = () => currentUserRole === "admin" || currentUserRole === "hr";

function makePalette(n) {
    const base = ['#4F46E5', '#06B6D4', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316', '#84CC16'];
    return Array.from({ length: n }, (_, i) => i < base.length ? base[i] : `hsl(${(i * 137.5) % 360}, 65%, 55%)`);
}

function showListPopup(title, rows) {
    const html = rows.length
        ? `<div style="max-height:320px; overflow-y:auto; text-align:right;">${rows.map(r =>
            `<div style="padding:8px 4px; border-bottom:1px solid #eee; display:flex; justify-content:space-between; gap:8px;">
                <strong>${esc(r.a)}</strong><span style="color:#64748B;">${esc(r.b)}</span>
             </div>`).join("")}</div>`
        : `<p style="color:#64748B;">لا توجد بيانات.</p>`;
    Swal.fire({ title, html, confirmButtonText: 'إغلاق' });
}

function makeCardClickable(ids, handler) {
    for (const id of ids) {
        const el = $(id);
        if (!el || !el.parentElement) continue;
        const card = el.closest('.stat-card') || el.parentElement;
        card.style.cursor = 'pointer';
        if (!card.dataset.clickBound) { card.addEventListener('click', handler); card.dataset.clickBound = '1'; }
        return;
    }
}

function setupStatCards(depts, presentTodayIds) {
    makeCardClickable(["statTotalEmps", "totalEmployeesCount"], () =>
        showListPopup('كل الموظفين', dashEmployees.map(e => ({ a: e.name, b: e.department }))));

    makeCardClickable(["statTotalDepts"], () =>
        showListPopup('الأقسام', Object.entries(depts).map(([name, count]) => ({ a: name, b: `${count} موظف` }))));

    makeCardClickable(["onLeaveCount"], () =>
        showListPopup('الموظفين في إجازة', dashEmployees.filter(e => e.status === "في إجازة").map(e => ({ a: e.name, b: e.department }))));

    makeCardClickable(["statPresentToday", "todayAttendanceCount"], () =>
        showListPopup('الحاضرين اليوم', dashEmployees.filter(e => presentTodayIds.has(e.id)).map(e => ({ a: e.name, b: e.department }))));

    makeCardClickable(["statPendingLeaves"], () => { window.location.href = "leaves.html"; });
}

// ==========================================
// 1. تسجيل الدخول وجلب بيانات المستخدم
// ==========================================
(async () => {
    try {
        const user = await getSessionUser();
        if (!user) { window.location.replace("login.html"); return; }

        currentUserId = user.id;
        currentUserData = await getEmployeeProfile(currentUserId);

        if (!currentUserData) {
            console.error("لا يوجد مستند بيانات لهذا المستخدم في employees:", currentUserId);
            hideMainLoader();
            Toast.fire({ icon: 'error', title: 'تعذر العثور على بيانات حسابك، تواصل مع الدعم الفني' });
            return;
        }

        currentUserRole = currentUserData.role;
        currentUserDept = currentUserData.department || "";

        if (!ALLOWED_ROLES.includes(currentUserRole)) {
            hideMainLoader();
            window.location.replace(NO_ACCESS_REDIRECT);
            return;
        }

        const roleLabel = ROLE_LABELS[currentUserRole] || "مستخدم";
        const name = currentUserData.name || "";
        const initial = name.charAt(0) || "؟";

        setText("topUserName", name);
        setText("topUserRole", roleLabel);
        setText("topUserAvatar", initial);
        setText("welcomeMessage", `مرحباً بك، ${name} 👋`);

        setText("modalName", name);
        setText("modalAvatar", initial);
        setText("modalTitle", currentUserData.title || currentUserData.job_title || "");
        setText("modalDept", currentUserData.department || "");
        setText("modalEmail", currentUserData.email || "");
        setText("modalPhone", currentUserData.phone || "");
        setText("modalJoinDate", currentUserData.join_date || "");

        if (!isAdminOrHR()) {
            ["openDecisionModalBtn", "openAddDocModalBtn", "openInboxBtn"].forEach(id => setDisplay(id, "none"));
        }

        const canSeePayroll = ["admin", "hr"].includes(currentUserRole);
        if (currentUserRole !== "admin") {
            const smartLink = $("navSmartAttendance");
            if (smartLink && smartLink.parentElement) smartLink.parentElement.style.display = "none";
        }

        if (!canSeePayroll) {
            const payrollLink = $("navPayroll");
            if (payrollLink && payrollLink.parentElement) payrollLink.parentElement.style.display = "none";
        }

        startRealtimeListeners();
        loadDashboardData();
        fetchAllEmployeeDocs();
    } catch (error) {
        console.error("خطأ أثناء جلب بيانات المستخدم:", error);
        hideMainLoader();
        Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء تحميل بيانات حسابك' });
    }
})();

const logoutBtn = $("adminLogoutBtn");
if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
        e.preventDefault();
        signOutAndRedirect();
    });
}

// ==========================================
// 2. إدارة النوافذ المنبثقة (Modals)
// ==========================================
function setupModal(openBtnId, modalId, closeBtnId, onOpen) {
    const modal = $(modalId);
    const openBtn = $(openBtnId);
    const closeBtn = $(closeBtnId);
    if (!modal) return;

    if (openBtn) openBtn.addEventListener("click", () => { if (onOpen) onOpen(); modal.style.display = "flex"; });
    if (closeBtn) closeBtn.addEventListener("click", () => modal.style.display = "none");
    window.addEventListener("click", (e) => { if (e.target === modal) modal.style.display = "none"; });
}

setupModal("openAddDocModalBtn", "addDocModal", "closeAddDocModal");
setupModal("openProfileModalBtn", "userProfileModal", "closeProfileModal");
setupModal("openSendMsgBtn", "sendMsgModal", "closeSendMsgModal");
setupModal("openDecisionModalBtn", "decisionModal", "closeDecisionModal");
setupModal("openInboxBtn", "inboxModal", "closeInboxModal", fetchInboxMessages);
setupModal("openNotificationsBtn", "notificationsModal", "closeNotificationsModal", renderNotificationsModal);

// ==========================================
// 3. إصدار القرارات والمراسلات
// ==========================================
const decisionForm = $("decisionForm");
if (decisionForm) {
    decisionForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector("button");
        setBtnLoading(btn, "<i class='fa-solid fa-spinner fa-spin'></i> جاري النشر...");

        try {
            const { error } = await supabase.from("decisions").insert({
                title: $("decTitle").value,
                content: $("decContent").value,
                author: currentUserData.name,
                timestamp: Date.now()
            });
            if (error) throw error;

            Toast.fire({ icon: 'success', title: 'تم نشر القرار بنجاح!' });
            e.target.reset();
            setDisplay("decisionModal", "none");
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء النشر!' });
        }
        resetBtn(btn, "نشر القرار الآن");
    });
}

const sendMsgForm = $("sendMsgForm");
if (sendMsgForm) {
    sendMsgForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector("button");
        setBtnLoading(btn, "<i class='fa-solid fa-spinner fa-spin'></i> جاري الإرسال...");

        const empSelect = $("msgEmpSelect");
        const targetEmpId = empSelect.value || "";
        const targetEmpName = targetEmpId ? empSelect.options[empSelect.selectedIndex].text : "رسالة عامة";

        try {
            const { error } = await supabase.from("hr_messages").insert({
                sender_id: currentUserId,
                sender_name: currentUserData.name,
                type: $("msgType").value,
                emp_id: targetEmpId,
                emp_name: targetEmpName,
                message: $("msgBody").value,
                status: "جديد",
                timestamp: Date.now()
            });
            if (error) throw error;

            Toast.fire({ icon: 'success', title: 'تم إرسال الرسالة بنجاح!' });
            e.target.reset();
            setDisplay("sendMsgModal", "none");
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: 'error', title: 'حدث خطأ في الإرسال!' });
        }
        resetBtn(btn, "<i class='fa-solid fa-paper-plane'></i> إرسال الرسالة");
    });
}

// ==========================================
// 4. صندوق الوارد (HR Inbox)
// ==========================================
async function fetchInboxMessages() {
    const inboxList = $("inboxList");
    if (!inboxList) return;
    inboxList.innerHTML = "<div style='text-align:center; padding:20px;'>جاري التحميل...</div>";

    try {
        const { data: msgs, error } = await supabase
            .from("hr_messages")
            .select("*")
            .order("timestamp", { ascending: false }).order("id");
        if (error) throw error;

        if (!msgs || msgs.length === 0) {
            inboxList.innerHTML = `
                <div style="text-align:center; padding:50px 20px;">
                    <i class="fa-regular fa-envelope-open" style="font-size:56px; color:#E2E8F0; margin-bottom:16px;"></i>
                    <h4 style="color:var(--text-main); font-size:16px;">صندوق الوارد فارغ</h4>
                </div>`;
            return;
        }

        inboxList.innerHTML = msgs.map(msg => {
            const id = esc(msg.id);
            const badgeStyle = msg.type === "خصم" ? "background-color:#FEE2E2; color:#991B1B;"
                : (msg.type === "مكافأة" ? "background-color:#D1FAE5; color:#065F46;" : "background-color:#F1F5F9; color:#475569;");

            const actionBtn = msg.status === "جديد"
                ? `<button class="btn-success" data-action="done" data-id="${id}" style="padding:6px 12px; font-size:12px; border:none; border-radius:6px; cursor:pointer;">تحديد كمقروء / تم التنفيذ</button>`
                : `<span style="color:green; font-size:13px; font-weight:bold;"><i class="fa-solid fa-check-double"></i> ${esc(msg.status)}</span>`;

            const replyHtml = msg.reply
                ? `<div style="background-color:#EEF2FF; padding:12px; border-radius:8px; margin-top:12px; font-size:13px; border-right:3px solid var(--primary);">
                        <strong style="color:var(--primary);">رد (${esc(msg.replied_by)}):</strong>
                        <p style="margin-top:4px;">${esc(msg.reply)}</p>
                   </div>`
                : `<div style="display:flex; gap:8px; margin-top:12px;">
                        <input type="text" id="reply_val_${id}" style="flex:1; padding:8px; border:1px solid #ccc; border-radius:6px; outline:none;" placeholder="اكتب ردك...">
                        <button data-action="reply" data-id="${id}" style="background-color:var(--primary); color:white; border:none; padding:8px 16px; border-radius:6px; cursor:pointer;">إرسال</button>
                   </div>`;

            return `
                <div style="border:1px solid var(--border-color); padding:16px; border-radius:12px; margin-bottom:16px;">
                    <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
                        <span>من: <strong>${esc(msg.sender_name)}</strong></span>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <span dir="ltr" style="font-size:12px; color:gray;">${esc(new Date(Number(msg.timestamp)).toLocaleString('ar-EG'))}</span>
                            <button data-action="delete" data-id="${id}" style="background:transparent; border:none; color:var(--danger); font-size:16px; cursor:pointer; padding:6px;"><i class="fa-solid fa-trash"></i></button>
                        </div>
                    </div>
                    <div style="margin-bottom:8px; font-weight:bold;">
                        <span style="padding:4px 8px; border-radius:6px; font-size:11px; margin-left:6px; ${badgeStyle}">${esc(msg.type)}</span>
                        ${esc(msg.emp_name)}
                    </div>
                    <div style="background-color:#F8FAFC; padding:10px; border-radius:8px; font-size:14px;">${esc(msg.message)}</div>
                    ${replyHtml}
                    <div style="margin-top:12px; text-align:left; border-top:1px dashed var(--border-color); padding-top:8px;">${actionBtn}</div>
                </div>`;
        }).join("");
    } catch (err) {
        console.error(err);
        inboxList.innerHTML = "<div style='text-align:center; padding:20px; color:var(--danger);'>تعذر تحميل الرسائل</div>";
    }
}

const inboxListEl = $("inboxList");
if (inboxListEl) {
    inboxListEl.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-action]");
        if (!btn) return;
        const { action, id } = btn.dataset;
        if (action === "delete") deleteMessage(id);
        else if (action === "reply") submitReply(id);
        else if (action === "done") markMsgDone(id);
    });
}

async function deleteMessage(msgId) {
    const result = await Swal.fire({
        title: 'حذف الرسالة؟', icon: 'warning', showCancelButton: true,
        confirmButtonColor: '#d33', confirmButtonText: 'احذف', cancelButtonText: 'إلغاء'
    });
    if (!result.isConfirmed) return;
    try {
        const { error } = await supabase.from("hr_messages").delete().eq("id", msgId);
        if (error) throw error;
        Toast.fire({ icon: 'success', title: 'تم الحذف' });
        fetchInboxMessages();
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: 'error', title: 'تعذر الحذف!' });
    }
}

async function submitReply(msgId) {
    const input = $(`reply_val_${msgId}`);
    const reply = input ? input.value.trim() : "";
    if (!reply) return;
    try {
        const { error } = await supabase.from("hr_messages").update({
            reply, replied_by: currentUserData.name, status: "تم الرد"
        }).eq("id", msgId);
        if (error) throw error;
        fetchInboxMessages();
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: 'error', title: 'تعذر إرسال الرد!' });
    }
}

async function markMsgDone(msgId) {
    try {
        const { error } = await supabase.from("hr_messages").update({ status: "تم التنفيذ" }).eq("id", msgId);
        if (error) throw error;
        fetchInboxMessages();
    } catch (err) {
        console.error(err);
        Toast.fire({ icon: 'error', title: 'حدث خطأ!' });
    }
}

// ==========================================
// 5. التنبيهات اللحظية (Supabase Realtime) والجرس
// ==========================================
async function refreshInboxBadge() {
    if (!isAdminOrHR()) return;
    const badge = $("inboxBadge");
    const icon = $("inboxIcon");
    if (!badge || !icon) return;

    const { count, error } = await supabase
        .from("hr_messages")
        .select("*", { count: "exact", head: true })
        .eq("status", "جديد");
    if (error) { console.error("hr_messages count:", error); return; }

    if ((count || 0) > 0) {
        badge.innerText = count; badge.style.display = "flex";
        icon.classList.replace("fa-regular", "fa-solid"); icon.classList.add("shake-animation");
    } else {
        badge.style.display = "none";
        icon.classList.replace("fa-solid", "fa-regular"); icon.classList.remove("shake-animation");
    }
}

async function refreshPendingLeavesBadge() {
    const { count, error } = await supabase
        .from("leaves")
        .select("*", { count: "exact", head: true })
        .in("status", PENDING_LEAVE_STATUSES);
    if (error) { console.error("leaves count:", error); return; }

    pendingLeavesCount = count || 0;
    setText("statPendingLeaves", pendingLeavesCount);
    updateMainBell();
}

function startRealtimeListeners() {
    refreshInboxBadge();
    refreshPendingLeavesBadge();

    const channel = supabase.channel("vexa-dashboard-live");

    if (isAdminOrHR()) {
        channel.on("postgres_changes", { event: "*", schema: "public", table: "hr_messages" }, () => {
            refreshInboxBadge();
        });
    }

    channel.on("postgres_changes", { event: "*", schema: "public", table: "leaves" }, () => {
        refreshPendingLeavesBadge();
    });

    channel.subscribe();
}

function updateMainBell() {
    const badge = $("notificationBadge");
    const bellIcon = $("bellIcon");
    if (!badge || !bellIcon) return;

    const totalAlerts = pendingLeavesCount + documentAlertsCount;
    if (totalAlerts > 0) {
        badge.innerText = totalAlerts; badge.style.display = "flex";
        bellIcon.classList.replace("fa-regular", "fa-solid"); bellIcon.classList.add("shake-animation");
    } else {
        badge.style.display = "none";
        bellIcon.classList.replace("fa-solid", "fa-regular"); bellIcon.classList.remove("shake-animation");
    }
}

function renderNotificationsModal() {
    const list = $("notificationsList");
    if (!list) return;

    let html = "";
    if (pendingLeavesCount > 0) {
        html += `<div style="padding:12px; background-color:#EEF2FF; border:1px solid #C7D2FE; border-radius:8px; margin-bottom:8px;">
                    لديك <strong>${pendingLeavesCount}</strong> طلب إجازة قيد الانتظار. <a href="leaves.html" style="color:var(--primary); font-weight:bold;">مراجعة</a>
                 </div>`;
    }
    alertsArray.forEach(a => {
        const bg = a.type === 'danger' ? '#FEE2E2' : '#FEF3C7';
        const border = a.type === 'danger' ? '#FCA5A5' : '#FCD34D';
        html += `<div style="padding:12px; background-color:${bg}; border:1px solid ${border}; border-radius:8px; margin-bottom:8px;">${esc(a.text)}</div>`;
    });

    list.innerHTML = html || `
        <div style="text-align:center; padding:40px 20px;">
            <i class="fa-regular fa-bell-slash" style="font-size:40px; color:#E2E8F0; margin-bottom:12px;"></i>
            <p style="color:var(--text-muted); font-size:14px;">لا توجد تنبيهات جديدة.</p>
        </div>`;
}

// ==========================================
// 6. إدارة الأوراق الرسمية (tracked_docs table)
// ==========================================
async function fetchAllEmployeeDocs() {
    const tableBody = $("allDocsTableBody");
    const empSelect = $("docEmpSelect");
    const msgEmpSelect = $("msgEmpSelect");

    try {
        const [employees, docs] = await Promise.all([
            fetchAllRows(() => {
                let q = supabase.from("employees_directory").select("id, name, department").order("id");
                if (isManager()) q = q.eq("department", currentUserDept);
                return q;
            }),
            fetchAllRows(() => supabase.from("tracked_docs").select("*").order("timestamp", { ascending: false }).order("id"))
        ]);

        const empById = new Map();
        let empOptions = "";
        (employees || []).forEach(emp => {
            if (isManager() && emp.department !== currentUserDept) return;
            empById.set(emp.id, emp);
            empOptions += `<option value="${esc(emp.id)}">${esc(emp.name)}</option>`;
        });
        if (empSelect) empSelect.innerHTML = '<option value="">-- اختر الموظف --</option>' + empOptions;
        if (msgEmpSelect) msgEmpSelect.innerHTML = '<option value="">-- رسالة عامة --</option>' + empOptions;

        const today = new Date(); today.setHours(0, 0, 0, 0);
        const thirtyDays = new Date(today); thirtyDays.setDate(today.getDate() + 30);

        const allDocs = [];
        documentAlertsCount = 0;
        alertsArray = [];

        (docs || []).forEach(data => {
            const emp = empById.get(data.emp_id);
            if (!emp || !data.expiry_date) return;

            const expiry = new Date(`${data.expiry_date}T00:00:00`);
            let status;

            if (expiry < today) {
                status = `<span class="doc-badge doc-expired">منتهية</span>`;
                documentAlertsCount++;
                alertsArray.push({ type: 'danger', text: `ورقة (${data.name}) لـ ${emp.name} منتهية!` });
            } else if (expiry <= thirtyDays) {
                status = `<span class="doc-badge doc-warning">تنتهي قريباً</span>`;
                documentAlertsCount++;
                alertsArray.push({ type: 'warning', text: `ورقة (${data.name}) لـ ${emp.name} ستنتهي قريباً!` });
            } else {
                status = `<span class="doc-badge doc-valid">سارية</span>`;
            }

            allDocs.push({
                empName: emp.name, docName: data.name, expiry: data.expiry_date,
                status, fileUrl: data.file_url, ts: data.timestamp
            });
        });

        updateMainBell();

        if (!tableBody) return;

        if (allDocs.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:30px;"><span style="color:var(--text-muted);">لا توجد أوراق مسجلة.</span></td></tr>`;
            return;
        }

        tableBody.innerHTML = allDocs.map(d => {
            const isPriv = Boolean(parseStorageReference(d.fileUrl));
            const safeUrl = isPriv ? d.fileUrl : validateSafeUrl(d.fileUrl);
            const fileBtn = safeUrl
                ? `<a href="#" data-vexa-storage-ref="${esc(safeUrl)}" class="btn-view">عرض الملف</a>`
                : `<span style="color:gray; font-size:12px;">بدون مرفق</span>`;
            return `<tr>
                <td style="color:var(--primary); font-weight:bold;">${esc(d.empName)}</td>
                <td>${esc(d.docName)}</td>
                <td dir="ltr">${esc(d.expiry)}</td>
                <td>${d.status}</td>
                <td>${fileBtn}</td>
            </tr>`;
        }).join("");
    } catch (err) {
        console.error(err);
    }
}

const addDocForm = $("addDocForm");
if (addDocForm) {
    addDocForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector("button");

        const empId = $("docEmpSelect").value;
        const docName = $("docName").value.trim();
        const expiry = $("docExpiry").value;
        const file = $("docFile").files[0];

        if (!empId || !docName || !expiry || !file) {
            Toast.fire({ icon: 'error', title: 'من فضلك أكمل جميع الحقول' });
            return;
        }

        if (file.size > MAX_DOC_FILE_SIZE) {
            Toast.fire({ icon: 'error', title: 'حجم الملف كبير جداً (الحد الأقصى 5 ميجابايت)' });
            return;
        }

        setBtnLoading(btn, "<i class='fa-solid fa-spinner fa-spin'></i> جاري الرفع...");

        try {
            const safeName = sanitizeFileName(file.name);
            const url = await uploadFileAndGetUrl("documents", `${empId}/${Date.now()}_${safeName}`, file);

            const { error } = await supabase.from("tracked_docs").insert({
                emp_id: empId,
                name: docName,
                expiry_date: expiry,
                file_url: url,
                timestamp: Date.now()
            });
            if (error) throw error;

            Toast.fire({ icon: 'success', title: 'تم الرفع بنجاح!' });
            e.target.reset();
            setDisplay("addDocModal", "none");
            fetchAllEmployeeDocs();
        } catch (err) {
            console.error(err);
            Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء الرفع!' });
        }
        resetBtn(btn, "رفع وحفظ الورقة");
    });
}

// ==========================================
// 7. الإحصائيات ورسومات الداشبورد (Charts)
// ==========================================
function drawChart(key, canvas, config) {
    if (charts[key]) charts[key].destroy();
    charts[key] = new Chart(canvas.getContext('2d'), config);
}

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

async function loadDashboardData() {
    try {
        const last7Days = [];
        const displayDays = [];
        const attendanceData = [0, 0, 0, 0, 0, 0, 0];
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            last7Days.push(d.toLocaleDateString('en-CA'));
            displayDays.push(`${d.getDate()}/${d.getMonth() + 1}`);
        }

        const [employees, attendanceRows] = await Promise.all([
            fetchAllRows(() => {
                let q = supabase.from("employees_directory").select("id, name, department, role, status").order("id");
                if (isManager()) q = q.eq("department", currentUserDept);
                return q;
            }),
            fetchAllRows(() => supabase.from("attendance").select("emp_id, date").in("date", last7Days).order("date").order("emp_id").order("id"))
        ]);

        const depts = {};
        let totalEmp = 0;
        let onLeaveCount = 0;
        deptEmpIds = [];
        dashEmployees = [];

        (employees || []).forEach(data => {
            if (data.role === 'admin') return;
            if (isManager() && data.department !== currentUserDept) return;

            totalEmp++;
            deptEmpIds.push(data.id);
            dashEmployees.push({ id: data.id, name: data.name, department: data.department || "أخرى", status: data.status });

            const dept = data.department || "أخرى";
            depts[dept] = (depts[dept] || 0) + 1;

            if (data.status === "في إجازة") onLeaveCount++;
        });

        setText(["statTotalEmps", "totalEmployeesCount"], totalEmp);
        setText("statTotalDepts", Object.keys(depts).length);
        setText("onLeaveCount", onLeaveCount);
        setText("statPendingLeaves", pendingLeavesCount);

        const deptColors = makePalette(Object.keys(depts).length);
        const ctxDept = $('departmentsChart') || $('deptChart');
        if (ctxDept) {
            const isDoughnut = ctxDept.id === 'departmentsChart';
            drawChart('dept', ctxDept, isDoughnut ? {
                type: 'doughnut',
                data: {
                    labels: Object.keys(depts),
                    datasets: [{
                        data: Object.values(depts),
                        backgroundColor: deptColors,
                        borderWidth: 2
                    }]
                },
                options: { responsive: true, maintainAspectRatio: false, cutout: '65%' }
            } : {
                type: 'bar',
                data: {
                    labels: Object.keys(depts),
                    datasets: [{ label: 'الموظفين', data: Object.values(depts), backgroundColor: deptColors, borderRadius: 8 }]
                },
                options: {
                    responsive: true, maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
                }
            });
        }

        const presentTodayIds = new Set();
        const attendanceDayKeys = new Set();
        (attendanceRows || []).forEach(data => {
            if (isManager() && !deptEmpIds.includes(data.emp_id)) return;
            const index = last7Days.indexOf(data.date);
            const dayKey = `${data.emp_id}|${data.date}`;
            if (index !== -1 && !attendanceDayKeys.has(dayKey)) { attendanceData[index]++; attendanceDayKeys.add(dayKey); }
            if (index === 6) presentTodayIds.add(data.emp_id);
        });

        setText(["statPresentToday", "todayAttendanceCount"], attendanceData[6]);
        setupStatCards(depts, presentTodayIds);

        const ctxAtt = $('attendanceChart');
        if (ctxAtt) {
            const ctx = ctxAtt.getContext('2d');
            const gradient = ctx.createLinearGradient(0, 0, 0, 400);
            gradient.addColorStop(0, 'rgba(79, 70, 229, 0.5)');
            gradient.addColorStop(1, 'rgba(79, 70, 229, 0.0)');

            drawChart('attendance', ctxAtt, {
                type: 'line',
                data: {
                    labels: displayDays,
                    datasets: [{
                        label: 'الحضور', data: attendanceData,
                        borderColor: '#4F46E5', backgroundColor: gradient,
                        borderWidth: 3, fill: true, tension: 0.4
                    }]
                },
                options: {
                    responsive: true, maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
                }
            });
        }
    } catch (error) {
        console.error("خطأ في الداشبورد:", error);
    } finally {
        setTimeout(hideMainLoader, 500);
    }
}
