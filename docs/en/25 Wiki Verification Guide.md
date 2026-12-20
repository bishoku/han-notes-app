---
type: guide
tags: [han, en, verification]
---

# Test HAN with this wiki

Open a copy of `docs/en` as a separate workspace to keep experiments away from personal notes. Use a copy of `docs` to test both languages. Each sample has two language versions in the combined workspace.

## Verification checklist

1. Search for `#ocr`. Open the PDF guide and use its table of contents to jump to a section.
2. Follow [[23 Compass Meeting Example]]. In Tasks, find the open Compass action. In Decisions, find the deferred decision. Check the graph for a link back to this guide.
3. Create a blank test note. Enable E5 Small with [[15 Embedding Models and Indexing]]. After indexing, choose **Search this workspace**. Keep the answer page closed.
4. Start each question in a fresh chat. Ask “Why was the Compass pilot postponed?”, “Who owns the Compass retest?” and “What is the new Compass release date?” Open the evidence. The first two answers should be verifiable. The last should give no specific date.
5. Try “What are the default local history limits?” with model tools. Compare the answer with [[19 Version History and Recovery]].
6. Select **General · no notes**. A new chat should include no workspace sources. Open a note with the same title in a different workspace and confirm that this conversation stays behind.

If a test fails, record the question, sharing mode, model name, index state and source titles. Keep private note content and credentials out of bug reports.

---

[[00 Start Here]]  ·  [[23 Compass Meeting Example]]  ·  [[17 RAG and Model Tools]]  ·  [[26 Architecture and Local Setup]]
