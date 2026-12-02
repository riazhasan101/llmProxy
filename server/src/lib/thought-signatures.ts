// Gemini "thought signature" bookkeeping.
//
// Gemini 2.5 / 3.x thinking models attach an opaque `thoughtSignature` to every
// functionCall part they emit, and REJECT the next request (HTTP 400,
// "Function call is missing a thought_signature in functionCall parts") when
// that signature is not replayed with the call in the conversation history.
//
// Almost no OpenAI-compatible client (Cursor, Cline, Continue, Codex CLI,
// LangChain, n8n, the OpenAI SDKs…) round-trips an unknown `thought_signature`
// field on tool_calls, so without help every multi-step tool conversation that
// lands on Gemini breaks. We therefore:
//   1. remember each signature server-side, keyed by the tool-call id we hand
//      to the client (ids ARE round-tripped by every client), and
//   2. when a signature is still unknown (server restart, or the tool call was
//      produced by a different provider before failover), fall back to the
//      validator-skip sentinel Google documents for exactly this situation.

const MAX_ENTRIES = 20_000;
const TTL_MS = 12 * 60 * 60 * 1000; // 12h — far longer than any agent session

/** Google-documented sentinel that tells Gemini to skip signature validation. */
export const SKIP_THOUGHT_SIGNATURE = 'skip_thought_signature_validator';

const cache = new Map<string, { sig: string; at: number }>();

export function rememberThoughtSignature(toolCallId: string | undefined, signature: string | undefined): void {
  if (!toolCallId || !signature) return;
  // Delete-then-set keeps Map insertion order == recency for cheap LRU eviction.
  cache.delete(toolCallId);
  cache.set(toolCallId, { sig: signature, at: Date.now() });
  if (cache.size > MAX_ENTRIES) {
    const overflow = cache.size - MAX_ENTRIES;
    let i = 0;
    for (const key of cache.keys()) {
      if (i++ >= overflow) break;
      cache.delete(key);
    }
  }
}

export function recallThoughtSignature(toolCallId: string | undefined): string | undefined {
  if (!toolCallId) return undefined;
  const hit = cache.get(toolCallId);
  if (!hit) return undefined;
  if (Date.now() - hit.at > TTL_MS) {
    cache.delete(toolCallId);
    return undefined;
  }
  return hit.sig;
}

/**
 * Models that enforce thought signatures on replayed function calls.
 * Older/non-thinking models (gemini-2.0-*, gemma-*) never emit or require them,
 * so we leave their requests untouched.
 */
export function modelRequiresThoughtSignatures(modelId: string): boolean {
  const id = modelId.toLowerCase().replace(/^models\//, '');
  if (id.startsWith('gemma')) return false;
  if (/gemini-(1\.|2\.0)/.test(id)) return false;
  return id.includes('gemini');
}

/** Test helper. */
export function _clearThoughtSignatureCache(): void {
  cache.clear();
}
