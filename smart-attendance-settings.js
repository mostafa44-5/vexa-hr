import {
    supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect, isPermissionError
} from './supabase-init.js';

const ALLOWED_ROLES = ["admin"];
const NO_ACCESS_REDIRECT = "index.html";
const DEFAULT_LAT = 30.0444; // القاهرة كمركز افتراضي للخريطة قبل تحديد موقع الشركة
const DEFAULT_LNG = 31.2357;

const Toast = Swal.mixin({
    toast: true, position: 'top-end', showConfirmButton: false, timer: 3000, timerProgressBar: true
});

const $ = (id) => document.getElementById(id);

const enabledToggle = $("enabledToggle");
const companyLabelInput = $("companyLabel");
const companyLatInput = $("companyLat");
const companyLngInput = $("companyLng");
const radiusMetersInput = $("radiusMeters");
const maxAccuracyInput = $("maxAccuracyMeters");
const detectGpsBtn = $("detectGpsBtn");
const saveSettingsBtn = $("saveSettingsBtn");
const settingsForm = $("smartSettingsForm");
const statusPill = $("statusPill");
const previewLat = $("previewLat");
const previewLng = $("previewLng");
const previewRadius = $("previewRadius");
const presetButtons = document.querySelectorAll(".preset-btn");

let currentUserId = null;
let map = null;
let marker = null;
let geofenceCircle = null;
let isSaving = false;

// 1. التحقق من الصلاحيات (مسؤول النظام فقط)
(async () => {
    try {
        const user = await getSessionUser();
        if (!user) { window.location.replace("login.html"); return; }

        const profile = await getEmployeeProfile(user.id);
        if (!profile) { await signOutAndRedirect(); return; }

        if (!ALLOWED_ROLES.includes(profile.role)) {
            await Swal.fire({
                icon: 'error',
                title: 'غير مصرح',
                text: 'إعدادات الحضور الذكي متاحة لمسؤول النظام فقط.',
                confirmButtonText: 'حسناً'
            });
            window.location.replace(NO_ACCESS_REDIRECT);
            return;
        }

        currentUserId = user.id;
        initMap(DEFAULT_LAT, DEFAULT_LNG, 100, false);
        await loadSettings();
    } catch (err) {
        console.error("Smart Attendance Settings init error:", err);
        Toast.fire({ icon: 'error', title: 'حدث خطأ أثناء تحميل الإعدادات' });
    }
})();

const logoutBtn = $("adminLogoutBtn");
if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
        e.preventDefault();
        signOutAndRedirect();
    });
}

// 2. تهيئة الخريطة التفاعلية (Leaflet)
function initMap(lat, lng, radius, hasSavedPoint) {
    if (typeof L === "undefined") {
        $("companyMap").innerHTML = '<div style="padding:40px; text-align:center; color:var(--danger);">تعذر تحميل الخريطة. تأكد من الاتصال بالإنترنت.</div>';
        return;
    }

    map = L.map("companyMap", { zoomControl: true }).setView([lat, lng], hasSavedPoint ? 16 : 12);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap'
    }).addTo(map);

    map.on("click", (e) => {
        setCompanyPosition(e.latlng.lat, e.latlng.lng, false);
    });

    if (hasSavedPoint) {
        setCompanyPosition(lat, lng, true);
    }
}

