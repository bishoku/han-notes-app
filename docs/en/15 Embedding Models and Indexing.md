---
type: reference
tags: [han, en, embedding]
---

# Which embedding model should I use for English and Turkish?

Start with **Multilingual E5 Small** for this bilingual HAN wiki. The search model converts questions and note passages into vectors. A separate language model writes chat answers.

| Search model | Download | Dimensions | Starting use |
| --- | --- | --- | --- |
| MiniLM L6 | 24 MB | 384 | Lightweight English search |
| Multilingual E5 Small | 135 MB | 384 | General Turkish and English |
| Multilingual MiniLM L12 | 135 MB | 384 | Short multilingual text |
| Multilingual E5 Base | 296 MB | 768 | Devices with more available memory |

## Download or switch a model

Open the model picker in Quick Search. Select a model and choose **Download and enable**. Files come from GitHub Pages. Inference runs in the browser. Compatible older downloads can be reused from cache. Download size does not measure total memory consumption.

Switching models rebuilds the semantic index for the new model. Markdown notes are preserved and lexical search remains available. Check the active model and indexed chunk count in settings.

## Is every note reindexed on each launch?

HAN keeps file and content information for the workspace. It processes new and changed notes and reuses compatible chunks. A local folder can still require directory enumeration. **Re-index All** processes existing notes again. **Reset Index Data** removes derived search data while retaining notes.

## How can I speed up indexing?

Try **Performance** in the AI integration settings. It can use more memory and power. **Balanced** suits everyday use. **Eco** favors battery life and low resource use. Work adapts while typing, searching or running in a background tab.

---

[[00 Start Here]]  ·  [[14 Search and Navigation]]  ·  [[17 RAG and Model Tools]]  ·  [[24 PWA and Troubleshooting]]
