package app.hoshizora.tokizora

import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick

/** The bar's Calendar, then one of its views (Day, Week, Month or Agenda). The one place that knows how to get there. */
fun ComposeTestRule.openView(name: String) {
    onNodeWithTag("tab-calendar").performClick()
    onNodeWithTag("view-${name.lowercase()}").performClick()
}
