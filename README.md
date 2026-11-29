# Linear for Obsidian

First-class Linear issues in your notes.

- **Auto-linking.** `ENG-123` (for any team key in your workspace) and pasted
  `https://linear.app/…/issue/ENG-123/…` URLs render as live pills showing the
  issue's status icon, identifier and title — in Live Preview and reading view.
  The note text is left untouched; put the caret on a pill to edit it. Code,
  links, tags and lowercase branch names (`eng-123-fix`) are ignored.
- **Hover cards** with status, priority and assignee.
- **Preview panel** (right sidebar): click a pill to see the issue's properties,
  description, sub-issues, linked PRs and comments. Change status from the
  panel. With no issue open it lists the issues in the active note and the
  ones assigned to you. ⌘-click a pill to open it in Linear instead (swappable
  in settings).
- **Commands:** search issues, insert issue reference, preview/open the issue
  at the cursor, issue actions at cursor (copy link / Markdown link / git
  branch name), refresh.

## Installation

Not yet in the community plugin directory. Install manually or with BRAT:

- **BRAT:** add `obsidian-tools/obsidian-linear` in the BRAT plugin.
- **Manual:** download `main.js`, `manifest.json` and `styles.css` from the
  latest release into `<vault>/.obsidian/plugins/linear/`, then enable
  *Linear* under *Settings › Community plugins*.

## Setup

1. Create a personal API key in Linear: *Settings › Security & access ›
   Personal API keys*.
2. In Obsidian: *Settings › Linear › API key*, and store it (it lives in
   Obsidian's keychain, not in `data.json`).
3. Team keys sync automatically; use **Sync teams** after adding a team.

## Settings

| Setting | What it does |
| --- | --- |
| API key | Name of the Obsidian keychain secret holding your Linear API key. |
| Workspace / Sync teams | Shows the connected workspace and which team keys are auto-linked; re-sync after adding teams. |
| Show issue titles | Show the title next to the identifier in pills (pasted URLs always show it). |
| Hover cards | Show status, priority and assignee on hover. |
| Clicking an issue | Preview in the side panel, or open in Linear (⌘/Ctrl-click does the other). |

## Development

```sh
npm install
npm run dev      # watch build
npm run build    # typecheck + production build
e2e/launch.sh    # isolated Obsidian on test-vault/ with CDP on :9334
e2e/reload.sh    # rebuild, reload, install the mock Linear API (e2e/mock.js)
```

Issue lookups are batched (one `issues(filter:)` query per tick, grouped by
team key), cached for 5 minutes, and revalidated in the background.

## License

MIT
