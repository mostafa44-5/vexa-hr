import { supabase, getSessionUser, getEmployeeProfile } from './supabase-init.js';

const Toast = Swal.mixin({
    toast: true,
    position: 'top-end',
    showConfirmButton: false,
    timer: 3000,
    timerProgressBar: true
});

const profileForm = document.getElementById("profileForm");
const profNameInput = document.getElementById("profName");
const profPhoneInput = document.getElementById("profPhone");
const profPasswordInput = document.getElementById("profPassword");
const submitBtn = document.getElementById("submitBtn");
const backBtn = document.getElementById("backBtn");
const loadingState = document.getElementById("loadingState");
const phoneGroup = document.getElementById("phoneGroup");
const passwordGroup = document.getElementById("passwordGroup");

backBtn.addEventListener("click", () => {
    history.back();
});

const PHONE_REGEX = /^01[0-9]{9}$/;
let originalPhone = "";
let currentUser = null;

function setFieldValidity(groupEl, isValid) {
    groupEl.classList.toggle("invalid", !isValid);
}

// 1. التحقق من الدخول وجلب بيانات المستخدم الحالي
(async () => {
    try {
        const user = await getSessionUser();
        if (!user) {
            window.location.replace("login.html");
            return;
        }
        currentUser = user;

        const userData = await getEmployeeProfile(user.id);
        if (userData) {
            profNameInput.value = userData.name || "";
            profPhoneInput.value = userData.phone || "";
            originalPhone = profPhoneInput.value;
        } else {
            Toast.fire({ icon: 'warning', title: 'تعذر العثور على بيانات حسابك!' });
        }

        profPhoneInput.disabled = false;
        submitBtn.disabled = false;
        loadingState.style.display = "none";
    } catch (error) {
        console.error("حدث خطأ أثناء جلب بيانات الحساب:", error);
        loadingState.innerHTML = "تعذر تحميل بياناتك، حاول تحديث الصفحة.";
        Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء تحميل بيانات الحساب!' });
    }
})();

// 2. معالجة إرسال نموذج التحديث
profileForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const phone = profPhoneInput.value.trim();
    const newPass = profPasswordInput.value;

    const isPhoneValid = PHONE_REGEX.test(phone);
    setFieldValidity(phoneGroup, isPhoneValid);

    const isPasswordValid = newPass === "" || newPass.length >= 6;
    setFieldValidity(passwordGroup, isPasswordValid);

    if (!isPhoneValid || !isPasswordValid) {
        Toast.fire({ icon: 'error', title: 'من فضلك صحح البيانات المظللة قبل الإرسال' });
        return;
    }

    if (!currentUser) {
        window.location.replace("login.html");
        return;
    }

    submitBtn.innerHTML = "<i class='fa-solid fa-spinner fa-spin'></i> جاري التحديث...";
    submitBtn.disabled = true;

    let phoneUpdated = false;
    let passwordUpdated = false;
    let phoneError = null;
    let passwordError = null;

    if (phone !== originalPhone) {
        try {
            const { data: rpcRes, error } = await supabase.rpc("update_my_profile", {
                p_phone: phone
            });
            if (error) throw error;
            if (rpcRes && rpcRes.ok === false) throw new Error(rpcRes.message || "Update denied");

            originalPhone = phone;
            phoneUpdated = true;
        } catch (err) {
            console.error("خطأ تحديث رقم الهاتف:", err);
            phoneError = err;
        }
    }

    if (newPass) {
        try {
            const { error } = await supabase.auth.updateUser({ password: newPass });
            if (error) throw error;

            passwordUpdated = true;
            profPasswordInput.value = "";
        } catch (err) {
            console.error("خطأ تحديث كلمة المرور:", err);
            passwordError = err;
        }
    }

    const passMsg = String(passwordError?.message || "").toLowerCase();
    if (passwordError && (passMsg.includes("reauthentication") || passMsg.includes("recent"))) {
        Swal.fire({
            title: 'تنبيه أمني',
            text: phoneUpdated
                ? 'تم تحديث رقم الهاتف بنجاح، لكن لتغيير كلمة المرور يجب عليك تسجيل الخروج وتسجيل الدخول مرة أخرى لأسباب أمنية.'
                : 'لتغيير كلمة المرور، يجب عليك تسجيل الخروج وتسجيل الدخول مرة أخرى لأسباب أمنية.',
            icon: 'warning',
            confirmButtonText: 'حسناً'
        });
    } else if (phoneError && passwordError) {
        Toast.fire({ icon: 'error', title: 'تعذر تحديث رقم الهاتف وكلمة المرور، حاول مرة أخرى' });
    } else if (phoneError) {
        Toast.fire({ icon: 'error', title: 'تعذر تحديث رقم الهاتف، حاول مرة أخرى' });
    } else if (passwordError) {
        Toast.fire({ icon: 'error', title: 'تعذر تحديث كلمة المرور، حاول مرة أخرى' });
    } else if (phoneUpdated || passwordUpdated) {
        Toast.fire({ icon: 'success', title: 'تم تحديث البيانات بنجاح!' });
    } else {
        Toast.fire({ icon: 'info', title: 'لا يوجد تغييرات لحفظها' });
    }

    submitBtn.innerHTML = "تحديث البيانات";
    submitBtn.disabled = false;
});
