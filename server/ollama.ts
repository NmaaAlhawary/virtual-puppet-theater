// Free, local brain: talks to an Ollama server instead of the Claude API.
// Enabled with LLM_BACKEND=ollama. No API key, nothing leaves the machine.

import { ACTION_JSON_SCHEMA, type Action, type VoiceInfo } from "./protocol.ts";
import type { ChatMessage, LLMBackend } from "./llm.ts";

export const useOllama = process.env.LLM_BACKEND === "ollama";
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "gemma4:26b";
const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";
// Same context size for every call: a different value makes Ollama reload
// the model, which costs many seconds.
const NUM_CTX = 24576;
// Local models can get stuck emitting endless whitespace inside
// grammar-constrained JSON. Give up on the attempt past this many chars.
const MAX_TRAILING_SPACE = 80;

/** Ask for JSON matching `schema`; retries once if the output is unusable. */
export async function ollamaJson(
  messages: ChatMessage[],
  schema: object,
  maxTokens: number,
): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await attemptJson(messages, schema, maxTokens);
    } catch (err) {
      lastError = err;
      console.warn("[ollama] attempt failed:", err instanceof Error ? err.message : err);
    }
  }
  throw lastError;
}

async function attemptJson(
  messages: ChatMessage[],
  schema: object,
  maxTokens: number,
): Promise<unknown> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new Error("ollama timed out")), 120_000);
  try {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: abort.signal,
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages,
        format: schema,
        stream: true,
        think: false,
        keep_alive: "30m",
        options: { num_ctx: NUM_CTX, num_predict: maxTokens },
      }),
    });
    if (!res.ok || !res.body) throw new Error(`ollama ${res.status}: ${await res.text()}`);

    let text = "";
    let pending = "";
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as { message?: { content?: string }; error?: string };
        if (event.error) throw new Error(event.error);
        text += event.message?.content ?? "";
      }
      const trimmed = text.trimEnd();
      if (trimmed.endsWith("}")) {
        try {
          return JSON.parse(trimmed); // complete: don't wait for trailing padding
        } catch {
          // A nested object closed; keep reading.
        }
      }
      if (text.length - trimmed.length > MAX_TRAILING_SPACE) {
        throw new Error("model got stuck emitting whitespace");
      }
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
    abort.abort(); // stops generation if we returned early
  }
}

export class OllamaBackend implements LLMBackend {
  readonly name = `ollama-${OLLAMA_MODEL}`;

  async generateAction(messages: ChatMessage[], opts?: { tag?: string }): Promise<Action> {
    const t0 = performance.now();
    const action = (await ollamaJson(messages, ACTION_JSON_SCHEMA.schema, 600)) as Action;
    console.log(`[brain ${opts?.tag ?? ""} ←] ${Math.round(performance.now() - t0)}ms (${this.name})`);
    return action;
  }

  // Not worth a model call locally: take a friendly male English voice if present.
  async pickVoice(voices: VoiceInfo[]): Promise<string | null> {
    const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
    for (const name of ["Google UK English Male", "Daniel", "Alex", "Fred"]) {
      const match = english.find((v) => v.name.startsWith(name));
      if (match) return match.voiceURI;
    }
    return null;
  }
}
