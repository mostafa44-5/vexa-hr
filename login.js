import { supabase, getEmployeeProfile, isActiveEmployeeProfile } from './supabase-init.js';

// تعريف عناصر الـ DOM
const loginForm = document.getElementById('loginForm');
const loginBtn = document.getElementById('loginBtn');
const errorMsg = document.getElementById('errorMsg');
const emailInput = document.getElementById('email');
const passwordInput = document.getElementById('password');

let redirected = false;

// لو المستخدم مسجل دخول بالفعل وفتح صفحة تسجيل الدخول، وجّهه على طول
(async () => {
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user && !redirected) {
            await redirectByRole(session.user);
        }
    } catch (err) {
        console.error("Session check error:", err);
    }
})();

// جلب دور المستخدم من Supabase والتحقق من أن الحساب نشط وتوجيهه للصفحة المناسبة
async function redirectByRole(user) {
    if (redirected) return;
    redirected = true;

    try {
        const profile = await getEmployeeProfile(user.id);

        if (!profile) {
            await supabase.auth.signOut();
            redirected = false;
            showError("<i class='fa-solid fa-circle-exclamation'></i> لا توجد بيانات مسجلة لهذا الحساب، تواصل مع مسؤول النظام.");
            return;
        }

        if (!isActiveEmployeeProfile(profile)) {
            await supabase.auth.signOut();
            redirected = false;
            showError("<i class='fa-solid fa-ban'></i> هذا الحساب غير نشط أو موقوف، يرجى التواصل مع إدارة الموارد البشرية.");
            return;
        }

        const role = profile.role;

        if (role === "admin" || role === "hr" || role === "manager") {
            window.location.replace("index.html");
        } else {
            window.location.replace("employee-portal.html");
        }
    } catch (error) {
        console.error("Role lookup error:", error);
        redirected = false;
        showError("<i class='fa-solid fa-triangle-exclamation'></i> حدث خطأ أثناء تجهيز حسابك، حاول مرة أخرى.");
    }
}

// معالجة إرسال نموذج تسجيل الدخول
loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    loginBtn.innerHTML = "<i class='fa-solid fa-spinner fa-spin'></i> جاري التحقق...";
    loginBtn.disabled = true;
    errorMsg.style.display = 'none';

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    try {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;

        await redirectByRole(data.user);
    } catch (error) {
        console.error("Login Error:", error);
        const msg = String(error?.message || "").toLowerCase();

        if (msg.includes('invalid login credentials') || msg.includes('invalid_credentials')) {
            showError("<i class='fa-solid fa-circle-exclamation'></i> البريد الإلكتروني أو كلمة المرور غير صحيحة!");
        } else if (msg.includes('email not confirmed')) {
            showError("<i class='fa-solid fa-envelope'></i> يرجى تأكيد البريد الإلكتروني أولاً أو مراجعة مسؤول النظام.");
        } else if (msg.includes('invalid email')) {
            showError("<i class='fa-solid fa-circle-exclamation'></i> صيغة البريد الإلكتروني غير صحيحة!");
        } else if (msg.includes('banned') || msg.includes('disabled')) {
            showError("<i class='fa-solid fa-ban'></i> هذا الحساب معطّل، تواصل مع مسؤول النظام.");
        } else if (msg.includes('rate limit') || msg.includes('too many')) {
            showError("<i class='fa-solid fa-clock'></i> محاولات كثيرة جداً، حاول مرة أخرى بعد قليل.");
        } else if (msg.includes('fetch') || msg.includes('network')) {
            showError("<i class='fa-solid fa-wifi'></i> تأكد من اتصالك بالإنترنت!");
        } else {
            showError("<i class='fa-solid fa-triangle-exclamation'></i> حدث خطأ غير متوقع، حاول مرة أخرى.");
        }
    }
});

function showError(message) {
    errorMsg.innerHTML = message;
    errorMsg.style.display = 'block';
    loginBtn.innerHTML = "تسجيل الدخول <i class='fa-solid fa-arrow-left'></i>";
    loginBtn.disabled = false;
}
