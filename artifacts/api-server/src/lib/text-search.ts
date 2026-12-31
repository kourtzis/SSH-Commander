// Lower text for literal, case-insensitive matching in application code. The
// database's lower() can skip non-Latin letters. Greek capital sigma lowers to a
// different letter at the end of a word, so part of a word would not match the
// whole one.
export const fold = (text: string) => text.toLowerCase().replaceAll("ς", "σ");
