// From sm64-discord's web/app.js: mouse look with pointer lock during gameplay.
// Needs the game's exports _web_controls_wants_pointer_lock and _web_controls_pointer_lock_lost, and a global Module.
// Mouse look (free camera) holds the mouse with pointer lock, only during gameplay: the game itself
// leaves pointer lock for pause, menus, chat and the console, and re-takes it on the next click.
// This adds what the browser needs on top (same approach as halo-discord's hosted shell):
// - losing the lock without the game asking (the browser eats Esc) pauses, so nobody is stuck;
// - a click retries once after Chrome's ~1 s re-lock cooldown following an Esc unlock;
// - no Ctrl combination reaches the browser/Discord while locked (Ctrl crouches).
export function setupPointerLock(canvas) {
  if (!canvas || typeof canvas.addEventListener !== 'function' || typeof document.addEventListener !== 'function' ||
      typeof window.addEventListener !== 'function') { return; }
  const wantsLock = () => typeof Module._web_controls_wants_pointer_lock === 'function' &&
                          Module._web_controls_wants_pointer_lock() === 1;
  let lastEscape = -Infinity, retryTimer = 0, retried = false;
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') { lastEscape = performance.now(); }
    if (e.ctrlKey && document.pointerLockElement === canvas) { e.preventDefault(); }
  }, true);
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) { clearTimeout(retryTimer); return; }
    // Esc that also reached the game already pauses it; don't press Start twice.
    setTimeout(() => {
      if (performance.now() - lastEscape < 400 || document.pointerLockElement === canvas) { return; }
      if (wantsLock() && typeof Module._web_controls_pointer_lock_lost === 'function') {
        Module._web_controls_pointer_lock_lost();
      }
    }, 150);
  });
  const requestLock = () => {
    if (document.pointerLockElement === canvas || !wantsLock()) { return; }
    try {
      const request = canvas.requestPointerLock();
      if (request && typeof request.catch === 'function') { request.catch(onLockError); }
    } catch (e) { onLockError(e); }
  };
  function onLockError() {
    if (retried) { return; }
    retried = true;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(requestLock, 1200); // once, after the re-lock cooldown
  }
  canvas.addEventListener('click', () => { retried = false; requestLock(); });
}
