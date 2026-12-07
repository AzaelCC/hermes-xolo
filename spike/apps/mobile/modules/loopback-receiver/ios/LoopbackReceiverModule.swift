import AVFoundation
import ExpoModulesCore

/// One-shot HTTP receiver on 127.0.0.1 for the browser sign-in redirect (spike #22 item 2).
public final class LoopbackReceiverModule: Module {
  private let server = LoopbackServer()

  public func definition() -> ModuleDefinition {
    Name("LoopbackReceiver")

    AsyncFunction("start") { (page: String, promise: Promise) in
      self.server.start(page: page) { result in
        switch result {
        case .success(let port): promise.resolve(Int(port))
        case .failure(let error): promise.reject("ERR_LOOPBACK_START", error.localizedDescription)
        }
      }
    }

    AsyncFunction("next") { (timeoutMs: Int, promise: Promise) in
      self.server.next(timeoutMs: timeoutMs) { result in
        switch result {
        case .success(let target): promise.resolve(target)
        case .failure(let error): promise.reject("ERR_LOOPBACK_NEXT", error.localizedDescription)
        }
      }
    }

    Function("stop") { self.server.stop() }
    // Item 6: an iPad has no earpiece, so nothing to switch; report the route for the log.
    Function("setSpeakerphone") { (_: Bool) -> String in
      let session = AVAudioSession.sharedInstance()
      let outputs = session.currentRoute.outputs.map { $0.portType.rawValue }.joined(separator: ",")
      return "category \(session.category.rawValue), mode \(session.mode.rawValue), outputs \(outputs)"
    }

    OnDestroy { self.server.stop() }
  }
}
