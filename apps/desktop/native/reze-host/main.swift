import AppKit
import ApplicationServices
import Foundation

// reze-host: Playful AI's native automation host for macOS (Task 10, R2). One persistent process per app run,
// started by Electron's main process. It runs only the fixed operations below: no shell, no process launching
// beyond NSWorkspace opening an installed app, no AppleScript except the compiled templates in Scripts.swift.

let started = DispatchTime.now().uptimeNanoseconds
let mainQueue = DispatchQueue.main
let appsQueue = DispatchQueue(label: "reze.apps")
let axQueue = DispatchQueue(label: "reze.ax")

struct Method {
  let queue: DispatchQueue
  let params: Set<String>
  /// For a mutating method: how long after it ends the target's AX notifications still count as Reze's own
  /// (Cooperative Control). nil = read-only (never refused by the latch).
  var ownGraceMs: Int? = nil
  let run: (Params, Job) throws -> [String: Any]
}

/// Cooperative Control (P1): arm the monitor on the target app; `clear` resets the latch (run start, user's Continue).
func monitorWatch(_ p: Params) throws -> [String: Any] {
  let ref = try AppRef(p)
  let clear = try p.bool("clear", default: false)
  guard let app = ref.running() else { throw HostError("APP_NOT_RUNNING", "\(ref.label) isn’t open.", retry: "safe") }
  try Monitor.shared.watch(pid: app.processIdentifier, clear: clear)
  return ["armed": true, "pid": Int(app.processIdentifier)]
}

func permissions(_ p: Params) throws -> [String: Any] {
  var automation: [String: String] = [:]
  for bundleId in try p.strings("bundleIds", maxCount: 10, maxEach: 255) {
    guard bundleId.range(of: #"^[A-Za-z0-9][A-Za-z0-9.\-]*$"#, options: .regularExpression) != nil else { throw HostError.invalid("bad bundleId") }
    // Asks macOS without prompting the user.
    let target = NSAppleEventDescriptor(bundleIdentifier: bundleId)
    let status = AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, false)
    automation[bundleId] = status == noErr ? "granted" : status == OSStatus(errAEEventNotPermitted) ? "denied"
      : status == OSStatus(procNotFound) ? "not-running" : status == -1744 ? "not-determined" : "unknown(\(status))"
  }
  return ["accessibility": AXIsTrusted(), "automation": automation]
}

var METHODS: [String: Method] = [
  "permissions": Method(queue: mainQueue, params: ["bundleIds"]) { p, _ in try permissions(p) },
  "warmup": Method(queue: axQueue, params: []) { _, _ in
    let ax = AX.warm()
    var compile = 0.0
    var compileError: String?
    mainQueue.sync {
      do { compile = try Scripts.compileAll() } catch let e as HostError { compileError = e.message } catch {}
    }
    var r: [String: Any] = ["axMs": ax, "compileMs": compile]
    if let compileError { r["compileError"] = compileError }
    return r
  },
  "apps.frontmost": Method(queue: mainQueue, params: []) { _, _ in try Apps.frontmost() },
  "apps.running": Method(queue: mainQueue, params: []) { _, _ in Apps.running() },
  "apps.launch": Method(queue: appsQueue, params: ["app", "activate"], ownGraceMs: 500) { p, job in try Apps.launch(p, job: job) },
  "apps.activate": Method(queue: appsQueue, params: ["app"], ownGraceMs: 500) { p, job in try Apps.activate(p, job: job) },
  "apps.quit": Method(queue: appsQueue, params: ["app"], ownGraceMs: 500) { p, job in try Apps.quit(p, job: job) },
  "script.run": Method(queue: mainQueue, params: ["template", "args"], ownGraceMs: 200) { p, _ in try Scripts.run(p) },
  "ax.read": Method(queue: axQueue, params: ["app", "scope", "interactiveOnly", "maxNodes", "maxDepth"]) { p, job in try AX.read(p, job: job) },
  "ax.find": Method(queue: axQueue, params: ["app", "scope", "role", "name", "match", "maxResults"]) { p, job in try AX.find(p, job: job) },
  "ax.press": Method(queue: axQueue, params: ["element"], ownGraceMs: 50) { p, job in try AX.press(p, job: job) },
  "ax.setValue": Method(queue: axQueue, params: ["element", "value"], ownGraceMs: 50) { p, job in try AX.setValue(p, job: job) },
  "ax.raise": Method(queue: axQueue, params: ["element"], ownGraceMs: 50) { p, job in try AX.raise(p, job: job) },
  // Typing takes as long as the text; Reze's own field changes (value, focus, bringing the app forward) are its own.
  "ax.type": Method(queue: axQueue, params: ["element", "text", "submit", "replace"], ownGraceMs: 200) { p, job in try AX.type(p, job: job) },
  // A drawing through the clipboard (Excalidraw): the keys and clipboard changes are Reze's own; the clipboard is restored.
  "drawing.paste": Method(queue: axQueue, params: ["app", "scene", "replace"], ownGraceMs: 300) { p, job in try Drawing.paste(p, job: job) },
  "drawing.copy": Method(queue: axQueue, params: ["app"], ownGraceMs: 300) { p, job in try Drawing.copy(p, job: job) },
  "monitor.watch": Method(queue: appsQueue, params: ["app", "clear"]) { p, _ in try monitorWatch(p) },
  "monitor.stop": Method(queue: appsQueue, params: []) { _, _ in Monitor.shared.stop(); return ["armed": false] },
]

