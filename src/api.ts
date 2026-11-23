/**
 * A small Linear GraphQL client.
 *
 * Issue lookups are cached and batched: every pill on screen asks for its
 * issue, and requests made in the same tick go out as one query. Cached
 * issues are served immediately and revalidated in the background once stale;
 * listeners hear about every change through the `issue` event.
 */
import { type EventRef, Events, requestUrl } from "obsidian";
import type { IssueDetail, IssueEntry, IssueSummary, Team, User, WorkflowState } from "./types";

const ENDPOINT = "https://api.linear.app/graphql";
/** How long a fetched issue is considered fresh. */
const TTL_MS = 5 * 60 * 1000;
/** Requests are collected for this long before going out as one query. */
const BATCH_DELAY_MS = 25;
const BATCH_SIZE = 100;

const STATE = `id name type color`;
const USER = `name displayName avatarUrl`;
const SUMMARY = `
	id identifier title url branchName priority priorityLabel updatedAt previousIdentifiers
	state { ${STATE} }
	team { id key name }
	assignee { ${USER} }`;
const REF = `identifier title url state { ${STATE} }`;
const DETAIL = `${SUMMARY}
	description createdAt dueDate estimate
	creator { ${USER} }
	project { name url color }
	cycle { number name }
	labels { nodes { name color } }
	parent { ${REF} }
	children(first: 50) { nodes { ${REF} } }
	comments(first: 100) { nodes { id body createdAt parentId user { ${USER} } } }
	attachments(first: 50) { nodes { title url sourceType } }`;

export class LinearError extends Error {
	constructor(
		message: string,
		readonly kind: "auth" | "not-found" | "network" | "api",
	) {
		super(message);
	}
}

/** Sends one GraphQL request and resolves with its `data`. Swappable for tests. */
export type Transport = (query: string, variables: Record<string, unknown>, apiKey: string) => Promise<unknown>;

export const httpTransport: Transport = async (query, variables, apiKey) => {
	let res: Awaited<ReturnType<typeof requestUrl>>;
	try {
		res = await requestUrl({
			url: ENDPOINT,
			method: "POST",
			contentType: "application/json",
			// Personal API keys go in as-is; OAuth tokens need the Bearer prefix.
			headers: { Authorization: apiKey.startsWith("lin_oauth_") ? `Bearer ${apiKey}` : apiKey },
			body: JSON.stringify({ query, variables }),
			throw: false,
		});
	} catch (e) {
		throw new LinearError(`Couldn't reach Linear: ${(e as Error).message}`, "network");
	}
	let json: { data?: unknown; errors?: { message: string; extensions?: { type?: string; code?: string } }[] } | undefined;
	try {
		json = res.json;
	} catch {
		json = undefined;
	}
	const err = json?.errors?.[0];
	if (res.status === 401 || res.status === 403 || err?.extensions?.code === "AUTHENTICATION_ERROR") {
		throw new LinearError("Linear rejected the API key.", "auth");
	}
	if (err) {
		const notFound = /not found/i.test(err.message) || /not found/i.test(err.extensions?.type ?? "");
		throw new LinearError(err.message, notFound ? "not-found" : "api");
	}
	if (res.status >= 400 || !json?.data) throw new LinearError(`Linear returned HTTP ${res.status}.`, "api");
	return json.data;
};

interface Connection<T> {
	nodes: T[];
}

type RawDetail = Omit<IssueDetail, "labels" | "children" | "comments" | "attachments"> & {
	labels: Connection<IssueDetail["labels"][number]>;
	children: Connection<IssueDetail["children"][number]>;
	comments: Connection<IssueDetail["comments"][number]>;
	attachments: Connection<IssueDetail["attachments"][number]>;
};

interface Pending {
	resolve: (entry: IssueEntry) => void;
}

export function normalizeIdentifier(identifier: string): string {
	return identifier.trim().toUpperCase();
}

export class LinearClient extends Events {
	transport: Transport = httpTransport;

	private entries = new Map<string, { entry: IssueEntry; fetchedAt: number }>();
	private details = new Map<string, { issue: IssueDetail; fetchedAt: number }>();
	private queue = new Map<string, Pending[]>();
	private inflight = new Set<string>();
	private timer: number | null = null;

	constructor(private getApiKey: () => string | null) {
		super();
	}

	/** Fires with the identifier and its new entry whenever what's known about an issue changes. */
	onIssue(callback: (identifier: string, entry: IssueEntry) => void): EventRef {
		return this.on("issue", (...data: unknown[]) => callback(data[0] as string, data[1] as IssueEntry));
	}

	get hasKey(): boolean {
		return !!this.getApiKey();
	}

	/** Drop everything, e.g. after the API key changes. */
	clear(): void {
		this.entries.clear();
		this.details.clear();
	}

