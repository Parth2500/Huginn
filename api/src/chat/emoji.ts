/** Every emoji Unicode recommends for general use, including skin tones, flags and joined ones. */
const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');

/** Exactly one emoji, nothing else: a reaction can't carry text. */
export function isEmoji(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && EMOJI.test(value);
}
