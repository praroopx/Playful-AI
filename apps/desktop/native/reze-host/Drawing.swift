import AppKit
import ApplicationServices

/// Canvas apps (Excalidraw in a browser) hide their shapes from Accessibility, so a drawing moves through the
/// clipboard: ⌘V a scene in, or ⌘A ⌘C it out. The person's own clipboard is always put back afterward.
enum Drawing {
  private static let concealed = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")
  private static let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")

  /// Everything on the general pasteboard, every type of every item, to restore later. A password manager's concealed
  /// or transient copy is refused instead: saving and restoring it would defeat its auto-clear (security review).
  private static func save() throws -> [[NSPasteboard.PasteboardType: Data]] {
    let items = NSPasteboard.general.pasteboardItems ?? []
    if items.contains(where: { $0.types.contains(concealed) || $0.types.contains(transient) }) {
      throw HostError("DENIED", "Your clipboard holds something private, like a password; I won’t touch it. Try again once it clears.", retry: "safe")
    }
    return items.map { item in
      var types: [NSPasteboard.PasteboardType: Data] = [:]
      for t in item.types { if let d = item.data(forType: t) { types[t] = d } }
      return types
    }
  }

  private static func restore(_ saved: [[NSPasteboard.PasteboardType: Data]]) {
    let pb = NSPasteboard.general
    pb.clearContents()
    let items = saved.map { types -> NSPasteboardItem in
      let item = NSPasteboardItem()
      for (t, d) in types { item.setData(d, forType: t) }
      return item
    }
    if !items.isEmpty { pb.writeObjects(items) }
  }

  /// The running app, brought forward (keys reach a page only while its browser is the active app), and a key sender
  /// that posts to that app's pid alone from a private source, as AX.type does.
  private static func target(_ params: Params, job: Job) throws -> (CGKeyCode, CGEventFlags) throws -> Void {
    guard AXIsTrusted() else { throw HostError("ACCESSIBILITY_DENIED", "I need the Accessibility permission to use apps.", retry: "safe") }
    let ref = try AppRef(params)
    guard let app = ref.running() else { throw HostError("APP_NOT_RUNNING", "\(ref.label) isn’t open.", retry: "safe") }
    guard try Apps.bringForward(app, job: job) else { throw HostError("NOT_FRONTMOST", "\(ref.label) stayed behind another window.", retry: "safe") }
    guard let source = CGEventSource(stateID: .privateState) else { throw HostError("ACTION_FAILED", "I couldn’t make keyboard events.") }
    let pid = app.processIdentifier
    Thread.sleep(forTimeInterval: 0.1)
    // ⌘A and Delete must never land in another page (a Google Doc): the focused window must be Excalidraw's.
    let appEl = AXUIElementCreateApplication(pid)
    var win: CFTypeRef?
    var title: CFTypeRef?
    if AXUIElementCopyAttributeValue(appEl, kAXFocusedWindowAttribute as CFString, &win) == .success, let win {
      AXUIElementCopyAttributeValue(win as! AXUIElement, kAXTitleAttribute as CFString, &title)
    }
    guard ((title as? String) ?? "").range(of: "excalidraw", options: .caseInsensitive) != nil else {
      throw HostError("NOT_EXCALIDRAW", "The front window of \(ref.label) isn’t Excalidraw.", retry: "safe")
    }
    return { code, flags in
      try job.check()
      for down in [true, false] {
        guard let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down) else { continue }
        e.flags = flags
        e.postToPid(pid)
      }
      Thread.sleep(forTimeInterval: 0.08)
    }
  }

  private static let escape: CGKeyCode = 53, a: CGKeyCode = 0, c: CGKeyCode = 8, v: CGKeyCode = 9, delete: CGKeyCode = 51

  static func paste(_ params: Params, job: Job) throws -> [String: Any] {
    let scene = try params.string("scene", max: 210_000)!
    let replace = try params.bool("replace", default: false)
    let saved = try save()
    let key = try target(params, job: job)
    defer { restore(saved) }
    try key(escape, []) // leave any text box, so the keys go to the canvas
    if replace {
      try key(a, .maskCommand)
      try key(delete, [])
    }
    NSPasteboard.general.clearContents()
    let item = NSPasteboardItem()
    item.setString(scene, forType: .string)
    item.setData(Data(), forType: transient) // clipboard managers skip it
    NSPasteboard.general.writeObjects([item])
    try key(v, .maskCommand)
    Thread.sleep(forTimeInterval: 0.5) // the page reads the clipboard on its paste event, a moment after the key
    return ["pasted": true]
  }

  static func copy(_ params: Params, job: Job) throws -> [String: Any] {
    let saved = try save()
    let key = try target(params, job: job)
    defer { restore(saved) }
    let before = NSPasteboard.general.changeCount
    try key(escape, [])
    try key(a, .maskCommand)
    try key(c, .maskCommand)
    var text: String?
    for _ in 0..<50 where text == nil {
      if NSPasteboard.general.changeCount != before { text = NSPasteboard.general.string(forType: .string) }
      if text == nil { Thread.sleep(forTimeInterval: 0.02) }
    }
    try key(escape, []) // drop the selection again
    return ["scene": text ?? ""]
  }
}
