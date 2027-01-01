// Answer-quality ranking for the 'quality' routing strategy: 0-100, higher is
// tried first. It blends general capability with how well the model family
// handles Bangla, because this deployment's users mostly write Bangla (in
// Bangla script or in Latin letters).
//
// Gemini leads: it tops the published Bangla index
// (artificialanalysis.ai/models/multilingual/bengali). No complete public Bangla
// score exists for the other free models, so their places are a judgement from
// general capability and multilingual coverage. Adjust a number here to move a
// family; the first matching rule wins, so specific ids go above general ones.

const NOT_FOR_CHAT = /guard|safeguard|moondream|toolcall|deplot|lyria/;
// Role-play and community fine-tunes of good base models: weaker general answers.
const FINE_TUNE = /animus|artemis|aura|distill|unshackled|gutenberg|isometry|meromero|novelist|pantheon|solar-dawn|sprinkle|styletune|versipellis|equinox|arliai|grug|heimdallr|omnimerge|qwopus|serenity|kiwen|uncensored|stheno|lunaris|mytho|hermes/;

const RULES: Array<[RegExp, number]> = [
  // Google
  [/gemini.*(robotics|tts|live|image)/, 40],
  [/gemini-(flash-lite-latest|3\.\d-flash-lite)/, 87],
  [/gemini-2\.5-flash-lite/, 74],
  [/gemini.*pro/, 99],
  [/gemini-(4|helium|3\.8-flash|flash-latest)/, 98],
  [/gemini-3\.7-flash/, 97],
  [/gemini-3\.6-flash/, 96],
  [/gemini-3\.5-flash/, 95],
  [/gemini-3-flash/, 94],
  [/gemini/, 78],
  [/gemma-?4.*31b/, 82],
  [/gemma-?4/, 77],
  [/gemma-sea-lion|gemma-3-27b/, 66],
  // OpenAI
  [/gpt-(6|5\.6)/, 92],
  [/gpt-5.*nano/, 76],
  [/gpt-5/, 86],
  [/gpt-4\.1-mini|gpt-4o-mini/, 72],
  [/gpt-4/, 80],
  [/gpt-oss.*120b/, 70],
  [/gpt-oss/, 48],
  // Qwen, DeepSeek, GLM, Mistral, MiniMax, MiMo
  [/qwen.*coder/, 50],
  [/qwen-?3[.-]8-flash/, 90],
  [/qwen-?3[.-]8-27b/, 86],
  [/qwen-?3[.-][5-7].*(397b|flash|27b)/, 80],
  [/qwen-?3.*235b/, 76],
  [/qwen-?3.*(35b|80b)/, 68],
  [/deepseek-?v4/, 86],
  [/deepseek-?v3/, 76],
  [/glm-?(5[.-]\d-flash|4\.5-flash|4\.7-flash|4\.6v)/, 71],
  [/glm-?(5|latest)/, 89],
  [/glm-?4/, 74],
  [/mistral-large/, 85],
  [/mistral-medium|magistral-medium/, 82],
  [/minimax-m3/, 83],
  [/minimax/, 74],
  [/mimo.*pro/, 82],
  [/mimo/, 74],
  // Capable in English, noticeably weaker in Bangla
  [/nemotron.*ultra/, 72],
  [/nemotron.*super|nemotron-3-120b/, 62],
  [/command-a/, 62],
  [/llama-?3[-._]?3.*70b|llama-3_3|llama-?4/, 64],
  [/mistral-small|magistral-small/, 60],
  [/nemotron|codestral|devstral|laguna|mistral-code|voxtral/, 40],
];

const TIER_DEFAULT: Record<string, number> = { Frontier: 73, Large: 61, Medium: 45, Small: 25 };

export function modelQuality(modelId: string, sizeLabel: string): number {
  const id = modelId.toLowerCase();
  if (NOT_FOR_CHAT.test(id)) return 0;
  if (FINE_TUNE.test(id)) return 42;
  for (const [re, score] of RULES) if (re.test(id)) return score;
  return TIER_DEFAULT[sizeLabel] ?? 45;
}
