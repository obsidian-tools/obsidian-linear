import type { EditorView } from "@codemirror/view";
import { addIcon, type Editor, MarkdownView, Plugin, type WorkspaceLeaf } from "obsidian";
import { LinearClient } from "./api";
import { issueDecorations, refreshIssueDecorations } from "./livePreview";
import { IssueMatcher } from "./match";
import { type LinearHost, issueMenu, openInLinear, refreshPills } from "./pill";
import { decorateRendered } from "./reading";
import { IssueSearchModal } from "./search";
import { DEFAULT_SETTINGS, type LinearSettings, LinearSettingTab } from "./settings";
import { LinearIssueView, VIEW_TYPE } from "./view";

const LINEAR_ICON = `<path fill="currentColor" d="M1.22541 61.5228c-.2225-.9485.90748-1.5459 1.59638-.857L39.3342 97.1782c.6889.6889.0915 1.8189-.857 1.5964C20.0515 94.4522 5.54779 79.9485 1.22541 61.5228ZM.00189135 46.8891c-.01764375.2833.08887215.5599.28957165.7606L52.3503 99.7085c.2007.2007.4773.3075.7606.2896 2.3692-.1476 4.6938-.46 6.9624-.9259.7645-.157 1.0301-1.0963.4782-1.6481L2.57595 39.4485c-.55186-.5519-1.49117-.2863-1.648174.4782-.465915 2.2686-.77832 4.5932-.92588465 6.9624ZM4.21093 29.7054c-.16649.3738-.08169.8106.20765 1.1l64.77602 64.776c.2894.2894.7262.3742 1.1.2077 1.7861-.7956 3.5171-1.6927 5.1855-2.684.5521-.328.6373-1.0867.1832-1.5407L8.43566 24.3367c-.45409-.4541-1.21271-.3689-1.54074.1832-.99132 1.6684-1.88843 3.3994-2.68399 5.1855ZM12.6587 18.074c-.3701-.3701-.393-.9637-.0443-1.3541C21.7795 6.45931 35.1114 0 49.9519 0 77.5927 0 100 22.4073 100 50.0481c0 14.8405-6.4593 28.1724-16.7199 37.3375-.3903.3487-.984.3258-1.3542-.0443L12.6587 18.074Z"/>`;

export default class LinearPlugin extends Plugin implements LinearHost {
	settings: LinearSettings = { ...DEFAULT_SETTINGS };
	client = new LinearClient(() => this.apiKey());
	matcher = new IssueMatcher([]);

