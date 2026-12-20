import { expect, it } from 'vitest';
import { draftKey, useChatDrafts, writeDraft } from '../chatDrafts';

it('keeps unsent text scoped to a workspace, note and session', () => {
  const key = draftKey('w','n','s');
  writeDraft(key,'one');
  for (const other of [draftKey('w2','n','s'),draftKey('w','n2','s'),draftKey('w','n','s2')]) {
    expect(useChatDrafts.getState()[other]).toBeUndefined();
  }
  writeDraft(key,'failed request',true);
  expect(useChatDrafts.getState()[key]).toBe('one');
  writeDraft(key,'');
  expect(useChatDrafts.getState()).toEqual({});
});
