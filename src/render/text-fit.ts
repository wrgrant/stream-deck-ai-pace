/**
 * Pick a font size that keeps a line inside a width, without a text-measuring API.
 *
 * Key faces are SVG strings rendered later by the Stream Deck app, so the plugin can't measure
 * text. Advance widths below are Helvetica Bold's (Adobe AFM, units per 1000 em), which the keys
 * use; characters not listed count as a wide 0.65 em so estimates err toward shrinking.
 */
const HELVETICA_BOLD: Record<string, number> = {
	" ": 278, "%": 889, ":": 333, ".": 278, "-": 333, "/": 278, "—": 1000,
	"0": 556, "1": 556, "2": 556, "3": 556, "4": 556, "5": 556, "6": 556, "7": 556, "8": 556, "9": 556,
	a: 556, b: 611, c: 556, d: 611, e: 556, f: 333, g: 611, h: 611, i: 278, j: 278, k: 556, l: 278, m: 889,
	n: 611, o: 611, p: 611, q: 611, r: 389, s: 556, t: 333, u: 611, v: 556, w: 778, x: 556, y: 556, z: 500,
	A: 722, B: 722, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 556, K: 722, L: 611, M: 833,
	N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
};
const UNKNOWN = 650;

/** Estimated rendered width of `text` at `fontSize` px. */
export function textWidth(text: string, fontSize: number): number {
	let units = 0;
	for (const ch of text) {
		units += HELVETICA_BOLD[ch] ?? UNKNOWN;
	}
	return (units / 1000) * fontSize;
}

/** The largest size from `preferred` down to `min` (whole px) at which `text` fits `maxWidth`. */
export function fitFontSize(text: string, maxWidth: number, preferred: number, min: number): number {
	for (let size = preferred; size > min; size--) {
		if (textWidth(text, size) <= maxWidth) {
			return size;
		}
	}
	return min;
}
