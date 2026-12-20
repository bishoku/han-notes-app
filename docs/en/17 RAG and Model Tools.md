---
type: guide
tags: [han, en, rag, assistant]
---

# Why are Search this workspace and Model tools disabled?

**Check two settings.** First download and enable an embedding model in the search model picker. Then enable **Chat assistant** in AI integrations and check the option to **send related note passages to the provider**. Semantic search alone does not enable note sharing.

Tools additionally require OpenAI, OpenRouter, a custom OpenAI-compatible endpoint or Ollama. Choose **Search this workspace** for Gemini and Anthropic. Local Gemma still needs both settings.

## Which sharing mode should I choose?

- **General · no notes** uses your question and recent conversation from the same scope.
- **Open note and attachments** adds the current draft and manually selected notes.
- **Search this workspace** combines text and vector results to select up to six additional passages, at most two per note.
- **Model tools · search and read** allows up to two additional requests. `search_notes` returns up to five short excerpts. `read_passage` can expand one of those results. Neither tool can write files.

## How can I verify a RAG answer?

Retrieval-augmented generation finds relevant text and supplies it as evidence before generating the answer. Ask “Why was the Compass pilot postponed? Cite the source.” Open the marked number in sent sources. Search matches highlight the relevant passage. A check mark indicates a citation. Verify the claim against the text yourself.

A partial index can limit results. If tool calling is unavailable, automatic search may be used instead. Try a specific project name or attach the source manually when no passage matches.

---

[[00 Start Here]]  ·  [[15 Embedding Models and Indexing]]  ·  [[16 HAN Assistant and Chats]]  ·  [[18 Local Gemma and LLM Setup]]
