package io.github.parth2500.huginn

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.mutableStateMapOf
import androidx.core.content.edit

/**
 * Unsent text per conversation, on this phone only (product-spec.md §3.8). Keyed `c<chatId>`, or `u<userId>` for
 * someone you haven't written to yet, as on the web.
 */
object Drafts {
    private val drafts = mutableStateMapOf<String, String>()
    private lateinit var saved: SharedPreferences

    fun load(context: Context) {
        saved = context.getSharedPreferences("drafts", Context.MODE_PRIVATE)
        saved.all.forEach { (key, text) -> drafts[key] = text as String }
    }

    operator fun get(key: String): String = drafts[key].orEmpty()

    /** Empty (or only spaces) is kept while typing, but not saved. */
    operator fun set(key: String, text: String) {
        if (text.isEmpty()) drafts.remove(key) else drafts[key] = text
        saved.edit { if (text.isBlank()) remove(key) else putString(key, text) }
    }

    fun clear() {
        drafts.clear()
        saved.edit { clear() }
    }
}
