package io.github.parth2500.huginn.ui

import android.app.Activity
import android.content.Context
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Density
import androidx.core.view.WindowCompat
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import io.github.parth2500.huginn.R
import io.github.parth2500.huginn.core.Privacy

// The tokens of web/src/styles.scss.
private val Accent = Color(0xFF4F46E5)

/** Filled indigo in both themes, as the mockups' buttons and badges. */
val IndigoBadge = Accent

private val Light = lightColorScheme(
    primary = Accent, onPrimary = Color.White,
    primaryContainer = Color(0xFFEEF2FF), onPrimaryContainer = Color(0xFF3730A3),
    secondaryContainer = Color(0xFFEEF2FF), onSecondaryContainer = Color(0xFF3730A3),
    background = Color(0xFFEEF1F6), onBackground = Color(0xFF0F172A),
    surface = Color.White, onSurface = Color(0xFF0F172A),
    surfaceVariant = Color(0xFFF6F7FB), onSurfaceVariant = Color(0xFF475569),
    surfaceContainer = Color.White, surfaceContainerLow = Color.White, surfaceContainerHigh = Color(0xFFF6F7FB),
    surfaceContainerHighest = Color(0xFFE2E8F0),
    outline = Color(0xFFCBD5E1), outlineVariant = Color(0xFFE2E8F0),
    error = Color(0xFFB91C1C), errorContainer = Color(0xFFFEF2F2),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFA5B4FC), onPrimary = Color(0xFF1F1D4D),
    primaryContainer = Color(0xFF1F1D4D), onPrimaryContainer = Color(0xFFC7D2FE),
    secondaryContainer = Color(0xFF1F1D4D), onSecondaryContainer = Color(0xFFC7D2FE),
    background = Color(0xFF0B1220), onBackground = Color(0xFFE8ECF3),
    surface = Color(0xFF121B2D), onSurface = Color(0xFFE8ECF3),
    surfaceVariant = Color(0xFF18233A), onSurfaceVariant = Color(0xFFA3AFC2),
    surfaceContainer = Color(0xFF121B2D), surfaceContainerLow = Color(0xFF121B2D), surfaceContainerHigh = Color(0xFF18233A),
    surfaceContainerHighest = Color(0xFF243049), surfaceContainerLowest = Color(0xFF0B1220),
    outline = Color(0xFF36445F), outlineVariant = Color(0xFF243049),
)

/** The read tick on the page: cyan, so it stands apart from the grey of "delivered". */
@Composable
fun readTick() = if (LocalDark.current) Color(0xFF22D3EE) else Color(0xFF0284C7)

/** Whether the colours on screen are the dark ones: the phone's setting, unless overridden. */
val LocalDark = staticCompositionLocalOf { true }

enum class ThemeChoice { SYSTEM, LIGHT, DARK }

enum class TextSize(val scale: Float) { SMALL(0.9f), DEFAULT(1f), LARGE(1.15f) }

/** How Huginn looks. Kept on the phone so it opens right away; theme and text size follow the account. */
object Look {
    var theme by mutableStateOf(ThemeChoice.SYSTEM)
        private set
    var text by mutableStateOf(TextSize.DEFAULT)
        private set
    /** Developer switch: search as an icon in the title bar instead of the pill under it. */
    var searchIcon by mutableStateOf(false)
        private set
    /** Developer switch: Requests and Archived as tabs under the filters instead of in the ⋮ menu. */
    var folderTabs by mutableStateOf(false)
        private set

    fun load(context: Context) {
        val saved = prefs(context)
        theme = ThemeChoice.entries.find { it.name == saved.getString("theme", null) } ?: ThemeChoice.SYSTEM
        text = TextSize.entries.find { it.name == saved.getString("text", null) } ?: TextSize.DEFAULT
        searchIcon = saved.getBoolean("searchIcon", false)
        folderTabs = saved.getBoolean("folderTabs", false)
    }

    fun setSearchIcon(context: Context, on: Boolean) {
        searchIcon = on
        prefs(context).edit().putBoolean("searchIcon", on).apply()
    }

    fun set(context: Context, theme: ThemeChoice = this.theme, text: TextSize = this.text) {
        this.theme = theme
        this.text = text
        prefs(context).edit().putString("theme", theme.name).putString("text", text.name).apply()
    }

    /** Takes over what the account says; anything the server doesn't know stays as it is here. */
    fun follow(context: Context, settings: Privacy) = set(
        context,
        ThemeChoice.entries.find { it.name.equals(settings.theme, ignoreCase = true) } ?: theme,
        TextSize.entries.find { it.name.equals(settings.textSize, ignoreCase = true) } ?: text,
    )

    fun setFolderTabs(context: Context, on: Boolean) {
        folderTabs = on
        prefs(context).edit().putBoolean("folderTabs", on).apply()
    }

    private fun prefs(context: Context) = context.getSharedPreferences("appearance", Context.MODE_PRIVATE)
}

@OptIn(ExperimentalTextApi::class)
private val Figtree = FontFamily(
    listOf(400, 500, 600, 700).map { weight ->
        Font(R.font.figtree, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight)))
    },
)

private val Type = Typography().run {
    fun TextStyle.own() = copy(fontFamily = Figtree)
    Typography(
        displayLarge.own(), displayMedium.own(), displaySmall.own(),
        headlineLarge.own(), headlineMedium.own(), headlineSmall.own(),
        titleLarge.own(), titleMedium.own(), titleSmall.own(),
        bodyLarge.own(), bodyMedium.own(), bodySmall.own(),
        labelLarge.own(), labelMedium.own(), labelSmall.own(),
    )
}

@Composable
fun HuginnTheme(content: @Composable () -> Unit) {
    val dark = when (Look.theme) {
        ThemeChoice.SYSTEM -> isSystemInDarkTheme()
        ThemeChoice.LIGHT -> false
        ThemeChoice.DARK -> true
    }
    // The status and navigation bar icons follow the colours under them.
    val view = LocalView.current
    SideEffect {
        (view.context as? Activity)?.window?.let {
            val bars = WindowCompat.getInsetsController(it, view)
            bars.isAppearanceLightStatusBars = !dark
            bars.isAppearanceLightNavigationBars = !dark
        }
    }
    // On top of the phone's own font size, not instead of it.
    val density = LocalDensity.current
    CompositionLocalProvider(
        LocalDark provides dark,
        LocalDensity provides Density(density.density, density.fontScale * Look.text.scale),
    ) {
        MaterialTheme(colorScheme = if (dark) Dark else Light, typography = Type, content = content)
    }
}
