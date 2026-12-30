/** The six quick reactions (product-spec.md §10). */
export const QUICK_REACTIONS: Emoji[] = [
  { char: '👍', name: 'thumbs up' },
  { char: '❤️', name: 'red heart' },
  { char: '😂', name: 'tears of joy' },
  { char: '😮', name: 'surprised' },
  { char: '😢', name: 'crying' },
  { char: '🙏', name: 'folded hands' },
];

export interface Emoji {
  char: string;
  /** What it's called: read out by screen readers and matched by the picker's search. */
  name: string;
}

const list = (text: string): Emoji[] =>
  text
    .trim()
    .split('\n')
    .map((line) => {
      const [char, ...name] = line.trim().split(' ');
      return { char, name: name.join(' ') };
    });

/** What the picker offers. Any other emoji someone else used still shows. */
export const EMOJI_GROUPS: { name: string; emoji: Emoji[] }[] = [
  {
    name: 'Smileys',
    emoji: list(`
      😀 grinning
      😄 happy, smiling
      😁 beaming
      😆 laughing
      😅 nervous laugh, sweat
      😂 tears of joy, laughing
      🤣 rolling on the floor laughing
      🙂 slight smile
      🙃 upside down
      😉 winking
      😊 blushing smile
      😇 angel, halo
      🥰 in love, hearts
      😍 heart eyes
      🤩 star struck
      😘 blowing a kiss
      😋 yummy
      😜 winking with tongue
      🤪 zany
      🤗 hugging
      🤭 giggling, hand over mouth
      🤫 shushing, quiet
      🤔 thinking
      🫡 saluting
      🤨 raised eyebrow
      😐 neutral
      😏 smirking
      🙄 rolling eyes
      😬 grimacing
      😌 relieved
      😴 sleeping
      🤒 sick, thermometer
      🤯 mind blown
      🥳 partying
      😎 cool, sunglasses
      🤓 nerd
      😕 confused
      😮 surprised, open mouth
      😳 flushed
      🥺 pleading
      😢 crying
      😭 sobbing
      😱 screaming
      😩 weary
      😤 huffing
      😡 angry
      🤬 swearing
      💀 skull, dead
      🤡 clown
      👻 ghost
      🤖 robot
      💩 poo
      🙈 see no evil, monkey
    `),
  },
  {
    name: 'People',
    emoji: list(`
      👍 thumbs up
      👎 thumbs down
      👌 OK
      ✌️ victory, peace
      🤞 fingers crossed
      🤘 rock on
      🤙 call me
      👋 waving
      👏 clapping
      🙌 raised hands
      🫶 heart hands
      🤝 handshake
      🙏 folded hands, thank you
      💪 strong, muscle
      👀 eyes, looking
      🧠 brain
      🤷 shrugging
      🤦 facepalm
      🙋 raising a hand
      💃 dancing
    `),
  },
  {
    name: 'Hearts and symbols',
    emoji: list(`
      ❤️ red heart
      🧡 orange heart
      💛 yellow heart
      💚 green heart
      💙 blue heart
      💜 purple heart
      🖤 black heart
      🤍 white heart
      💔 broken heart
      💕 two hearts
      💯 hundred
      ✅ done, check
      ❌ no, cross
      ❓ question
      ❗ exclamation
      ➕ plus one
      💤 sleep
      🔥 fire
      ✨ sparkles
      ⭐ star
      ⚡ lightning
      💥 boom
    `),
  },
  {
    name: 'Things',
    emoji: list(`
      🎉 party, celebrate
      🎂 birthday cake
      🎁 gift
      🏆 trophy
      🥇 gold medal
      🚀 rocket
      💡 idea
      📌 pin
      📅 calendar
      ⏰ alarm clock
      💰 money
      🎵 music
      ⚽ football
      🏏 cricket
      🎮 game
      ✈️ plane, travel
      🏠 home
      ☕ coffee
      🍵 tea
      🍕 pizza
      🍔 burger
      🍿 popcorn
      🍺 beer
      🥂 cheers
      🌹 rose
      🌈 rainbow
      ☀️ sun
      🌧️ rain
      🐶 dog
      🐱 cat
    `),
  },
];

const names = new Map([...EMOJI_GROUPS.flatMap((g) => g.emoji), ...QUICK_REACTIONS].map((e) => [e.char, e.name]));

/** An emoji's name, or the emoji itself when the picker doesn't have it. */
export const emojiName = (char: string): string => names.get(char) ?? char;

/** The groups with only what matches the words, without empty ones. */
export function searchEmoji(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return EMOJI_GROUPS.map((group) => ({
    ...group,
    emoji: group.emoji.filter((e) => words.every((word) => e.name.toLowerCase().includes(word))),
  })).filter((group) => group.emoji.length > 0);
}
