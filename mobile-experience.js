// ============================================================================
// Vexa HR – Mobile Experience Controller (Bottom Nav, More Drawer,
// Automatic Card Tables, Connectivity Monitor & PWA Service Worker)
// Preserves 100% of Desktop layout and never bypasses Supabase RBAC!
// ============================================================================
(function () {
    "use strict";

    const page = (window.location.pathname.split("/").pop() || "index.html").toLowerCase();
    const isAuthOrPublic = page === "login.html" || page === "apply.html" || page === "offline.html";
    const isEmployeePortal = page === "employee-portal.html";

    // 1. Offline / Online Connectivity Banner (Critical for Mobile GPS Attendance)
    function initConnectivityBanner() {
        const bar = document.createElement("div");
        bar.className = "vexa-offline-bar";
        bar.id = "vexaOfflineBanner";
        bar.innerHTML = `<i class="fa-solid fa-wifi"></i> <span>أنت غير متصل بالإنترنت حالياً — يرجى التحقق من الشبكة لتسجيل الحضور أو حفظ التغييرات</span>`;
        document.body.prepend(bar);

        const sync = () => bar.classList.toggle("visible", !navigator.onLine);
        window.addEventListener("online", sync);
        window.addEventListener("offline", sync);
        sync();
    }

    // 2. Role-Aware Mobile Bottom Navigation & Slide-Up More Drawer
    function initMobileNavigation() {
        if (isAuthOrPublic) return;
        document.body.classList.add("vexa-has-bnav");

        const primaryItems = isEmployeePortal
            ? [
                { id: "dashboard", label: "الرئيسية", icon: "fa-house", href: "#dashboard", section: "dashboard" },
                { id: "attendance", label: "الحضور", icon: "fa-location-dot", href: "#attendance", section: "attendance" },
                { id: "leaves", label: "الطلبات", icon: "fa-calendar-days", href: "#leaves", section: "leaves" },
                { id: "vexa-ai", label: "Vexa AI", icon: "fa-robot", href: "vexa-ai.html" },
                { id: "more", label: "المزيد", icon: "fa-bars", isMore: true }
            ]
            : [
                { id: "index.html", label: "الرئيسية", icon: "fa-house", href: "index.html" },
                { id: "employees.html", label: "الموظفون", icon: "fa-users", href: "employees.html" },
                { id: "attendance.html", label: "الحضور", icon: "fa-clock", href: "attendance.html" },
                { id: "leaves.html", label: "الطلبات", icon: "fa-calendar-days", href: "leaves.html" },
                { id: "more", label: "المزيد", icon: "fa-bars", isMore: true }
            ];

        const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
        const moreLinks = isEmployeePortal
            ? [
                { label: "مفردات الراتب", icon: "fa-money-bill-wave", section: "payroll" },
                { label: "طلباتي الإدارية", icon: "fa-file-signature", section: "requests" },
                { label: "الإشعارات", icon: "fa-bell", section: "notifications" },
                { label: "استبيانات الـ Pulse", icon: "fa-heart-pulse", section: "pulse" },
                { label: "التقدير والمكافآت", icon: "fa-award", section: "recognition" },
                { label: "ملفي الشخصي", icon: "fa-user", section: "profile" },
                { label: "المساعد Vexa AI", icon: "fa-robot", href: "vexa-ai.html" }
            ]
            : [
                { label: "المساعد الذكي Vexa AI", icon: "fa-robot", href: "vexa-ai.html" },
                { label: "قاعدة المعرفة (RAG)", icon: "fa-book-open", href: "knowledge-base.html" },
                { label: "مركز الذكاء التنبؤي", icon: "fa-compass", href: "intelligence-center.html" },
                { label: "مؤشر صحة HR", icon: "fa-heart-pulse", href: "health-score.html" },
                { label: "أتمتة العمليات", icon: "fa-diagram-project", href: "workflows.html" },
                { label: "الذكاء والتحليلات", icon: "fa-brain", href: "intelligence.html" },
                { label: "الامتثال القانوني", icon: "fa-scale-balanced", href: "compliance.html" },
                { label: "سياسات الشركة", icon: "fa-building-shield", href: "company-policies.html" },
                { label: "الحضور الذكي GPS", icon: "fa-location-dot", href: "smart-attendance-settings.html" },
                { label: "تجربة الموظف ESS", icon: "fa-id-card", href: "employee-experience-admin.html" },
                { label: "الرواتب", icon: "fa-money-bill-wave", href: "payroll.html" },
                { label: "التوظيف (ATS)", icon: "fa-briefcase", href: "recruitment.html" },
                { label: "تقييم الأداء", icon: "fa-star", href: "evaluations.html" },
                { label: "العهد والأصول", icon: "fa-laptop", href: "assets.html" }
            ];

        // Build Bottom Nav
        const nav = document.createElement("nav");
        nav.className = "vexa-bottom-nav";
        nav.id = "vexaBottomNav";
        nav.setAttribute("aria-label", "Mobile Navigation");
        nav.innerHTML = primaryItems.map(item => {
            const isActive = !item.isMore && (item.id === page || (isEmployeePortal && item.id === "dashboard"));
            const safeIcon = /^[a-zA-Z0-9-]+$/.test(item.icon) ? item.icon : "fa-circle";
            const safeLabel = escHtml(item.label);
            if (item.isMore) {
                return `<button type="button" class="vexa-bnav-item" id="vexaMoreToggleBtn"><i class="fa-solid ${safeIcon}"></i><span>${safeLabel}</span></button>`;
            }
            if (item.section) {
                const safeSec = /^[a-zA-Z0-9_-]+$/.test(item.section) ? item.section : "dashboard";
                return `<button type="button" class="vexa-bnav-item ${isActive ? "active" : ""}" data-portal-sec="${safeSec}"><i class="fa-solid ${safeIcon}"></i><span>${safeLabel}</span></button>`;
            }
            const safeHref = /^[a-zA-Z0-9._-]+\.html$/.test(item.href) ? item.href : "#";
            return `<a href="${safeHref}" class="vexa-bnav-item ${isActive ? "active" : ""}"><i class="fa-solid ${safeIcon}"></i><span>${safeLabel}</span></a>`;
        }).join("");
        document.body.appendChild(nav);

        // Build Slide-Up More Drawer
        const backdrop = document.createElement("div");
        backdrop.className = "vexa-more-backdrop";
        backdrop.id = "vexaMoreBackdrop";

        const drawer = document.createElement("div");
        drawer.className = "vexa-more-drawer";
        drawer.id = "vexaMoreDrawer";
        drawer.innerHTML = `
            <div class="vexa-more-handle"></div>
            <div class="vexa-more-header">
                <h3>جميع أقسام Vexa HR</h3>
                <button type="button" id="vexaCloseMoreBtn" style="border:none; background:#f1f5f9; border-radius:8px; width:36px; height:36px; cursor:pointer;"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="vexa-more-grid">
                ${moreLinks.map(l => {
                    const safeIcon = /^[a-zA-Z0-9-]+$/.test(l.icon) ? l.icon : "fa-circle";
                    const safeLabel = escHtml(l.label);
                    if (l.section) {
                        const safeSec = /^[a-zA-Z0-9_-]+$/.test(l.section) ? l.section : "dashboard";
                        return `<button type="button" class="vexa-more-link" data-portal-sec="${safeSec}"><i class="fa-solid ${safeIcon}"></i><span>${safeLabel}</span></button>`;
                    }
                    const act = l.href === page ? "active" : "";
                    const safeHref = /^[a-zA-Z0-9._-]+\.html$/.test(l.href) ? l.href : "#";
                    return `<a href="${safeHref}" class="vexa-more-link ${act}"><i class="fa-solid ${safeIcon}"></i><span>${safeLabel}</span></a>`;
                }).join("")}
                <button type="button" class="vexa-more-link danger" id="vexaMobileLogoutBtn"><i class="fa-solid fa-right-from-bracket"></i><span>تسجيل الخروج</span></button>
            </div>
        `;
        document.body.appendChild(backdrop);
        document.body.appendChild(drawer);

        const openDrawer = () => { backdrop.classList.add("open"); drawer.classList.add("open"); };
        const closeDrawer = () => { backdrop.classList.remove("open"); drawer.classList.remove("open"); };

        document.getElementById("vexaMoreToggleBtn")?.addEventListener("click", openDrawer);
        document.getElementById("vexaCloseMoreBtn")?.addEventListener("click", closeDrawer);
        backdrop.addEventListener("click", closeDrawer);

        // Wire Employee Portal tab/section switching if on employee-portal.html
        if (isEmployeePortal) {
            document.querySelectorAll("[data-portal-sec]").forEach(btn => {
                btn.addEventListener("click", () => {
                    const sec = btn.getAttribute("data-portal-sec") || "";
                    const escapedSec = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(sec) : sec.replace(/[^a-zA-Z0-9_-]/g, "");
                    const targetNav = document.querySelector(`[data-tab="${escapedSec}"], [data-section="${escapedSec}"]`);
                    if (targetNav) targetNav.click();
                    document.querySelectorAll(".vexa-bnav-item").forEach(b => b.classList.remove("active"));
                    if (btn.classList.contains("vexa-bnav-item")) btn.classList.add("active");
                    closeDrawer();
                });
            });
        }

        // Trigger existing page logout button safely
        document.getElementById("vexaMobileLogoutBtn")?.addEventListener("click", () => {
            const existingLogout = document.getElementById("logoutBtn") || document.getElementById("adminLogoutBtn") || document.querySelector(".logout-btn");
            if (existingLogout) existingLogout.click();
            else window.location.href = "login.html";
        });
    }

    // 3. Automatic Table-to-Mobile-Card Enhancer (Injects data-label on dynamic rows)
    function enhanceTablesForMobile() {
        const tagTable = (tbl) => {
            const ths = [...tbl.querySelectorAll("thead th")].map(th => th.textContent.trim());
            if (!ths.length || ths.length > 8) return;
            tbl.classList.add("vexa-card-table");
            tbl.querySelectorAll("tbody tr").forEach(tr => {
                const tds = tr.querySelectorAll("td");
                if (tds.length !== ths.length) return;
                tds.forEach((td, i) => {
                    if (!td.getAttribute("data-label")) td.setAttribute("data-label", ths[i]);
                });
            });
        };

        document.querySelectorAll("table").forEach(tagTable);
        const obs = new MutationObserver(() => {
            document.querySelectorAll("table").forEach(tagTable);
        });
        obs.observe(document.body, { childList: true, subtree: true });
    }

    // 4. Security-First PWA Service Worker Registration & Install Prompt
    function initPWA() {
        if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
            navigator.serviceWorker.register("./sw.js").catch(() => {});
        }

        let deferredPrompt = null;
        window.addEventListener("beforeinstallprompt", (e) => {
            e.preventDefault();
            deferredPrompt = e;
            if (sessionStorage.getItem("vexa_install_dismissed")) return;

            const bar = document.createElement("div");
            bar.className = "vexa-install-bar visible";
            bar.innerHTML = `
                <div style="font-size:13px; font-weight:700;"><i class="fa-solid fa-mobile-screen-button"></i> ثبّت تطبيق Vexa HR على هاتفك</div>
                <div style="display:flex; gap:6px;">
                    <button type="button" class="vexa-install-accept" id="vexaInstallYes">تثبيت</button>
                    <button type="button" class="vexa-install-close" id="vexaInstallNo">لاحقاً</button>
                </div>`;
            document.body.appendChild(bar);

            document.getElementById("vexaInstallYes")?.addEventListener("click", async () => {
                if (!deferredPrompt) return;
                deferredPrompt.prompt();
                await deferredPrompt.userChoice;
                deferredPrompt = null;
                bar.remove();
            });
            document.getElementById("vexaInstallNo")?.addEventListener("click", () => {
                sessionStorage.setItem("vexa_install_dismissed", "1");
                bar.remove();
            });
        });
    }

    document.addEventListener("DOMContentLoaded", () => {
        initConnectivityBanner();
        initMobileNavigation();
        enhanceTablesForMobile();
        initPWA();
    });
})();
