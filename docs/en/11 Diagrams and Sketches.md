---
type: guide
tags: [han, en, diagram]
---

# Choosing Mermaid, YADA or Excalidraw

**Mermaid** turns text into a diagram. **YADA** is a visual editor for architecture components. **Excalidraw** is useful for freehand sketches and wireframes.

## Create a flow from text

Choose `/mermaid`. Pick a template or paste the following source into the editor. Check the live preview and insert the diagram.

```mermaid
flowchart LR
    A[Note] --> B[Decision]
    B --> C[Task]
```

If parsing fails, return to a small template and add one line at a time. Switch between code, split view and preview. Copy the code or SVG for another document.

## Reopen a visual drawing

Use `/diagram` for YADA or `/sketch` for the Excalidraw canvas. Add shapes and arrows, then save. Hover over the image in Live Preview and choose edit. The PNG can carry the editable scene data. Screenshots and image optimizers may discard that information. Keep the original attachment.

---

[[00 Start Here]]  ·  [[04 Markdown Editor]]  ·  [[09 Knowledge Graph]]  ·  [[10 Images and Embeds]]
