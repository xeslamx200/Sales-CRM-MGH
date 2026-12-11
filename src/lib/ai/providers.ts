/**
 * Language-model providers for the AI agent: one question in, one JSON answer out. No SDK: plain fetch against each provider's REST API, so the
 * provider is changed by an environment variable and the code can be tested with a fake fetch. Error text from a provider is never kept
 * (it could echo the conversation): only a stable code.
 */

export type Turn = { role: "customer" | "assistant"; text: string };
export type LlmRequest = { system: string; turns: Turn[]; maxTokens?: number };
export type LlmResult = { text: string; tokensIn: number | null; tokensOut: number | null; tokensThought?: number | null };
export type Fetch = typeof fetch;

export class AiProviderError extends Error {
  readonly code: string;
  /** what each model tried answered, e.g. "gemini-2.5-flash:ai.timeout > gemini-2.5-flash-lite:ai.http_429" (codes only) */
  detail = "";
  constructor(code: string) { super(code); this.code = code; this.name = "AiProviderError"; }
}

export const DEFAULT_MODELS = { gemini: "gemini-flash-latest", anthropic: "claude-haiku-5-5" } as const;

/** Consecutive turns of one speaker become one (the APIs want the speakers to alternate and the first turn to be the customer's). */
export function normalizeTurns(turns: readonly Turn[]): Turn[] {
  const out: Turn[] = [];
  for (const t of turns) {
    const text = t.text.trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.text += `\n${text}`;
    else out.push({ role: t.role, text });
  }
  while (out.length > 0 && out[0]!.role !== "customer") out.shift();
  return out;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function post(fetchImpl: Fetch, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new AiProviderError(err instanceof Error && err.name === "TimeoutError" ? "ai.timeout" : "ai.network");
  }
  if (!res.ok) {
    // 429 = quota / rate limit, 401/403 = key refused, 400 = request refused, 5xx = the provider is down
    throw new AiProviderError(`ai.http_${res.status}`);
  }
  try { return await res.json(); } catch { throw new AiProviderError("ai.bad_response"); }
}

export async function askGemini(opts: { apiKey: string; model: string; request: LlmRequest; fetchImpl?: Fetch; timeoutMs?: number }): Promise<LlmResult> {
  const { apiKey, model, request, fetchImpl = fetch, timeoutMs = 40_000 } = opts;
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(model)) throw new AiProviderError("ai.bad_model");
  const turns = normalizeTurns(request.turns);
  if (turns.length === 0) throw new AiProviderError("ai.no_input");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const payload = (thinking: boolean) => ({
    systemInstruction: { parts: [{ text: request.system }] },
    contents: turns.map((t) => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.text }] })),
    generationConfig: { temperature: 0.3, maxOutputTokens: request.maxTokens ?? 4096, responseMimeType: "application/json", ...(thinking ? {} : { thinkingConfig: { thinkingBudget: 0 } }) },
  });
  // A short answer from a knowledge base does not need the model to think first (it makes the reply many seconds slower). Models that cannot
  // switch thinking off refuse the setting with a 400: the same question is then asked once more without it.
  let raw: unknown;
  try { raw = await post(fetchImpl, url, { "x-goog-api-key": apiKey }, payload(false), timeoutMs); }
  catch (err) {
    if (!(err instanceof AiProviderError && err.code === "ai.http_400")) throw err;
    raw = await post(fetchImpl, url, { "x-goog-api-key": apiKey }, payload(true), timeoutMs);
  }
  const json = raw as { candidates?: { content?: { parts?: { text?: unknown; thought?: unknown }[] } }[]; promptFeedback?: { blockReason?: unknown }; usageMetadata?: Record<string, unknown> };
  if (json.promptFeedback?.blockReason) throw new AiProviderError("ai.blocked");
  const parts = json.candidates?.[0]?.content?.parts ?? [];
  const text = parts.filter((p) => p.thought !== true && typeof p.text === "string").map((p) => p.text as string).join("").trim();
  if (!text) throw new AiProviderError("ai.empty");
  return { text, tokensIn: num(json.usageMetadata?.promptTokenCount), tokensOut: num(json.usageMetadata?.candidatesTokenCount), tokensThought: num(json.usageMetadata?.thoughtsTokenCount) };
}