	async onload() {
		await this.loadSettings();
		this.matcher = new IssueMatcher(this.settings.teamKeys);
		addIcon("linear", LINEAR_ICON);

		this.registerView(VIEW_TYPE, (leaf) => new LinearIssueView(leaf, this));
		this.addSettingTab(new LinearSettingTab(this.app, this));

		this.registerEditorExtension(issueDecorations(this, () => this.matcher));
		this.registerMarkdownPostProcessor((el) => {
			const view = this.app.workspace.getActiveViewOfType(MarkdownView);
			decorateRendered(this, this.matcher, el, view);
		});

		// When an issue changes (fetched, status updated…), redraw its pills wherever they are.
		this.registerEvent(this.client.onIssue((identifier) => this.forEachDocument((doc) => refreshPills(doc, this, identifier))));

		this.addRibbonIcon("linear", "Linear issues", () => void this.openIssue(null));
		this.registerCommands();
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu, editor) => {
				const id = this.identifierAtCursor(editor);
				if (!id) return;
				menu.addItem((i) => i.setTitle(`Preview ${id}`).setIcon("linear").onClick(() => void this.openIssue(id)));
				menu.addItem((i) => i.setTitle(`Open ${id} in Linear`).setIcon("external-link").onClick(() => openInLinear(this, id)));
			}),
		);

		this.app.workspace.onLayoutReady(() => void this.syncWorkspace(false));
	}

	private registerCommands() {
		this.addCommand({ id: "open-panel", name: "Open issues panel", callback: () => void this.openIssue(null) });
		this.addCommand({
			id: "preview-issue-at-cursor",
			name: "Preview issue at cursor",
			editorCheckCallback: (checking, editor) => {
				const id = this.identifierAtCursor(editor);
				if (checking) return !!id;
				if (id) void this.openIssue(id);
				return true;
			},
		});
		this.addCommand({
			id: "open-issue-at-cursor-in-linear",
			name: "Open issue at cursor in Linear",
			editorCheckCallback: (checking, editor) => {
				const id = this.identifierAtCursor(editor);
				if (checking) return !!id;
				if (id) openInLinear(this, id);
				return true;
			},
		});
		this.addCommand({
			id: "issue-actions-at-cursor",
			name: "Issue actions at cursor…",
			editorCheckCallback: (checking, editor, ctx) => {
				const id = this.identifierAtCursor(editor);
				if (checking) return !!id;
				if (!id || !(ctx instanceof MarkdownView)) return true;
				// SAFETY: `editor.cm` is Obsidian's undocumented CodeMirror view; without it the menu falls back to the mouse position.
				const cm = (editor as unknown as { cm?: EditorView }).cm;
				const coords = cm?.coordsAtPos(cm.state.selection.main.head);
				const menu = issueMenu(this, id);
				if (coords) menu.showAtPosition({ x: coords.left, y: coords.bottom });
				else menu.showAtPosition({ x: 200, y: 200 });
				return true;
			},
		});
		this.addCommand({
			id: "insert-issue",
			name: "Insert issue reference…",
			editorCallback: (editor) => this.searchIssues("insert", editor),
		});
		this.addCommand({ id: "search-issues", name: "Search issues…", callback: () => this.searchIssues("preview") });
		this.addCommand({
			id: "refresh",
			name: "Refresh issues",
			callback: async () => {
				this.client.clear();
				await this.syncWorkspace(true);
			},
		});
	}

	/** Open the issue search; insert the pick at the cursor, or preview it. */
	searchIssues(mode: "insert" | "preview", editor?: Editor): void {
		const target = editor ?? this.app.workspace.getActiveViewOfType(MarkdownView)?.editor;
		new IssueSearchModal(
			this.app,
			this.client,
			(issue) => {
				if (mode === "insert" && target) target.replaceSelection(issue.identifier);
				else void this.openIssue(issue.identifier);
			},
			mode === "insert" ? "Insert a Linear issue…" : "Find a Linear issue…",
		).open();
	}

	apiKey(): string | null {
		const name = this.settings.apiKeySecret;
		return name ? this.app.secretStorage.getSecret(name) : null;
	}

	/** Show `identifier` in the panel (or the issue list for `null`), creating the panel if needed. */
	async openIssue(identifier: string | null, newLeaf = false): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = newLeaf ? null : (workspace.getLeavesOfType(VIEW_TYPE)[0] ?? null);
		leaf ??= newLeaf ? workspace.getLeaf("tab") : workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: VIEW_TYPE, state: { identifier }, active: true });
		await workspace.revealLeaf(leaf);
	}

	openSettings(): void {
		// SAFETY: `app.setting` is Obsidian's undocumented settings modal; optional-chained so its absence is a no-op.
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		setting?.open();
		setting?.openTabById(this.manifest.id);
	}

	/** The issue reference under the cursor, if any. */
	identifierAtCursor(editor: Editor): string | null {
		const cursor = editor.getCursor();
		const line = editor.getLine(cursor.line);
		return this.matcher.find(line).find((m) => m.from <= cursor.ch && cursor.ch <= m.to)?.identifier ?? null;
	}

	/** Pull the workspace URL and team keys; rebuild the matcher if the teams changed. */
	async syncWorkspace(force: boolean): Promise<void> {
		if (!this.client.hasKey) return;
		try {
			const ws = await this.client.workspace();
			const keys = ws.teams.map((t) => t.key).sort();
			const changed = keys.join() !== this.settings.teamKeys.join() || ws.urlKey !== this.settings.workspaceUrlKey;
			this.settings.teamKeys = keys;
			this.settings.workspaceUrlKey = ws.urlKey;
			this.settings.workspaceName = ws.name;
			await this.saveSettings();
			if (changed || force) {
				this.matcher = new IssueMatcher(keys);
				this.refreshEverywhere();
			}
		} catch (e) {
			console.warn("[linear] couldn't sync workspace", e);
		}
	}

	/** Re-decorate every open note, e.g. after the team keys or display settings changed. */
	refreshEverywhere(): void {
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof LinearIssueView) void leaf.view.render(false);
			if (!(leaf.view instanceof MarkdownView)) return;
			if (leaf.view.getMode() === "preview") leaf.view.previewMode.rerender(true);
			// SAFETY: `editor.cm` is Obsidian's undocumented CodeMirror 6 view; optional-chained so its absence is a no-op.
			const cm = (leaf.view.editor as unknown as { cm?: EditorView }).cm;
			cm?.dispatch({ effects: refreshIssueDecorations.of(null) });
		});
	}

	private forEachDocument(fn: (doc: Document) => void): void {
		const docs = new Set<Document>([document]);
		this.app.workspace.iterateAllLeaves((leaf) => docs.add(leaf.view.containerEl.ownerDocument));
		for (const doc of docs) fn(doc);
	}

	async loadSettings() {
		this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<LinearSettings> | null) };
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}
