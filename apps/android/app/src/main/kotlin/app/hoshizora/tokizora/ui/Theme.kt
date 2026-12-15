package app.hoshizora.tokizora.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.sp
import app.hoshizora.tokizora.R
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.TimeMode
import app.hoshizora.tokizora.core.TimedItem

/** Hoshizora colours. Names and values match apps/web/src/theme/tokens.ts and docs/BRAND.md. */
@Immutable
data class Theme(
    val isDark: Boolean,
    val sky: Color, val surface: Color, val elevated: Color, val border: Color, val gridLine: Color,
    val textPrimary: Color, val textSecondary: Color, val textTertiary: Color,
    val gold: Color, val goldText: Color,
    val blue: Color, val blueText: Color,
    val teal: Color, val tealText: Color,
    val rose: Color,
    val coral: Color, val coralText: Color,
    /** Colours of the calendars that have one, by calendar id. */
    val layerColors: Map<String, String> = emptyMap(),
) {
    /** How much of its colour a card is washed with, over the theme's surface. */
    val cardWash get() = if (isDark) 0.20f else 0.14f

    /** Text and icons on a gold button. */
    val onGold get() = if (isDark) sky else Color.White

    /** Stored colours are the night accents; daylight needs their darker partners. */
    fun accent(hex: String): Color = when (hex.uppercase()) {
        "#E8C87A" -> gold
        "#7C9EF8" -> blue
        "#64D2C5" -> teal
        "#E684A7" -> rose
        "#F07178" -> coral
        else -> hex.drop(1).toLongOrNull(16)?.let { Color(0xFF000000 or it) } ?: blue
    }

    /** Same order as resolveCardAccent in apps/web/src/utils/layerStyle.ts. */
    fun accent(timed: TimedItem): Color = when {
        timed.busyOnly -> textTertiary
        timed.isFloating -> teal
        timed.layerColor != null -> accent(timed.layerColor)
        else -> accent(timed.item)
    }

    fun accent(item: CalendarItem): Color = when {
        item.timeMode is TimeMode.FloatingLocal -> teal
        item.calendarId in layerColors -> accent(layerColors.getValue(item.calendarId))
        item.colorHex != null -> accent(item.colorHex)
        item.kind == ItemKind.Event -> blue
        else -> gold
    }

    /** The wash behind a busy day: gold at three quiet strengths, kept thin enough for 4.5:1 text on top. */
    fun busyShade(level: Int): Color =
        if (level < 1) Color.Transparent else gold.copy(alpha = (if (isDark) DARK_SHADES else LIGHT_SHADES)[level.coerceAtMost(3) - 1])

    companion object {
        private val DARK_SHADES = listOf(0.04f, 0.07f, 0.11f)
        private val LIGHT_SHADES = listOf(0.05f, 0.09f, 0.12f)

        /** How a screen reader hears how full a day is; nothing for the first level, which is a light day. */
        fun busyWord(level: Int): String? = when {
            level >= 3 -> "very busy"
            level == 2 -> "busy"
            else -> null
        }

        val Yozora = Theme(
            isDark = true,
            sky = Color(0xFF0B0C1A), surface = Color(0xFF101224), elevated = Color(0xFF171A33),
            border = Color.White.copy(alpha = 0.08f), gridLine = Color.White.copy(alpha = 0.06f),
            textPrimary = Color(0xFFF3F4FA), textSecondary = Color(0xFF9CA3C4), textTertiary = Color(0xFF8189B0),
            gold = Color(0xFFE8C87A), goldText = Color(0xFFE8C87A),
            blue = Color(0xFF7C9EF8), blueText = Color(0xFF7C9EF8),
            teal = Color(0xFF64D2C5), tealText = Color(0xFF64D2C5),
            rose = Color(0xFFE684A7),
            coral = Color(0xFFF07178), coralText = Color(0xFFF07178),
        )
        val Asazora = Theme(
            isDark = false,
            sky = Color(0xFFF6F5F0), surface = Color(0xFFEFEDE6), elevated = Color.White,
            border = Color(0xFF14162B).copy(alpha = 0.10f), gridLine = Color(0xFF14162B).copy(alpha = 0.08f),
            textPrimary = Color(0xFF14162B), textSecondary = Color(0xFF525874), textTertiary = Color(0xFF5F6684),
            gold = Color(0xFFB58B2E), goldText = Color(0xFF7A5A10),
            blue = Color(0xFF4A6FE0), blueText = Color(0xFF2F52C4),
            teal = Color(0xFF1E8F85), tealText = Color(0xFF116A64),
            rose = Color(0xFFC7537F),
            coral = Color(0xFFD94B54), coralText = Color(0xFFAE2F38),
        )
    }
}

