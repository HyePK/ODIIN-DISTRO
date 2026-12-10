(() => {
  'use strict';
  const transitionKey = 'odiin-distro-splash-transition';
  let active = false;

  function showSplash(complete) {
    if (active) return;
    active = true;
    const splash = document.createElement('div');
    splash.id = 'brandSplash';
    splash.setAttribute('role', 'dialog');
    splash.setAttribute('aria-modal', 'true');
    splash.setAttribute('aria-label', 'Welcome to ODIIN DISTRO');
    const logo = document.createElement('img');
    logo.alt = 'ODIIN DISTRO — Music, Movies, Creative Freedom';
    logo.src = '/assets/odiin-distro-logo.png';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.textContent = 'Continue';
    splash.append(logo, skip);
    const previousFocus = document.activeElement;
    const siblings = [...document.body.children].map(element => [element, element.inert]);
    siblings.forEach(([element]) => { element.inert = true; });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    let timer;
    const close = () => {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      splash.remove();
      siblings.forEach(([element, wasInert]) => { element.inert = wasInert; });
      document.body.style.overflow = overflow;
      if (previousFocus && previousFocus !== document.body) previousFocus.focus();
      complete?.();
    };
    skip.onclick = close;
    splash.addEventListener('keydown', event => {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') { event.preventDefault(); skip.focus(); }
    });
    logo.addEventListener('animationend', close, { once: true });
    logo.addEventListener('error', close, { once: true });
    document.body.append(splash);
    skip.focus({ preventScroll: true });
    timer = setTimeout(close, 20500);
  }

  window.odiinShowSplash = showSplash;
  document.addEventListener('DOMContentLoaded', () => {
    let arrivedFromSplash = false;
    try {
      const expected = sessionStorage.getItem(transitionKey);
      arrivedFromSplash = expected === location.href;
      sessionStorage.removeItem(transitionKey);
    } catch (_) {}
    if (!arrivedFromSplash) showSplash();

    const replaying = new WeakSet();
    document.addEventListener('click', event => {
      const control = event.target.closest('a[href],button[data-page],button[data-panel],button.jump,#epkNav,.openUpload');
      if (!control || replaying.has(control) || control.disabled || event.defaultPrevented) return;
      const anchor = control.closest('a[href]');
      if (anchor && (anchor.hasAttribute('download') || /^mailto:|^tel:/i.test(anchor.getAttribute('href') || ''))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      showSplash(() => {
        if (anchor) {
          const destination = new URL(anchor.href, location.href);
          if (destination.origin === location.origin) {
            try { sessionStorage.setItem(transitionKey, destination.href); } catch (_) {}
            location.assign(destination.href);
          } else if (anchor.target === '_blank') {
            const opened = window.open(destination.href, '_blank', 'noopener');
            if (!opened) location.assign(destination.href);
          }
          else location.assign(destination.href);
          return;
        }
        replaying.add(control);
        control.click();
        queueMicrotask(() => replaying.delete(control));
      });
    }, true);
  });
})();
