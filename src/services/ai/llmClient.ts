/**
 * llmClient.ts — Unified multi-provider streaming LLM client with Reasoning Extraction.
 * Supports OpenRouter, Gemini, Anthropic, OpenAI, Ollama, and Custom/On-Prem vLLM (Qwen, DeepSeek).
 */
import type { AiSettings } from './types';
import { ReasoningStreamParser } from './reasoningParser';
import { StreamingJsonStringDecoder } from './streamingJsonDecoder';

export interface StreamChatResult {
  content: string;
  reasoning: string;
  hasReasoning: boolean;
  thinkingTimeMs?: number;
}

export const SUBMIT_FINAL_RESPONSE_TOOL = {
  type: 'function' as const,
  function: {
    name: 'submit_final_response',
    description: 'Call this function to provide your final, complete, and formatted markdown response to the user after reasoning.',
    parameters: {
      type: 'object',
      properties: {
        response: {
          type: 'string',
          description: 'The complete markdown response formatted for the user.',
        },
      },
      required: ['response'],
    },
  },
};

export class LlmClient {
  /**
   * Tests API connection with a minimal prompt.
   */
  public async testConnection(settings: AiSettings): Promise<{ success: boolean; message: string }> {
    try {
      let testOutput = '';
      const result = await this.streamChat(
        settings,
        [{ role: 'user', content: 'Cevap olarak sadece "HAN_OK" yaz.' }],
        (chunk) => {
          testOutput += chunk;
        }
      );

      const finalResponse = (result?.content || testOutput || result?.reasoning || '').trim();
      if (finalResponse) {
        return { success: true, message: `Bağlantı başarılı! Model: ${settings.model}` };
      }
      return { success: false, message: 'Modelden yanıt alınamadı.' };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Bağlantı hatası oluştu.' };
    }
  }

  /**
   * Streams chat completions across different provider protocols.
   * Extracts reasoning / thinking tokens into separate callbacks.
   */
  public async streamChat(
    settings: AiSettings,
    messages: { role: string; content: string }[],
    onChunk: (cleanContentChunk: string) => void,
    onReasoningChunk?: (reasoningChunk: string) => void,
    signal?: AbortSignal
  ): Promise<StreamChatResult> {
    const { provider, apiKey, baseUrl, model, temperature } = settings;
    const parser = new ReasoningStreamParser();
    const cap = Math.max(1, Math.min(settings.maxTokens || 2048, 4096));

    if (provider === 'gemini') {
      return this.streamGemini(baseUrl, apiKey, model, messages, temperature, parser, onChunk, onReasoningChunk, signal, cap);
    } else if (provider === 'anthropic') {
      return this.streamAnthropic(baseUrl, apiKey, model, messages, temperature, parser, onChunk, onReasoningChunk, signal, cap);
    } else if (provider === 'ollama') {
      return this.streamOllama(baseUrl, model, messages, temperature, parser, onChunk, onReasoningChunk, signal, cap);
    } else {
      // Default: OpenAI / OpenRouter / Custom compatible endpoint (vLLM, LM Studio, Qwen)
      return this.streamOpenAiCompatible(baseUrl, apiKey, model, messages, temperature, provider, parser, onChunk, onReasoningChunk, signal, cap);
    }
  }

  // ── OpenRouter & OpenAI & Custom & vLLM ──────────────────────────────────

