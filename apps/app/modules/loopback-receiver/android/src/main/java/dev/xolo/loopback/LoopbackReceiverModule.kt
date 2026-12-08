package dev.xolo.loopback

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The `LoopbackReceiver` adapter of design 0001 §3.6 for Android. The contract is in [LoopbackServer]. */
class LoopbackReceiverModule : Module() {
  private val server = LoopbackServer()

  override fun definition() = ModuleDefinition {
    Name("LoopbackReceiver")

    AsyncFunction("start") Coroutine { page: String ->
      withContext(Dispatchers.IO) {
        val context = appContext.reactContext ?: throw CodedException("ERR_LOOPBACK", "no Android context", null)
        val port = guarded { server.start(page) }
        try {
          SignInWaitService.begin(context)
        } catch (error: RuntimeException) {
          server.stop()
          throw CodedException("ERR_LOOPBACK", "could not hold the app in the foreground", error)
        }
        port
      }
    }

    // Blocks an IO thread until a request arrives; stop() ends the wait.
    AsyncFunction("next") Coroutine { timeoutMs: Double ->
      withContext(Dispatchers.IO) { guarded { server.next(timeoutMs.toLong()) } }
    }

    Function("stop") { stop() }

    OnDestroy { stop() }
  }

  private fun stop() {
    server.stop()
    SignInWaitService.end()
  }

  private fun <T> guarded(work: () -> T): T =
    try {
      work()
    } catch (error: Exception) {
      throw CodedException("ERR_LOOPBACK", error.message, error)
    }
}
