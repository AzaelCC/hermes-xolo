package dev.xolo.voiceroute

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Spike #1 prototype: a WebRTC call starts on the earpiece; the echo test needs the loudspeaker.
// Returns the route in use afterwards, for the call log. After spike #22's module.
class VoiceRouteModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("XoloVoiceRoute")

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
  }
}
