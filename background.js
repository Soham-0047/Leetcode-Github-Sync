/**
 * background.js — Manifest V3 Service Worker
 *
 * For each Accepted submission, pushes TWO files to GitHub:
 *
 *   {slug}/
 *   ├── {slug}.{ext}   ← the solution code
 *   └── README.md      ← problem statement, difficulty, tags, link
 *
 * Uses GitHub REST API v3 (PUT /repos/{owner}/{repo}/contents/{path}).
 * Fetches existing file SHA first so updates work cleanly.
 */

'use strict';

/* ─────────────────────────────────────────────────────────────────────────────
 * Language → file-extension map
 * ─────────────────────────────────────────────────────────────────────────── */
const LANG_EXT = {
  python3:'py', python:'py',
  javascript:'js', typescript:'ts',
  java:'java',
  cpp:'cpp', 'c++':'cpp', c:'c',
  csharp:'cs', 'c#':'cs',
  go:'go', golang:'go',
  rust:'rs', kotlin:'kt', swift:'swift',
  scala:'scala', ruby:'rb', php:'php',
  dart:'dart', r:'r', racket:'rkt',
  erlang:'erl', elixir:'ex',
  mysql:'sql', postgresql:'sql', mssql:'sql',
  bash:'sh', shell:'sh',
  perl:'pl', lua:'lua', haskell:'hs',
  ocaml:'ml', nim:'nim', crystal:'cr', zig:'zig',
};

