/**
 * content_main.js — Runs in the PAGE'S JavaScript context (MAIN world).
 *
 * CORE STRATEGY (v3):
 *   Stop scraping the DOM — intercept LeetCode's own GraphQL responses instead.
 *   LeetCode fetches the full problem object (title, difficulty, topicTags,
 *   content/HTML) via GraphQL before the page renders. We read that JSON and
 *   cache it. This is 100% reliable regardless of React re-renders / unmounts.
 *
 *   GraphQL operations we watch:
 *     • "questionData" / "questionTitle" / "questionContent"
 *         → gives content (HTML), difficulty, topicTags, title
 *     • "submitSolution" mutation
 *         → gives submissionId
 *     • "submissionDetails" query
 *         → gives status (Accepted / not)
 *
 *   REST endpoints we still watch:
 *     • POST /problems/{slug}/submit/          → typed_code + lang
 *     • GET  /submissions/detail/{id}/check/   → status_msg
 */
(function () {
  'use strict';

  /* ─────────────────────────────────────────────────────────────────────────
   * Problem data cache — filled from GraphQL response
   * ───────────────────────────────────────────────────────────────────────── */
  const _problem = {
    title:       null,
    slug:        null,
    url:         null,
    difficulty:  null,
    tags:        [],
    htmlContent: null,   // raw HTML from GraphQL "content" field
    description: null,   // converted to Markdown
    ready:       false,
  };

  /* ─────────────────────────────────────────────────────────────────────────
   * Submission state
   * ───────────────────────────────────────────────────────────────────────── */
  let _capturedCode = null;
  let _capturedLang = null;
  let _lastDispatch  = 0;
  const DEBOUNCE_MS  = 6000;

  /* ─────────────────────────────────────────────────────────────────────────
   * Fetch interceptor — the heart of v3
   * ───────────────────────────────────────────────────────────────────────── */
  const _origFetch = window.fetch.bind(window);

  window.fetch = async function (input, init = {}) {
    const url    = input instanceof Request ? input.url    : String(input);
    const method = (input instanceof Request ? input.method : (init.method || 'GET')).toUpperCase();

    /* ── A: REST submit ──────────────────────────────────────────────────── */
    if (method === 'POST' && /\/problems\/[\w-]+\/submit\/?$/.test(url)) {
      const bodyText = _readBody(init);
      if (bodyText) {
        try {
          const d = JSON.parse(bodyText);
          if (d.typed_code) {
            _capturedCode = d.typed_code;
            _capturedLang = _normLang(d.lang || '');
            _log(`Code captured (REST) lang:${_capturedLang} ${_capturedCode.length}ch`);
          }
        } catch (_) {}
      }
      const res = await _origFetch(input, init);
      res.clone().json().then(d => {
        if (d?.submission_id) window.__lc_sid = d.submission_id;
      }).catch(() => {});
      return res;
    }

    /* ── B: REST check ───────────────────────────────────────────────────── */
    if (/\/submissions\/detail\/\d+\/check\/?$/.test(url)) {
      const res = await _origFetch(input, init);
      res.clone().json().then(d => {
        if (d?.status_msg === 'Accepted') {
          _log('Accepted via REST check');
          _dispatchAccepted();
        }
      }).catch(() => {});
      return res;
    }

    /* ── C: GraphQL — this is where all the good data comes from ─────────── */
    if (method === 'POST' && url.includes('/graphql')) {
      const bodyText = _readBody(init);
      let bodyData = null;
      if (bodyText) { try { bodyData = JSON.parse(bodyText); } catch (_) {} }

      // Capture code from submit mutation variables
      if (bodyData?.variables?.typedCode) {
        _capturedCode = bodyData.variables.typedCode;
        _capturedLang = _normLang(bodyData.variables.lang || '');
        _log(`Code captured (GraphQL) lang:${_capturedLang}`);
      }

      const res = await _origFetch(input, init);

      // Clone and inspect the response asynchronously
      res.clone().json().then(data => {
        // ── C1: Problem data queries (any that return a "question" object) ──
        const q = data?.data?.question;
        if (q) {
          _cacheFromQuestionObject(q);
        }

        // Some queries return it under different keys
        const altKeys = ['questionData', 'problemsetQuestionList'];
        for (const k of altKeys) {
          const node = data?.data?.[k];
          if (node?.question) { _cacheFromQuestionObject(node.question); break; }
          if (node && node.content !== undefined) { _cacheFromQuestionObject(node); break; }
        }

        // ── C2: submitSolution mutation ───────────────────────────────────
        if (data?.data?.submitSolution?.submissionId) {
          window.__lc_sid = data.data.submitSolution.submissionId;
        }

        // ── C3: submissionDetails query ───────────────────────────────────
        const det = data?.data?.submissionDetails;
        if (det) {
          const status = (det.statusDisplay || det.status || '').trim().toLowerCase();
          if (status === 'accepted') {
            _log('Accepted via GraphQL submissionDetails');
            _dispatchAccepted();
          }
        }

        // ── C4: check query (some LC versions) ───────────────────────────
        if (data?.data?.check?.statusMsg === 'Accepted' ||
            data?.status_msg === 'Accepted') {
          _log('Accepted via GraphQL check');
          _dispatchAccepted();
        }

      }).catch(() => {});

      return res;
    }

    return _origFetch(input, init);
  };

  /* ─────────────────────────────────────────────────────────────────────────
   * Cache problem data from a GraphQL "question" object
   * ───────────────────────────────────────────────────────────────────────── */
  function _cacheFromQuestionObject(q) {
    if (!q || typeof q !== 'object') return;

    // Only update fields that are present and non-empty
    if (q.title && !_problem.title) {
      _problem.title = q.title;
      _log(`Cached title: "${q.title}"`);
    }
    if (q.titleSlug && !_problem.slug) {
      _problem.slug = q.titleSlug;
    }
    if (q.difficulty && q.difficulty !== 'Unknown') {
      _problem.difficulty = q.difficulty;
      _log(`Cached difficulty: "${q.difficulty}"`);
    }
    if (Array.isArray(q.topicTags) && q.topicTags.length > 0) {
      _problem.tags = q.topicTags.map(t => t.name || t.slug || t).filter(Boolean);
      _log(`Cached tags: [${_problem.tags.join(', ')}]`);
    }

    // "content" is the HTML string of the problem description
    const html = q.content || q.translatedContent;
    if (html && typeof html === 'string' && html.length > 50) {
      _problem.htmlContent = html;
      _problem.description = _htmlToMarkdown(html);
      _problem.ready       = true;
      _log(`Cached description from GraphQL (${_problem.description.length}ch)`);
    }
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * XHR fallback interceptor
   * ───────────────────────────────────────────────────────────────────────── */
  const _origOpen = XMLHttpRequest.prototype.open;
  const _origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (m, u, ...r) {
    this.__lc_m = m.toUpperCase(); this.__lc_u = u;
    return _origOpen.apply(this, [m, u, ...r]);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const url = this.__lc_u || '';
    if (this.__lc_m === 'POST' && /\/problems\/[\w-]+\/submit\/?$/.test(url)) {
      try {
        const d = JSON.parse(body || '{}');
        if (d.typed_code) {
          _capturedCode = d.typed_code;
          _capturedLang = _normLang(d.lang || '');
          _log(`Code captured (XHR) lang:${_capturedLang}`);
        }
      } catch (_) {}
    }
    if (/\/submissions\/detail\/\d+\/check\/?$/.test(url)) {
      this.addEventListener('load', () => {
        try {
          if (JSON.parse(this.responseText)?.status_msg === 'Accepted') {
            _log('Accepted via XHR'); _dispatchAccepted();
          }
        } catch (_) {}
      });
    }
    // Also capture graphql XHR responses
    if (url.includes('/graphql')) {
      this.addEventListener('load', () => {
        try {
          const data = JSON.parse(this.responseText);
          const q    = data?.data?.question;
          if (q) _cacheFromQuestionObject(q);
          const det = data?.data?.submissionDetails;
          if (det && /^accepted$/i.test((det.statusDisplay || det.status || ''))) {
            _log('Accepted via XHR GraphQL'); _dispatchAccepted();
          }
        } catch (_) {}
      });
    }
    return _origSend.apply(this, [body]);
  };

  /* ─────────────────────────────────────────────────────────────────────────
   * Dispatch — waits up to 5 s for GraphQL cache if not ready yet
   * (In practice the GraphQL response arrives before submission completes)
   * ───────────────────────────────────────────────────────────────────────── */
  function _dispatchAccepted() {
    const now = Date.now();
    if (now - _lastDispatch < DEBOUNCE_MS) { _log('Debounced'); return; }
    _lastDispatch = now;

    const code = _capturedCode || _monacoExtract();
    if (!code?.trim()) { _log('No code — aborting'); return; }

    if (_problem.ready) {
      _doDispatch(code);
      return;
    }

    // Wait up to 5 s for GraphQL response (polls every 300 ms)
    _log('Waiting for GraphQL problem cache…');
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      if (_problem.ready || tries >= 17) {
        clearInterval(t);
        if (!_problem.ready) _log('Cache timeout — dispatching with partial data');
        _doDispatch(code);
      }
    }, 300);
  }

  function _doDispatch(code) {
    const slug  = _problem.slug  || _slugFromURL();
    const title = _problem.title || _titleFromDOM();
    const lang  = _capturedLang  || _domExtractLang();

    const problem = {
      title,
      slug,
      url:         `https://leetcode.com/problems/${slug}/`,
      difficulty:  _problem.difficulty  || 'Unknown',
      tags:        _problem.tags        || [],
      description: _problem.description || _domExtractDescriptionFallback(),
    };

    _log(`Dispatching "${title}" | ${lang} | ${problem.difficulty} | tags:${problem.tags.length} | desc:${problem.description?.length || 0}ch`);

    window.dispatchEvent(new CustomEvent('__lc_accepted', {
      detail: { code, lang, slug, title, problem, ts: Date.now() }
    }));
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * DOM fallback for description (only if GraphQL cache missed entirely)
   * ───────────────────────────────────────────────────────────────────────── */
  function _domExtractDescriptionFallback() {
    const selectors = [
      '[data-track-load="description_content"]',
      '.elfjS', '.xFUwe', '._1l1MA',
      '.question-content__JfgR', '.content__u3I1', '.question-content',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el?.textContent.trim().length > 60) {
        const md = _htmlToMarkdown(el.innerHTML);
        if (md.trim().length > 30) return md;
      }
    }
    return '_Problem statement unavailable. Visit the [LeetCode problem page]' +
           `(https://leetcode.com/problems/${_slugFromURL()}/) for the description._`;
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * HTML → Markdown
   * Accepts either a string of HTML or a DOM element.
   * ───────────────────────────────────────────────────────────────────────── */
  function _htmlToMarkdown(input) {
    // Parse string to DOM if needed
    let root;
    if (typeof input === 'string') {
      const tmp = document.createElement('div');
      tmp.innerHTML = input;
      root = tmp;
    } else {
      root = input.cloneNode(true);
    }

    // Strip non-content nodes
    root.querySelectorAll(
      'button,svg,script,style,[aria-hidden="true"],' +
      '[class*="copy"],[class*="Copy"],[class*="expand"]'
    ).forEach(e => e.remove());

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent.replace(/[ \t]+/g, ' ');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag  = node.tagName.toLowerCase();
      const kids = () => [...node.childNodes].map(walk).join('');

      switch (tag) {
        case 'p':
          return `\n\n${kids().trim()}\n\n`;
        case 'br':
          return '  \n';
        case 'strong':
        case 'b': {
          const i = kids().trim();
          return i ? `**${i}**` : '';
        }
        case 'em':
        case 'i': {
          const i = kids().trim();
          return i ? `*${i}*` : '';
        }
        case 'code': {
          if (node.closest('pre')) return node.textContent;
          const i = node.textContent.trim();
          return i ? `\`${i}\`` : '';
        }
        case 'pre': {
          const cEl  = node.querySelector('code');
          const body = (cEl ? cEl.textContent : node.textContent).trimEnd();
          const lang = (cEl?.className || '').match(/language-(\w+)/)?.[1] || '';
          return `\n\n\`\`\`${lang}\n${body}\n\`\`\`\n\n`;
        }
        case 'ul': {
          const items = [...node.querySelectorAll(':scope > li')]
            .map(li => `- ${li.textContent.replace(/\s+/g, ' ').trim()}`).join('\n');
          return `\n\n${items}\n\n`;
        }
        case 'ol': {
          const items = [...node.querySelectorAll(':scope > li')]
            .map((li, i) => `${i + 1}. ${li.textContent.replace(/\s+/g, ' ').trim()}`).join('\n');
          return `\n\n${items}\n\n`;
        }
        case 'li':  return kids();
        case 'sup': return `^${kids()}`;
        case 'sub': return `~${kids()}~`;
        case 'hr':  return '\n\n---\n\n';
        case 'h1':  return `\n\n# ${kids().trim()}\n\n`;
        case 'h2':  return `\n\n## ${kids().trim()}\n\n`;
        case 'h3':  return `\n\n### ${kids().trim()}\n\n`;
        case 'img': return '';
        default:    return kids();
      }
    }

    return walk(root).replace(/\n{3,}/g, '\n\n').trim();
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * Monaco code extraction (4 methods)
   * ───────────────────────────────────────────────────────────────────────── */
  function _monacoExtract() {
    // 1. getModels()
    try {
      if (window.monaco?.editor) {
        const models = window.monaco.editor.getModels();
        if (models.length) {
          let best = models[0];
          for (const m of models) if (m.getValue().length > best.getValue().length) best = m;
          const v = best.getValue();
          if (v?.trim()) return v;
        }
      }
    } catch (_) {}
    // 2. getEditors()
    try {
      const fn = window.monaco?.editor?.getEditors || window.monaco?.editor?.getAllEditors;
      if (fn) {
        const eds = fn.call(window.monaco.editor);
        if (eds?.length) { const v = eds[0].getValue?.(); if (v?.trim()) return v; }
      }
    } catch (_) {}
    // 3. React fiber
    try {
      const el = document.querySelector('.monaco-editor[data-uri],.monaco-editor');
      if (el) {
        const fk = Object.keys(el).find(k =>
          k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance'));
        if (fk) {
          let f = el[fk];
          for (let i = 0; i < 80 && f; i++) {
            const v = f.memoizedProps?.value ?? f.memoizedState?.element?.props?.value;
            if (typeof v === 'string' && v.trim().length > 5) return v;
            f = f.return;
          }
        }
      }
    } catch (_) {}
    // 4. CodeMirror
    try {
      const cm = document.querySelector('.CodeMirror')?.CodeMirror;
      if (cm) { const v = cm.getValue(); if (v?.trim()) return v; }
    } catch (_) {}
    return null;
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * Helpers
   * ───────────────────────────────────────────────────────────────────────── */
  const _LANGS = new Set([
    'python3','python','javascript','typescript','java','cpp','c++','c',
    'csharp','c#','go','golang','rust','kotlin','swift','scala','ruby',
    'php','dart','r','racket','erlang','elixir','mysql','postgresql',
    'mssql','bash','shell',
  ]);

  function _domExtractLang() {
    for (const el of document.querySelectorAll('button,[class*="lang"],[class*="select"] span')) {
      const t = (el.textContent || '').trim().toLowerCase();
      if (_LANGS.has(t)) return _normLang(t);
    }
    return 'unknown';
  }

  function _slugFromURL() {
    return window.location.pathname.match(/\/problems\/([\w-]+)/)?.[1] || 'unknown';
  }

  function _titleFromDOM() {
    for (const sel of [
      'a[href*="/problems/"] .text-title-large',
      '[data-cy="question-title"]',
      'div[class*="question-title"]',
      'h4.mb-1', '.mr-2.text-lg.font-medium',
    ]) {
      const el = document.querySelector(sel);
      if (el) {
        const t = el.textContent.trim().replace(/^\d+\.\s*/, '');
        if (t && !t.toLowerCase().includes('leetcode')) return t;
      }
    }
    const pt = document.title.replace(/\s*[-|].*$/, '').replace(/^\d+\.\s*/, '').trim();
    return pt || _slugFromURL().split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  }

  function _normLang(l) {
    return l.toLowerCase().replace(/\s+/g, '').replace('c++', 'cpp').replace('c#', 'csharp');
  }

  function _readBody(init) {
    if (!init?.body) return null;
    if (typeof init.body === 'string') return init.body;
    if (init.body instanceof URLSearchParams) return init.body.toString();
    return null;
  }

  /* ─────────────────────────────────────────────────────────────────────────
   * Handle manual code request from isolated world
   * ───────────────────────────────────────────────────────────────────────── */
  window.addEventListener('__lc_request_code', () => {
    const code  = _capturedCode || _monacoExtract();
    const slug  = _problem.slug  || _slugFromURL();
    const title = _problem.title || _titleFromDOM();
    const lang  = _capturedLang  || _domExtractLang();
    window.dispatchEvent(new CustomEvent('__lc_code_response', {
      detail: {
        code, lang, slug, title,
        problem: {
          title, slug,
          url:         `https://leetcode.com/problems/${slug}/`,
          difficulty:  _problem.difficulty  || 'Unknown',
          tags:        _problem.tags        || [],
          description: _problem.description || _domExtractDescriptionFallback(),
        },
      }
    }));
  });

  function _log(msg) {
    console.debug(`%c[LC→GH MAIN]%c ${msg}`, 'color:#f89f1b;font-weight:bold', 'color:inherit');
  }

  _log('Loaded ✓  (GraphQL interceptor active)');
})();