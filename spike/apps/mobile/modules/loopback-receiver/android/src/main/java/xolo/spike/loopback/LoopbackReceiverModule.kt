package xolo.spike.loopback

import android.content.Context
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.InetAddress
import java.net.ServerSocket
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** One-shot HTTP receiver on 127.0.0.1 for the browser sign-in redirect (spike #22 item 2). */
class LoopbackReceiverModule : Module() {
  @Volatile private var server: ServerSocket? = null
  @Volatile private var page = ByteArray(0)

  override fun definition() = ModuleDefinition {
    Name("LoopbackReceiver")

    AsyncFunction("start") Coroutine { html: String ->
      withContext(Dispatchers.IO) {
        close()
        page = html.toByteArray(Charsets.UTF_8)
        // Loopback only: nothing else on the network can reach the receiver.
        val s = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
        server = s
        holdForeground(true)
        s.localPort
      }
    }

    // Blocks an IO thread in accept(); stop() closes the socket, which ends the wait.
    AsyncFunction("next") Coroutine { timeoutMs: Int ->
      withContext(Dispatchers.IO) {
        val s = server ?: throw IllegalStateException("loopback receiver not started")
        LoopbackHttp.acceptOne(s, timeoutMs, page)
      }
    }

    Function("stop") { close() }

    // Item 6: a WebRTC call plays through the earpiece; the echo test needs the loudspeaker.
    // Returns the output in use afterwards, for the log.
    Function("setSpeakerphone") { on: Boolean ->
      val context = appContext.reactContext ?: return@Function "no context"
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (Build.VERSION.SDK_INT >= 31) {
        if (on) {
          val speaker = audio.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
          if (speaker != null) audio.setCommunicationDevice(speaker)
        } else {
          audio.clearCommunicationDevice()
        }
        "mode ${audio.mode}, device type ${audio.communicationDevice?.type}"
      } else {
        @Suppress("DEPRECATION")
        audio.isSpeakerphoneOn = on
        "mode ${audio.mode}, speakerphone $on"
      }
    }

    OnDestroy { close() }
  }

  private fun close() {
    server?.close()
    server = null
    holdForeground(false)
  }

  private fun holdForeground(on: Boolean) {
    val context = appContext.reactContext ?: return
    val intent = Intent(context, SignInWaitService::class.java)
    if (!on) context.stopService(intent)
    else if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
    else context.startService(intent)
  }
}
