import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';

// Limit the incremental parser's work at existing line breaks. This only
// partitions syntax tree nodes, never the document or the saved Markdown.
export function markdownSupport() {
  const formatted = new WeakSet<object>();
  return markdown({
    base: markdownLanguage,
    codeLanguages: languages,
    extensions: {
      parseBlock: [{
        name: 'LongPlainParagraph',
        endLeaf(cx, line, leaf) {
          // Setext's parser is present even for plain paragraphs. Leave other
          // leaf parsers, nested blocks and multiline inline markup alone.
          if (leaf.content.length < 4096 || leaf.parsers.length > 1 ||
              cx.parentType().name !== 'Document' || formatted.has(leaf)) return false;
          if (/[*_`~[\]<>|\\]/.test(leaf.content)) {
            formatted.add(leaf);
            return false;
          }
          return !/^\s*[-=]+\s*$/.test(line.text);
        },
      }],
    },
  });
}