val LocalTheme = staticCompositionLocalOf { Theme.Yozora }

@OptIn(ExperimentalTextApi::class)
private fun variable(file: Int, vararg weights: Int) = FontFamily(
    weights.map { Font(file, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it))) },
)

/** Interface text. */
val Outfit = variable(R.font.outfit, 400, 500, 600, 700)

/** Month and screen titles and empty states only. */
val Cormorant = variable(R.font.cormorant_garamond, 600)

/** Outfit; digits always share one width so times line up. */
fun ui(size: Int, weight: Int = 400, color: Color = Color.Unspecified) =
    TextStyle(fontFamily = Outfit, fontWeight = FontWeight(weight), fontSize = size.sp, color = color, fontFeatureSettings = "tnum")

fun editorial(size: Int, color: Color) =
    TextStyle(fontFamily = Cormorant, fontWeight = FontWeight.SemiBold, fontSize = size.sp, color = color)

@Composable
fun TokizoraTheme(theme: Theme, content: @Composable () -> Unit) {
    val base = if (theme.isDark) darkColorScheme() else lightColorScheme()
    val colors = base.copy(
        primary = theme.goldText, onPrimary = if (theme.isDark) theme.sky else Color.White,
        primaryContainer = theme.gold, onPrimaryContainer = theme.onGold,
        secondary = theme.goldText, onSecondary = theme.onGold,
        secondaryContainer = theme.gold.copy(alpha = 0.18f), onSecondaryContainer = theme.goldText,
        tertiary = theme.tealText, tertiaryContainer = theme.gold.copy(alpha = 0.18f), onTertiaryContainer = theme.goldText,
        background = theme.sky, onBackground = theme.textPrimary,
        surface = theme.sky, onSurface = theme.textPrimary, onSurfaceVariant = theme.textSecondary,
        surfaceVariant = theme.elevated, surfaceTint = Color.Transparent,
        surfaceContainerLowest = theme.sky, surfaceContainerLow = theme.surface, surfaceContainer = theme.surface,
        surfaceContainerHigh = theme.elevated, surfaceContainerHighest = theme.elevated,
        outline = theme.textTertiary, outlineVariant = theme.border,
        error = theme.coralText, onError = theme.sky,
    )
    val type = Typography().run {
        fun TextStyle.outfit() = copy(fontFamily = Outfit, fontFeatureSettings = "tnum")
        copy(
            displayLarge.outfit(), displayMedium.outfit(), displaySmall.outfit(),
            headlineLarge.outfit(), headlineMedium.outfit(), headlineSmall.outfit(),
            titleLarge.outfit(), titleMedium.outfit(), titleSmall.outfit(),
            bodyLarge.outfit(), bodyMedium.outfit(), bodySmall.outfit(),
            labelLarge.outfit(), labelMedium.outfit(), labelSmall.outfit(),
        )
    }
    MaterialTheme(colorScheme = colors, typography = type) {
        CompositionLocalProvider(LocalTheme provides theme, content = content)
    }
}

/** Text in fixed spaces (hour grid, week cells) grows with the phone's setting only this far. */
@Composable
fun CappedText(max: Float, content: @Composable () -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, minOf(density.fontScale, max)), content = content)
}
