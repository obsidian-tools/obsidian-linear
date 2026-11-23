// Evaluated inside the test Obsidian via e2e/cdp.mjs: swaps the plugin's HTTP transport for a
// fake Linear workspace, so everything above the network layer runs for real.
const plugin = app.plugins.plugins.linear;
const st = (id, name, type, color) => ({ id, name, type, color, position: 0 });
const STATES = {
	backlog: st("s0", "Backlog", "backlog", "#bec2c8"),
	todo: st("s1", "Todo", "unstarted", "#e2e2e2"),
	progress: st("s2", "In Progress", "started", "#f2c94c"),
	review: st("s3", "In Review", "started", "#5e6ad2"),
	done: st("s4", "Done", "completed", "#5e6ad2"),
	canceled: st("s5", "Canceled", "canceled", "#95a2b3"),
};
const ENG = { id: "t1", key: "ENG", name: "Engineering" };
const DES = { id: "t2", key: "DES", name: "Design" };
const ada = { name: "Ada Lovelace", displayName: "ada", avatarUrl: null };
const grace = { name: "Grace Hopper", displayName: "grace", avatarUrl: null };
const issue = (team, n, title, state, priority, assignee) => ({
	id: `uuid-${team.key}-${n}`,
	identifier: `${team.key}-${n}`,
	title,
	url: `https://linear.app/acme/issue/${team.key}-${n}/${title.toLowerCase().replace(/\W+/g, "-")}`,
	branchName: `ada/${team.key.toLowerCase()}-${n}-${title.toLowerCase().replace(/\W+/g, "-")}`,
	priority,
	priorityLabel: ["No priority", "Urgent", "High", "Medium", "Low"][priority],
	updatedAt: "2026-11-20T10:00:00.000Z",
	previousIdentifiers: [],
	state: STATES[state],
	team,
	assignee,
});
const ISSUES = [
	issue(ENG, 123, "Login crashes on iOS 18 when biometrics are disabled", "done", 1, ada),
	issue(ENG, 124, "Add rate limiting to the public API", "review", 2, grace),
	issue(ENG, 125, "Migrate billing webhooks to the new queue", "progress", 3, null),
	issue(DES, 7, "Refresh empty states across the app", "todo", 4, ada),
	issue(ENG, 130, "Write runbook for queue failover", "backlog", 0, ada),
];
const detail = (i) => ({
	...i,
	description:
		i.identifier === "ENG-123"
			? "When Face ID is turned off, the app crashes on launch.\n\n## Steps\n1. Disable biometrics\n2. Open the app\n\nSee also ENG-124 and `stack.txt`.\n\n- [x] Repro\n- [ ] Fix"
			: null,
	createdAt: "2026-11-01T09:00:00.000Z",
	dueDate: i.identifier === "ENG-123" ? "2026-12-01" : null,
	estimate: 3,
	creator: grace,
	project: { name: "Mobile stability", url: "https://linear.app/acme/project/mobile", color: "#4cb782" },
	cycle: { number: 42, name: null },
	labels: { nodes: [{ name: "Bug", color: "#eb5757" }, { name: "iOS", color: "#5e6ad2" }] },
	parent: i.identifier === "ENG-123" ? { identifier: "ENG-125", title: ISSUES[2].title, url: ISSUES[2].url, state: ISSUES[2].state } : null,
	children: { nodes: i.identifier === "ENG-125" ? [ISSUES[0], ISSUES[4]].map(({ identifier, title, url, state }) => ({ identifier, title, url, state })) : [] },
	comments: {
		nodes: [
			{ id: "c2", body: "Fixed in **#4812**, shipping in 4.2.", createdAt: new Date(Date.now() - 3600e3).toISOString(), parentId: null, user: ada },
			{ id: "c1", body: "Repro'd on an iPhone 15.", createdAt: new Date(Date.now() - 86400e3 * 2).toISOString(), parentId: null, user: grace },
		],
	},
	attachments: { nodes: [{ title: "fix: guard biometrics on launch #4812", url: "https://github.com/acme/app/pull/4812", sourceType: "github" }] },
});

window.__linearCalls = [];
plugin.client.transport = async (query, variables) => {
	window.__linearCalls.push({ query: query.slice(0, 60), variables });
	await new Promise((r) => setTimeout(r, 150));
	if (query.includes("organization")) return { organization: { urlKey: "acme", name: "Acme" }, viewer: ada, teams: { nodes: [ENG, DES] } };
	if (query.includes("issues(filter")) {
		const out = ISSUES.filter((i) => variables.filter.or.some((f) => f.team.key.eq === i.team.key && f.number.in.includes(Number(i.identifier.split("-")[1]))));
		return { issues: { nodes: out } };
	}
	if (query.includes("searchIssues")) {
		const t = variables.term.toLowerCase();
		return { searchIssues: { nodes: ISSUES.filter((i) => i.title.toLowerCase().includes(t) || i.identifier.toLowerCase().includes(t)) } };
	}
	if (query.includes("assignedIssues")) return { viewer: { assignedIssues: { nodes: ISSUES.filter((i) => i.assignee === ada && i.state.type !== "completed") } } };
	if (query.includes("states(")) return { team: { states: { nodes: Object.values(STATES) } } };
	if (query.includes("issueUpdate")) {
		const i = ISSUES.find((x) => x.id === variables.id);
		i.state = Object.values(STATES).find((s) => s.id === variables.stateId);
		i.updatedAt = new Date().toISOString();
		return { issueUpdate: { success: true } };
	}
	if (query.includes("issue(id")) {
		const i = ISSUES.find((x) => x.identifier === variables.id);
		if (!i) throw Object.assign(new Error("Entity not found: Issue"), { kind: "not-found" });
		return { issue: query.includes("description") ? detail(i) : i };
	}
	throw new Error("unmocked query: " + query.slice(0, 80));
};
