// Display limits of the website the courses are published to.

/** Longest lesson or section name that fits a website tile at the normal font size. Longer names shrink the font. */
export const TILE_NAME_MAX_CHARS = 70;

/** Characters as a reader counts them (code points, so "é" is one). */
export const charCount = (text: string): number => [...text].length;

export const isTooLongForTile = (text: string | null | undefined): boolean => !!text && charCount(text) > TILE_NAME_MAX_CHARS;
