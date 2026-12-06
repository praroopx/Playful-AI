import Foundation

// reze-host speaks JSON lines over stdio with exactly one parent (Electron's main process):
//   request  {"id": 1, "method": "ax.read", "params": {...}}
//   reply    {"id": 1, "ok": true, "result": {...}}  |  {"id": 1, "ok": false, "error": {"code", "message", "retry"}}
//   event    {"event": "ready", "version", "pid", "axTrusted"}   (once, at start)
// No socket or port: nothing but the parent can reach it. Every method is on a fixed allowlist and every
// parameter is checked here, whatever the TypeScript side already checked.

let HOST_VERSION = "0.1.0"
let MAX_LINE_BYTES = 512 * 1024 // a drawing.paste scene is up to 200 KB, more once JSON-escaped

struct HostError: Error {
  let code: String
  let message: String
  /// "safe" only when nothing can have happened (validation, not found, cancelled before acting).
  let retry: String
  init(_ code: String, _ message: String, retry: String = "unsafe") {
    self.code = code
    self.message = message
    self.retry = retry
  }
  static func invalid(_ message: String) -> HostError { HostError("INVALID_PARAMS", message, retry: "safe") }
}

/// Strict access to a request's params: unknown keys and wrong types are errors.
struct Params {
  let raw: [String: Any]
  init(_ raw: Any?, allowed: Set<String>) throws {
    if raw == nil || raw is NSNull { self.raw = [:]; return }
    guard let dict = raw as? [String: Any] else { throw HostError.invalid("params must be an object") }
    if let extra = dict.keys.first(where: { !allowed.contains($0) }) { throw HostError.invalid("unknown param \(extra)") }
    self.raw = dict
  }
  func string(_ key: String, max: Int, required: Bool = true) throws -> String? {
    guard let value = raw[key] else {
      if required { throw HostError.invalid("\(key) is required") }
      return nil
    }
    guard let s = value as? String else { throw HostError.invalid("\(key) must be a string") }
    if s.utf8.count > max { throw HostError.invalid("\(key) is too long") }
    return s
  }
  func int(_ key: String, min: Int, max: Int, default fallback: Int? = nil) throws -> Int {
    guard let value = raw[key] else {
      if let fallback { return fallback }
      throw HostError.invalid("\(key) is required")
    }
    // JSONSerialization gives NSNumber; reject booleans and fractions.
    guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue == n.doubleValue.rounded() else {
      throw HostError.invalid("\(key) must be a whole number")
    }
    let i = n.intValue
    if i < min || i > max { throw HostError.invalid("\(key) must be \(min)…\(max)") }
    return i
  }
  func bool(_ key: String, default fallback: Bool) throws -> Bool {
    guard let value = raw[key] else { return fallback }
    guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { throw HostError.invalid("\(key) must be true or false") }
    return n.boolValue
  }
  func strings(_ key: String, maxCount: Int, maxEach: Int) throws -> [String] {
    guard let value = raw[key] else { return [] }
    guard let list = value as? [Any], list.count <= maxCount else { throw HostError.invalid("\(key) must be a list of at most \(maxCount)") }
    return try list.map {
      guard let s = $0 as? String, s.utf8.count <= maxEach else { throw HostError.invalid("\(key) items must be strings of at most \(maxEach) bytes") }
      return s
    }
  }
  func object(_ key: String) throws -> [String: Any]? {
    guard let value = raw[key] else { return nil }
    guard let dict = value as? [String: Any] else { throw HostError.invalid("\(key) must be an object") }
    return dict
  }
}

/// Serialized writes to stdout, one JSON object per line.
enum Out {
  private static let lock = NSLock()
  static func send(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return }
    lock.lock()
    defer { lock.unlock() }
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([0x0A]))
  }
  static func reply(_ id: Int, _ result: Result<[String: Any], HostError>) {
    switch result {
    case .success(let value): send(["id": id, "ok": true, "result": value])
    case .failure(let e): send(["id": id, "ok": false, "error": ["code": e.code, "message": e.message, "retry": e.retry]])
    }
  }
}

/// One running request: cancel and deadline are checked inside the work, so a cancelled request replies
/// only once its work has really stopped.
final class Job {
  let id: Int
  let deadline: UInt64
  /// Changes something in an app: refused once a person has taken over (Cooperative Control latch).
  let mutates: Bool
  private let lock = NSLock()
  private var cancelled = false
  init(id: Int, timeoutMs: Int, mutates: Bool = false) {
    self.id = id
    self.mutates = mutates
    deadline = DispatchTime.now().uptimeNanoseconds + UInt64(timeoutMs) * 1_000_000
  }
  func cancel() { lock.lock(); cancelled = true; lock.unlock() }
  var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancelled }
  func check() throws {
    if isCancelled { throw HostError("CANCELLED", "Stopped.") }
    if mutates && Monitor.shared.isLatched { throw HostError("INTERRUPTED", "You took over, so I stopped.", retry: "safe") }
    if DispatchTime.now().uptimeNanoseconds > deadline { throw HostError("TIMEOUT", "The step took too long.") }
  }
}

enum Jobs {
  private static let lock = NSLock()
  private static var running: [Int: Job] = [:]
  static func start(_ id: Int, timeoutMs: Int, mutates: Bool = false) -> Job {
    let job = Job(id: id, timeoutMs: timeoutMs, mutates: mutates)
    lock.lock(); running[id] = job; lock.unlock()
    return job
  }
  static func finish(_ id: Int) { lock.lock(); running[id] = nil; lock.unlock() }
  static func cancel(_ id: Int) -> Bool {
    lock.lock(); let job = running[id]; lock.unlock()
    job?.cancel()
    return job != nil
  }
}
