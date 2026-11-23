/**
 * The inline presentation of an issue reference: a pill with the issue's
 * status icon, identifier and (optionally) title. Shared by Live Preview and
 * reading view. Hovering shows a card; clicking previews the issue in the
 * panel (Mod+click opens it in Linear); right-clicking offers the rest.
 */
import { type App, type HoverParent, HoverPopover, Keymap, Menu, Notice } from "obsidian";
import type { LinearClient } from "./api";
import type { IssueEntry, IssueSummary, StateType, User } from "./types";

export interface PillSettings {
	showTitles: boolean;
	hoverCards: boolean;
	/** What a plain click does; Mod+click does the other. */
	clickAction: "panel" | "linear";
}

/** What pills need from the plugin. */
export interface LinearHost {
	app: App;
	client: LinearClient;
	settings: PillSettings & { workspaceUrlKey: string };
	openIssue(identifier: string, newTab?: boolean): Promise<void>;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
	const el = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
	return el;
}

/** Linear's status glyph: dashed for backlog, ring for todo, pie for in progress, filled for done. */
export function statusIcon(type: StateType | null, color: string | null): SVGSVGElement {
	const svg = svgEl("svg", { viewBox: "0 0 14 14", width: 14, height: 14, class: "linear-status-icon", "aria-hidden": "true" });
	const c = color ?? "var(--text-faint)";
	const ring = (extra: Record<string, string | number> = {}) => svgEl("circle", { cx: 7, cy: 7, r: 6, fill: "none", stroke: c, "stroke-width": 1.5, ...extra });
	switch (type) {
		case "backlog":
			svg.append(ring({ "stroke-dasharray": "1.4 1.74" }));
			break;
		case "triage":
			svg.append(ring(), svgEl("circle", { cx: 7, cy: 7, r: 2, fill: c }));
			break;
		case "started":
			svg.append(ring(), svgEl("path", { d: "M7 3.5 A3.5 3.5 0 0 1 7 10.5 Z", fill: c }));
			break;
		case "completed":
			svg.append(
				svgEl("circle", { cx: 7, cy: 7, r: 6.75, fill: c }),
				svgEl("path", { d: "M4.4 7.2 L6.2 9 L9.7 5.3", fill: "none", stroke: "var(--background-primary)", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" }),
			);
			break;
		case "canceled":
			svg.append(
				svgEl("circle", { cx: 7, cy: 7, r: 6.75, fill: c }),
				svgEl("path", { d: "M5 5 L9 9 M9 5 L5 9", fill: "none", stroke: "var(--background-primary)", "stroke-width": 1.5, "stroke-linecap": "round" }),
			);
			break;
		case null:
			svg.append(ring({ "stroke-dasharray": "2 2", class: "linear-status-loading" }));
			break;
		default:
			svg.append(ring());
	}
	return svg;
}

/** Linear's priority bars (or the urgent badge). */
export function priorityIcon(priority: number): SVGSVGElement {
	const svg = svgEl("svg", { viewBox: "0 0 14 14", width: 14, height: 14, class: "linear-priority-icon", "aria-hidden": "true" });
	if (priority === 1) {
		svg.append(svgEl("rect", { x: 1, y: 1, width: 12, height: 12, rx: 3, fill: "var(--color-orange)" }), svgEl("path", { d: "M7 3.5 V8 M7 10 V10.2", stroke: "white", "stroke-width": 1.8, "stroke-linecap": "round" }));
	} else if (priority === 0) {
		for (const x of [2, 6, 10]) svg.append(svgEl("rect", { x, y: 6.25, width: 2, height: 1.5, rx: 0.5, fill: "currentColor", opacity: 0.6 }));
	} else {
		const level = 5 - priority; // high 3, medium 2, low 1
		[
			[1.5, 8, 4],
			[5.5, 5, 7],
			[9.5, 2, 10],
		].forEach(([x, y, h], i) => svg.append(svgEl("rect", { x, y, width: 3, height: h, rx: 1, fill: "currentColor", opacity: i < level ? 1 : 0.3 })));
	}
	return svg;
}

export function avatar(user: User | null, size = 16): HTMLElement {
	const el = createSpan({ cls: "linear-avatar" });
	el.style.setProperty("--linear-avatar-size", `${size}px`);
	if (!user) {
		el.addClass("is-unassigned");
		el.setAttribute("aria-label", "Unassigned");
		return el;
	}
	el.setAttribute("aria-label", user.displayName || user.name);
	if (user.avatarUrl) {
		const img = el.createEl("img", { attr: { src: user.avatarUrl, alt: "", referrerpolicy: "no-referrer" } });
		img.addEventListener("error", () => {
			img.remove();
			el.setText(initials(user.name));
		});
	} else {
		el.setText(initials(user.name));
	}
	return el;
}

function initials(name: string): string {
	return name
		.split(/\s+/)
		.slice(0, 2)
		.map((p) => p[0] ?? "")
		.join("")
		.toUpperCase();
}

export function issueUrl(host: LinearHost, identifier: string): string {
	const entry = host.client.peek(identifier);
	if (entry?.status === "ok") return entry.issue.url;
	return host.settings.workspaceUrlKey ? `https://linear.app/${host.settings.workspaceUrlKey}/issue/${identifier}` : `https://linear.app/issue/${identifier}`;
}

export function openInLinear(host: LinearHost, identifier: string): void {
	window.open(issueUrl(host, identifier));
}

/** (Re)draw `el` as a pill for `identifier` from whatever the client knows. */
export function fillPill(el: HTMLElement, host: LinearHost, identifier: string, opts: { forceTitle?: boolean } = {}): void {
	const entry: IssueEntry = host.client.peek(identifier) ?? { status: "loading" };
	el.empty();
	el.className = "linear-pill";
	el.dataset.linearId = identifier;
	el.dataset.status = entry.status;
	if (opts.forceTitle) el.dataset.forceTitle = "true";
	const issue = entry.status === "ok" ? entry.issue : null;
	// Icon and identifier never wrap apart; the title wraps like prose.
	const head = el.createSpan({ cls: "linear-pill-head" });
	head.append(statusIcon(issue?.state.type ?? (entry.status === "loading" ? null : "unknown"), issue?.state.color ?? null));
	head.createSpan({ cls: "linear-pill-id", text: issue?.identifier ?? identifier });
	if (issue && (host.settings.showTitles || opts.forceTitle)) el.createSpan({ cls: "linear-pill-title", text: issue.title });
	if (issue && (issue.state.type === "completed" || issue.state.type === "canceled")) el.addClass("is-done");
	if (entry.status === "missing") el.setAttribute("aria-label", `${identifier} wasn't found in Linear`);
	else if (entry.status === "error") el.setAttribute("aria-label", entry.message);
	else el.removeAttribute("aria-label");
}

/** A live pill: fetches its issue and wires up click, hover and context menu. */
export function createPill(host: LinearHost, identifier: string, hoverParent: HoverParent | null, opts: { forceTitle?: boolean; doc?: Document } = {}): HTMLElement {
	const el = (opts.doc ?? activeDocument).createElement("span");
	fillPill(el, host, identifier, opts);
	if (!host.client.peek(identifier) || host.client.peek(identifier)?.status !== "ok") {
		void host.client.get(identifier).then(() => el.isConnected && fillPill(el, host, identifier, opts));
	} else {
		void host.client.get(identifier); // revalidate if stale
	}
	wirePill(el, host, identifier, hoverParent);
	return el;
}

function wirePill(el: HTMLElement, host: LinearHost, identifier: string, hoverParent: HoverParent | null): void {
	// mousedown, not click: in the editor a click would first move the caret into the source.
	el.addEventListener("mousedown", (evt) => {
		if (evt.button !== 0) return;
		evt.preventDefault();
		evt.stopPropagation();
		const mod = Keymap.isModEvent(evt);
		const toLinear = (host.settings.clickAction === "linear") !== !!mod;
		if (toLinear) openInLinear(host, identifier);
		else void host.openIssue(identifier, mod === "tab" || mod === "window");
	});
	el.addEventListener("click", (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
	});
	el.addEventListener("contextmenu", (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		issueMenu(host, identifier).showAtMouseEvent(evt);
	});
	// One parent per pill when there's no view to own the popover, so re-entering doesn't stack popovers.
	const parent: HoverParent = hoverParent ?? { hoverPopover: null };
	let own: HoverPopover | null = null;
	el.addEventListener("mouseenter", () => {
		if (!host.settings.hoverCards) return;
		// Still showing (or about to show) this pill's card.
		if (own && parent.hoverPopover === own) return;
		const popover = new HoverPopover(parent, el, 350);
		own = popover;
		popover.hoverEl.addClass("linear-hover-popover");
		const render = () => {
			popover.hoverEl.empty();
			renderHoverCard(popover.hoverEl.createDiv({ cls: "linear-hover-card" }), host, identifier);
		};
		render();
		if (host.client.peek(identifier)?.status !== "ok") void host.client.get(identifier).then(render);
	});
}

export function issueMenu(host: LinearHost, identifier: string): Menu {
	const entry = host.client.peek(identifier);
	const issue = entry?.status === "ok" ? entry.issue : null;
	const menu = new Menu();
	menu.addItem((i) => i.setTitle("Preview issue").setIcon("panel-right").onClick(() => void host.openIssue(identifier)));
	menu.addItem((i) => i.setTitle("Open in Linear").setIcon("external-link").onClick(() => openInLinear(host, identifier)));
	menu.addSeparator();
	menu.addItem((i) => i.setTitle("Copy link").setIcon("link").onClick(() => copy(issueUrl(host, identifier), "Link copied")));
	menu.addItem((i) => i.setTitle("Copy identifier").setIcon("hash").onClick(() => copy(identifier, "Identifier copied")));
	if (issue) {
		menu.addItem((i) => i.setTitle("Copy as Markdown link").setIcon("brackets").onClick(() => copy(`[${issue.identifier}: ${issue.title}](${issue.url})`, "Markdown link copied")));
		menu.addItem((i) => i.setTitle("Copy git branch name").setIcon("git-branch").onClick(() => copy(issue.branchName, "Branch name copied")));
	}
	return menu;
}

export function copy(text: string, message: string): void {
	void navigator.clipboard.writeText(text).then(() => new Notice(message));
}

function renderHoverCard(card: HTMLElement, host: LinearHost, identifier: string): void {
	const entry = host.client.peek(identifier) ?? { status: "loading" };
	if (entry.status !== "ok") {
		card.addClass("is-empty");
		card.createDiv({ cls: "linear-card-id", text: identifier });
		card.createDiv({
			cls: "linear-card-note",
			text: entry.status === "loading" ? "Loading…" : entry.status === "missing" ? "Not found in Linear." : entry.message,
		});
		return;
	}
	renderIssueHeader(card, entry.issue);
	const footer = card.createDiv({ cls: "linear-card-footer" });
	footer.createSpan({ text: host.settings.clickAction === "panel" ? "Click to preview · ⌘-click to open in Linear" : "Click to open in Linear · ⌘-click to preview" });
}

/** Identifier, title, and a row of status / priority / assignee. Used by hover cards and the panel list. */
export function renderIssueHeader(el: HTMLElement, issue: IssueSummary): void {
	const top = el.createDiv({ cls: "linear-card-top" });
	top.createSpan({ cls: "linear-card-id", text: issue.identifier });
	top.createSpan({ cls: "linear-card-team", text: issue.team.name });
	el.createDiv({ cls: "linear-card-title", text: issue.title });
	const meta = el.createDiv({ cls: "linear-card-meta" });
	const status = meta.createSpan({ cls: "linear-chip" });
	status.append(statusIcon(issue.state.type, issue.state.color));
	status.createSpan({ text: issue.state.name });
	const prio = meta.createSpan({ cls: "linear-chip" });
	prio.append(priorityIcon(issue.priority));
	prio.createSpan({ text: issue.priorityLabel });
	const who = meta.createSpan({ cls: "linear-chip" });
	who.append(avatar(issue.assignee));
	who.createSpan({ text: issue.assignee ? issue.assignee.displayName || issue.assignee.name : "Unassigned" });
}

/** Redraw every pill for `identifier` in `doc`, e.g. after its status changed. */
export function refreshPills(doc: Document, host: LinearHost, identifier: string): void {
	for (const el of Array.from(doc.querySelectorAll<HTMLElement>(`.linear-pill[data-linear-id="${CSS.escape(identifier)}"]`))) {
		fillPill(el, host, identifier, { forceTitle: el.dataset.forceTitle === "true" });
	}
}
