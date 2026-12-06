import AppKit
import ApplicationServices
import Foundation

/// Accessibility trust, checked on every AX request. The test build can pretend it is missing.
func AXIsTrusted() -> Bool {
  #if REZE_TEST
  if ProcessInfo.processInfo.environment["REZE_TEST_UNTRUSTED"] == "1" { return false }
  #endif
  return AXIsProcessTrusted()
}

private let ATTRS = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute,
                     kAXEnabledAttribute, kAXFocusedAttribute, kAXIdentifierAttribute, kAXChildrenAttribute] as CFArray
/// Values of these roles are never read or written (passwords). macOS hides most of them anyway.
private let SECURE_ROLES: Set<String> = ["AXSecureTextField"]
private let SECURE_SUBROLES: Set<String> = ["AXSecureTextField"]

/// Handles for elements from recent reads: "g<generation>.<n>". Only the last few reads are kept.
enum Elements {
  private static var generation = 0
  private static var table: [Int: [AXUIElement]] = [:] // ax queue only
  private static let KEEP = 8

  static func newGeneration() -> Int {
    generation += 1
    table[generation] = []
    table = table.filter { $0.key > generation - KEEP }
    return generation
  }
  static func add(_ element: AXUIElement, gen: Int) -> String {
    table[gen, default: []].append(element)
    return "g\(gen).\(table[gen]!.count - 1)"
  }
  static func get(_ id: String) throws -> AXUIElement {
    let parts = id.dropFirst().split(separator: ".")
    guard id.hasPrefix("g"), parts.count == 2, let g = Int(parts[0]), let n = Int(parts[1]) else { throw HostError.invalid("bad element id") }
    guard let list = table[g], n >= 0, n < list.count else { throw HostError("UNKNOWN_ELEMENT", "That element is from an old or unknown read. Read again.", retry: "safe") }
    return list[n]
  }
}

private struct Info {
  var role: String?, subrole: String?, name: String?, value: String?, enabled: Bool?, focused: Bool?, identifier: String?
  var children: [AXUIElement] = []
  var secure: Bool { SECURE_ROLES.contains(role ?? "") || SECURE_SUBROLES.contains(subrole ?? "") }
}

private func axValue(_ v: AnyObject?) -> AnyObject? {
  guard let v else { return nil }
  if CFGetTypeID(v) == AXValueGetTypeID(), AXValueGetType(v as! AXValue) == .axError { return nil } // a missing attribute
  return v
}

private func info(_ el: AXUIElement) -> Info? {
  var raw: CFArray?
  guard AXUIElementCopyMultipleAttributeValues(el, ATTRS, AXCopyMultipleAttributeOptions(rawValue: 0), &raw) == .success,
        let v = raw as? [AnyObject], v.count == 9 else { return nil }
  var i = Info()
  i.role = axValue(v[0]) as? String
  i.subrole = axValue(v[1]) as? String
  let title = axValue(v[2]) as? String, desc = axValue(v[3]) as? String
  i.name = (title?.isEmpty == false ? title : nil) ?? (desc?.isEmpty == false ? desc : nil)
  if !i.secure {
    let value = axValue(v[4])
    if let s = value as? String { i.value = String(s.prefix(200)) } else if let n = value as? NSNumber { i.value = n.stringValue }
  }
  i.enabled = axValue(v[5]) as? Bool
  i.focused = axValue(v[6]) as? Bool
  i.identifier = axValue(v[7]) as? String
  i.children = (axValue(v[8]) as? [AXUIElement]) ?? []
  return i
}

private func actions(_ el: AXUIElement) -> [String] {
  var names: CFArray?
  guard AXUIElementCopyActionNames(el, &names) == .success else { return [] }
  return ((names as? [String]) ?? []).filter { $0.hasPrefix("AX") }
}

private func node(_ el: AXUIElement, _ i: Info, depth: Int, gen: Int, acts: [String]) -> [String: Any] {
  var n: [String: Any] = ["id": Elements.add(el, gen: gen), "depth": depth, "role": i.role ?? "?"]
  if let s = i.subrole { n["subrole"] = s }
  if let s = i.name { n["name"] = String(s.prefix(200)) }
  if let s = i.value { n["value"] = s }
  if let b = i.enabled, !b { n["enabled"] = false }
  if let b = i.focused, b { n["focused"] = true }
  if let s = i.identifier, !s.isEmpty { n["identifier"] = String(s.prefix(100)) }
  if !acts.isEmpty { n["actions"] = acts }
  if i.secure { n["secure"] = true }
  return n
}

