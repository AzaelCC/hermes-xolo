package dev.xolo.backgesture

import android.content.Context
import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class BackEvent(
  @Field val phase: String,
  /** Where the finger is across the window, in dp. */
  @Field val x: Float = 0f,
  /** The edge the gesture started from: "left" or "right". */
  @Field val edge: String = "left"
) : Record

/**
 * A view with no size that takes the system's back for as long as it is enabled and in a window, and
 * reports it. It is a view, not a module event, so that the events reach Reanimated on the UI thread
 * without crossing the JavaScript thread.
 */
class BackGestureView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onBack by EventDispatcher<BackEvent>()
  private var wanted = false
  private var registered = false

  private val callback = object : OnBackPressedCallback(true) {
    override fun handleOnBackStarted(backEvent: BackEventCompat) = send("start", backEvent)
    override fun handleOnBackProgressed(backEvent: BackEventCompat) = send("progress", backEvent)
    override fun handleOnBackCancelled() = onBack(BackEvent("cancel"))
    override fun handleOnBackPressed() = onBack(BackEvent("commit"))
  }

  private fun send(phase: String, event: BackEventCompat) {
    val edge = if (event.swipeEdge == BackEventCompat.EDGE_RIGHT) "right" else "left"
    onBack(BackEvent(phase, event.touchX / resources.displayMetrics.density, edge))
  }

  fun setTaking(taking: Boolean) {
    wanted = taking
    update(isAttachedToWindow)
  }

  // Added when it starts to be wanted, so that it stands above the callbacks already there: React
  // Native's own, which would otherwise hand back to JavaScript.
  private fun update(attached: Boolean) {
    val take = wanted && attached
    if (take == registered) return
    if (take) {
      val activity = appContext.currentActivity as? ComponentActivity ?: return
      activity.onBackPressedDispatcher.addCallback(callback)
    } else {
      callback.remove()
    }
    registered = take
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    update(true)
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    update(false)
  }
}

class BackGestureModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("XoloBackGesture")
    View(BackGestureView::class) {
      Events("onBack")
      Prop("enabled") { view: BackGestureView, enabled: Boolean -> view.setTaking(enabled) }
    }
  }
}
