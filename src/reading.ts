/** Reading view: turn issue references in rendered markdown into pills. */
import type { HoverParent } from "obsidian";
import { identifierFromUrl, type IssueMatcher } from "./match";
import { createPill, type LinearHost } from "./pill";

/** Elements whose text is never auto-linked. */
const SKIP = "code, pre, a, .linear-pill, .math, .frontmatter, .tag, .internal-embed, .callout-title";

export function decorateRendered(host: LinearHost, matcher: IssueMatcher, root: HTMLElement, hoverParent: HoverParent | null): void {
	const doc = root.ownerDocument;

	// A bare pasted Linear URL renders as an <a> whose text is the URL: show it as a pill instead.
	for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>("a.external-link"))) {
		const href = a.getAttribute("href") ?? "";
		const identifier = identifierFromUrl(href);
		if (!identifier || a.textContent?.trim() !== href) continue;
		a.replaceWith(createPill(host, identifier, hoverParent, { forceTitle: true, doc }));
	}

	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
		acceptNode: (node) => (node.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
	});
	const texts: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);

	for (const text of texts) {
		const value = text.data;
		const matches = matcher.find(value);
		if (matches.length === 0) continue;
		const frag = doc.createDocumentFragment();
		let last = 0;
		for (const m of matches) {
			if (m.from > last) frag.append(value.slice(last, m.from));
			frag.append(createPill(host, m.identifier, hoverParent, { forceTitle: m.isUrl, doc }));
			last = m.to;
		}
		if (last < value.length) frag.append(value.slice(last));
		text.replaceWith(frag);
	}
}
