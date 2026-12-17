const detectedPlatform = detectPlatform(navigator.userAgent);
const detectedRow = detectedPlatform ? document.querySelector(`[data-platform="${detectedPlatform}"]`) : null;

if (detectedRow) {
  detectedRow.classList.add('is-detected');
  const tag = detectedRow.querySelector('[data-platform-match]');
  if (tag) tag.hidden = false;
}

const header = document.querySelector('[data-site-header]');
const menuToggle = document.querySelector('[data-menu-toggle]');
const siteNav = document.getElementById('site-nav');

if (header && menuToggle && siteNav) {
  const setMenuOpen = (open) => {
    header.classList.toggle('menu-open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
  };

  menuToggle.addEventListener('click', () => {
    setMenuOpen(!header.classList.contains('menu-open'));
  });

  siteNav.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a')) setMenuOpen(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !header.classList.contains('menu-open')) return;
    setMenuOpen(false);
    menuToggle.focus();
  });

  document.addEventListener('pointerdown', (event) => {
    if (header.classList.contains('menu-open') && event.target instanceof Node && !header.contains(event.target)) {
      setMenuOpen(false);
    }
  });

  window.matchMedia('(min-width: 901px)').addEventListener('change', (event) => {
    if (event.matches) setMenuOpen(false);
  });
}

const gallery = document.querySelector('[data-shot-gallery]');

if (gallery) {
  const tablist = gallery.querySelector('.shot-tabs');
  const tabs = [...gallery.querySelectorAll('[data-shot]')];
  const panels = [...gallery.querySelectorAll('[data-shot-panel]')];

  if (tablist && tabs.length && panels.length) {
    tablist.hidden = false;

    const selectShot = (shot) => {
      tabs.forEach((tab) => {
        const active = tab.dataset.shot === shot;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-pressed', String(active));
      });

      panels.forEach((panel) => {
        const active = panel.dataset.shotPanel === shot;
        if (active) {
          panel.hidden = false;
          panel.classList.add('is-active');
        } else {
          panel.hidden = true;
          panel.classList.remove('is-active');
        }
      });
    };

    selectShot(tabs.find((tab) => tab.classList.contains('is-active'))?.dataset.shot ?? tabs[0].dataset.shot);

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => selectShot(tab.dataset.shot));
    });

    tablist.addEventListener('keydown', (event) => {
      const current = tabs.indexOf(document.activeElement);
      if (current < 0) return;

      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % tabs.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;

      if (next === null) return;
      event.preventDefault();
      tabs[next].focus();
      selectShot(tabs[next].dataset.shot);
    });
  }
}

const revealElements = document.querySelectorAll('[data-reveal]');

if ('IntersectionObserver' in window) {
  document.documentElement.classList.add('has-reveal');

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    });
  }, { threshold: 0.12 });

  revealElements.forEach((element) => observer.observe(element));
} else {
  revealElements.forEach((element) => element.classList.add('is-visible'));
}

function detectPlatform(userAgent) {
  if (/Android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macos';
  if (/Windows/i.test(userAgent)) return 'windows';
  if (/Linux|X11/i.test(userAgent)) return 'linux';
  return null;
}
