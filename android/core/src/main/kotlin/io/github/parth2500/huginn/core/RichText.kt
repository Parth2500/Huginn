package io.github.parth2500.huginn.core

// Mirrors web/src/app/shared/pipes/rich-text.pipe.ts.

enum class TextStyle { BOLD, ITALIC, STRIKE, CODE }

data class TextPart(val text: String, val href: String? = null, val style: TextStyle? = null)

/** http(s) links, without the punctuation or formatting marker that usually follows one. */
private val Url = Regex("""https?://[^\s<>"]+[^\s<>".,:;!?'")\]*~]""")

/** `code`, or *bold*, _italic_ and ~strike~ at word edges, so snake_case and 2*3*4 stay. */
private val Format = Regex("""`([^`\n]+)`|(^|[\s(\[{"'])([*_~])(?!\s)([^\n]*?\S)\3(?=$|[\s)\]}.,!?;:"'])""")

fun richText(text: String): List<TextPart> {
    val parts = mutableListOf<TextPart>()
    var last = 0
    for (match in Url.findAll(text)) {
        parts += formatted(text.substring(last, match.range.first))
        parts += TextPart(match.value, href = match.value)
        last = match.range.last + 1
    }
    parts += formatted(text.substring(last))
    return parts
}

/** Without its formatting markers, for one-line previews. */
fun plainText(text: String): String = richText(text).joinToString("") { it.text }

private fun formatted(text: String): List<TextPart> {
    val parts = mutableListOf<TextPart>()
    var last = 0
    fun plain(to: Int) {
        if (to > last) parts += TextPart(text.substring(last, to))
    }
    for (match in Format.findAll(text)) {
        val code = match.groups[1]?.value
        if (code != null) {
            plain(match.range.first)
            parts += TextPart(code, style = TextStyle.CODE)
        } else {
            plain(match.range.first + match.groupValues[2].length)
            val style = when (match.groupValues[3]) {
                "*" -> TextStyle.BOLD
                "_" -> TextStyle.ITALIC
                else -> TextStyle.STRIKE
            }
            parts += TextPart(match.groupValues[4], style = style)
        }
        last = match.range.last + 1
    }
    plain(text.length)
    return parts
}
