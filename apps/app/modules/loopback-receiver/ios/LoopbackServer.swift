import Foundation
import Network

/// The Expo-free part of the receiver. Design 0001 §4.3: binds 127.0.0.1 only, on port 0; reads at
/// most 8 KiB of each request; closes a connection idle for 10 s; answers every request with the
/// page; and keeps accepting until `stop`. The target of each GET request is queued for `next`.
/// All state lives on `queue`.
final class LoopbackServer {
  struct Failure: LocalizedError {
    let errorDescription: String?
  }

  static let idleTimeout: DispatchTimeInterval = .seconds(10)
  static let maxRequestBytes = 8 * 1024
  static let maxConnections = 32
  private static let lingerTime: DispatchTimeInterval = .seconds(1)
  private static let lingerBytes = 64 * 1024

  private let queue = DispatchQueue(label: "dev.xolo.loopback-receiver")
  private var listener: NWListener?
  /// Bumped by every start and stop, so callbacks from an earlier session change nothing.
  private var session = 0
  private var page = Data()
  private var targets: [String] = []
  private var connections: [ObjectIdentifier: NWConnection] = [:]
  private var waiter: ((Result<String, Error>) -> Void)?
  private var waiterTimer: DispatchWorkItem?

  func start(page html: String, done: @escaping (Result<UInt16, Error>) -> Void) {
    queue.async { self.startLocked(page: html, done: done) }
  }

  func next(timeoutMs: Double, done: @escaping (Result<String, Error>) -> Void) {
    queue.async { self.nextLocked(timeoutMs: timeoutMs, done: done) }
  }

  func stop() {
    queue.async { self.stopLocked() }
  }

  private func startLocked(page html: String, done: @escaping (Result<UInt16, Error>) -> Void) {
    stopLocked()
    let current = session
    page = Data(html.utf8)
    let params = NWParameters.tcp
    // Loopback only: no other interface can reach the receiver.
    params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
    params.allowLocalEndpointReuse = false
    let listener: NWListener
    do {
      listener = try NWListener(using: params)
    } catch {
      done(.failure(error))
      return
    }
    var reported = false
    let report = { (result: Result<UInt16, Error>) in
      if !reported {
        reported = true
        done(result)
      }
    }
    listener.stateUpdateHandler = { [weak self, weak listener] state in
      switch state {
      case .ready:
        report(.success(listener?.port?.rawValue ?? 0))
      case .failed(let error):
        // Also after ready: end the session, so a waiting next() fails now.
        if let self, self.session == current { self.stopLocked() }
        report(.failure(error))
      case .cancelled:
        report(.failure(Failure(errorDescription: "loopback receiver stopped")))
      default:
        break
      }
    }
    listener.newConnectionHandler = { [weak self] connection in self?.accept(connection, session: current) }
    self.listener = listener
    listener.start(queue: queue)
  }

  private func nextLocked(timeoutMs: Double, done: @escaping (Result<String, Error>) -> Void) {
    if !targets.isEmpty {
      done(.success(targets.removeFirst()))
      return
    }
    guard listener != nil else {
      done(.failure(Failure(errorDescription: "loopback receiver not started")))
      return
    }
    failWaiterLocked("superseded")
    waiter = done
    let timer = DispatchWorkItem { [weak self] in self?.failWaiterLocked("timed out") }
    waiterTimer = timer
    let ms = timeoutMs.isFinite ? Int(min(max(timeoutMs, 1), 86_400_000)) : 1
    queue.asyncAfter(deadline: .now() + .milliseconds(ms), execute: timer)
  }

  private func stopLocked() {
    session += 1
    listener?.cancel()
    listener = nil
    for connection in connections.values { connection.cancel() }
    connections.removeAll()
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

  // MARK: Connections

  private func accept(_ connection: NWConnection, session current: Int) {
    // Other apps on the device can reach 127.0.0.1 too: bound what they can hold open.
    guard current == session, connections.count < Self.maxConnections else {
      connection.cancel()
      return
    }
    let id = ObjectIdentifier(connection)
    connections[id] = connection
    connection.stateUpdateHandler = { [weak self] state in
      switch state {
      case .failed, .cancelled:
        if self?.session == current { self?.connections[id] = nil }
      default:
        break
      }
    }
    connection.start(queue: queue)
    receiveHead(connection, Data(), session: current)
  }

  private func receiveHead(_ connection: NWConnection, _ soFar: Data, session current: Int) {
    // Closes the connection unanswered if no byte arrives within the idle timeout.
    let idle = DispatchWorkItem { connection.cancel() }
    queue.asyncAfter(deadline: .now() + Self.idleTimeout, execute: idle)
    connection.receive(minimumIncompleteLength: 1, maximumLength: Self.maxRequestBytes - soFar.count) {
      [weak self] data, _, isComplete, error in
      idle.cancel()
      guard let self, current == self.session else {
        connection.cancel()
        return
      }
      var head = soFar
      if let data { head.append(data) }
      if error != nil {
        connection.cancel()
        return
      }
      let ended = head.range(of: Data("\r\n\r\n".utf8)) != nil
      if !ended && !isComplete && head.count < Self.maxRequestBytes {
        self.receiveHead(connection, head, session: current)
        return
      }
      guard !head.isEmpty else {
        connection.cancel()
        return
      }
      // Bytes past the limit are ignored. Answer now, then read off a little of what the client is
      // still sending, so closing with unread data does not reset the connection before the client
      // reads the page.
      var response = Self.responseHead(pageBytes: self.page.count)
      response.append(self.page)
      connection.send(
        content: response, contentContext: .finalMessage, isComplete: true,
        completion: .contentProcessed { [weak self] _ in self?.discard(connection) ?? connection.cancel() })
      if let target = Self.requestTarget(head) { self.deliverLocked(target) }
    }
  }

  /// Reads and drops the rest of a request, for at most `lingerTime` or `lingerBytes`, then closes.
  private func discard(_ connection: NWConnection) {
    let deadline = DispatchWorkItem { connection.cancel() }
    queue.asyncAfter(deadline: .now() + Self.lingerTime, execute: deadline)
    discard(connection, left: Self.lingerBytes, deadline: deadline)
  }

  private func discard(_ connection: NWConnection, left: Int, deadline: DispatchWorkItem) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 16 * 1024) { [weak self] data, _, isComplete, error in
      let rest = left - (data?.count ?? 0)
      guard let self, !isComplete, error == nil, rest > 0, !deadline.isCancelled else {
        deadline.cancel()
        connection.cancel()
        return
      }
      self.discard(connection, left: rest, deadline: deadline)
    }
  }

  /// The target of a complete `GET <target> HTTP/x` request line; nil for anything else.
  static func requestTarget(_ head: Data) -> String? {
    guard let end = head.range(of: Data("\r\n".utf8)) else { return nil }
    let line = String(decoding: head[head.startIndex..<end.lowerBound], as: UTF8.self)
    let parts = line.split(separator: " ", omittingEmptySubsequences: false)
    guard parts.count == 3, parts[0] == "GET", !parts[1].isEmpty, parts[2].hasPrefix("HTTP/") else { return nil }
    return String(parts[1])
  }

  static func responseHead(pageBytes: Int) -> Data {
    let lines: [String] = [
      "HTTP/1.1 200 OK",
      "Content-Type: text/html; charset=utf-8",
      "Content-Length: \(pageBytes)",
      "Cache-Control: no-store",
      // The page loads nothing, and the callback URL it was served at carries the code.
      "Content-Security-Policy: default-src 'none'",
      "Referrer-Policy: no-referrer",
      "Connection: close",
    ]
    return Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8)
  }
}
