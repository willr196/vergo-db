// Turns a pasted checklist into to-do items for Admin > Inbox > To do.
// Markdown or plain text: "## Heading" starts a section, "- [ ] x" / "- [x] x" /
// "- x" / "* x" / "1. x" are items (ticked when [x]), and a bare line under a
// heading is an item too. A "# Title" line and blank lines are skipped.

export type ParsedTodo = { section: string; title: string; done: boolean };

export const DEFAULT_SECTION = 'General';

export function parseTodoList(text: string): ParsedTodo[] {
  const items: ParsedTodo[] = [];
  let section = DEFAULT_SECTION;
  let sawHeading = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^(#{2,6})\s+(.+)$/.exec(line);
    if (heading) {
      section = heading[2].trim().slice(0, 120) || DEFAULT_SECTION;
      sawHeading = true;
      continue;
    }
    if (/^#\s/.test(line)) continue; // the document's title
    const item = /^(?:[-*+]|\d+[.)])\s+(?:\[( |x|X)\]\s+)?(.+)$/.exec(line);
    if (item) {
      items.push({ section, title: item[2].trim().slice(0, 500), done: item[1] === 'x' || item[1] === 'X' });
    } else if (sawHeading) {
      items.push({ section, title: line.slice(0, 500), done: false });
    }
  }
  return items.filter((i) => i.title);
}
