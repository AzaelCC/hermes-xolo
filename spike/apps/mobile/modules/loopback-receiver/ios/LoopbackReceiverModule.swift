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

    OnDestroy { self.server.stop() }
  }
}
