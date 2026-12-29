package io.github.parth2500.huginn.core

/** [name] is what it's called: read out by TalkBack and matched by the picker's search. */
data class Emoji(val char: String, val name: String)

private fun list(text: String) = text.trimIndent().lines().map { line -> Emoji(line.substringBefore(' '), line.substringAfter(' ')) }

/** The six quick reactions. Like the groups, the same as the web's emoji.ts, so equal ones share a count. */
val QuickReactions = list(
    """
    👍 thumbs up
    ❤️ red heart
    😂 tears of joy
    😮 surprised
    😢 crying
    🙏 folded hands
    """,
)

/** What the picker offers. Any other emoji someone else used still shows. */
val EmojiGroups: List<Pair<String, List<Emoji>>> = listOf(
    "Smileys" to list(
        """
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
        """,
    ),
    "People" to list(
        """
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
        """,
    ),
    "Hearts and symbols" to list(
        """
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
        """,
    ),
    "Things" to list(
        """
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
        """,
    ),
)

private val names = (EmojiGroups.flatMap { it.second } + QuickReactions).associate { it.char to it.name }

/** An emoji's name, or the emoji itself when the picker doesn't have it. */
fun emojiName(char: String) = names[char] ?: char

/** The groups with only what matches every word, without empty ones. */
fun searchEmoji(query: String, groups: List<Pair<String, List<Emoji>>> = EmojiGroups): List<Pair<String, List<Emoji>>> {
    val words = query.lowercase().split(' ').filter { it.isNotBlank() }
    return groups.map { (name, all) -> name to all.filter { emoji -> words.all { it in emoji.name.lowercase() } } }.filter { it.second.isNotEmpty() }
}

/** One person's reaction, for the list of who reacted. [name] is null for someone no longer in the chat. */
data class Reacted(val userId: Long, val name: String?, val emoji: String)

/** Who reacted, you first. */
fun whoReacted(message: Message, members: List<User>, meId: Long): List<Reacted> =
    message.reactions.flatMap { reaction ->
        reaction.userIds.map { id -> Reacted(id, if (id == meId) "You" else members.find { it.id == id }?.let(::personName), reaction.emoji) }
    }.sortedByDescending { it.userId == meId }

fun myReaction(message: Message, meId: Long) = message.reactions.find { meId in it.userIds }?.emoji

/** The server's rules (product-spec.md §10): any member, but not in a request, to a system line, or in an encrypted chat yet. */
fun canReact(chat: Chat, message: Message) =
    chat.me.status == "active" && !chat.me.blocked && chat.mls == null && message.kind == "text" && !message.deleted