#if REZE_TEST
// Test build only (reze-host-test): hooks to exercise timeouts, cancel, hangs and crashes. Not in the shipped binary.
METHODS["debug.sleep"] = Method(queue: axQueue, params: ["ms"]) { p, job in
  let ms = try p.int("ms", min: 0, max: 60_000)
  let end = DispatchTime.now().uptimeNanoseconds + UInt64(ms) * 1_000_000
  while DispatchTime.now().uptimeNanoseconds < end { try job.check(); Thread.sleep(forTimeInterval: 0.002) }
  return ["slept": ms]
}
METHODS["debug.hang"] = Method(queue: axQueue, params: []) { _, _ in
  while true { Thread.sleep(forTimeInterval: 1) } // ignores cancel and deadlines on purpose
}
METHODS["debug.crash"] = Method(queue: mainQueue, params: []) { _, _ in
  fatalError("debug.crash")
}
// Stands in for a person acting (the detection path's output), to test the latch and the event shape.
METHODS["debug.activity"] = Method(queue: axQueue, params: ["kind"]) { p, _ in
  guard let raw = try p.string("kind", max: 32), let kind = ActivityKind(rawValue: raw) else { throw HostError.invalid("unknown kind") }
  Monitor.shared.human(kind)
  return ["injected": raw]
}
// The pre-arm rule on its own (counters cannot be driven without real input). Times in milliseconds.
METHODS["debug.beforeArming"] = Method(queue: axQueue, params: ["ageMs", "nowMs", "armedAtMs", "frontAtArm"]) { p, _ in
  let ms = { (k: String) throws -> Double in Double(try p.int(k, min: 0, max: 1_000_000_000)) / 1000 }
  return ["ignored": Monitor.beforeArming(age: try ms("ageMs"), at: try ms("nowMs"), armedAt: try ms("armedAtMs"), targetFrontAtArm: try p.bool("frontAtArm", default: true))]
}
#endif

func handle(_ line: String) {
  guard line.utf8.count <= MAX_LINE_BYTES else {
    Out.send(["id": NSNull(), "ok": false, "error": ["code": "INVALID_REQUEST", "message": "request too large", "retry": "safe"]])
    return
  }
  guard let data = line.data(using: .utf8), let obj = try? JSONSerialization.jsonObject(with: data), let req = obj as? [String: Any],
        let idNum = req["id"] as? NSNumber, CFGetTypeID(idNum) != CFBooleanGetTypeID(), idNum.doubleValue == idNum.doubleValue.rounded(),
        idNum.int64Value > 0, idNum.int64Value < 1 << 53,
        let method = req["method"] as? String,
        Set(req.keys).isSubset(of: ["id", "method", "params", "timeoutMs"]) else {
    Out.send(["id": NSNull(), "ok": false, "error": ["code": "INVALID_REQUEST", "message": "not a valid request", "retry": "safe"]])
    return
  }
  let id = idNum.intValue
  do {
    var timeoutMs = 10_000
    if req["timeoutMs"] != nil { timeoutMs = try Params(["timeoutMs": req["timeoutMs"]!], allowed: ["timeoutMs"]).int("timeoutMs", min: 1, max: 120_000) }
    switch method {
    case "ping":
      _ = try Params(req["params"], allowed: [])
      Out.reply(id, .success(["version": HOST_VERSION, "pid": Int(getpid()), "uptimeMs": Double(DispatchTime.now().uptimeNanoseconds - started) / 1e6, "axTrusted": AXIsTrusted()]))
    case "cancel":
      let p = try Params(req["params"], allowed: ["target"])
      Out.reply(id, .success(["found": Jobs.cancel(try p.int("target", min: 1, max: Int(Int64(1) << 53)))]))
    default:
      guard let m = METHODS[method] else { throw HostError("UNKNOWN_METHOD", "There is no method \(method).", retry: "safe") }
      let params = try Params(req["params"], allowed: m.params)
      let job = Jobs.start(id, timeoutMs: timeoutMs, mutates: m.ownGraceMs != nil)
      m.queue.async {
        defer { Jobs.finish(id) }
        // A mutating method's own AX notifications are not a person acting (P0b: Reze's actions fire them too).
        if m.ownGraceMs != nil { Monitor.shared.beginOwn() }
        defer { if let grace = m.ownGraceMs { Monitor.shared.endOwn(graceMs: grace) } }
        do {
          try job.check() // cancelled or expired while queued
          Out.reply(id, .success(try m.run(params, job)))
        } catch let e as HostError {
          Out.reply(id, .failure(e))
        } catch {
          Out.reply(id, .failure(HostError("FAILED", "\(error)")))
        }
      }
    }
  } catch let e as HostError {
    Out.reply(id, .failure(e))
  } catch {
    Out.reply(id, .failure(HostError("FAILED", "\(error)")))
  }
}

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGPIPE, SIG_IGN)
Out.send(["event": "ready", "version": HOST_VERSION, "pid": Int(getpid()), "axTrusted": AXIsTrusted()]) // before any reply
// stdin closes when the parent goes away: then the host exits too, so it never outlives the app.
Thread {
  while let line = readLine(strippingNewline: true) {
    if !line.isEmpty { handle(line) }
  }
  exit(0)
}.start()
RunLoop.main.run()