export async function askAnthropic(opts: { apiKey: string; model: string; request: LlmRequest; fetchImpl?: Fetch; timeoutMs?: number }): Promise<LlmResult> {
  const { apiKey, model, request, fetchImpl = fetch, timeoutMs = 40_000 } = opts;
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(model)) throw new AiProviderError("ai.bad_model");
  const turns = normalizeTurns(request.turns);
  if (turns.length === 0) throw new AiProviderError("ai.no_input");
  const json = await post(fetchImpl, "https://api.anthropic.com/v1/messages", { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, {
    model, max_tokens: request.maxTokens ?? 2048, temperature: 0.3, system: request.system,
    messages: turns.map((t) => ({ role: t.role === "assistant" ? "assistant" : "user", content: t.text })),
  }, timeoutMs) as { content?: { type?: string; text?: unknown }[]; usage?: Record<string, unknown> };
  const text = (json.content ?? []).filter((c) => c.type === "text" && typeof c.text === "string").map((c) => c.text as string).join("").trim();
  if (!text) throw new AiProviderError("ai.empty");
  return { text, tokensIn: num(json.usage?.input_tokens), tokensOut: num(json.usage?.output_tokens) };
}

export type ProviderConfig = { provider: "gemini" | "anthropic"; model?: string; geminiKey?: string; anthropicKey?: string };
export type AskResult = LlmResult & { model: string; ms: number; attempts: string[] };

/**
 * From the names the Gemini API lists, the models to try in order: the newest stable "flash" (quality), then the newest stable "flash-lite" (speed,
 * the fallback). Previews, experiments and special-purpose models are skipped: their latency and availability change without notice.
 */
export function pickGeminiModels(names: readonly string[]): string[] {
  const rank = (suffix: "flash" | "flash-lite") => names
    .map((n) => n.replace(/^models\//, ""))
    .map((n) => ({ n, m: new RegExp(`^gemini-(\\d+(?:\\.\\d+)?)-${suffix}$`).exec(n) }))
    .filter((x): x is { n: string; m: RegExpExecArray } => x.m !== null)
    .sort((a, b) => Number(b.m[1]) - Number(a.m[1]))[0]?.n;
  return [rank("flash"), rank("flash-lite")].filter((x): x is string => Boolean(x));
}

const FALLBACK_GEMINI = ["gemini-flash-latest", "gemini-flash-lite-latest"];
let modelCache: { at: number; models: string[] } | null = null;

async function geminiChain(apiKey: string, fetchImpl: Fetch): Promise<string[]> {
  if (modelCache && Date.now() - modelCache.at < 10 * 60_000) return modelCache.models;
  let models = FALLBACK_GEMINI;
  try {
    const res = await fetchImpl("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(5_000) });
    if (res.ok) {
      const json = await res.json() as { models?: { name?: unknown; supportedGenerationMethods?: unknown }[] };
      const names = (json.models ?? []).filter((m) => typeof m.name === "string" && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent")).map((m) => m.name as string);
      const picked = pickGeminiModels(names);
      if (picked.length > 0) models = picked;
    }
  } catch { /* the list is a convenience: the aliases below always exist */ }
  modelCache = { at: Date.now(), models };
  return models;
}

/** Worth asking another model: the first one was slow, overloaded, down or answered nothing. (A refused key or request would fail the same way.) */
const RETRIABLE = /^ai\.(timeout|network|empty|http_429|http_5\d\d)$/;

/**
 * Ask the configured provider. Gemini: each model gets 18 s; when one is slow or overloaded the next (a lighter, faster one) is asked, so a slow
 * moment on one model costs seconds, not a failed reply. A missing key is a clear, content-free error (the agent simply does nothing until the key is set).
 */
export async function ask(config: ProviderConfig, request: LlmRequest, fetchImpl: Fetch = fetch): Promise<AskResult> {
  const key = config.provider === "gemini" ? config.geminiKey : config.anthropicKey;
  if (!key) throw new AiProviderError("ai.not_configured");
  const started = Date.now();
  const chain = config.provider === "gemini"
    ? (config.model ? [config.model] : await geminiChain(key, fetchImpl))
    : [config.model ?? DEFAULT_MODELS.anthropic];
  const attempts: string[] = [];
  let last: AiProviderError | null = null;
  for (const model of chain) {
    try {
      const run = config.provider === "gemini" ? askGemini : askAnthropic;
      const r = await run({ apiKey: key, model, request, fetchImpl, timeoutMs: config.provider === "gemini" ? 18_000 : 40_000 });
      attempts.push(`${model}:ok`);
      return { ...r, model, ms: Date.now() - started, attempts };
    } catch (err) {
      const e = err instanceof AiProviderError ? err : new AiProviderError("ai.failed");
      attempts.push(`${model}:${e.code}`);
      last = e;
      if (!RETRIABLE.test(e.code)) break;
    }
  }
  const failure = new AiProviderError(last?.code ?? "ai.failed");
  failure.detail = attempts.join(" > ");
  throw failure;
}
