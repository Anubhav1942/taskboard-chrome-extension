/* ───────────────────────────────────────────
   TaskBoard — background service worker
   Acts as a persistent storage hub.
   - In-memory cache: survives newtab page refreshes
   - chrome.storage.local: survives browser restarts
─────────────────────────────────────────── */
'use strict';

let cache       = {};
let cacheLoaded = false;

async function ensureCache() {
  if (!cacheLoaded) {
    cache = await chrome.storage.local.get(null) || {};
    cacheLoaded = true;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    await ensureCache();

    if (msg.type === 'GET') {
      const val = cache[msg.key];
      sendResponse(val !== undefined ? val : (msg.fallback ?? null));

    } else if (msg.type === 'SET') {
      Object.assign(cache, msg.data);
      await new Promise(r => chrome.storage.local.set(msg.data, r));
      sendResponse({ ok: true });

    } else if (msg.type === 'GET_ALL') {
      sendResponse({ ...cache });

    } else if (msg.type === 'DEL') {
      delete cache[msg.key];
      await new Promise(r => chrome.storage.local.remove(msg.key, r));
      sendResponse({ ok: true });

    } else {
      sendResponse(null);
    }
  })();
  return true; // keep message channel open for async response
});

// Pre-load cache immediately so first GET is fast
ensureCache();
