/** The subset of Linear's GraphQL schema this plugin reads. */

export type StateType = "triage" | "backlog" | "unstarted" | "started" | "completed" | "canceled" | (string & {});

export interface WorkflowState {
	id: string;
	name: string;
	type: StateType;
	color: string;
	position?: number;
}

export interface Team {
	id: string;
	key: string;
	name: string;
}

export interface User {
	name: string;
	displayName: string;
	avatarUrl: string | null;
}

/** Enough to draw a pill or a hover card. */
export interface IssueSummary {
	id: string;
	identifier: string;
	title: string;
	url: string;
	branchName: string;
	priority: number;
	priorityLabel: string;
	updatedAt: string;
	previousIdentifiers: string[];
	state: WorkflowState;
	team: Team;
	assignee: User | null;
}

export interface IssueRef {
	identifier: string;
	title: string;
	url: string;
	state: WorkflowState;
}

export interface Comment {
	id: string;
	body: string;
	createdAt: string;
	user: User | null;
	parentId: string | null;
}

/** Everything the preview panel shows. */
export interface IssueDetail extends IssueSummary {
	description: string | null;
	createdAt: string;
	dueDate: string | null;
	estimate: number | null;
	creator: User | null;
	project: { name: string; url: string; color: string } | null;
	cycle: { number: number; name: string | null } | null;
	labels: { name: string; color: string }[];
	parent: IssueRef | null;
	children: IssueRef[];
	comments: Comment[];
	attachments: { title: string; url: string; sourceType: string | null }[];
}

/** What the client knows about an identifier. */
export type IssueEntry =
	| { status: "loading" }
	| { status: "ok"; issue: IssueSummary }
	| { status: "missing" }
	| { status: "error"; message: string };
