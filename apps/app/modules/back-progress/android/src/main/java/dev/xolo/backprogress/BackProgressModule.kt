package dev.xolo.backprogress

import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Takes the system back gesture while JavaScript has a page to drag, and reports its progress.
 * Needs android:enableOnBackInvokedCallback="true" (Android 13+ sends no progress without it).
 */
class BackProgressModule : Module() {
  private var callback: OnBackPressedCallback? = null

  override fun definition() = ModuleDefinition {
    Name("XoloBackProgress")
    Events("onBack")
    AsyncFunction("setEnabled") { enabled: Boolean ->
      // Added anew each time: the last callback added wins, over React Native's own.
      remove()
      val activity = appContext.currentActivity as? ComponentActivity
      if (enabled && activity != null) {
        val next = object : OnBackPressedCallback(true) {
          override fun handleOnBackStarted(backEvent: BackEventCompat) = send("start", backEvent)
          override fun handleOnBackProgressed(backEvent: BackEventCompat) = send("progress", backEvent)
          override fun handleOnBackCancelled() = sendEvent("onBack", mapOf("phase" to "cancel"))
          override fun handleOnBackPressed() = sendEvent("onBack", mapOf("phase" to "commit"))
        }
        activity.onBackPressedDispatcher.addCallback(next)
        callback = next
      }
    }.runOnQueue(Queues.MAIN)
    OnDestroy { remove() }
  }

  private fun send(phase: String, event: BackEventCompat) {
    val density = appContext.currentActivity?.resources?.displayMetrics?.density ?: return
    sendEvent(
      "onBack",
      mapOf(
        "phase" to phase,
        "x" to (event.touchX / density).toDouble(),
        "edge" to if (event.swipeEdge == BackEventCompat.EDGE_RIGHT) "right" else "left"
      )
    )
  }

  private fun remove() {
    callback?.remove()
    callback = null
  }
}
