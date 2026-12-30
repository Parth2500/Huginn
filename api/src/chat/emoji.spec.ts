import { isEmoji } from './emoji';

describe('isEmoji', () => {
  it.each(['👍', '❤️', '👍🏽', '🇮🇳', '👩🏻‍❤️‍💋‍👩🏻', '🏴󠁧󠁢󠁥󠁮󠁧󠁿'])('takes %s', (emoji) => {
    expect(isEmoji(emoji)).toBe(true);
  });

  it.each(['', 'a', '1', '👍👍', '👍 ', 'ok 👍', '<b>', null, 5, {}])(
    'refuses %s',
    (value) => {
      expect(isEmoji(value)).toBe(false);
    },
  );
});
