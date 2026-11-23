/**
 * The Linear side panel. With an issue open it previews it (properties,
 * description, sub-issues, attachments, comments). Without one it lists the
 * issues referenced in the active note, plus the ones assigned to you.
 */
import { Component, ItemView, MarkdownRenderer, MarkdownView, Menu, Notice, setIcon, setTooltip, type ViewStateResult, type WorkspaceLeaf, debounce } from "obsidian";
import { errorKind } from "./api";
import { referencedIdentifiers } from "./match";
import { avatar, createPill, issueMenu, openInLinear, priorityIcon, statusIcon } from "./pill";
import type LinearPlugin from "./main";
import type { IssueDetail, IssueRef, IssueSummary } from "./types";

export const VIEW_TYPE = "linear-issue";

interface PanelState {
	identifier: string | null;
}

export class LinearIssueView extends ItemView {
	private identifier: string | null = null;
	private history: (string | null)[] = [];
	private content: Component | null = null;
	private renderToken = 0;
	/** The markdown file whose issues the list shows, kept when the panel itself takes focus. */
	private notePath: string | null = null;
	private objectUrls: string[] = [];

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: LinearPlugin,
	) {
		super(leaf);
		this.navigation = true;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.identifier ?? "Linear";
	}

	getIcon(): string {
		return "linear";
	}

	getState(): Record<string, unknown> {
		return { identifier: this.identifier };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const next = (state as Partial<PanelState> | null)?.identifier ?? null;
		if (next !== this.identifier) {
			if (this.identifier !== null || this.history.length > 0) this.history.push(this.identifier);
			this.identifier = next;
		}
		await super.setState(state, result);
		await this.render();
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("linear-panel");
		const relist = debounce(() => this.identifier === null && void this.render(), 400, true);
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf?.view instanceof MarkdownView && leaf.view.file?.path !== this.notePath) relist();
			}),
		);
		this.registerEvent(this.app.workspace.on("editor-change", relist));
		this.registerEvent(
			this.plugin.client.onIssue((identifier) => {
				if (this.identifier === null) relist();
				else if (identifier === this.identifier) void this.render(false);
			}),
		);
		await this.render();
	}

	async onClose(): Promise<void> {
		this.resetContent();
	}

	/** Show `identifier`, or the issue list for `null`. */
	async show(identifier: string | null): Promise<void> {
		await this.leaf.setViewState({ type: VIEW_TYPE, state: { identifier }, active: false });
	}

	private async back(): Promise<void> {
		const prev = this.history.pop() ?? null;
		this.identifier = prev;
		await this.leaf.setViewState({ type: VIEW_TYPE, state: { identifier: prev } });
		this.history.pop(); // setState pushed the issue we just left
	}

	private resetContent(): Component {
		this.content?.unload();
		for (const url of this.objectUrls) URL.revokeObjectURL(url);
		this.objectUrls = [];
		this.content = new Component();
		this.content.load();
		return this.content;
	}

	/** Redraw. `loading` shows a spinner first; background refreshes redraw in place. */
	async render(loading = true): Promise<void> {
		const token = ++this.renderToken;
		const root = this.contentEl;
		if (this.identifier === null) {
			await this.renderList(root, token);
			return;
		}
		const identifier = this.identifier;
		if (loading && !this.hasDetail(identifier)) {
			root.empty();
			this.renderNav(root, identifier, null);
			root.createDiv({ cls: "linear-panel-message", text: "Loading…" });
		}
		let issue: IssueDetail;
		try {
			issue = await this.plugin.client.getDetail(identifier, !loading);
		} catch (e) {
			if (token !== this.renderToken) return;
			root.empty();
			this.renderNav(root, identifier, null);
			const msg = root.createDiv({ cls: "linear-panel-message" });
			if (errorKind(e) === "not-found") msg.setText(`${identifier} wasn't found in Linear.`);
			else if (errorKind(e) === "auth") this.renderAuthHint(msg, (e as Error).message);
			else msg.setText((e as Error).message);
			return;
		}
		if (token !== this.renderToken) return;
		const scroll = root.scrollTop;
		root.empty();
		const component = this.resetContent();
		this.renderNav(root, identifier, issue);
		this.renderIssue(root.createDiv({ cls: "linear-issue" }), issue, component);
		root.scrollTop = scroll;
	}

	private hasDetail(identifier: string): boolean {
		return this.plugin.client.hasDetail(identifier);
	}

	private renderAuthHint(el: HTMLElement, message: string): void {
		el.createDiv({ text: message });
		const btn = el.createEl("button", { text: "Open settings", cls: "mod-cta" });
		btn.addEventListener("click", () => this.plugin.openSettings());
	}

	private renderNav(root: HTMLElement, identifier: string, issue: IssueDetail | null): void {
		const nav = root.createDiv({ cls: "linear-panel-nav" });
		const back = nav.createDiv({ cls: "clickable-icon" });
		setIcon(back, "arrow-left");
		setTooltip(back, this.history.length ? "Back" : "Issues in this note");
		back.addEventListener("click", () => void this.back());
		nav.createDiv({ cls: "linear-panel-nav-title", text: issue ? `${issue.team.name} › ${issue.identifier}` : identifier });
		const actions: [string, string, () => void][] = [
			["refresh-cw", "Refresh", () => void this.render(false)],
			["external-link", "Open in Linear", () => openInLinear(this.plugin, identifier)],
			["more-horizontal", "More", () => {}],
		];
		for (const [icon, label, run] of actions) {
			const btn = nav.createDiv({ cls: "clickable-icon" });
			setIcon(btn, icon);
			setTooltip(btn, label);
			btn.addEventListener("click", (evt) => (label === "More" ? issueMenu(this.plugin, identifier).showAtMouseEvent(evt) : run()));
		}
	}

	private renderIssue(el: HTMLElement, issue: IssueDetail, component: Component): void {
		if (issue.parent) {
			const parent = el.createDiv({ cls: "linear-issue-parent" });
			parent.createSpan({ text: "Sub-issue of " });
			this.issueRow(parent, issue.parent, true);
		}
		el.createEl("h2", { cls: "linear-issue-title", text: issue.title });

		const props = el.createDiv({ cls: "linear-props" });
		const prop = (label: string) => {
			props.createDiv({ cls: "linear-prop-label", text: label });
			return props.createDiv({ cls: "linear-prop-value" });
		};

		const status = prop("Status").createDiv({ cls: "linear-chip is-clickable" });
		status.append(statusIcon(issue.state.type, issue.state.color));
		status.createSpan({ text: issue.state.name });
		setTooltip(status, "Change status");
		status.addEventListener("click", (evt) => void this.statusMenu(issue, evt));

		const prio = prop("Priority").createDiv({ cls: "linear-chip" });
		prio.append(priorityIcon(issue.priority));
		prio.createSpan({ text: issue.priorityLabel });

		const who = prop("Assignee").createDiv({ cls: "linear-chip" });
		who.append(avatar(issue.assignee, 18));
		who.createSpan({ text: issue.assignee ? issue.assignee.displayName || issue.assignee.name : "Unassigned" });

		if (issue.labels.length) {
			const labels = prop("Labels");
			for (const l of issue.labels) {
				const chip = labels.createDiv({ cls: "linear-chip linear-label" });
				chip.createSpan({ cls: "linear-label-dot" }).style.backgroundColor = l.color;
				chip.createSpan({ text: l.name });
			}
		}
		if (issue.project) {
			const a = prop("Project").createEl("a", { cls: "linear-chip external-link", text: issue.project.name, href: issue.project.url });
			a.prepend(createSpan({ cls: "linear-label-dot", attr: { style: `background-color: ${issue.project.color}` } }));
		}
		if (issue.cycle) prop("Cycle").setText(issue.cycle.name ? `${issue.cycle.name} (#${issue.cycle.number})` : `Cycle ${issue.cycle.number}`);
		if (issue.estimate !== null && issue.estimate !== undefined) prop("Estimate").setText(`${issue.estimate} pt`);
		if (issue.dueDate) prop("Due").setText(formatDate(issue.dueDate));
		prop("Created").setText(`${formatDate(issue.createdAt)}${issue.creator ? ` by ${issue.creator.displayName || issue.creator.name}` : ""}`);

		const desc = el.createDiv({ cls: "linear-issue-description markdown-rendered" });
		if (issue.description?.trim()) void this.renderMarkdown(issue.description, desc, component);
		else desc.createDiv({ cls: "linear-muted", text: "No description." });

		if (issue.children.length) {
			const done = issue.children.filter((c) => c.state.type === "completed" || c.state.type === "canceled").length;
			const section = this.section(el, `Sub-issues`, `${done}/${issue.children.length}`);
			for (const child of issue.children) this.issueRow(section, child);
		}

		if (issue.attachments.length) {
			const section = this.section(el, "Links");
			for (const att of issue.attachments) {
				const row = section.createEl("a", { cls: "linear-row external-link", href: att.url });
				setIcon(row.createSpan({ cls: "linear-row-icon" }), att.sourceType === "github" || att.url.includes("github.com") ? "github" : "link");
				row.createSpan({ cls: "linear-row-title", text: att.title || att.url });
			}
		}

		const comments = this.section(el, "Activity", issue.comments.length ? String(issue.comments.length) : undefined);
		if (!issue.comments.length) comments.createDiv({ cls: "linear-muted", text: "No comments." });
		for (const c of issue.comments) {
			const item = comments.createDiv({ cls: "linear-comment" });
			if (c.parentId) item.addClass("is-reply");
			const head = item.createDiv({ cls: "linear-comment-head" });
			head.append(avatar(c.user, 18));
			head.createSpan({ cls: "linear-comment-author", text: c.user ? c.user.displayName || c.user.name : "Integration" });
			head.createSpan({ cls: "linear-muted", text: relativeTime(c.createdAt) });
			void this.renderMarkdown(c.body, item.createDiv({ cls: "linear-comment-body markdown-rendered" }), component);
		}
	}

	private section(el: HTMLElement, title: string, badge?: string): HTMLElement {
		const section = el.createDiv({ cls: "linear-section" });
		const head = section.createDiv({ cls: "linear-section-head" });
		head.createSpan({ text: title });
		if (badge) head.createSpan({ cls: "linear-muted", text: badge });
		return section;
	}

	/** A clickable issue row: status icon, identifier, title. */
	private issueRow(el: HTMLElement, issue: IssueRef | IssueSummary, inline = false): HTMLElement {
		const row = el.createDiv({ cls: inline ? "linear-row is-inline" : "linear-row" });
		row.append(statusIcon(issue.state.type, issue.state.color));
		row.createSpan({ cls: "linear-row-id", text: issue.identifier });
		row.createSpan({ cls: "linear-row-title", text: issue.title });
		if ("assignee" in issue) row.append(avatar(issue.assignee));
		row.addEventListener("click", () => void this.show(issue.identifier));
		row.addEventListener("contextmenu", (evt) => issueMenu(this.plugin, issue.identifier).showAtMouseEvent(evt));
		return row;
	}

	private async renderMarkdown(markdown: string, el: HTMLElement, component: Component): Promise<void> {
		await MarkdownRenderer.render(this.app, markdown, el, this.notePath ?? "", component);
		// Linear uploads need the API key, which a plain <img> can't send.
		for (const img of Array.from(el.querySelectorAll<HTMLImageElement>('img[src^="https://uploads.linear.app"]'))) {
			const src = img.getAttribute("src");
			if (!src) continue;
			img.removeAttribute("src");
			this.plugin.client
				.fetchAsset(src)
				.then(({ data, type }) => {
					const url = URL.createObjectURL(new Blob([data], { type }));
					this.objectUrls.push(url);
					img.src = url;
				})
				.catch(() => img.setAttribute("alt", "Couldn't load image"));
		}
	}

	private async statusMenu(issue: IssueDetail, evt: MouseEvent): Promise<void> {
		let states;
		try {
			states = await this.plugin.client.workflowStates(issue.team.id);
		} catch (e) {
			new Notice(`Couldn't load statuses: ${(e as Error).message}`);
			return;
		}
		const menu = new Menu();
		for (const s of states) {
			menu.addItem((item) => {
				item.setTitle(s.name).setChecked(s.id === issue.state.id);
				item.onClick(async () => {
					if (s.id === issue.state.id) return;
					try {
						await this.plugin.client.setState(issue, s.id);
						new Notice(`${issue.identifier} → ${s.name}`);
					} catch (e) {
						new Notice(`Couldn't update ${issue.identifier}: ${(e as Error).message}`);
					}
					await this.render(false);
				});
				// SAFETY: MenuItem.dom is undocumented; guarded so its absence only loses the icon.
				const dom = (item as unknown as { dom?: HTMLElement }).dom;
				const iconEl = dom?.querySelector(".menu-item-icon");
				if (iconEl) {
					iconEl.empty();
					iconEl.append(statusIcon(s.type, s.color));
				}
			});
		}
		menu.showAtMouseEvent(evt);
	}

	private async renderList(root: HTMLElement, token: number): Promise<void> {
		const md = this.app.workspace.getActiveViewOfType(MarkdownView) ?? this.app.workspace.getMostRecentLeaf()?.view;
		const file = md instanceof MarkdownView ? md.file : null;
		if (file) this.notePath = file.path;
		const notePath = this.notePath;
		const noteFile = notePath ? this.app.vault.getFileByPath(notePath) : null;
		const text = md instanceof MarkdownView && md.file?.path === notePath ? md.editor.getValue() : noteFile ? await this.app.vault.cachedRead(noteFile) : "";
		const ids = referencedIdentifiers(this.plugin.matcher, text);
		if (token !== this.renderToken) return;

		const component = this.resetContent();
		root.empty();
		const nav = root.createDiv({ cls: "linear-panel-nav" });
		nav.createDiv({ cls: "linear-panel-nav-title", text: noteFile ? noteFile.basename : "Linear" });
		const search = nav.createDiv({ cls: "clickable-icon" });
		setIcon(search, "search");
		setTooltip(search, "Search issues");
		search.addEventListener("click", () => this.plugin.searchIssues("preview"));

		if (!this.plugin.client.hasKey) {
			this.renderAuthHint(root.createDiv({ cls: "linear-panel-message" }), "Connect Linear to preview issues.");
			return;
		}

		const inNote = this.section(root, "In this note", ids.length ? String(ids.length) : undefined);
		if (!ids.length) inNote.createDiv({ cls: "linear-muted", text: noteFile ? "No issues referenced." : "Open a note to see its issues." });
		for (const id of ids) {
			const entry = this.plugin.client.peek(id);
			if (entry?.status === "ok") this.issueRow(inNote, entry.issue);
			else {
				const row = inNote.createDiv({ cls: "linear-row" });
				row.append(createPill(this.plugin, id, null));
				row.addEventListener("click", () => void this.show(id));
			}
		}

		const mine = this.section(root, "Assigned to me");
		try {
			const issues = await this.plugin.client.myIssues();
			if (token !== this.renderToken) return;
			if (!issues.length) mine.createDiv({ cls: "linear-muted", text: "Nothing assigned." });
			for (const issue of issues) this.issueRow(mine, issue);
		} catch (e) {
			mine.createDiv({ cls: "linear-muted", text: (e as Error).message });
		}
		void component;
	}
}

function formatDate(iso: string): string {
	const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
	return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

function relativeTime(iso: string): string {
	const s = (Date.now() - new Date(iso).getTime()) / 1000;
	const fmt = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
	if (s < 60) return "just now";
	if (s < 3600) return fmt.format(-Math.round(s / 60), "minute");
	if (s < 86400) return fmt.format(-Math.round(s / 3600), "hour");
	if (s < 86400 * 30) return fmt.format(-Math.round(s / 86400), "day");
	return formatDate(iso);
}
