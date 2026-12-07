import Foundation
import Network

/// Expo-free part of the receiver: an HTTP listener on 127.0.0.1 that answers every request with
/// `page` and queues each request target for `next`. All state lives on `queue`.
final class LoopbackServer {
  struct Failure: LocalizedError {
    let errorDescription: String?
  }

  private let queue = DispatchQueue(label: "xolo.loopback-receiver")
  private var listener: NWListener?
  private var page = Data()
  private var targets: [String] = []
  private var waiter: ((Result<String, Error>) -> Void)?
  private var waiterTimer: DispatchWorkItem?
  private static let maxHead = 16 * 1024

  func start(page html: String, done: @escaping (Result<UInt16, Error>) -> Void) {
    queue.async {
      self.stopLocked()
      self.page = Data(html.utf8)
      let params = NWParameters.tcp
      // Loopback only: nothing else on the network can reach the receiver.
      params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
      let listener: NWListener
      do {
        listener = try NWListener(using: params)
      } catch {
        done(.failure(error))
        return
      }
      var reported = false
      listener.stateUpdateHandler = { state in
        guard !reported else { return }
        switch state {
        case .ready:
          reported = true
          done(.success(listener.port?.rawValue ?? 0))
        case .failed(let error):
          reported = true
          done(.failure(error))
        default:
          break
        }
      }
      listener.newConnectionHandler = { [weak self] connection in self?.handle(connection) }
      self.listener = listener
      listener.start(queue: self.queue)
    }
  }

  func next(timeoutMs: Int, done: @escaping (Result<String, Error>) -> Void) {
    queue.async {
      if !self.targets.isEmpty {
        done(.success(self.targets.removeFirst()))
        return
      }
      guard self.listener != nil else {
        done(.failure(Failure(errorDescription: "loopback receiver not started")))
        return
      }
      self.failWaiterLocked("superseded")
      self.waiter = done
      let timer = DispatchWorkItem { [weak self] in self?.failWaiterLocked("timed out") }
      self.waiterTimer = timer
      self.queue.asyncAfter(deadline: .now() + .milliseconds(max(timeoutMs, 1)), execute: timer)
    }
  }

  func stop() {
    queue.async { self.stopLocked() }
  }

  private func stopLocked() {
    listener?.cancel()
    listener = nil
    targets.removeAll()
    failWaiterLocked("stopped")
  }

  private func failWaiterLocked(_ why: String) {
    waiterTimer?.cancel()
    waiterTimer = nil
    if let waiter {
      self.waiter = nil
      waiter(.failure(Failure(errorDescription: "loopback receiver \(why)")))
    }
  }

  private func deliverLocked(_ target: String) {
    if let waiter {
      self.waiter = nil
      waiterTimer?.cancel()
      waiterTimer = nil
      waiter(.success(target))
    } else {
      targets.append(target)
    }
  }

  private func handle(_ connection: NWConnection) {
    connection.start(queue: queue)
    receiveHead(connection, Data())
  }

  private func receiveHead(_ connection: NWConnection, _ soFar: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: Self.maxHead) { [weak self] data, _, isComplete, error in
      guard let self else {
        connection.cancel()
        return
      }
      var head = soFar
      if let data { head.append(data) }
      let ended = head.range(of: Data("\r\n\r\n".utf8)) != nil
      if !ended && error == nil && !isComplete && head.count < Self.maxHead {
        self.receiveHead(connection, head)
        return
      }
      let firstLine = String(decoding: head, as: UTF8.self).components(separatedBy: "\r\n").first ?? ""
      let parts = firstLine.split(separator: " ")
      let target = parts.count >= 2 ? String(parts[1]) : ""
      var response = Data(
        ("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(self.page.count)\r\n"
          + "Cache-Control: no-store\r\nConnection: close\r\n\r\n").utf8)
      response.append(self.page)
      connection.send(content: response, completion: .contentProcessed { _ in connection.cancel() })
      if !target.isEmpty { self.deliverLocked(target) }
    }
  }
}
