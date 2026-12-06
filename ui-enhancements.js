/* ============================================================================
   Vexa HR — Global UI Enhancements (Dark/Light Mode + Auto-Hide Sidebar)
   ============================================================================ */
(function () {
    const THEME_KEY = "vexa_theme";
    const SIDEBAR_KEY = "vexa_sidebar_autohide";

    // 1. تطبيق الوضع المحفوظ فوراً قبل رسم الصفحة لمنع الوميض (FOUC)
    const savedTheme = localStorage.getItem(THEME_KEY) || "light";
    if (savedTheme === "dark") {
        document.documentElement.setAttribute("data-theme", "dark");
    }

    const savedAutoHide = localStorage.getItem(SIDEBAR_KEY);
    const isAutoHideInitial = savedAutoHide === null ? false : savedAutoHide === "true";
    if (isAutoHideInitial) {
        document.documentElement.classList.add("sidebar-autohide");
    }

    function isDark() {
        return document.documentElement.getAttribute("data-theme") === "dark";
    }

    function isAutoHide() {
        return document.documentElement.classList.contains("sidebar-autohide");
    }

    function applyTheme(dark) {
        if (dark) {
            document.documentElement.setAttribute("data-theme", "dark");
            localStorage.setItem(THEME_KEY, "dark");
        } else {
            document.documentElement.removeAttribute("data-theme");
            localStorage.setItem(THEME_KEY, "light");
        }
        updateButtonsUI();
    }

    function applyAutoHide(enabled) {
        if (enabled) {
            document.documentElement.classList.add("sidebar-autohide");
            localStorage.setItem(SIDEBAR_KEY, "true");
        } else {
            document.documentElement.classList.remove("sidebar-autohide");
            localStorage.setItem(SIDEBAR_KEY, "false");
        }
        updateButtonsUI();
    }

    function updateButtonsUI() {
        const themeBtn = document.getElementById("vexaThemeToggleBtn");
        if (themeBtn) {
            if (isDark()) {
                themeBtn.innerHTML = '<i class="fa-solid fa-sun"></i> <span>الوضع النهاري</span>';
                themeBtn.title = "التبديل للوضع النهاري";
            } else {
                themeBtn.innerHTML = '<i class="fa-solid fa-moon"></i> <span>الوضع الليلي</span>';
                themeBtn.title = "التبديل للوضع الليلي";
            }
        }

        const sidebarBtn = document.getElementById("vexaSidebarToggleBtn");
        if (sidebarBtn) {
            const auto = isAutoHide();
            sidebarBtn.classList.toggle("is-active", auto);
            if (auto) {
                sidebarBtn.innerHTML = '<i class="fa-solid fa-bars-staggered"></i> <span>تثبيت القائمة</span>';
                sidebarBtn.title = "الإخفاء التلقائي مفعل — اضغط لتثبيت الشريط الجانبي";
            } else {
                sidebarBtn.innerHTML = '<i class="fa-solid fa-bars"></i> <span>إخفاء تلقائي</span>';
                sidebarBtn.title = "اضغط لتفعيل الإخفاء التلقائي للشريط الجانبي";
            }
        }
    }

    function wrapSidebarLabels(sidebar) {
        sidebar.querySelectorAll(".nav-item").forEach((link) => {
            if (!link.getAttribute("title")) {
                link.setAttribute("title", link.textContent.trim());
            }
            if (link.querySelector(".vexa-nav-label")) return;

            const textNodes = Array.from(link.childNodes).filter(
                (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0
            );
            if (textNodes.length > 0) {
                const span = document.createElement("span");
                span.className = "vexa-nav-label";
                span.textContent = textNodes.map((n) => n.textContent.trim()).join(" ");
                textNodes.forEach((n) => n.remove());
                link.appendChild(span);
            }
        });
    }

    function initUIControls() {
        const sidebar = document.querySelector(".sidebar");
        const mainContent = document.querySelector(".main-content");
        const topbarActions = document.querySelector(".topbar-actions");

        const themeBtn = document.createElement("button");
        themeBtn.type = "button";
        themeBtn.id = "vexaThemeToggleBtn";
        themeBtn.className = topbarActions ? "top-btn" : "vexa-ui-btn";
        themeBtn.addEventListener("click", () => applyTheme(!isDark()));

        let sidebarBtn = null;
        if (sidebar) {
            wrapSidebarLabels(sidebar);

            sidebarBtn = document.createElement("button");
            sidebarBtn.type = "button";
            sidebarBtn.id = "vexaSidebarToggleBtn";
            sidebarBtn.className = topbarActions ? "top-btn" : "vexa-ui-btn";

            const backdrop = document.createElement("div");
            backdrop.className = "vexa-sidebar-backdrop";
            document.body.appendChild(backdrop);

            const closeMobile = () => {
                sidebar.classList.remove("mobile-open");
                backdrop.classList.remove("show");
            };
            backdrop.addEventListener("click", closeMobile);

            sidebarBtn.addEventListener("click", () => {
                if (window.innerWidth <= 768) {
                    const opening = !sidebar.classList.contains("mobile-open");
                    sidebar.classList.toggle("mobile-open", opening);
                    backdrop.classList.toggle("show", opening);
                } else {
                    applyAutoHide(!isAutoHide());
                }
            });
        }

        if (topbarActions) {
            if (sidebarBtn) topbarActions.prepend(sidebarBtn);
            topbarActions.appendChild(themeBtn);
        } else if (mainContent) {
            const bar = document.createElement("div");
            bar.className = "vexa-ui-controls vexa-floating-bar";
            if (sidebarBtn) bar.appendChild(sidebarBtn);
            bar.appendChild(themeBtn);
            mainContent.prepend(bar);
        } else {
            const corner = document.createElement("div");
            corner.className = "vexa-ui-controls vexa-corner-float";
            corner.appendChild(themeBtn);
            document.body.appendChild(corner);
        }

        updateButtonsUI();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initUIControls);
    } else {
        initUIControls();
    }
})();
