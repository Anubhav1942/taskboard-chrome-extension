# TaskBoard — Daily Kanban New Tab

A Kanban task manager that replaces your Chrome/Brave new tab with a personal productivity board.

![Manifest Version](https://img.shields.io/badge/Manifest-V3-6366f1)
![License](https://img.shields.io/badge/MIT-22c55e)

---

## Installation

### From the Chrome Web Store
> Coming soon

### Manual (Developer Mode)

**Step 1 — Download**
- Click the green **Code** button at the top of this page
- Select **Download ZIP**
- Unzip it — you'll get a folder called `taskboard-chrome-extension-main`

**Step 2 — Open Extensions**
- In Chrome or Brave, go to `chrome://extensions`
- Or: Menu → More Tools → Extensions

**Step 3 — Enable Developer Mode**
- Toggle **Developer mode** on (top-right corner of the extensions page)

**Step 4 — Load the extension**
- Click **Load unpacked**
- Select the `taskboard-chrome-extension-main` folder you just unzipped

**Step 5 — Open a new tab**
- Press **⌘T** (Mac) or **Ctrl+T** (Windows/Linux)
- TaskBoard appears immediately — this tab is the app

> Pin the extension icon to your toolbar for quick access to reload or settings.

### Updating manually
Download the ZIP again, replace the old folder contents with the new ones, then go to `chrome://extensions` and click **↺ Update** on the TaskBoard card.

---

## Getting Started

Once you open a new tab you'll see three default columns — **To Do**, **In Progress**, and **Done** — and a **Recurring** column on the right.

**Add your first task** by clicking **+ Add Task** in the top-right corner. Give it a title, pick a priority and time estimate, then save. The card appears in To Do.

**Move tasks** by dragging them between columns, or by clicking the advance arrow (→) on the card to push it to the next column.

**Use the timeline** at the top of the board. Click **⚡ Auto-Schedule** to pack your tasks into a 24-hour track starting from now. When you're happy with the order, click **Confirm Schedule** to lock the times in. The schedule survives a page refresh.

**Add recurring tasks** (daily standups, habits, routines) by clicking **Recurring** in the header. These live in their own column and reset every day. Tick one to mark it done for today.

**Search** anything with **⌘K** — it searches today's tasks, past 14 days, and recurring tasks. Anything not on your board falls through to Google.

**Explore the sidebar** on the right for today's progress chart, output-impact analytics, and a full log of recurring completions.

Everything is stored locally in your browser. No account, no server, no tracking.

---

## Features

- **Kanban board** — To Do, In Progress, Done, plus custom columns. Drag cards and columns to reorder.
- **24-hour timeline** — Auto-schedules tasks from now. Confirm a schedule to lock it; it survives refresh.
- **Output Impact analytics** — Sidebar tab showing impact-to-time ratios across 3 days, week, month, or quarter.
- **Recurring tasks** — Separate column with tick-to-complete, 14-day streak chart, and daily log. Toggle individual recurring tasks on/off the timeline.
- **Rich-text descriptions** — Bold, italic, bullet lists, numbered lists, and links in task notes.
- **Categories** — Color-coded tags with one-click board filtering. Add categories inline from the task modal.
- **History** — Browse any past day's board, view task details, restore individual tasks or entire days.
- **Carry-forward** — Constant tasks always reappear; add-on tasks carry over if flagged.
- **Configurable reset time** — Board starts a new day at 5:30 AM by default (adjustable in Settings via the ··· More menu).
- **Search** — Inline header search across today and the past 14 days, with Google fallback.
- **Backup & restore** — Full JSON export/import of all tasks, recurring items, categories, and settings.

---

## Support & Bug Reports

Built by [Anubhav Pandey](https://anubhavp.in/).

Found a bug or need help? Reach out:
- **Email:** [pandeyanubhav229@gmail.com](mailto:pandeyanubhav229@gmail.com)
- **Website:** [anubhavp.in](https://anubhavp.in/)
- **GitHub Issues:** open an issue on this repo

---

## Project Structure

```
taskboard-chrome-extension/
├── manifest.json       # Manifest V3 — declares new tab override + storage permission
├── newtab.html         # Full UI shell
├── app.js              # All application logic (~2500 lines, vanilla JS)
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
| `tb_prefs` | UI preferences (sort order, timeline visibility, etc.) |

## License

MIT
