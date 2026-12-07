package xolo.spike.loopback

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Foreground service held only while sign-in waits for the browser redirect. With the Custom Tab
 * in front the app is a cached process, and Android's freezer suspends it within seconds, so the
 * loopback receiver cannot answer. A foreground service keeps the process out of the cached
 * state. Type shortService (Android 14+) needs no extra permission and is capped at about 3 min.
 */
class SignInWaitService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val nm = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26)
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Sign-in", NotificationManager.IMPORTANCE_LOW))
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    val notification = builder
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("Waiting for sign-in")
      .setContentText("Finish signing in in the browser.")
      .build()
    if (Build.VERSION.SDK_INT >= 34)
      startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
    else
      startForeground(ID, notification)
    return START_NOT_STICKY
  }

  // Android calls this when the shortService time limit is reached; the sign-in has timed out.
  override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()

  private companion object {
    const val CHANNEL = "sign-in"
    const val ID = 4201
  }
}
