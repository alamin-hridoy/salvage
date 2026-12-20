/** Longest Jira error text kept with a cell (SPEC §6). */
export const MESSAGE_LENGTH = 200;

const EMAIL = /[^\s@"'<>()[\],;:]+@[^\s@"'<>()[\],;:]+\.[^\s@"'<>()[\],;:]+/g;

/** One line of outside text that is safe to store: emails masked, whitespace collapsed, cut to `max`. */
export function redact(text: string, max = MESSAGE_LENGTH): string {
  const chars = Array.from(text.replace(EMAIL, '[email]').replace(/\s+/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}