  private async streamOpenAiCompatible(
    baseUrl: string,
    apiKey: string,
    model: string,
    messages: { role: string; content: string }[],
    temperature: number,
    provider: string,
    parser: ReasoningStreamParser,
    onChunk: (text: string) => void,
    onReasoningChunk?: (text: string) => void,
    signal?: AbortSignal,
    maxTokens = 2048
  ): Promise<StreamChatResult> {
    const url = baseUrl.endsWith('/chat/completions')
      ? baseUrl
      : `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    if (provider === 'openrouter') {
      headers['HTTP-Referer'] = 'https://han-notes.app';
      headers['X-Title'] = 'HAN Notes';
    }

    const payloadWithTools = {
      model,
      messages,
      max_tokens: maxTokens,
      temperature: temperature ?? 0.7,
      stream: true,
      tools: [SUBMIT_FINAL_RESPONSE_TOOL],
      tool_choice: 'auto',
    };

    let response = await fetch(url, {
      redirect: 'error',
      method: 'POST',
      headers,
      body: JSON.stringify(payloadWithTools),
      signal,
    });

    // Graceful fallback: If model/endpoint rejects tool schema (400 Bad Request), retry without tools
    if (!response.ok && response.status === 400) {
      try {
        const cloned = response.clone();
        const errText = await cloned.text();
        if (/tool|function/i.test(errText)) {
          response = await fetch(url, {
            redirect: 'error',
            method: 'POST',
            headers,
            body: JSON.stringify({
              model,
              messages,
              max_tokens: maxTokens,
              temperature: temperature ?? 0.7,
              stream: true,
            }),
            signal,
          });
        }
      } catch {
        // Continue with original response
      }
    }

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`API Hatası (${response.status}): ${errText}`);
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error('Response stream reader could not be created.');

    const decoder = new TextDecoder();
    const toolDecoder = new StreamingJsonStringDecoder('response');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === 'data: [DONE]') continue;
        if (trimmed.startsWith('data: ')) {
          try {
            const data = JSON.parse(trimmed.slice(6));
            const delta = data.choices?.[0]?.delta;
            if (!delta) continue;

            // 1. Explicit reasoning fields from DeepSeek, OpenRouter, vLLM
            const explicitReasoning = delta.reasoning_content || delta.reasoning || delta.thought || '';
            if (explicitReasoning) {
              const { reasoningDelta } = parser.feed(explicitReasoning, true);
              if (reasoningDelta && onReasoningChunk) {
                onReasoningChunk(reasoningDelta);
              }
            }

            // 2. Tool Calls Stream (e.g. submit_final_response arguments)
            if (delta.tool_calls && Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const argChunk = tc.function?.arguments || '';
                if (argChunk) {
                  const unescaped = toolDecoder.feed(argChunk);
                  if (unescaped) {
                    const { reasoningDelta, contentDelta } = parser.feedToolArgumentChunk(unescaped);
                    if (reasoningDelta && onReasoningChunk) {
                      onReasoningChunk(reasoningDelta);
                    }
                    if (contentDelta) {
                      onChunk(contentDelta);
                    }
                  }
                }
              }
            }

            // 3. Main content (when tool call isn't used, or pre-tool CoT content)
            const contentChunk = delta.content || '';
            if (contentChunk) {
              const { reasoningDelta, contentDelta } = parser.feed(contentChunk, false);
              if (reasoningDelta && onReasoningChunk) {
                onReasoningChunk(reasoningDelta);
              }
              if (contentDelta) {
                onChunk(contentDelta);
              }
            }
          } catch {
            // Partial JSON slice, continue
          }
        }
      }
    }

    return parser.getResult();
  }

  // ── Google Gemini ─────────────────────────────────────────────────────────

  private async streamGemini(
    baseUrl: string,
    apiKey: string,
    model: string,
    messages: { role: string; content: string }[],
    temperature: number,
    parser: ReasoningStreamParser,
    onChunk: (text: string) => void,
    onReasoningChunk?: (text: string) => void,
    signal?: AbortSignal,
    maxTokens = 2048
  ): Promise<StreamChatResult> {
    const cleanModel = model.replace(/^models\//, '');
    const url = `${baseUrl.replace(/\/+$/, '')}/models/${cleanModel}:streamGenerateContent?alt=sse`;

    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const systemMsg = messages.find((m) => m.role === 'system');
    const systemInstruction = systemMsg
      ? { parts: [{ text: systemMsg.content }] }
      : undefined;

    const response = await fetch(url, {
      redirect: 'error',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents,
        systemInstruction,
        generationConfig: {
          maxOutputTokens: maxTokens,
          temperature: temperature ?? 0.7,
        },
      }),
      signal,
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Gemini API Hatası (${response.status}): ${errText}`);
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error('Response stream reader could not be created.');

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith('data: ')) {
          try {
            const data = JSON.parse(trimmed.slice(6));
            const parts = data.candidates?.[0]?.content?.parts || [];
            for (const part of parts) {
              if (part.thought) {
                const { reasoningDelta } = parser.feed(part.thought, true);
                if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
              }
              if (part.functionCall) {
                const args = part.functionCall.args;
                const responseVal = args?.response || args?.answer || '';
                if (responseVal) {
                  const { reasoningDelta, contentDelta } = parser.feedToolArgumentChunk(responseVal);
                  if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
                  if (contentDelta) onChunk(contentDelta);
                }
              }
              if (part.text) {
                const { reasoningDelta, contentDelta } = parser.feed(part.text, false);
                if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
                if (contentDelta) onChunk(contentDelta);
              }
            }
          } catch {
            // Partial JSON slice
          }
        }
      }
    }

    return parser.getResult();
  }

  // ── Anthropic Claude ──────────────────────────────────────────────────────

  private async streamAnthropic(
    baseUrl: string,
    apiKey: string,
    model: string,
    messages: { role: string; content: string }[],
    temperature: number,
    parser: ReasoningStreamParser,
    onChunk: (text: string) => void,
    onReasoningChunk?: (text: string) => void,
    signal?: AbortSignal,
    maxTokens = 2048
  ): Promise<StreamChatResult> {
    const url = `${baseUrl.replace(/\/+$/, '')}/messages`;

    const systemMsg = messages.find((m) => m.role === 'system');
    const chatMessages = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }));

    const response = await fetch(url, {
      redirect: 'error',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'dangerously-allow-browser': 'true',
      },
      body: JSON.stringify({
        model,
        messages: chatMessages,
        system: systemMsg?.content,
        max_tokens: maxTokens,
        temperature: temperature ?? 0.7,
        stream: true,
      }),
      signal,
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Claude API Hatası (${response.status}): ${errText}`);
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error('Response stream reader could not be created.');

    const decoder = new TextDecoder();
    const toolDecoder = new StreamingJsonStringDecoder('response');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data: ')) continue;
        try {
          const data = JSON.parse(trimmed.slice(6));
          if (data.type === 'content_block_delta') {
            const delta = data.delta;
            if (delta?.type === 'thinking_delta' && delta.thinking) {
              const { reasoningDelta } = parser.feed(delta.thinking, true);
              if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
            } else if (delta?.type === 'input_json_delta' && delta.partial_json) {
              const unescaped = toolDecoder.feed(delta.partial_json);
              if (unescaped) {
                const { reasoningDelta, contentDelta } = parser.feedToolArgumentChunk(unescaped);
                if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
                if (contentDelta) onChunk(contentDelta);
              }
            } else if (delta?.text) {
              const { reasoningDelta, contentDelta } = parser.feed(delta.text, false);
              if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
              if (contentDelta) onChunk(contentDelta);
            }
          }
        } catch {
          // Partial JSON
        }
      }
    }

    return parser.getResult();
  }

  // ── Ollama Local ──────────────────────────────────────────────────────────

  private async streamOllama(
    baseUrl: string,
    model: string,
    messages: { role: string; content: string }[],
    temperature: number,
    parser: ReasoningStreamParser,
    onChunk: (text: string) => void,
    onReasoningChunk?: (text: string) => void,
    signal?: AbortSignal,
    maxTokens = 2048
  ): Promise<StreamChatResult> {
    const url = `${baseUrl.replace(/\/+$/, '')}/api/chat`;

    let response = await fetch(url, {
      redirect: 'error',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        options: {
          num_predict: maxTokens,
          temperature: temperature ?? 0.7,
        },
        tools: [SUBMIT_FINAL_RESPONSE_TOOL],
        stream: true,
      }),
      signal,
    });

    // Fallback if older Ollama doesn't support tools flag
    if (!response.ok && (response.status === 400 || response.status === 404)) {
      try {
        const cloned = response.clone();
        const errText = await cloned.text();
        if (/tool/i.test(errText)) {
          response = await fetch(url, {
            redirect: 'error',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model,
              messages,
              options: {
                num_predict: maxTokens,
                temperature: temperature ?? 0.7,
              },
              stream: true,
            }),
            signal,
          });
        }
      } catch {
        // Continue with original response
      }
    }

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Ollama Hatası (${response.status}): ${errText}`);
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error('Response stream reader could not be created.');

    const decoder = new TextDecoder();
    const toolDecoder = new StreamingJsonStringDecoder('response');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const data = JSON.parse(trimmed);

          // 1. Explicit reasoning from Ollama (e.g. DeepSeek-R1 / Qwen thinking on Ollama 0.5+)
          const explicitReasoning = data.message?.reasoning || '';
          if (explicitReasoning) {
            const { reasoningDelta } = parser.feed(explicitReasoning, true);
            if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
          }

          // 2. Tool calls from Ollama
          if (data.message?.tool_calls && Array.isArray(data.message.tool_calls)) {
            for (const tc of data.message.tool_calls) {
              const args = tc.function?.arguments;
              if (typeof args === 'string') {
                const unescaped = toolDecoder.feed(args);
                if (unescaped) {
                  const { reasoningDelta, contentDelta } = parser.feedToolArgumentChunk(unescaped);
                  if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
                  if (contentDelta) onChunk(contentDelta);
                }
              } else if (typeof args === 'object' && args !== null) {
                const responseVal = args.response || args.answer || args.text || '';
                if (responseVal) {
                  const { reasoningDelta, contentDelta } = parser.feedToolArgumentChunk(responseVal);
                  if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
                  if (contentDelta) onChunk(contentDelta);
                }
              }
            }
          }

          // 3. Main content chunk
          const contentChunk = data.message?.content || '';
          if (contentChunk) {
            const { reasoningDelta, contentDelta } = parser.feed(contentChunk, false);
            if (reasoningDelta && onReasoningChunk) onReasoningChunk(reasoningDelta);
            if (contentDelta) onChunk(contentDelta);
          }
        } catch {
          // Partial JSON
        }
      }
    }

    return parser.getResult();
  }
}

export const llmClient = new LlmClient();
