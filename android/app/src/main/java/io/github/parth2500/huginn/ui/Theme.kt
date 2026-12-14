package io.github.parth2500.huginn.ui

import androidx.compose.foundation.isSystemInDarkTheme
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
    outline = Color(0xFF36445F), outlineVariant = Color(0xFF243049),
)

/** The read tick on the page: cyan, so it stands apart from the grey of "delivered". */
@Composable
fun readTick() = if (isSystemInDarkTheme()) Color(0xFF22D3EE) else Color(0xFF0284C7)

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
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, typography = Type, content = content)
}
