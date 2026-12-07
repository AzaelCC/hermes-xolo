package xolo.spike.loopback

import android.content.Intent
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