function setCompanyPosition(lat, lng, recenter = false) {
    const cleanLat = Number(Number(lat).toFixed(6));
    const cleanLng = Number(Number(lng).toFixed(6));
    if (!Number.isFinite(cleanLat) || !Number.isFinite(cleanLng)) return;

    companyLatInput.value = cleanLat;
    companyLngInput.value = cleanLng;
    previewLat.textContent = cleanLat.toFixed(6);
    previewLng.textContent = cleanLng.toFixed(6);

    const radius = getValidRadius();

    if (map) {
        if (!marker) {
            marker = L.marker([cleanLat, cleanLng], { draggable: true }).addTo(map);
            marker.bindPopup("موقع الشركة").openPopup();
            marker.on("dragend", (e) => {
                const pos = e.target.getLatLng();
                setCompanyPosition(pos.lat, pos.lng, false);
            });
        } else {
            marker.setLatLng([cleanLat, cleanLng]);
        }

        if (!geofenceCircle) {
            geofenceCircle = L.circle([cleanLat, cleanLng], {
                radius,
                color: '#4F46E5',
                fillColor: '#4F46E5',
                fillOpacity: 0.18,
                weight: 2
            }).addTo(map);
        } else {
            geofenceCircle.setLatLng([cleanLat, cleanLng]);
            geofenceCircle.setRadius(radius);
        }

        if (recenter) {
            map.setView([cleanLat, cleanLng], radius > 1000 ? 14 : 16);
        }
    }
}

function getValidRadius() {
    const r = parseInt(radiusMetersInput.value, 10);
    return Number.isFinite(r) && r >= 10 ? Math.min(50000, r) : 100;
}

function syncRadiusUI() {
    const r = getValidRadius();
    previewRadius.textContent = `${r.toLocaleString()} متر`;
    if (geofenceCircle) geofenceCircle.setRadius(r);

    presetButtons.forEach((btn) => {
        btn.classList.toggle("active", Number(btn.dataset.radius) === r);
    });
}

function syncStatusPill() {
    const active = enabledToggle.checked;
    statusPill.className = `status-pill ${active ? "enabled" : "disabled"}`;
    statusPill.innerHTML = active
        ? '<i class="fa-solid fa-circle-check"></i> النظام مفعّل (Enabled)'
        : '<i class="fa-solid fa-circle-pause"></i> النظام معطّل (Disabled)';
}

// 3. جلب الإعدادات المحفوظة من Supabase
async function loadSettings() {
    const { data, error } = await supabase
        .from("smart_attendance_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();

    if (error) {
        console.error("Load smart_attendance_settings error:", error);
        Toast.fire({ icon: 'error', title: 'تعذر تحميل الإعدادات (تأكد من تشغيل باتش SQL)' });
        return;
    }

    if (data) {
        enabledToggle.checked = Boolean(data.enabled);
        companyLabelInput.value = data.company_label || "";
        radiusMetersInput.value = data.radius_meters || 100;
        maxAccuracyInput.value = data.max_accuracy_meters || 150;

        if (data.company_lat !== null && data.company_lng !== null) {
            setCompanyPosition(data.company_lat, data.company_lng, true);
        }
    }

    syncRadiusUI();
    syncStatusPill();
}

// 4. أحداث التفاعل (تعديل يدوي، أزرار المسافات، GPS تلقائي)
enabledToggle.addEventListener("change", syncStatusPill);

presetButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
        radiusMetersInput.value = btn.dataset.radius;
        syncRadiusUI();
    });
});

radiusMetersInput.addEventListener("input", syncRadiusUI);

function onManualCoordsChange() {
    const lat = parseFloat(companyLatInput.value);
    const lng = parseFloat(companyLngInput.value);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        setCompanyPosition(lat, lng, true);
    }
}
companyLatInput.addEventListener("change", onManualCoordsChange);
companyLngInput.addEventListener("change", onManualCoordsChange);

detectGpsBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
        Swal.fire({ icon: 'error', title: 'غير مدعوم', text: 'متصفحك لا يدعم تحديد الموقع الجغرافي (GPS).' });
        return;
    }

    const origHtml = detectGpsBtn.innerHTML;
    detectGpsBtn.disabled = true;
    detectGpsBtn.innerHTML = "<i class='fa-solid fa-spinner fa-spin'></i> جاري تحديد الموقع الحالي...";

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            setCompanyPosition(pos.coords.latitude, pos.coords.longitude, true);
            Toast.fire({
                icon: 'success',
                title: `تم تحديد الموقع بدقة ±${Math.round(pos.coords.accuracy || 0)} متر`
            });
            detectGpsBtn.disabled = false;
            detectGpsBtn.innerHTML = origHtml;
        },
        (err) => {
            let msg = "تعذر تحديد موقعك الحالي.";
            if (err.code === err.PERMISSION_DENIED) msg = "تم رفض صلاحية الوصول للموقع. يرجى السماح للمتصفح بالوصول للموقع.";
            else if (err.code === err.POSITION_UNAVAILABLE) msg = "إشارة الموقع غير متاحة حالياً.";
            else if (err.code === err.TIMEOUT) msg = "انتهت مهلة تحديد الموقع، حاول مرة أخرى.";

            Swal.fire({ icon: 'warning', title: 'تعذر تحديد الموقع', text: msg, confirmButtonText: 'حسناً' });
            detectGpsBtn.disabled = false;
            detectGpsBtn.innerHTML = origHtml;
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
});

// 5. حفظ الإعدادات في Supabase
settingsForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isSaving) return;

    const enabled = enabledToggle.checked;
    const lat = companyLatInput.value.trim() === "" ? null : parseFloat(companyLatInput.value);
    const lng = companyLngInput.value.trim() === "" ? null : parseFloat(companyLngInput.value);
    const radius = parseInt(radiusMetersInput.value, 10);
    const maxAccuracy = parseInt(maxAccuracyInput.value, 10);
    const label = companyLabelInput.value.trim();

    if (enabled && (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng))) {
        Swal.fire({
            icon: 'warning',
            title: 'موقع الشركة غير محدد',
            text: 'لا يمكن تفعيل نظام الحضور الذكي قبل تحديد موقع الشركة على الخريطة أو إدخال الإحداثيات.',
            confirmButtonText: 'حسناً'
        });
        return;
    }

    if (lat !== null && (lat < -90 || lat > 90 || lng < -180 || lng > 180)) {
        Toast.fire({ icon: 'error', title: 'إحداثيات الموقع خارج النطاق الجغرافي الصحيح' });
        return;
    }

    if (!Number.isFinite(radius) || radius < 10 || radius > 50000) {
        Toast.fire({ icon: 'error', title: 'نطاق الحضور يجب أن يكون بين 10 و 50,000 متر' });
        return;
    }

    if (!Number.isFinite(maxAccuracy) || maxAccuracy < 10 || maxAccuracy > 2000) {
        Toast.fire({ icon: 'error', title: 'الحد الأقصى لدقة GPS يجب أن يكون بين 10 و 2000 متر' });
        return;
    }

    const origHtml = saveSettingsBtn.innerHTML;
    isSaving = true;
    saveSettingsBtn.disabled = true;
    saveSettingsBtn.innerHTML = "<i class='fa-solid fa-spinner fa-spin'></i> جاري الحفظ...";

    try {
        const { error } = await supabase
            .from("smart_attendance_settings")
            .upsert({
                id: 1,
                enabled,
                company_lat: lat,
                company_lng: lng,
                radius_meters: radius,
                max_accuracy_meters: maxAccuracy,
                company_label: label,
                updated_by: currentUserId,
                updated_at: Date.now()
            }, { onConflict: "id" });

        if (error) throw error;

        syncStatusPill();
        Toast.fire({ icon: 'success', title: 'تم حفظ إعدادات الحضور الذكي بنجاح!' });
    } catch (err) {
        console.error("Save smart settings error:", err);
        Toast.fire({
            icon: 'error',
            title: isPermissionError(err) ? 'فقط مسؤول النظام يمكنه تعديل هذه الإعدادات' : 'حدث خطأ أثناء الحفظ'
        });
    } finally {
        isSaving = false;
        saveSettingsBtn.disabled = false;
        saveSettingsBtn.innerHTML = origHtml;
    }
});
