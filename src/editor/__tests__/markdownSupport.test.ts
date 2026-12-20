import { describe, expect, it } from 'vitest';
import { markdownSupport } from '../markdownSupport';

describe('bounded Markdown paragraphs', () => {
  const parser = markdownSupport().language.parser;
  const prose = 'Long plain text for typing.\n'.repeat(3000);
  it('provides reusable parse boundaries without inserting newlines', () => {
    const tree = parser.parse(prose);
    expect(tree.length).toBe(prose.length);
    expect(tree.topNode.getChildren('Paragraph').length).toBeGreaterThan(10);
  });
  it('keeps fenced blocks and multiline emphasis intact', () => {
    const code = parser.parse('~~~\n' + prose + '~~~');
    expect(code.toString()).toContain('FencedCode');
    expect(code.topNode.getChildren('Paragraph')).toHaveLength(0);
    const emphasis = parser.parse('*' + prose + 'end*');
    expect(emphasis.toString()).toContain('Emphasis');
    expect(emphasis.topNode.getChildren('Paragraph')).toHaveLength(1);
  });
});
