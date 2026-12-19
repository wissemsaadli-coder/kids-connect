/**
 * Wraps text from users (names, usernames) in Unicode isolates so Latin text inside an Arabic
 * sentence, or Arabic inside a French one, keeps its own direction and punctuation stays put.
 */
export const isolate = (s: string) => `\u2068${s}\u2069`;

/** "9.5 / 10" kept left-to-right, so it does not read "10 / 9.5" in Arabic. */
export const fraction = (a: number | string, b: number | string) => `\u2066${a} / ${b}\u2069`;