private let INTERACTIVE_ROLES: Set<String> = ["AXTextField", "AXTextArea", "AXSecureTextField", "AXComboBox", "AXSearchField", "AXCheckBox", "AXRadioButton", "AXSlider", "AXPopUpButton", "AXMenuButton", "AXButton", "AXLink", "AXMenuItem", "AXTab", "AXRow", "AXCell"]

enum AX {
  /// Chromium and Electron apps build their AX tree only when asked; set once per pid (harmless elsewhere).
  private static var enhanced: Set<pid_t> = []

  private static func requireTrust() throws {
    guard AXIsTrusted() else { throw HostError("ACCESSIBILITY_DENIED", "I need the Accessibility permission to read and use apps.", retry: "safe") }
  }

  private static func root(_ params: Params) throws -> (AXUIElement, NSRunningApplication) {
    let ref = try AppRef(params)
    guard let app = ref.running() else { throw HostError("APP_NOT_RUNNING", "\(ref.label) isn’t open.", retry: "safe") }
    let appEl = AXUIElementCreateApplication(app.processIdentifier)
    if !enhanced.contains(app.processIdentifier) {
      AXUIElementSetAttributeValue(appEl, "AXManualAccessibility" as CFString, kCFBooleanTrue)
      enhanced.insert(app.processIdentifier)
    }
    let scope = try params.string("scope", max: 16, required: false) ?? "window"
    func attr(_ name: String) -> AXUIElement? {
      var v: CFTypeRef?
      guard AXUIElementCopyAttributeValue(appEl, name as CFString, &v) == .success, let e = v, CFGetTypeID(e) == AXUIElementGetTypeID() else { return nil }
      return (e as! AXUIElement)
    }
    switch scope {
    case "app": return (appEl, app)
    case "menubar":
      guard let bar = attr(kAXMenuBarAttribute) else { throw HostError("NO_SUCH_SURFACE", "\(ref.label) has no menu bar.", retry: "safe") }
      return (bar, app)
    case "window":
      guard let win = attr(kAXFocusedWindowAttribute) ?? attr(kAXMainWindowAttribute) else {
        throw HostError("NO_WINDOW", "\(ref.label) has no window I can read. Bring it in front first.", retry: "safe")
      }
      return (win, app)
    default: throw HostError.invalid("scope must be app, window or menubar")
    }
  }

  /// Depth-first walk with limits; checks cancel and the deadline at every node.
  private static func walk(_ start: AXUIElement, maxDepth: Int, maxNodes: Int, job: Job, visit: (AXUIElement, Info, Int) throws -> Bool) throws -> (visited: Int, truncated: Bool) {
    var stack: [(AXUIElement, Int)] = [(start, 0)]
    var visited = 0
    while let (el, depth) = stack.popLast() {
      try job.check()
      if visited >= maxNodes { return (visited, true) }
      guard let i = info(el) else { continue }
      visited += 1
      if try !visit(el, i, depth) { return (visited, false) }
      if depth < maxDepth { stack.append(contentsOf: i.children.reversed().map { ($0, depth + 1) }) }
    }
    return (visited, false)
  }

  static func read(_ params: Params, job: Job) throws -> [String: Any] {
    try requireTrust()
    // Inputs first: a bad request is INVALID_PARAMS whatever state the app's windows are in.
    let interactiveOnly = try params.bool("interactiveOnly", default: false)
    let maxNodes = try params.int("maxNodes", min: 1, max: 20_000, default: 3_000)
    let maxDepth = try params.int("maxDepth", min: 1, max: 80, default: 40)
    let (start, app) = try root(params)
    let gen = Elements.newGeneration()
    var nodes: [[String: Any]] = []
    let (visited, truncated) = try walk(start, maxDepth: maxDepth, maxNodes: maxNodes, job: job) { el, i, depth in
      let acts = actions(el)
      if !interactiveOnly || !acts.isEmpty || INTERACTIVE_ROLES.contains(i.role ?? "") { nodes.append(node(el, i, depth: depth, gen: gen, acts: acts)) }
      return true
    }
    return ["app": appInfo(app), "nodes": nodes, "visited": visited, "truncated": truncated]
  }

