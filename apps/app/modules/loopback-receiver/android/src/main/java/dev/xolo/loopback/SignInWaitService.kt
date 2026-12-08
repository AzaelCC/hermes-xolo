package dev.xolo.loopback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.annotation.RequiresApi

/**
 * A foreground service held only while sign-in waits for the browser's redirect (design 0001 §3.6).
 * With the Custom Tab in front the app is a cached process, and Android's freezer suspends it
 * within seconds, so the receiver could not answer. A foreground service keeps the process out of
 * the cached state. Type shortService (Android 14+) needs no extra permission and is capped at
 * about three minutes.
 */
class SignInWaitService : Service() {
  private var lastStartId = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    running = this
  }

  override fun onDestroy() {
    if (running === this) running = null
    super.onDestroy()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    lastStartId = startId
    if (Build.VERSION.SDK_INT < 26) { // begin() does not start it there.
      stopSelf(startId)
      return START_NOT_STICKY
    }
    // Always enter the foreground first: a service started with startForegroundService that stops
    // before calling startForeground crashes the app.
    if (Build.VERSION.SDK_INT >= 34) startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
    else startForeground(ID, notification())
    if (!wanted) finish()
    return START_NOT_STICKY
  }

  // Android calls this when the shortService time limit is reached, and the service must stop
  // within seconds or the app gets an ANR. Android 14 calls the one-argument form; Android 15 and
  // later call the typed one. The receiver keeps running, but the app may be frozen again until
  // the user returns to it.
  @Deprecated("Android 14's form; Android 15 and later call onTimeout(Int, Int).")
  override fun onTimeout(startId: Int) = timedOut()

  override fun onTimeout(startId: Int, fgsType: Int) = timedOut()

  private fun timedOut() {
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun finish() {
    stopForeground(STOP_FOREGROUND_REMOVE)
    // Only if no newer start is pending: a sign-in that began meanwhile keeps the service.
    stopSelf(lastStartId)
  }

  @RequiresApi(26)
  private fun notification(): Notification {
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Sign-in", NotificationManager.IMPORTANCE_LOW))
    return Notification.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.xolo_sign_in_wait)
      .setContentTitle("Waiting for sign-in")
      .setContentText("Finish signing in in the browser.")
      .setOngoing(true)
      .build()
  }

  companion object {
    private const val CHANNEL = "sign-in"
    private const val ID = 4201
    private val main = Handler(Looper.getMainLooper())

    // Read and written on the main thread only, like the service's own callbacks.
    private var wanted = false
    private var running: SignInWaitService? = null

    /**
     * Holds the service from now until [end]. May throw if the app is not in the foreground.
     * Before Android 8 there are no background limits to guard against, and no service is needed.
     */
    fun begin(context: Context) {
      if (Build.VERSION.SDK_INT < 26) return
      // Set before starting: the service's onStartCommand comes later on the main thread.
      onMain { wanted = true }
      try {
        context.startForegroundService(Intent(context, SignInWaitService::class.java))
      } catch (error: RuntimeException) {
        onMain { wanted = false }
        throw error
      }
    }

    fun end() {
      onMain {
        wanted = false
        running?.finish()
      }
    }

    private fun onMain(work: () -> Unit) {
      if (Looper.myLooper() == Looper.getMainLooper()) work() else main.post(work)
    }
  }
}
