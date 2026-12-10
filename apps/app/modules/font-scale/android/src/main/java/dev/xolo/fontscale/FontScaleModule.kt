package dev.xolo.fontscale

import android.content.ComponentCallbacks
import android.content.Context
import android.content.res.Configuration
import android.util.TypedValue
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.ceil

/** React Native's Android Dimensions module refreshes its font scale on activity resume. */
class FontScaleModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext).applicationContext
  private var observingContext: Context? = null
  private val configurationListener = object : ComponentCallbacks {
    override fun onConfigurationChanged(newConfig: Configuration) {
      sendEvent("fontScaleChanged")
    }

    override fun onLowMemory() = Unit
  }

  override fun definition() = ModuleDefinition {
    Name("XoloFontScale")
    Events("fontScaleChanged")
    Function("getFontScale") { context.resources.configuration.fontScale }
    Function("getScaledLineHeight") { lineHeight: Float ->
      val metrics = context.resources.displayMetrics
      val pixels = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, lineHeight, metrics)
      // React Native rounds its Android line-height spans up to a whole pixel.
      ceil(pixels) / metrics.density
    }
    OnStartObserving("fontScaleChanged") {
      val application = context
      application.registerComponentCallbacks(configurationListener)
      observingContext = application
    }
    OnStopObserving("fontScaleChanged") { stopObserving() }
    OnDestroy { stopObserving() }
  }

  private fun stopObserving() {
    observingContext?.unregisterComponentCallbacks(configurationListener)
    observingContext = null
  }
}