  static func find(_ params: Params, job: Job) throws -> [String: Any] {
    try requireTrust()
    let role = try params.string("role", max: 64, required: false)
    let name = try params.string("name", max: 200, required: false)?.lowercased()
    let exact = (try params.string("match", max: 16, required: false) ?? "contains") == "exact"
    let maxResults = try params.int("maxResults", min: 1, max: 50, default: 10)
    let (start, app) = try root(params) // after the inputs are checked (see read)
    if role == nil && name == nil { throw HostError.invalid("find needs role or name") }
    let gen = Elements.newGeneration()
    var hits: [[String: Any]] = []
    let (visited, truncated) = try walk(start, maxDepth: 40, maxNodes: 20_000, job: job) { el, i, depth in
      if let role, i.role != role { return true }
      if let name {
        let have = (i.name ?? "").lowercased()
        if exact ? have != name : !have.contains(name) { return true }
      }
      hits.append(node(el, i, depth: depth, gen: gen, acts: actions(el)))
      return hits.count < maxResults
    }
    return ["app": appInfo(app), "matches": hits, "visited": visited, "truncated": truncated]
  }

  private static func live(_ id: String) throws -> (AXUIElement, Info) {
    let el = try Elements.get(id)
    guard let i = info(el), i.role != nil else { throw HostError("STALE_ELEMENT", "That element is gone. Read again.", retry: "safe") }
    return (el, i)
  }

  static func press(_ params: Params, job: Job) throws -> [String: Any] {
    try requireTrust()
    let (el, i) = try live(try params.string("element", max: 32)!)
    guard actions(el).contains(kAXPressAction) else { throw HostError("NOT_SUPPORTED", "That element can’t be pressed.", retry: "safe") }
    try job.check()
    let err = AXUIElementPerformAction(el, kAXPressAction as CFString)
    guard err == .success else { throw HostError("ACTION_FAILED", "Pressing \(i.name ?? i.role ?? "it") failed (\(err.rawValue)).") }
    return ["pressed": true, "role": i.role ?? "", "name": i.name ?? ""]
  }

  static func setValue(_ params: Params, job: Job) throws -> [String: Any] {
    try requireTrust()
    let elementId = try params.string("element", max: 32)!
    let value = try params.string("value", max: 20_000)! // every param is checked before anything is looked up
    let (el, i) = try live(elementId)
    if i.secure { throw HostError("DENIED", "I never type into password fields.", retry: "safe") }
    var settable = DarwinBoolean(false)
    guard AXUIElementIsAttributeSettable(el, kAXValueAttribute as CFString, &settable) == .success, settable.boolValue else {
      throw HostError("NOT_SUPPORTED", "That element’s value can’t be set.", retry: "safe")
    }
    try job.check()
    let err = AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, value as CFString)
    guard err == .success else { throw HostError("ACTION_FAILED", "Setting the value failed (\(err.rawValue)).") }
    var back: CFTypeRef?
    AXUIElementCopyAttributeValue(el, kAXValueAttribute as CFString, &back)
    return ["verified": (back as? String) == value]
  }

  static func raise(_ params: Params, job: Job) throws -> [String: Any] {
    try requireTrust()
    let (el, i) = try live(try params.string("element", max: 32)!)
    guard actions(el).contains(kAXRaiseAction) else { throw HostError("NOT_SUPPORTED", "That element can’t be raised.", retry: "safe") }
    try job.check()
    let err = AXUIElementPerformAction(el, kAXRaiseAction as CFString)
    guard err == .success else { throw HostError("ACTION_FAILED", "Raising failed (\(err.rawValue)).") }
    return ["raised": true, "role": i.role ?? ""]
  }

  /// First AX call is 30–60 ms (R1 numbers): pay it at start, off the critical path.
  static func warm() -> Double {
    let t = DispatchTime.now().uptimeNanoseconds
    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 2.0) // a hung app can stall a step for at most 2 s per call
    if let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first, AXIsTrusted() {
      _ = info(AXUIElementCreateApplication(dock.processIdentifier))
    }
    return Double(DispatchTime.now().uptimeNanoseconds - t) / 1e6
  }
}
