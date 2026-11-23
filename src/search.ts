/** A quick switcher for Linear issues: search, then insert or preview. */
import { type App, SuggestModal } from "obsidian";
import type { LinearClient } from "./api";
import { avatar, statusIcon } from "./pill";
import type { IssueSummary } from "./types";

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;

export class IssueSearchModal extends SuggestModal<IssueSummary> {
	private latest = 0;

	constructor(
		app: App,
		private client: LinearClient,
		private onPick: (issue: IssueSummary, evt: MouseEvent | KeyboardEvent) => void,
		placeholder: string,
	) {
		super(app);
		this.setPlaceholder(placeholder);
		this.modalEl.addClass("linear-search-modal");
		this.emptyStateText = "No matching issues.";
		this.setInstructions([
			{ command: "↑↓", purpose: "to navigate" },
			{ command: "↵", purpose: "to choose" },
			{ command: "esc", purpose: "to dismiss" },
		]);
	}

	async getSuggestions(query: string): Promise<IssueSummary[]> {
		const token = ++this.latest;
		const q = query.trim();
		try {
			if (!q) return await this.client.myIssues();
			await sleep(200);
			if (token !== this.latest) return [];
			const results = await this.client.search(q);
			if (IDENTIFIER.test(q)) {
				const exact = await this.client.get(q);
				if (exact.status === "ok") return [exact.issue, ...results.filter((r) => r.id !== exact.issue.id)];
			}
			return results;
		} catch (e) {
			this.emptyStateText = (e as Error).message;
			return [];
		}
	}

	renderSuggestion(issue: IssueSummary, el: HTMLElement): void {
		el.addClass("linear-search-item");
		el.append(statusIcon(issue.state.type, issue.state.color));
		el.createSpan({ cls: "linear-row-id", text: issue.identifier });
		el.createSpan({ cls: "linear-row-title", text: issue.title });
		el.append(avatar(issue.assignee));
	}

	onChooseSuggestion(issue: IssueSummary, evt: MouseEvent | KeyboardEvent): void {
		this.onPick(issue, evt);
	}
}
