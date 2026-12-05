import { contentToString } from './content.js';

// Prompt-size estimate used for ROUTING (skip models whose TPM/context budget
// is too small). It must not undershoot: an underestimate sends a 13k-token
// agent request to an 8k-TPM model, which answers 413/429 and costs a
// fallback hop. The old estimate counted only message text at 4 chars/token,
// ignoring tool definitions and prior tool calls — for agent clients those are
// most of the prompt.

const CHARS_PER_TOKEN = 3.5;      // conservative across tokenizers / non-English text
const PER_MESSAGE_OVERHEAD = 4;    // role + separators
const SAFETY = 1.1;

export function estimatePromptTokens(messages: any[], tools?: unknown[] | null): number {
  let chars = 0;
  let overhead = 0;
  for (const m of messages ?? []) {
    chars += contentToString(m?.content).length;
    if (Array.isArray(m?.tool_calls) && m.tool_calls.length) chars += JSON.stringify(m.tool_calls).length;
    if (typeof m?.name === 'string') chars += m.name.length;
    overhead += PER_MESSAGE_OVERHEAD;
  }
  if (Array.isArray(tools) && tools.length) chars += JSON.stringify(tools).length;
  return Math.ceil((chars / CHARS_PER_TOKEN + overhead) * SAFETY);
}
