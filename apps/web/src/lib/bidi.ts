/**
 * Wraps text from users (names, usernames) in Unicode isolates so Latin text inside an Arabic
 * sentence, or Arabic inside a French one, keeps its own direction and punctuation stays put.
 */
export const isolate = (s: string) => `\u2068${s}\u2069`;
