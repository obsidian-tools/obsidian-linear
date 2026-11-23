/**
 * Live Preview: issue references (`ENG-123`, or a pasted Linear issue URL)
 * render as pills while the caret is elsewhere. Moving the caret onto one
 * reveals the source text, so editing is unaffected.
 */
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Prec, type Range, StateEffect } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField, type HoverParent } from "obsidian";
import type { IssueMatcher } from "./match";
import { createPill, type LinearHost } from "./pill";

/** Dispatch to rebuild decorations, e.g. after the known team keys change. */
export const refreshIssueDecorations = StateEffect.define<null>();

// Syntax nodes whose contents are left alone: code, math, comments, frontmatter,
// tags, and links (whose text the author already chose).
const SKIP_NODE = /code|math|comment|frontmatter|hashtag|hmd-internal-link|link|formatting/;
// A URL Obsidian tokenizes as part of a markdown link `[text](url)` or `<url>`.
const LINKED_URL_NODE = /string|link/;

class IssuePillWidget extends WidgetType {
	constructor(
		private host: LinearHost,
		private identifier: string,
		private forceTitle: boolean,
		private hoverParent: HoverParent | null,
	) {
		super();
	}

	eq(other: IssuePillWidget): boolean {
		return other.identifier === this.identifier && other.forceTitle === this.forceTitle;
	}

	toDOM(view: EditorView): HTMLElement {
		return createPill(this.host, this.identifier, this.hoverParent, { forceTitle: this.forceTitle, doc: view.dom.ownerDocument });
	}

	ignoreEvent(): boolean {
		return true;
	}
}

function caretTouches(state: EditorState, from: number, to: number): boolean {
	return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

function buildDecorations(host: LinearHost, matcher: () => IssueMatcher, view: EditorView): DecorationSet {
	const state = view.state;
	if (!state.field(editorLivePreviewField, false)) return Decoration.none;
	const info = state.field(editorInfoField, false) ?? null;
	const tree = syntaxTree(state);
	const decorations: Range<Decoration>[] = [];
	const m = matcher();

	for (const visible of view.visibleRanges) {
		let pos = visible.from;
		while (pos <= visible.to) {
			const line = state.doc.lineAt(pos);
			for (const match of m.find(line.text)) {
				const from = line.from + match.from;
				const to = line.from + match.to;
				if (caretTouches(state, from, to)) continue;
				const node = tree.resolveInner(from + 1, 1).name;
				if (match.isUrl ? LINKED_URL_NODE.test(node) || /[(<]$/.test(line.text.slice(0, match.from)) : SKIP_NODE.test(node)) continue;
				const widget = new IssuePillWidget(host, match.identifier, match.isUrl, info as HoverParent | null);
				decorations.push(Decoration.replace({ widget }).range(from, to));
			}
			pos = line.to + 1;
		}
	}
	return Decoration.set(decorations, true);
}

/** The editor extension. Lowest precedence so Obsidian's own rendering wins any conflict. */
export function issueDecorations(host: LinearHost, matcher: () => IssueMatcher): Extension {
	return Prec.lowest(
		ViewPlugin.fromClass(
			class {
				decorations: DecorationSet;
				constructor(view: EditorView) {
					this.decorations = buildDecorations(host, matcher, view);
				}
				update(u: ViewUpdate) {
					const modeChanged = u.startState.field(editorLivePreviewField, false) !== u.state.field(editorLivePreviewField, false);
					const refresh = u.transactions.some((t) => t.effects.some((e) => e.is(refreshIssueDecorations)));
					if (u.docChanged || u.viewportChanged || u.selectionSet || modeChanged || refresh) {
						this.decorations = buildDecorations(host, matcher, u.view);
					}
				}
			},
			{ decorations: (v) => v.decorations },
		),
	);
}
