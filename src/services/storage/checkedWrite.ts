export class NoteConflict extends Error {
  constructor() {
    super('The stored note has changed since it was opened.');
  }
}

// Update only explicit timestamp lines. Round-tripping arbitrary YAML through
// the lightweight property parser would drop comments and nested fields.
export function stampNote(text: string, now = new Date().toISOString()) {
  const header = /^(---\r?\n)([\s\S]*?)(?=^---[ \t]*\r?$)/m;
  if (!/^---\r?\n/.test(text)) return text;
  return text.replace(header, (_, start: string, yaml: string) => {
    const eol = start.slice(3);
    if (!/^created_at:/m.test(yaml)) yaml += 'created_at: ' + now + eol;
    if (!/^updated_at:/m.test(yaml)) yaml += 'updated_at: ' + now + eol;
    else yaml = yaml.replace(/^updated_at:[ \t]*["']?\d{4}-\d\d-\d\d[Tt][\d:.+Zz-]+["']?(?=[ \t]*(?:#.*)?\r?$)/m, 'updated_at: ' + now);
    return start + yaml;
  });
}
