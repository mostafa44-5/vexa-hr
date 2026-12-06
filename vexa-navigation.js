/* Vexa HR — navigation usability layer. No data, auth or API behavior. */
(function () {
  'use strict';
  const currentPage = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  function initSidebar() {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;

    const links = Array.from(sidebar.querySelectorAll('a.nav-item[href], .nav a[href]')); 
    let matched = false;
    links.forEach(link => {
      const href = (link.getAttribute('href') || '').split(/[?#]/)[0].toLowerCase();
      if (href && href === currentPage) {
        link.classList.add('active');
        link.setAttribute('aria-current', 'page');
        matched = true;
      } else {
        link.classList.remove('active');
        link.removeAttribute('aria-current');
      }
    });

    const navList = sidebar.querySelector('.nav-links');
    if (navList && !sidebar.querySelector('.vexa-sidebar-search')) {
      const searchItem = document.createElement('li');
      searchItem.className = 'vexa-sidebar-search-item';
      const wrapper = document.createElement('label');
      wrapper.className = 'vexa-sidebar-search';
      wrapper.innerHTML = '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" aria-label="البحث في القائمة" placeholder="ابحث عن صفحة..." autocomplete="off">';
      searchItem.appendChild(wrapper);
      const firstItem = navList.querySelector('li');
      if (firstItem) navList.insertBefore(searchItem, firstItem);
      else navList.prepend(searchItem);

      const input = wrapper.querySelector('input');
      const items = Array.from(navList.querySelectorAll('li')).filter(li => li.querySelector('a.nav-item'));
      const empty = document.createElement('li');
      empty.className = 'vexa-nav-empty';
      empty.textContent = 'لا توجد صفحات مطابقة';
      empty.hidden = true;
      navList.appendChild(empty);
      input.addEventListener('input', () => {
        const query = input.value.trim().toLocaleLowerCase('ar');
        let visible = 0;
        items.forEach(li => {
          const text = (li.textContent || '').toLocaleLowerCase('ar');
          const show = !query || text.includes(query);
          li.hidden = !show;
          if (show) visible++;
        });
        empty.hidden = visible > 0;
      });
      input.addEventListener('keydown', event => {
        if (event.key === 'Escape') { input.value = ''; input.dispatchEvent(new Event('input')); input.blur(); }
      });
    }
  }

  function initKeyboardAndFocus() {
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      document.querySelectorAll('.sidebar.mobile-open').forEach(sidebar => sidebar.classList.remove('mobile-open'));
      document.querySelectorAll('.vexa-sidebar-backdrop.show').forEach(backdrop => backdrop.classList.remove('show'));
    });
    document.querySelectorAll('button:not([type])').forEach(button => {
      if (!button.closest('form')) button.setAttribute('type', 'button');
    });
  }

  function run() { initSidebar(); initKeyboardAndFocus(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
})();
