# COVAL Code Review for VS Code

Run COVAL's code-review agents on the folder you have open and see the results where you work:

- **Inline findings**: each fix appears as a warning on the exact line and in the Problems panel.
- **Dashboard**: the COVAL icon in the activity bar opens a score ring, a card for each of the ten agents, and findings grouped by agent. Click a finding to jump to its line. Re-scan, scan on save, and Open in COVAL are at the top.
- **Status bar**: your overall score; click it to score again.

Your code stays on your computer. The extension runs six agents locally — Readability, Test coverage, Performance, Maintainability, Scalability, and Standards compliance — using only the Python standard library, and never executes your project's code. For all ten agents (adding Documentation, Modularity, Security, and Error handling), score history, the report assistant, and teams, use **COVAL: Open the full report in COVAL**.

## Install

Download `coval-code-review-<version>.vsix` from the [COVAL downloads page](https://coval-solutions-w92u.vercel.app/download) (or the latest GitHub release). In VS Code, open **Extensions** (Ctrl+Shift+X) → **⋯** → **Install from VSIX…** and choose the file, or run `code --install-extension coval-code-review-win32-x64-0.3.0.vsix`.

## Requirements

Python 3.10 or newer. If `python` is not on your PATH, set **COVAL › Python Path** (for example `python3` or a full path).

## Commands and settings

| Command | What it does |
|---|---|
| COVAL: Score this workspace | Runs the agents and refreshes findings |
| COVAL: Clear findings | Removes COVAL warnings and scores |
| COVAL: Open the full report in COVAL | Opens the web app |
| COVAL: Connect your web report | Fills Documentation, Modularity, Security, and Error handling from a share link |

Settings: `coval.pythonPath`, `coval.agents` (run a subset), `coval.scanOnSave` (re-score after saving, at most once a minute), `coval.reportLink`, `coval.webAppUrl`.

## Develop and package

```bash
cd ide-extension
npm test                 # core tests, including a real scan
npm run package          # bundles the agents and builds coval-code-review-<version>.vsix
```

To try it without packaging, open `ide-extension/` in VS Code and press **F5**; in development the extension uses the agents from the repository root. Install a built package with **Extensions → … → Install from VSIX**.
