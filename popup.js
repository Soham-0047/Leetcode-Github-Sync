/**
 * popup.js — Controls the extension popup UI.
 *
 * - Loads and saves settings via chrome.storage.sync
 * - Sends TEST_CONNECTION to background.js
 * - Displays last-sync info from chrome.storage.local
 */
'use strict';

/* ─── Element references ────────────────────────────────────────────────── */
const tokenInput   = document.getElementById('tokenInput');
const eyeBtn       = document.getElementById('eyeBtn');
const usernameInput = document.getElementById('usernameInput');
const repoInput    = document.getElementById('repoInput');
const foldersToggle = document.getElementById('foldersToggle');
const testBtn      = document.getElementById('testBtn');
const saveBtn      = document.getElementById('saveBtn');
const statusDot    = document.getElementById('statusDot');
const statusText   = document.getElementById('statusText');
const lastSyncCard = document.getElementById('lastSyncCard');
const lastSyncTitle = document.getElementById('lastSyncTitle');
const lastSyncMeta = document.getElementById('lastSyncMeta');
const lastSyncLink = document.getElementById('lastSyncLink');
const toast        = document.getElementById('toast');

/* ─── Toast helper ──────────────────────────────────────────────────────── */
let _toastTimer = null;
function showToast(msg, type = '') {
  toast.textContent = msg;
  toast.className   = `show ${type}`;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => { toast.className = ''; }, 2800);
}

/* ─── Status helpers ────────────────────────────────────────────────────── */
function setStatus(state, msg) {
  statusDot.className = `status-dot ${state}`;
  statusText.textContent = msg;
}

/* ─── Load settings on open ─────────────────────────────────────────────── */
async function loadSettings() {
  const s = await chrome.storage.sync.get([
    'githubToken',
    'githubUsername',
    'repoName',
    'folderStructure',
  ]);

  if (s.githubToken)    tokenInput.value    = s.githubToken;
  if (s.githubUsername) usernameInput.value = s.githubUsername;
  repoInput.value    = s.repoName     || 'leetcode-solutions';
  foldersToggle.checked = s.folderStructure !== false; // default true

  if (s.githubToken && s.githubUsername) {
    setStatus('ok', `Configured as ${s.githubUsername}`);
  } else {
    setStatus('', 'Not configured');
  }
}

async function loadLastSync() {
  const { lastSync } = await chrome.storage.local.get('lastSync');
  if (!lastSync) return;

  lastSyncCard.style.display = 'block';
  lastSyncTitle.textContent  = lastSync.title || lastSync.slug;

  // Human-readable time ago
  const ago = _timeAgo(lastSync.ts);
  const langLabel = (lastSync.lang || '').toUpperCase();
  lastSyncMeta.textContent = `${ago}  ·  ${langLabel}  ·  ${lastSync.path}`;

  if (lastSync.url) {
    lastSyncLink.href = lastSync.url;
    lastSyncLink.style.display = 'inline-block';
  } else {
    lastSyncLink.style.display = 'none';
  }
}

function _timeAgo(ts) {
  if (!ts) return '';
  const secs = Math.round((Date.now() - ts) / 1000);
  if (secs < 60)   return 'just now';
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.round(secs / 3600)}h ago`;
  return `${Math.round(secs / 86400)}d ago`;
}

/* ─── Save settings ─────────────────────────────────────────────────────── */
saveBtn.addEventListener('click', async () => {
  const token    = tokenInput.value.trim();
  const username = usernameInput.value.trim();
  const repo     = repoInput.value.trim() || 'leetcode-solutions';

  if (!token) {
    showToast('⚠ Token is required', 'err');
    tokenInput.focus();
    return;
  }
  if (!username) {
    showToast('⚠ Username is required', 'err');
    usernameInput.focus();
    return;
  }

  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving…';

  await chrome.storage.sync.set({
    githubToken:     token,
    githubUsername:  username,
    repoName:        repo,
    folderStructure: foldersToggle.checked,
  });

  setStatus('ok', `Configured as ${username}`);
  showToast('✅ Settings saved', 'ok');

  saveBtn.disabled = false;
  saveBtn.textContent = 'Save Settings';
});

/* ─── Test connection ───────────────────────────────────────────────────── */
testBtn.addEventListener('click', async () => {
  const token    = tokenInput.value.trim();
  const username = usernameInput.value.trim();
  const repo     = repoInput.value.trim() || 'leetcode-solutions';

  if (!token || !username) {
    showToast('⚠ Enter token and username first', 'err');
    return;
  }

  testBtn.disabled = true;
  testBtn.textContent = 'Testing…';
  setStatus('', 'Testing…');

  chrome.runtime.sendMessage(
    { type: 'TEST_CONNECTION', payload: { token, username, repo } },
    (res) => {
      testBtn.disabled = false;
      testBtn.textContent = 'Test Connection';

      if (chrome.runtime.lastError) {
        setStatus('err', 'Extension error');
        showToast('❌ ' + chrome.runtime.lastError.message, 'err');
        return;
      }

      if (res?.success) {
        setStatus('ok', `Connected: ${res.repoFullName}${res.private ? ' 🔒' : ''}`);
        showToast('✅ Connection OK', 'ok');
      } else {
        setStatus('err', 'Connection failed');
        showToast('❌ ' + (res?.error || 'Unknown error'), 'err');
      }
    }
  );
});

/* ─── Eye button (toggle token visibility) ──────────────────────────────── */
eyeBtn.addEventListener('click', () => {
  const hidden = tokenInput.type === 'password';
  tokenInput.type = hidden ? 'text' : 'password';
  eyeBtn.textContent = hidden ? '🙈' : '👁';
});

/* ─── Auto-fill repo default placeholder ────────────────────────────────── */
repoInput.addEventListener('blur', () => {
  if (!repoInput.value.trim()) repoInput.value = 'leetcode-solutions';
});

/* ─── Init ──────────────────────────────────────────────────────────────── */
loadSettings();
loadLastSync();