	/** What's known about `identifier` right now, without fetching. */
	peek(identifier: string): IssueEntry | undefined {
		return this.entries.get(normalizeIdentifier(identifier))?.entry;
	}

	/**
	 * The issue for `identifier`. Answers from cache when it can, revalidating
	 * stale entries in the background; listen to `issue` events for changes.
	 */
	get(identifier: string): Promise<IssueEntry> {
		const id = normalizeIdentifier(identifier);
		const cached = this.entries.get(id);
		const fresh = cached && Date.now() - cached.fetchedAt < TTL_MS;
		if (cached && cached.entry.status !== "loading" && cached.entry.status !== "error") {
			if (!fresh) void this.enqueue(id);
			return Promise.resolve(cached.entry);
		}
		if (cached?.entry.status === "error" && fresh) return Promise.resolve(cached.entry);
		return this.enqueue(id);
	}

	/** Look up an issue now, skipping the cache. */
	refresh(identifier: string): Promise<IssueEntry> {
		return this.enqueue(normalizeIdentifier(identifier));
	}

	/** Whether a full issue for `identifier` is cached. */
	hasDetail(identifier: string): boolean {
		return this.details.has(normalizeIdentifier(identifier));
	}

	/** Everything the preview panel needs. Throws `LinearError`. */
	async getDetail(identifier: string, force = false): Promise<IssueDetail> {
		const id = normalizeIdentifier(identifier);
		const cached = this.details.get(id);
		if (!force && cached && Date.now() - cached.fetchedAt < TTL_MS) return cached.issue;
		const data = (await this.request(`query($id: String!) { issue(id: $id) { ${DETAIL} } }`, { id })) as { issue: RawDetail };
		const raw = data.issue;
		const issue: IssueDetail = {
			...raw,
			labels: raw.labels.nodes,
			children: raw.children.nodes,
			comments: raw.comments.nodes.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
			attachments: raw.attachments.nodes,
		};
		this.details.set(id, { issue, fetchedAt: Date.now() });
		if (issue.identifier !== id) this.details.set(issue.identifier, { issue, fetchedAt: Date.now() });
		this.store(id, { status: "ok", issue });
		return issue;
	}

	async search(term: string): Promise<IssueSummary[]> {
		const data = (await this.request(`query($term: String!) { searchIssues(term: $term, first: 25, includeArchived: false) { nodes { ${SUMMARY} } } }`, { term })) as {
			searchIssues: Connection<IssueSummary>;
		};
		for (const issue of data.searchIssues.nodes) this.store(issue.identifier, { status: "ok", issue }, false);
		return data.searchIssues.nodes;
	}

	/** Issues assigned to the API key's owner that aren't done. */
	async myIssues(): Promise<IssueSummary[]> {
		const data = (await this.request(
			`query { viewer { assignedIssues(first: 50, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { ${SUMMARY} } } } }`,
			{},
		)) as { viewer: { assignedIssues: Connection<IssueSummary> } };
		const issues = data.viewer.assignedIssues.nodes;
		for (const issue of issues) this.store(issue.identifier, { status: "ok", issue }, false);
		return issues;
	}

	async workspace(): Promise<{ urlKey: string; name: string; teams: Team[]; viewer: User }> {
		const data = (await this.request(`query { organization { urlKey name } viewer { ${USER} } teams(first: 250) { nodes { id key name } } }`, {})) as {
			organization: { urlKey: string; name: string };
			viewer: User;
			teams: Connection<Team>;
		};
		return { ...data.organization, viewer: data.viewer, teams: data.teams.nodes };
	}

