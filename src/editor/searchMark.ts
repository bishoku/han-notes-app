import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';

export const setSearchMark = StateEffect.define<DecorationSet>();
export const searchMark = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setSearchMark)) return effect.value;
    return tr.docChanged || tr.selection ? Decoration.none : value;
  },
  provide: field => EditorView.decorations.from(field),
});
