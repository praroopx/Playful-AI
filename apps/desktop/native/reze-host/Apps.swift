import AppKit
import ApplicationServices
import Foundation

/// The app a request is about: exactly one of bundleId, name or pid.
struct AppRef {
  let bundleId: String?
  let name: String?
  let pid: pid_t?

  init(_ params: Params, key: String = "app") throws {
    guard let dict = try params.object(key) else { throw HostError.invalid("\(key) is required") }
    let p = try Params(dict, allowed: ["bundleId", "name", "pid"])
    bundleId = try p.string("bundleId", max: 255, required: false)
    name = try p.string("name", max: 100, required: false)
    pid = p.raw["pid"] == nil ? nil : pid_t(try p.int("pid", min: 1, max: Int(Int32.max)))
    if [bundleId != nil, name != nil, pid != nil].filter({ $0 }).count != 1 { throw HostError.invalid("\(key) needs exactly one of bundleId, name, pid") }
    if let bundleId, bundleId.range(of: #"^[A-Za-z0-9][A-Za-z0-9.\-]*$"#, options: .regularExpression) == nil { throw HostError.invalid("bad bundleId") }
    if let name, name.isEmpty || name.contains("/") || name.contains("..") || name.contains("\0") { throw HostError.invalid("bad app name") }
  }

  var label: String { name ?? bundleId ?? "pid \(pid ?? 0)" }

  /// One spelling per app, like agent-core's appKey: macOS names some apps with invisible marks ("\u{200E}WhatsApp",
  /// live 2026-12-06), so format characters are removed, Unicode is normalised and case is ignored.
  private func appKey(_ s: String) -> String {
    String(String.UnicodeScalarView(s.precomposedStringWithCompatibilityMapping.unicodeScalars.filter { $0.properties.generalCategory != .format }))
      .trimmingCharacters(in: .whitespaces).lowercased()
  }

  func running() -> NSRunningApplication? {
    if let pid { return NSRunningApplication(processIdentifier: pid) }
    let apps = NSWorkspace.shared.runningApplications
    if let bundleId { return apps.first { $0.bundleIdentifier == bundleId } }
    let wanted = appKey(name!)
    return apps.first { $0.activationPolicy == .regular && appKey($0.localizedName ?? "") == wanted }
      ?? apps.first { appKey($0.localizedName ?? "") == wanted }
  }

  /// Where the app is installed. Names are looked up only in the standard Applications folders (no search
  /// of arbitrary paths, no Spotlight); bundle ids through Launch Services.
  func installedURL() -> URL? {
    if let bundleId { return NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) }
    guard let name else { return nil }
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    for dir in ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", "\(home)/Applications"] {
      guard let entries = try? FileManager.default.contentsOfDirectory(atPath: dir) else { continue }
      if let hit = entries.first(where: { $0.hasSuffix(".app") && appKey(String($0.dropLast(4))) == appKey(name) }) { return URL(fileURLWithPath: dir).appendingPathComponent(hit) }
    }
    return nil
  }
}

func appInfo(_ app: NSRunningApplication) -> [String: Any] {
  ["name": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "pid": Int(app.processIdentifier), "active": app.isActive]
}

enum Apps {
  /// From NSWorkspace (no Apple event): run on the main queue, where its notifications keep it current.
  static func frontmost() throws -> [String: Any] {
    guard let app = NSWorkspace.shared.frontmostApplication else { throw HostError("NO_FRONTMOST_APP", "No app is in front.") }
    return appInfo(app)
  }

  static func running() -> [String: Any] {
    ["apps": NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map(appInfo)]
  }

  /// The pid of the app with keyboard focus, read through Accessibility (current even while the main queue is busy).
  static func focusedPid() -> pid_t? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), kAXFocusedApplicationAttribute as CFString, &value) == .success,
          let element = value, CFGetTypeID(element) == AXUIElementGetTypeID() else { return nil }
    var pid: pid_t = 0
    return AXUIElementGetPid(element as! AXUIElement, &pid) == .success ? pid : nil
  }

  /// Brings a running app forward and checks it really is in front. NSRunningApplication.activate() alone is
  /// often refused for a background caller (cooperative activation, macOS 14+; seen in the T1 spike), so the
  /// app's AX frontmost attribute is set too, which works with the Accessibility permission.
  static func bringForward(_ app: NSRunningApplication, job: Job) throws -> Bool {
    app.unhide()
    app.activate()
    AXUIElementSetAttributeValue(AXUIElementCreateApplication(app.processIdentifier), kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    while true {
      if focusedPid() == app.processIdentifier { return true }
      do { try job.check() } catch let e as HostError where e.code == "TIMEOUT" { return false }
      Thread.sleep(forTimeInterval: 0.01)
    }
  }

  static func launch(_ params: Params, job: Job) throws -> [String: Any] {
    let ref = try AppRef(params)
    let activate = try params.bool("activate", default: true)
    // Checked BEFORE launching, so "safe" is true: nothing happened yet (R4 review: a late check made the router's
    // AppleScript fallback open the app a second time).
    if activate && !AXIsTrusted() { throw HostError("ACCESSIBILITY_DENIED", "I need the Accessibility permission to bring apps forward.", retry: "safe") }
    let started = DispatchTime.now().uptimeNanoseconds
    var launched = false
    var app = ref.running()
    if app == nil {
      guard ref.pid == nil, let url = ref.installedURL() else { throw HostError("APP_NOT_FOUND", "I can’t find an app called \(ref.label).", retry: "safe") }
      let config = NSWorkspace.OpenConfiguration()
      config.activates = activate
      let done = DispatchSemaphore(value: 0)
      var opened: NSRunningApplication?
      var failure: Error?
      NSWorkspace.shared.openApplication(at: url, configuration: config) { a, e in opened = a; failure = e; done.signal() }
      while done.wait(timeout: .now() + .milliseconds(20)) == .timedOut { try job.check() }
      if let failure { throw HostError("LAUNCH_FAILED", "\(ref.label) didn’t open: \(failure.localizedDescription)") }
      app = opened
      launched = true
    }
    guard let app else { throw HostError("LAUNCH_FAILED", "\(ref.label) didn’t open.") }
    try job.check()
    let front = activate ? try bringForward(app, job: job) : false
    return ["app": appInfo(app), "launched": launched, "frontmost": front, "ms": Double(DispatchTime.now().uptimeNanoseconds - started) / 1e6]
  }

  static func activate(_ params: Params, job: Job) throws -> [String: Any] {
    let ref = try AppRef(params)
    guard let app = ref.running() else { throw HostError("APP_NOT_RUNNING", "\(ref.label) isn’t open.", retry: "safe") }
    guard AXIsTrusted() else { throw HostError("ACCESSIBILITY_DENIED", "I need the Accessibility permission to bring apps forward.", retry: "safe") }
    return ["app": appInfo(app), "frontmost": try bringForward(app, job: job)]
  }

  /// Asks the app to quit (it may ask to save) and waits until it has, or the deadline passes. Never force-quits.
  static func quit(_ params: Params, job: Job) throws -> [String: Any] {
    let ref = try AppRef(params)
    guard let app = ref.running() else { return ["quit": false, "wasRunning": false] }
    if app.processIdentifier == ProcessInfo.processInfo.processIdentifier { throw HostError.invalid("cannot quit the host") }
    app.terminate()
    while !app.isTerminated {
      do { try job.check() } catch let e as HostError where e.code == "TIMEOUT" { return ["quit": false, "wasRunning": true, "stillRunning": true] }
      Thread.sleep(forTimeInterval: 0.02)
    }
    return ["quit": true, "wasRunning": true]
  }
}