function getExtension(lang) {
  return LANG_EXT[(lang || '').toLowerCase().trim()] || lang || 'txt';
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Language → comment syntax (for the header comment in code file)
 * ─────────────────────────────────────────────────────────────────────────── */
const LANG_COMMENT = {
  py:'#', js:'//', ts:'//', java:'//', cpp:'//', c:'//', cs:'//',
  go:'//', rs:'//', kt:'//', swift:'//', scala:'//', rb:'#', php:'//',
  dart:'//', r:'#', rkt:';', erl:'%', ex:'#', sql:'--', sh:'#',
  pl:'#', lua:'--', hs:'--', ml:'(*', nim:'#', cr:'#', zig:'//',
};

function getCommentChar(ext) {
  return LANG_COMMENT[ext] || '//';
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Difficulty badge emoji
 * ─────────────────────────────────────────────────────────────────────────── */
function difficultyBadge(d) {
  const map = { easy: '🟢 Easy', medium: '🟡 Medium', hard: '🔴 Hard' };
  return map[(d || '').toLowerCase()] || `⚪ ${d || 'Unknown'}`;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Build README.md content
 * ─────────────────────────────────────────────────────────────────────────── */
function buildReadme({ problem, lang, slug, title, code }) {
  const ext      = getExtension(lang);
  const badge    = difficultyBadge(problem?.difficulty);
  const tagsLine = (problem?.tags?.length)
    ? problem.tags.map(t => `\`${t}\``).join(' · ')
    : '_No tags extracted_';
  const codeFile = `${slug}.${ext}`;
  const lcUrl    = problem?.url || `https://leetcode.com/problems/${slug}/`;
  const date     = new Date().toISOString().split('T')[0];
  const langDisplay = lang.charAt(0).toUpperCase() + lang.slice(1);

  const description = (problem?.description || '_Problem description unavailable._').trim();

  return `# ${title}

| | |
|---|---|
| **Difficulty** | ${badge} |
| **Language** | ${langDisplay} |
| **Solved** | ${date} |
| **LeetCode** | [${title}](${lcUrl}) |

## Tags

${tagsLine}

---

## Problem Statement

${description}

---

## Solution

See [\`${codeFile}\`](./${codeFile}) for the full solution.

\`\`\`${ext}
${(code || '').trim()}
\`\`\`

---

*Auto-synced by [LeetCode → GitHub Sync](https://github.com) Chrome Extension.*
`;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Build code file content — prepends a metadata header comment
 * ─────────────────────────────────────────────────────────────────────────── */
function buildCodeFile({ code, lang, title, slug, problem }) {
  const ext     = getExtension(lang);
  const cc      = getCommentChar(ext);
  const lcUrl   = problem?.url || `https://leetcode.com/problems/${slug}/`;
  const date    = new Date().toISOString().split('T')[0];
  const badge   = problem?.difficulty ? ` | ${problem.difficulty}` : '';

  const header = [
    `${cc} ${title}${badge}`,
    `${cc} ${lcUrl}`,
    `${cc} Solved: ${date}`,
    `${cc}`,
  ].join('\n');

  return `${header}\n${(code || '').trimStart()}`;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Base-64 encode (Unicode-safe)
 * ─────────────────────────────────────────────────────────────────────────── */
function encodeBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/* ─────────────────────────────────────────────────────────────────────────────
 * GitHub REST API helpers
 * ─────────────────────────────────────────────────────────────────────────── */
const GH_API = 'https://api.github.com';

function ghHeaders(token) {
  return {
    'Authorization': `token ${token}`,
    'Accept':        'application/vnd.github.v3+json',
    'Content-Type':  'application/json',
    'User-Agent':    'LeetCode-GitHub-Sync/1.0',
  };
}

async function ghGetFileSha(token, owner, repo, path) {
  try {
    const res = await fetch(
      `${GH_API}/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}`,
      { headers: ghHeaders(token) }
    );
    if (res.status === 404) return null;
    if (!res.ok) return null;
    const data = await res.json();
    return data.sha || null;
  } catch (_) {
    return null;
  }
}

async function ghPutFile(token, owner, repo, path, content, message, sha) {
  const payload = {
    message,
    content: encodeBase64(content),
    ...(sha ? { sha } : {}),
  };
  const res = await fetch(
    `${GH_API}/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}`,
    {
      method:  'PUT',
      headers: ghHeaders(token),
      body:    JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub PUT failed (${res.status}): ${body}`);
  }
  return res.json();
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Core sync — pushes 2 files in sequence
 * ─────────────────────────────────────────────────────────────────────────── */
async function syncToGitHub({ code, lang, slug, title, problem }) {
  // ── 1. Load settings ──────────────────────────────────────────────────────
  const s = await chrome.storage.sync.get([
    'githubToken', 'githubUsername', 'repoName', 'folderStructure',
  ]);

  const token    = s.githubToken?.trim();
  const username = s.githubUsername?.trim();
  const repo     = s.repoName?.trim() || 'leetcode-solutions';
  const useDir   = s.folderStructure !== false; // default: true

  if (!token)    throw new Error('GitHub token not set. Open the extension popup.');
  if (!username) throw new Error('GitHub username not set. Open the extension popup.');

  // ── 2. Build paths ────────────────────────────────────────────────────────
  const ext       = getExtension(lang);
  const codeFile  = `${slug}.${ext}`;
  const codePath  = useDir ? `${slug}/${codeFile}` : codeFile;
  const readmePath = useDir ? `${slug}/README.md` : `${slug}.md`;

  // ── 3. Build file contents ────────────────────────────────────────────────
  const codeContent   = buildCodeFile({ code, lang, title, slug, problem });
  const readmeContent = buildReadme({ problem, lang, slug, title, code });

  const isNew = await ghGetFileSha(token, username, repo, codePath) === null;
  const action = isNew ? 'Add' : 'Update';

  // ── 4. Push code file ─────────────────────────────────────────────────────
  const codeSha = await ghGetFileSha(token, username, repo, codePath);
  const codeResult = await ghPutFile(
    token, username, repo, codePath,
    codeContent,
    `${action} solution for ${title}`,
    codeSha
  );
  console.debug('[LC→GH BG] Code file pushed:', codePath);

  // ── 5. Push README.md ─────────────────────────────────────────────────────
  const readmeSha = await ghGetFileSha(token, username, repo, readmePath);
  await ghPutFile(
    token, username, repo, readmePath,
    readmeContent,
    `${action} README for ${title}`,
    readmeSha
  );
  console.debug('[LC→GH BG] README pushed:', readmePath);

  // ── 6. Persist last-sync ──────────────────────────────────────────────────
  const htmlUrl = codeResult.content?.html_url ||
    `https://github.com/${username}/${repo}/blob/main/${codePath}`;

  await chrome.storage.local.set({
    lastSync: {
      title, slug, lang,
      path:   codePath,
      ts:     Date.now(),
      url:    htmlUrl,
      action,
    }
  });

  return { url: htmlUrl, action };
}

/* ─────────────────────────────────────────────────────────────────────────────
 * Message listener — SYNC_TO_GITHUB
 * ─────────────────────────────────────────────────────────────────────────── */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== 'SYNC_TO_GITHUB') return false;

  (async () => {
    try {
      const result = await syncToGitHub(message.payload);

      chrome.notifications.create(`lc-gh-${Date.now()}`, {
        type:     'basic',
        iconUrl:  'icons/icon48.png',
        title:    'LeetCode → GitHub ✅',
        message:  `${result.action === 'Add' ? 'Pushed' : 'Updated'}: ${message.payload.title}`,
        priority: 1,
      });

      sendResponse({ success: true, url: result.url });
    } catch (err) {
      console.error('[LC→GH BG] Sync error:', err.message);
      chrome.notifications.create(`lc-gh-err-${Date.now()}`, {
        type:     'basic',
        iconUrl:  'icons/icon48.png',
        title:    'LeetCode → GitHub ❌',
        message:  err.message,
        priority: 2,
      });
      sendResponse({ success: false, error: err.message });
    }
  })();

  return true; // keep channel open for async sendResponse
});

/* ─────────────────────────────────────────────────────────────────────────────
 * Message listener — TEST_CONNECTION
 * ─────────────────────────────────────────────────────────────────────────── */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== 'TEST_CONNECTION') return false;

  (async () => {
    try {
      const { token, username, repo } = message.payload;
      const res = await fetch(
        `${GH_API}/repos/${username}/${repo}`,
        { headers: ghHeaders(token) }
      );
      if (res.status === 404) throw new Error(`Repo "${username}/${repo}" not found.`);
      if (res.status === 401) throw new Error('Token invalid or expired.');
      if (!res.ok)            throw new Error(`GitHub returned ${res.status}.`);
      const data = await res.json();
      sendResponse({ success: true, repoFullName: data.full_name, private: data.private });
    } catch (e) {
      sendResponse({ success: false, error: e.message });
    }
  })();

  return true;
});

console.debug('[LC→GH BG] Service worker started ✓');
