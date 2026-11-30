import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect } from './supabase-init.js';

const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true });
const loadingHint = document.getElementById("loadingHint");
const ALLOWED_ROLES = ["admin", "hr"];

(async () => {
    try {
        const user = await getSessionUser();
        if (!user) { window.location.replace("login.html"); return; }

        const profile = await getEmployeeProfile(user.id);
        const role = profile ? profile.role : null;

        if (!ALLOWED_ROLES.includes(role)) {
            window.location.replace("index.html");
            return;
        }

        fetchApplicants();
    } catch (e) {
        console.error("خطأ أثناء التحقق من الصلاحيات:", e);
        loadingHint.textContent = "تعذر التحقق من صلاحياتك.";
        Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء التحقق من الصلاحيات' });
    }
})();

const logoutBtn = document.getElementById("adminLogoutBtn");
if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
        e.preventDefault();
        signOutAndRedirect();
    });
}

let allApplicants = [];

function escapeHtml(value) {
    if (value === undefined || value === null) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function safeHttpUrl(url) {
    if (!url) return null;
    try {
        const parsed = new URL(url, window.location.href);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            return parsed.href;
        }
    } catch (e) {}
    return null;
}

function toMillis(ts) {
    if (!ts) return 0;
    if (ts instanceof Date) return ts.getTime();
    const n = Number(ts);
    return Number.isFinite(n) ? n : 0;
}

async function fetchApplicants() {
    try {
        const { data, error } = await supabase
            .from("applicants")
            .select("*")
            .order("timestamp", { ascending: false });
        if (error) throw error;

        allApplicants = (data || []).map(row => ({
            id: row.id,
            name: row.name,
            email: row.email,
            phone: row.phone,
            appliedRole: row.applied_role,
            cvUrl: row.cv_url,
            status: row.status,
            timestamp: row.timestamp
        }));

        renderKanban();
    } catch (error) {
        console.error("خطأ في جلب بيانات المتقدمين:", error);
        Toast.fire({ icon: 'error', title: 'تعذر تحميل بيانات المتقدمين' });
    } finally {
        loadingHint.style.display = "none";
    }
}

function buildCardHTML(app) {
    const name = escapeHtml(app.name) || "بدون اسم";
    const email = escapeHtml(app.email) || "—";
    const phone = escapeHtml(app.phone) || "—";
    const role = escapeHtml(app.appliedRole) || "غير محدد";
    const cvUrl = safeHttpUrl(app.cvUrl);

    const hireBtnStyle = app.status === "مقبول" ? "display: block;" : "display: none;";
    const cvButton = cvUrl
        ? `<a href="${cvUrl}" target="_blank" rel="noopener noreferrer" class="btn-cv"><i class="fa-solid fa-file-pdf"></i> عرض السيرة</a>`
        : `<span class="btn-cv disabled"><i class="fa-solid fa-file-pdf"></i> لا توجد سيرة</span>`;

    return `
        <div class="applicant-card" draggable="true" data-id="${escapeHtml(app.id)}">
            <span class="role-badge">${role}</span>
            <h4>${name}</h4>
            <p><i class="fa-solid fa-envelope"></i> ${email}</p>
            <p><i class="fa-solid fa-phone"></i> ${phone}</p>
            
            <div class="card-actions">
                ${cvButton}
                <button class="btn-hire" style="${hireBtnStyle}" data-hire-id="${escapeHtml(app.id)}"><i class="fa-solid fa-user-plus"></i> تعيين</button>
            </div>
        </div>
    `;
}

let dropListenersBound = false;

function renderKanban() {
    let counts = { "جديد": 0, "مقابلة": 0, "مقبول": 0, "مرفوض": 0 };
    const statusToCol = {
        "جديد": "col-new",
        "مقابلة": "col-interview",
        "مقبول": "col-accepted",
        "مرفوض": "col-rejected"
    };

    const htmlByCol = { "col-new": [], "col-interview": [], "col-accepted": [], "col-rejected": [] };
    const sorted = [...allApplicants].sort((a, b) => toMillis(b.timestamp) - toMillis(a.timestamp));

    sorted.forEach(app => {
        const colId = statusToCol[app.status];
        if (!colId) return;
        counts[app.status]++;
        htmlByCol[colId].push(buildCardHTML(app));
    });

    Object.keys(htmlByCol).forEach(colId => {
        const colBody = document.querySelector(`#${colId} .column-body`);
        colBody.innerHTML = htmlByCol[colId].length
            ? htmlByCol[colId].join("")
            : `<div class="empty-hint">لا يوجد متقدمين هنا حالياً</div>`;
    });

    document.getElementById("count-new").innerText = counts["جديد"];
    document.getElementById("count-interview").innerText = counts["مقابلة"];
    document.getElementById("count-accepted").innerText = counts["مقبول"];
    document.getElementById("count-rejected").innerText = counts["مرفوض"];

    setupDragAndDrop();
    setupCardActions();
}

function setupDragAndDrop() {
    const cards = document.querySelectorAll('.applicant-card');
    cards.forEach(card => {
        card.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('text/plain', card.getAttribute('data-id'));
            setTimeout(() => card.style.opacity = '0.5', 0);
        });
        card.addEventListener('dragend', () => {
            card.style.opacity = '1';
        });
    });

    if (dropListenersBound) return;
    dropListenersBound = true;

    const columns = document.querySelectorAll('.kanban-column');
    columns.forEach(col => {
        const colBody = col.querySelector('.column-body');

        colBody.addEventListener('dragover', (e) => {
            e.preventDefault();
            col.classList.add('drag-over');
        });

        colBody.addEventListener('dragleave', () => {
            col.classList.remove('drag-over');
        });

        colBody.addEventListener('drop', async (e) => {
            e.preventDefault();
            col.classList.remove('drag-over');

            const cardId = e.dataTransfer.getData('text/plain');
            const newStatus = col.getAttribute('data-status');

            const appIndex = allApplicants.findIndex(a => a.id === cardId);
            if (appIndex === -1) return;
            if (allApplicants[appIndex].status === newStatus) return;

            const previousStatus = allApplicants[appIndex].status;

            try {
                const { error } = await supabase
                    .from("applicants")
                    .update({ status: newStatus })
                    .eq("id", cardId);
                if (error) throw error;

                allApplicants[appIndex].status = newStatus;
                renderKanban();
                Toast.fire({ icon: 'success', title: 'تم نقل المتقدم بنجاح!' });
            } catch (err) {
                console.error(err);
                allApplicants[appIndex].status = previousStatus;
                Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء النقل.' });
            }
        });
    });
}

function setupCardActions() {
    document.querySelectorAll('.btn-hire').forEach(btn => {
        btn.addEventListener('click', () => {
            const id = btn.getAttribute('data-hire-id');
            hireApplicant(id);
        });
    });
}

function hireApplicant(id) {
    const app = allApplicants.find(a => a.id === id);
    if (app) {
        Swal.fire({
            title: 'تعيين موظف جديد',
            text: `هل تريد الانتقال لشاشة الموظفين لتعيين "${app.name || 'هذا المتقدم'}"؟`,
            icon: 'question',
            showCancelButton: true,
            confirmButtonText: 'نعم، انتقل',
            cancelButtonText: 'إلغاء'
        }).then((result) => {
            if (result.isConfirmed) {
                window.location.href = "employees.html";
            }
        });
    }
}
