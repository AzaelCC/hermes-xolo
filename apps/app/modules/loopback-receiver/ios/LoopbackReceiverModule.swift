import ExpoModulesCore

/// The `LoopbackReceiver` adapter of design 0001 §3.6 for iOS. The contract is in `LoopbackServer`.
public final class LoopbackReceiverModule: Module {
  private let server = LoopbackServer()

  public func definition() -> ModuleDefinition {
    Name("LoopbackReceiver")

    AsyncFunction("start") { (page: String, promise: Promise) in
      self.server.start(page: page) { result in
        switch result {
        case .success(let port): promise.resolve(Int(port))
        case .failure(let error): promise.reject("ERR_LOOPBACK", error.localizedDescription)
        }
      }
    }

    AsyncFunction("next") { (timeoutMs: Double, promise: Promise) in
      self.server.next(timeoutMs: timeoutMs) { result in
        switch result {
        case .success(let target): promise.resolve(target)
        case .failure(let error): promise.reject("ERR_LOOPBACK", error.localizedDescription)
        }
      }
    }

    Function("stop") { self.server.stop() }

    OnDestroy { self.server.stop() }
  }
}
