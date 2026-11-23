/** Finding Linear issue references in text. */

export interface IssueMatch {
	/** Offset of the match in the searched text. */
	from: number;
	to: number;
	identifier: string;
	/** True for a pasted `https://linear.app/…/issue/…` URL rather than a bare `ENG-123`. */
	isUrl: boolean;
}

const URL_SOURCE = String.raw`https://linear\.app/[\w-]+/issue/([A-Za-z][A-Za-z0-9_]*-\d+)(?:/[^\s)\]>"'\x60]*)?`;
const URL_RE = new RegExp(`^${URL_SOURCE}$`);

export class IssueMatcher {
	private re: RegExp;

	/** `teamKeys`: only identifiers whose prefix is a known team are linked, so `UTF-8` stays text. */
	constructor(readonly teamKeys: string[]) {
		const keys = teamKeys
			.filter((k) => /^[A-Za-z0-9_]+$/.test(k))
			.sort((a, b) => b.length - a.length)
			.join("|");
		const bare = keys ? String.raw`(?<![\w/#.@-])((?:${keys})-\d+)(?![\w]|-\w)` : null;
		this.re = new RegExp(bare ? `${URL_SOURCE}|${bare}` : URL_SOURCE, "g");
	}

	find(text: string): IssueMatch[] {
		const out: IssueMatch[] = [];
		for (const m of text.matchAll(this.re)) {
			const from = m.index ?? 0;
			const isUrl = m[1] !== undefined;
			out.push({ from, to: from + m[0].length, identifier: (m[1] ?? m[2]).toUpperCase(), isUrl });
		}
		return out;
	}
}

/** The issue identifier in a Linear issue URL, if `url` is one. */
export function identifierFromUrl(url: string): string | null {
	const m = URL_RE.exec(url.trim());
	return m ? m[1].toUpperCase() : null;
}

/** Unique identifiers referenced in `text`, in order of first appearance. */
export function referencedIdentifiers(matcher: IssueMatcher, text: string): string[] {
	return [...new Set(matcher.find(text).map((m) => m.identifier))];
}
