(() => {
  'use strict';

  // Settings
  const IDLE_LOCK_MS = 15 * 60 * 1000;      // auto-lock after 15 minutes without activity
  const FREE_ATTEMPTS = 5;                   // wrong PINs before a pause
  const BASE_PAUSE_MS = 30 * 1000;           // first pause; doubles each round, max 15 min
  const MAX_PAUSE_MS = 15 * 60 * 1000;
  const FAIL_KEY = 'idss.doc.fails';

  const LOGO_HTML = __LOGO_HTML__;   // official school logo, injected by tools/build.mjs
  Object.defineProperty(window, 'IDSS_LOGO_HTML', { value: LOGO_HTML, writable: false });
  const PAYLOAD = JSON.parse(document.getElementById('payload').textContent);

  const pinInput = document.getElementById('pinInput');
  const pinError = document.getElementById('pinError');
  const unlockBtn = document.getElementById('unlockBtn');
  const app = document.getElementById('protectedApp');
  const btnLabel = unlockBtn.textContent;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let busy = false;
  let idleTimer = 0;

  document.querySelectorAll('[data-logo]').forEach(el => { el.innerHTML = LOGO_HTML; });

  // Base64 decode without external libraries
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  async function decryptPayload(pin) {
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: b64(PAYLOAD.salt), iterations: PAYLOAD.it },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64(PAYLOAD.iv), additionalData: enc.encode(PAYLOAD.aad) },
      key,
      b64(PAYLOAD.ct)
    );
    return JSON.parse(dec.decode(plain));
  }

  // Wrong-PIN pause (stored in the browser; slows down guessing through this page)
  function readFails() {
    try { return JSON.parse(localStorage.getItem(FAIL_KEY)) || { n: 0, until: 0 }; }
    catch { return { n: 0, until: 0 }; }
  }
  function writeFails(state) {
    try {
      if (state) localStorage.setItem(FAIL_KEY, JSON.stringify(state));
      else localStorage.removeItem(FAIL_KEY);
    } catch { /* storage unavailable: pause works only for this page view */ }
  }
  function pauseLeftMs() { return Math.max(0, readFails().until - Date.now()); }

  function setBusy(on) {
    busy = on;
    unlockBtn.disabled = on;
    pinInput.disabled = on;
    unlockBtn.textContent = on ? 'Provjera…' : btnLabel;
  }

  function showPause() {
    const left = pauseLeftMs();
    if (left <= 0) { pinError.textContent = ''; pinInput.disabled = false; unlockBtn.disabled = false; return; }
    pinInput.disabled = true;
    unlockBtn.disabled = true;
    pinError.textContent = `Previše pogrešnih unosa. Pokušajte ponovo za ${Math.ceil(left / 1000)} s.`;
    setTimeout(showPause, 1000);
  }

  async function tryUnlock() {
    if (busy || pauseLeftMs() > 0) return;
    const pin = pinInput.value.trim();
    pinInput.value = '';
    if (!/^\d{6}$/.test(pin)) {
      pinError.textContent = 'Pogrešan PIN. Pristup odbijen.';
      pinInput.focus();
      return;
    }
    if (!window.crypto || !crypto.subtle) {
      pinError.textContent = 'Ovaj preglednik ne podržava zaštićeno otvaranje. Otvorite dokument preko https veze.';
      return;
    }

    setBusy(true);
    let data = null;
    try { data = await decryptPayload(pin); } catch { data = null; }
    setBusy(false);

    if (!data) {
      const f = readFails();
      f.n += 1;
      if (f.n % FREE_ATTEMPTS === 0) {
        const round = f.n / FREE_ATTEMPTS - 1;
        f.until = Date.now() + Math.min(MAX_PAUSE_MS, BASE_PAUSE_MS * 2 ** round);
      }
      writeFails(f);
      pinError.textContent = 'Pogrešan PIN. Pristup odbijen.';
      if (pauseLeftMs() > 0) showPause(); else pinInput.focus();
      return;
    }

    writeFails(null);
    pinError.textContent = '';
    mount(data);
  }

  function mount(data) {
    document.title = data.title;
    app.innerHTML = data.html;
    const s = document.createElement('script');
    s.textContent = data.js;
    document.body.appendChild(s);
    s.remove();
    document.body.classList.remove('locked');
    document.body.classList.add('unlocked');
    window.scrollTo(0, 0);
    armIdle();
  }

  // Removes all decrypted content from the page
  function wipe() {
    clearTimeout(idleTimer);
    app.innerHTML = '';
    document.body.classList.remove('unlocked');
    document.body.classList.add('locked');
  }

  // Lock = wipe the page and reload, so nothing decrypted stays in memory
  function lockDocument() {
    if (!document.body.classList.contains('unlocked')) return;
    wipe();
    location.reload();
  }
  window.lockDocument = lockDocument;

  function armIdle() {
    clearTimeout(idleTimer);
    if (document.body.classList.contains('unlocked')) idleTimer = setTimeout(lockDocument, IDLE_LOCK_MS);
  }
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(ev =>
    window.addEventListener(ev, armIdle, { passive: true })
  );

  // Leaving the page (or back/forward cache) never keeps the document open
  window.addEventListener('pagehide', () => { if (document.body.classList.contains('unlocked')) wipe(); });
  window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

  unlockBtn.addEventListener('click', tryUnlock);
  pinInput.addEventListener('keydown', e => { if (e.key === 'Enter') tryUnlock(); });
  if (pauseLeftMs() > 0) showPause();
})();
