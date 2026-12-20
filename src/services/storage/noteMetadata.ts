import { wasm_parse_yaml_frontmatter } from '@/wasm/han-core/han_core';

interface NoteMetadata {
  tags?: string[];
  type?: string;
  note_type?: string;
}

export function readNoteMetadata(content: string): NoteMetadata | undefined {
  // serde-wasm-bindgen serializes flattened metadata as a Map.
  const metadata = wasm_parse_yaml_frontmatter(content)?.[0];
  return metadata instanceof Map ? Object.fromEntries(metadata) : metadata;
}
