const ENGLISH_IMAGE_REQUEST =
  /\b(?:generate|create|draw|make|render|design|paint)\s+(?:me\s+)?(?:an?\s+|the\s+)?(?:image|picture|photo|illustration|artwork|poster|logo|wallpaper)\b|\b(?:image|picture|photo|illustration|artwork|poster|logo|wallpaper)\s+of\b/i

const BENGALI_IMAGE_NOUN = /(?:ছবি|চিত্র|ইমেজ|পোস্টার|লোগো)/
const BENGALI_IMAGE_ACTION = /(?:তৈরি|বানাও|বানিয়ে|আঁক|এঁকে|জেনারেট|দাও)/

/**
 * Deliberately conservative: only routes clear commands to image generation.
 * Questions discussing images ("how does image generation work?") remain chat.
 */
export function isImageGenerationIntent(text: string): boolean {
  const normalized = text.trim()
  if (!normalized) return false
  return ENGLISH_IMAGE_REQUEST.test(normalized)
    || (BENGALI_IMAGE_NOUN.test(normalized) && BENGALI_IMAGE_ACTION.test(normalized))
}
