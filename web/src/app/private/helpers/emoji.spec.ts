import { EMOJI_GROUPS, emojiName, searchEmoji } from './emoji';

describe('emoji', () => {
  it('are each one emoji the server takes, once, with a name', () => {
    const one = new RegExp('^\\p{RGI_Emoji}$', 'v');
    const all = EMOJI_GROUPS.flatMap((g) => g.emoji);
    expect(all.filter((e) => !one.test(e.char) || !e.name)).toEqual([]);
    expect(new Set(all.map((e) => e.char)).size).toBe(all.length);
  });

  it('are found by any words of their name', () => {
    expect(searchEmoji('Thumbs').map((g) => g.emoji.map((e) => e.char))).toEqual([['👍', '👎']]);
    expect(searchEmoji('laughing floor')[0].emoji).toHaveLength(1);
    expect(searchEmoji('nothing like it')).toEqual([]);
    expect(searchEmoji(' ')).toHaveLength(EMOJI_GROUPS.length);
  });

  it("show themselves when there's no name", () => {
    expect(emojiName('👍')).toBe('thumbs up');
    expect(emojiName('🦖')).toBe('🦖');
  });
});
