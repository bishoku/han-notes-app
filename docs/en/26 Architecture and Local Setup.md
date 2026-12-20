---
type: reference
tags: [han, en, development]
---

# How do I run HAN locally?

Use Node.js 22 and npm in the repository root. If dependencies are already installed in a development checkout, start directly with `npm run dev`.

```sh
npm ci
npm run dev
```

On first launch the preparation script fetches model packages from GitHub Releases and verifies file digests. Allow network access, disk space and a working `tar` command. Open the Vite URL printed in the terminal. Select `docs` as the workspace. Changing the development host or port changes the site's browser storage.

## The path of a note

The React interface and CodeMirror editor maintain the draft. The storage layer writes to browser storage, a permitted folder or the desktop file system. Rust code in `han-core` runs as WebAssembly on the web for operations such as task and decision parsing. The workspace index tracks file information. Lexical search and optional embedding work use web workers.

## Verify a change

Run `npm test` for unit tests, `npm run lint` for code checks and `npx tsc -b` for type checking. `npm run build` builds the web bundle and WASM and requires Rust and `wasm-pack`. Look in `src/services/ai` for retrieval and model orchestration and `src/store/ai` for conversation persistence.

---

[[00 Start Here]]  ·  [[01 What Is HAN]]  ·  [[15 Embedding Models and Indexing]]  ·  [[25 Wiki Verification Guide]]
