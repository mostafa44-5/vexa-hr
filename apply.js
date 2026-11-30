import { supabase, uploadFileAndGetUrl } from './supabase-init.js';

const Toast = Swal.mixin({
    toast: true,
    position: 'top-end',
    showConfirmButton: false,
    timer: 4000,
    timerProgressBar: true
});

const MAX_CV_FILE_SIZE = 5 * 1024 * 1024; // 5 ميجابايت
const ALLOWED_CV_TYPES = [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeFileName(name) {
    return String(name || "cv").replace(/[^a-zA-Z0-9.\-_]/g, "_");
}

const applyForm = document.getElementById("applyForm");

applyForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const name = document.getElementById("appName").value.trim();
    const email = document.getElementById("appEmail").value.trim();
    const phone = document.getElementById("appPhone").value.trim();
    const role = document.getElementById("appRole").value.trim();
    const cvFile = document.getElementById("appCV").files[0];

    if (!name || !email || !phone || !role) {
        Toast.fire({ icon: 'warning', title: 'من فضلك أكمل كل الحقول المطلوبة' });
        return;
    }
    if (!EMAIL_RE.test(email)) {
        Toast.fire({ icon: 'warning', title: 'صيغة البريد الإلكتروني غير صحيحة' });
        return;
    }
    if (!cvFile) {
        Toast.fire({ icon: 'warning', title: 'من فضلك أرفق سيرتك الذاتية' });
        return;
    }
    if (!ALLOWED_CV_TYPES.includes(cvFile.type)) {
        Toast.fire({ icon: 'error', title: 'صيغة الملف غير مدعومة، استخدم PDF أو Word فقط' });
        return;
    }
    if (cvFile.size > MAX_CV_FILE_SIZE) {
        Toast.fire({ icon: 'error', title: 'حجم الملف كبير جداً (الحد الأقصى 5 ميجابايت)' });
        return;
    }

    const btn = e.target.querySelector("button");
    btn.innerHTML = "<i class='fa-solid fa-spinner fa-spin'></i> جاري رفع البيانات...";
    btn.disabled = true;

    try {
        // 1. رفع السيرة الذاتية على Supabase Storage (bucket: cvs)
        const safeName = sanitizeFileName(cvFile.name);
        const cvUrl = await uploadFileAndGetUrl("cvs", `${Date.now()}_${safeName}`, cvFile);

        // 2. حفظ بيانات المتقدم في جدول applicants
        const { error } = await supabase.from("applicants").insert({
            name,
            email,
            phone,
            applied_role: role,
            cv_url: cvUrl,
            status: "جديد",
            timestamp: Date.now()
        });
        if (error) throw error;

        Swal.fire({
            title: 'تم استلام طلبك!',
            text: 'تم إرسال بياناتك وسيرتك الذاتية بنجاح. سيقوم فريق الموارد البشرية بالتواصل معك قريباً.',
            icon: 'success',
            confirmButtonText: 'حسناً'
        });

        applyForm.reset();
    } catch (error) {
        console.error(error);
        Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء إرسال الطلب. حاول مرة أخرى.' });
    }

    btn.innerHTML = "<i class='fa-solid fa-paper-plane'></i> إرسال الطلب";
    btn.disabled = false;
});
