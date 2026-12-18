/** A kebab-case anchor id from a heading's text. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
