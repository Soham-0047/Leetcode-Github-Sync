/**
 * content_isolated.js — Runs in ISOLATED world.
 *
 * Responsibilities:
 *  1. Listen for the "__lc_accepted" CustomEvent dispatched by content_main.js
 *     and relay the payload to background.js via chrome.runtime.sendMessage.
 *  2. Run a MutationObserver as a safety-net: if LeetCode's DOM shows
 *     "Accepted" but the fetch interceptor didn't fire (e.g. page cached),
 *     trigger a manual code extraction request to the MAIN world.
 *  3. Debounce so every Accepted verdict only triggers one GitHub push.
 */
(function () {
  'use strict';

  /* ─────────────────────────────────────────────────────────────────────────
   * Dedup guard
   * ───────────────────────────────────────────────────────────────────────── */
  let _lastSyncTs = 0;
  const DEBOUNCE_MS = 6000; // must match content_main.js

  /* ─────────────────────────────────────────────────────────────────────────
   * Primary path: __lc_accepted from MAIN world
   * ───────────────────────────────────────────────────────────────────────── */
  window.addEventListener('__lc_accepted', (e) => {
    _handleAccepted(e.detail);
  });

  /* ─────────────────────────────────────────────────────────────────────────
   * Fallback path: MutationObserver watching for "Accepted" in the DOM.
   *
   * LeetCode renders the verdict inside a dynamically-added element.
   * We watch for any node whose text is exactly "Accepted" and sits within
   * a result-panel context, then ask the MAIN world to send us the code.
   * ───────────────────────────────────────────────────────────────────────── */
  const _observer = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (_nodeContainsAccepted(node)) {
          _log('MutationObserver detected "Accepted" in DOM – requesting code from MAIN world');
          _requestCodeFromMain();
          return;
        }
      }
    }
  });

  _observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  /**
   * Returns true if the node (or any descendant) displays the word "Accepted"
   * in a way that is consistent with LeetCode's submission result panel.
   */
  function _nodeContainsAccepted(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return false;

    // Fast text-content check first
    const text = (node.textContent || '').trim();
    if (!/\bAccepted\b/.test(text)) return false;

    // Make sure this isn't a false-positive (e.g. "Not Accepted", "Wrong Answer")
    if (/Wrong Answer|Runtime Error|Time Limit|Memory Limit|Compile Error|Output Limit/i.test(text)) return false;

    // Look for elements that specifically contain ONLY "Accepted"
    const els = node.querySelectorAll?.('span, div, p, h3, h4, h5') || [];
    for (const el of els) {
      if (/^\s*Accepted\s*$/.test(el.textContent)) {
        // Check it's greenish (LeetCode colours the verdict)
        const style = window.getComputedStyle(el);
        const color = style.color || '';
        const cls   = el.className || '';
        // green in various forms
        if (/rgb\(0,\s*1[5-9]\d|rgb\(0,\s*2\d\d|#0|text-green|text-\[#/i.test(color + cls)) {
          return true;
        }
        // Or check parent classes
        let p = el.parentElement;
        for (let i = 0; i < 6 && p; i++) {
          if (/accepted|success|result/i.test(p.className || '') ||
              p.getAttribute?.('data-e2e-locator')?.includes('result')) {
            return true;
          }
          p = p.parentElement;
        }
      }
    }

    // Broader: data-e2e-locator="submission-result" contains "Accepted"
    const resultEl = node.querySelector?.('[data-e2e-locator="submission-result"]');
    if (resultEl && /\bAccepted\b/.test(resultEl.textContent)) return true;

    return false;
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * Request code from MAIN world (MutationObserver fallback)
   * ───────────────────────────────────────────────────────────────────────── */
  function _requestCodeFromMain() {
    const now = Date.now();
    if (now - _lastSyncTs < DEBOUNCE_MS) {
      _log('Debounced MutationObserver trigger');
      return;
    }

    // Listen for the MAIN world's response (once)
    window.addEventListener('__lc_code_response', (e) => {
      _handleAccepted(e.detail);
    }, { once: true });

    // Ask MAIN world to collect and send code
    window.dispatchEvent(new CustomEvent('__lc_request_code'));
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * Core handler – send payload to background.js
   * ───────────────────────────────────────────────────────────────────────── */
  function _handleAccepted({ code, lang, slug, title, ts } = {}) {
    const now = Date.now();
    if (now - _lastSyncTs < DEBOUNCE_MS) {
      _log('Debounced duplicate accepted event');
      return;
    }

    if (!code || code.trim().length === 0) {
      _log('Received accepted event but code is empty – aborting');
      return;
    }

    _lastSyncTs = now;
    _log(`Syncing "${title}" (${lang}) → GitHub`);

    chrome.runtime.sendMessage(
      { type: 'SYNC_TO_GITHUB', payload: { code, lang, slug, title } },
      (response) => {
        if (chrome.runtime.lastError) {
          _log(`ERROR: ${chrome.runtime.lastError.message}`);
          return;
        }
        if (response?.success) {
          _log(`✅ Pushed to GitHub: ${response.url}`);
        } else {
          _log(`❌ Push failed: ${response?.error}`);
        }
      }
    );
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * Utility
   * ───────────────────────────────────────────────────────────────────────── */
  function _log(msg) {
    console.debug(`%c[LC→GH ISO]%c ${msg}`, 'color:#58a6ff;font-weight:bold', 'color:inherit');
  }

  _log('Loaded ✓  (MutationObserver active)');
})();
