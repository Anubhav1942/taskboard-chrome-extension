# TaskBoard — Daily Kanban New Tab

A Kanban task manager that replaces your Chrome/Brave new tab with a personal productivity board.

![Manifest Version](https://img.shields.io/badge/Manifest-V3-6366f1)
![License](https://img.shields.io/badge/License-MIT-22c55e)

## Features

- **Kanban board** — To Do, In Progress, Done, plus custom columns. Drag cards and columns to reorder.
- **24-hour timeline** — Auto-schedules tasks from the current time. Lock a schedule and it persists on refresh.
- **Output Impact analytics** — Sidebar tab showing impact-to-time ratios across 3 days, week, month, or quarter.
- **Recurring tasks** — Separate column with tick-to-complete, 14-day streak chart, and daily log.
- **Rich-text descriptions** — Bold, italic, bullet lists, numbered lists, and links in task notes.
- **Categories** — Color-coded tags with one-click board filtering. Add categories inline from the task modal.
- **History** — Browse any past day's board, view task details, restore individual tasks or entire days.
- **Carry-forward** — Constant tasks always reappear; add-on tasks carry over if flagged.
- **Configurable reset time** — Board starts a new day at 5:30 AM by default (adjustable in Settings).
- **Search** — Inline header search with Google fallback for queries with no board matches.
- **Backup & restore** — Full JSON export/import of all tasks, recurring items, categories, and settings.

## Installation

### From the Chrome Web Store
> Coming soon

### Manual (Developer Mode)

1. **Download the extension**
   - Click the green **Code** button on this page → **Download ZIP**
   - Unzip it — you'll get a folder called `taskboard-chrome-extension`

2. **Open the Extensions page**
   - In Chrome or Brave, go to `chrome://extensions`
   - Or: Menu → More Tools → Extensions

3. **Enable Developer mode**
   - Toggle **Developer mode** on (top-right corner)

4. **Load the extension**
   - Click **Load unpacked**
   - Select the `taskboard-chrome-extension` folder you unzipped

5. **Done**
   - Open a new tab — TaskBoard replaces it immediately
   - Pin the extension icon to your toolbar if you want quick access to settings

### Updating manually
When a new version is released, download the ZIP again, replace the old folder contents, and click the **↺ Update** button on `chrome://extensions`.

## Chrome Web Store

> Coming soon

## Project Structure

```
taskboard-extension/
├── manifest.json       # Manifest V3 — declares new tab override + storage permission
├── newtab.html         # Full UI shell
├── app.js              # All application logic (~2100 lines, vanilla JS)
├── style.css           # Dark theme, component styles
├── background.js       # Service worker — in-memory cache over chrome.storage.local
└── icon.png            # 128×128 extension icon
```

## Storage Keys

| Key | Contents |
|-----|----------|
| `tb_tasks_YYYY-MM-DD` | Task array for that date |
| `tb_recurring` | Recurring task definitions |
| `tb_rec_log_YYYY-MM-DD` | Recurring completion log |
| `tb_categories` | Category definitions |
| `tb_custom_buckets` | Custom column definitions |
| `tb_bucket_order` | Column order array |
| `tb_settings` | App settings (reset time, etc.) |
| `tb_sched_locked_YYYY-MM-DD` | Timeline lock state for that date |

## License

MIT