	async workflowStates(teamId: string): Promise<WorkflowState[]> {
		const data = (await this.request(`query($id: String!) { team(id: $id) { states(first: 100) { nodes { ${STATE} position } } } }`, { id: teamId })) as {
			team: { states: Connection<WorkflowState> };
		};
		const order = ["triage", "backlog", "unstarted", "started", "completed", "canceled"];
		return data.team.states.nodes.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || (a.position ?? 0) - (b.position ?? 0));
	}

	async setState(issue: IssueSummary, stateId: string): Promise<void> {
		await this.request(`mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success } }`, { id: issue.id, stateId });
		this.details.delete(issue.identifier);
		await this.refresh(issue.identifier);
	}

	/** Fetch an uploaded file (e.g. an image in a description), which needs the API key. */
	async fetchAsset(url: string): Promise<{ data: ArrayBuffer; type: string }> {
		const key = this.getApiKey();
		if (!key) throw new LinearError("No API key", "auth");
		const res = await requestUrl({ url, headers: { Authorization: key.startsWith("lin_oauth_") ? `Bearer ${key}` : key } });
		return { data: res.arrayBuffer, type: res.headers["content-type"] ?? "application/octet-stream" };
	}

	private async request(query: string, variables: Record<string, unknown>): Promise<unknown> {
		const key = this.getApiKey();
		if (!key) throw new LinearError("Add a Linear API key in the plugin settings.", "auth");
		return this.transport(query, variables, key);
	}

	private store(id: string, entry: IssueEntry, notify = true): void {
		const key = normalizeIdentifier(id);
		const prev = this.entries.get(key)?.entry;
		this.entries.set(key, { entry, fetchedAt: Date.now() });
		if (entry.status === "ok" && entry.issue.identifier !== key) this.entries.set(entry.issue.identifier, { entry, fetchedAt: Date.now() });
		if (notify && !sameEntry(prev, entry)) this.trigger("issue", key, entry);
	}

	private enqueue(id: string): Promise<IssueEntry> {
		return new Promise((resolve) => {
			const waiting = this.queue.get(id);
			if (waiting) waiting.push({ resolve });
			else this.queue.set(id, [{ resolve }]);
			if (!this.entries.has(id)) this.entries.set(id, { entry: { status: "loading" }, fetchedAt: 0 });
			this.timer ??= window.setTimeout(() => void this.flush(), BATCH_DELAY_MS);
		});
	}

	private async flush(): Promise<void> {
		this.timer = null;
		const ids = [...this.queue.keys()].filter((id) => !this.inflight.has(id));
		for (let i = 0; i < ids.length; i += BATCH_SIZE) void this.fetchBatch(ids.slice(i, i + BATCH_SIZE));
	}

	private async fetchBatch(ids: string[]): Promise<void> {
		for (const id of ids) this.inflight.add(id);
		const settle = (id: string, result: IssueEntry) => {
			// Keep showing what we had if a background refresh fails, and retry it sooner.
			const prev = this.entries.get(id)?.entry;
			const keep = result.status === "error" && prev?.status === "ok";
			const entry = keep ? prev : result;
			if (keep) this.entries.set(id, { entry, fetchedAt: Date.now() - TTL_MS / 2 });
			else this.store(id, entry);
			const waiting = this.queue.get(id) ?? [];
			this.queue.delete(id);
			this.inflight.delete(id);
			for (const w of waiting) w.resolve(entry);
		};

		try {
			// `issue(id:)` is non-null, so one unknown identifier would fail a batch of
			// aliased lookups. Filter by team key + number instead; whatever that misses
			// (unknown, or moved to another team) is looked up one at a time.
			const byTeam = new Map<string, number[]>();
			for (const id of ids) {
				const m = /^([A-Z0-9_]+)-(\d+)$/.exec(id);
				if (!m) continue;
				const numbers = byTeam.get(m[1]) ?? [];
				numbers.push(Number(m[2]));
				byTeam.set(m[1], numbers);
			}
			const filter = { or: [...byTeam].map(([key, numbers]) => ({ team: { key: { eq: key } }, number: { in: numbers } })) };
			const found = new Map<string, IssueSummary>();
			if (byTeam.size > 0) {
				const data = (await this.request(`query($filter: IssueFilter!) { issues(filter: $filter, first: 250, includeArchived: true) { nodes { ${SUMMARY} } } }`, { filter })) as {
					issues: Connection<IssueSummary>;
				};
				for (const issue of data.issues.nodes) found.set(issue.identifier, issue);
			}
			await Promise.all(
				ids.map(async (id) => {
					const issue = found.get(id);
					if (issue) return settle(id, { status: "ok", issue });
					try {
						const data = (await this.request(`query($id: String!) { issue(id: $id) { ${SUMMARY} } }`, { id })) as { issue: IssueSummary };
						settle(id, { status: "ok", issue: data.issue });
					} catch (e) {
						settle(id, toEntry(e));
					}
				}),
			);
		} catch (e) {
			for (const id of ids) settle(id, toEntry(e));
		}
	}
}

/** The kind of a `LinearError` (or anything shaped like one). */
export function errorKind(e: unknown): LinearError["kind"] | null {
	const kind = e instanceof Error ? (e as Partial<LinearError>).kind : undefined;
	return kind ?? null;
}

function toEntry(e: unknown): IssueEntry {
	if (errorKind(e) === "not-found") return { status: "missing" };
	return { status: "error", message: e instanceof Error ? e.message : String(e) };
}

function sameEntry(a: IssueEntry | undefined, b: IssueEntry): boolean {
	if (!a || a.status !== b.status) return false;
	if (a.status === "ok" && b.status === "ok") {
		return a.issue.updatedAt === b.issue.updatedAt && a.issue.state.id === b.issue.state.id && a.issue.title === b.issue.title;
	}
	return true;
}
