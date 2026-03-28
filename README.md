# ⚡ LeetCode → GitHub Sync

**Version 1.0** · Chrome Extension (Manifest V3)

Automatically pushes your **Accepted** LeetCode solutions to a GitHub repository the moment you get that green "Accepted" verdict — no copy-pasting required.

---

## Features

- ✅ Detects "Accepted" via **fetch interception** (primary) + **XHR interception** + **MutationObserver** (fallback)
- 📝 Extracts code via **submitted POST body** (most reliable) → Monaco API fallback → React fiber walk
- 📁 Optional language-based folder organisation (`py/two-sum.py` or flat `two-sum.py`)
- 🔄 Handles both **create** and **update** (fetches SHA before PUT)
- 🔔 Desktop notifications on success / failure
- 🛡 Token stored in `chrome.storage.sync` (syncs across your Chrome profiles)
- 🌍 Supports **20+ languages** with correct file extensions

---

## Installation (Developer Mode)

1. **Clone / download** this folder
2. Open Chrome → `chrome://extensions`
3. Enable **Developer mode** (top-right toggle)
4. Click **"Load unpacked"** → select this folder
5. The extension icon (⚡) appears in your toolbar

---

## Setup

Click the ⚡ icon in the toolbar:

| Field | Description |
|---|---|
| **GitHub Token** | Classic PAT with `repo` scope — [create one here](https://github.com/settings/tokens) |
| **GitHub Username** | Your GitHub handle |
| **Repository Name** | Must exist on GitHub (default: `leetcode-solutions`) |
| **Organise by language** | When ON: `py/two-sum.py`; when OFF: `two-sum.py` |

Click **Test Connection** to verify, then **Save Settings**.

---

## How It Works

```
LeetCode Submit click
      │
      ▼
content_main.js (MAIN world)
  ├─ Intercepts window.fetch()
  │   ├─ POST /problems/{slug}/submit/ → captures typed_code + lang
  │   ├─ GET  /submissions/detail/{id}/check/ → detects "Accepted"
  │   └─ POST /graphql → captures code + detects accepted result
  └─ MutationObserver (DOM fallback) → also watches for "Accepted" text
      │
      ▼ CustomEvent "__lc_accepted"
      │
content_isolated.js (ISOLATED world)
  └─ chrome.runtime.sendMessage(SYNC_TO_GITHUB)
      │
      ▼
background.js (Service Worker)
  ├─ GET  https://api.github.com/repos/{owner}/{repo}/contents/{path}  → get SHA
  └─ PUT  https://api.github.com/repos/{owner}/{repo}/contents/{path}  → push file
      │
      ▼
  chrome.notifications (✅ success / ❌ failure)
```

---

## Supported Languages

| LeetCode lang | Extension |
|---|---|
| Python3 / Python | `.py` |
| JavaScript | `.js` |
| TypeScript | `.ts` |
| Java | `.java` |
| C++ | `.cpp` |
| C | `.c` |
| C# | `.cs` |
| Go | `.go` |
| Rust | `.rs` |
| Kotlin | `.kt` |
| Swift | `.swift` |
| Scala | `.scala` |
| Ruby | `.rb` |
| PHP | `.php` |
| Dart | `.dart` |
| R | `.r` |
| Racket | `.rkt` |
| Erlang | `.erl` |
| Elixir | `.ex` |
| MySQL / PostgreSQL | `.sql` |
| Bash | `.sh` |

---

## File Structure

```
leetcode-github-sync/
├── manifest.json          # MV3 manifest
├── background.js          # Service worker – GitHub API calls
├── content_main.js        # MAIN world – fetch intercept, Monaco extraction
├── content_isolated.js    # ISOLATED world – chrome.runtime bridge, MutationObserver
├── popup.html             # Settings UI
├── popup.js               # Settings logic
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## Troubleshooting

**Solutions not syncing?**
- Open DevTools on a LeetCode problem page → Console tab
- Filter by `[LC→GH]` to see extension logs
- Ensure you have the `repo` scope on your token

**"Repo not found" error?**
- The repo must already exist on GitHub before syncing
- Check the repository name matches exactly

**Duplicate files being created?**
- The extension checks for existing files and updates them (using SHA)
- If you see duplicates, ensure the `folderStructure` toggle is consistent

---

## Privacy

- Your GitHub token is stored only in `chrome.storage.sync` (encrypted by Chrome, tied to your Google account)
- No data is sent anywhere except directly to `api.github.com`
- The extension has no analytics or telemetry
