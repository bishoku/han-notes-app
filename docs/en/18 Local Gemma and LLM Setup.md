---
type: guide
tags: [han, en, llm]
---

# How do I connect HAN to LM Studio and Gemma?

Load a chat model in **LM Studio** and start its local API server. The example used for testing this wiki is Gemma 4 12B QAT. Verify the identifier in your own server's model list. Your installation may use a different name.

1. In HAN, enable chat under **Settings → Integrations & AI**.
2. Select the **Custom / OpenAI Compatible** provider first. Replace the preset remote address.
3. If the local port is 1234, set **API Endpoint URL** to `http://127.0.0.1:1234/v1` and **Model Name** to `google/gemma-4-12b-qat`.
4. Leave the key blank if authentication is disabled. Test the connection. Start in General mode with “What day is two days after Monday?”

## Other providers and connection problems

The Ollama preset uses `http://localhost:11434` by default. Enter your Ollama model name. For OpenAI, OpenRouter, Gemini or Anthropic, choose the provider and supply your own model name and key. A custom endpoint needs an OpenAI-compatible chat interface.

`127.0.0.1` refers to the device running the browser. On a phone it will not reach your laptop. Check local network permission, CORS, the server port and whether the model is loaded. Never paste a credential into chat. Passing a connection check does not establish tool support.

---

[[00 Start Here]]  ·  [[15 Embedding Models and Indexing]]  ·  [[16 HAN Assistant and Chats]]  ·  [[17 RAG and Model Tools]]
