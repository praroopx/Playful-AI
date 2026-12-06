import Carbon
import Foundation

/// The only AppleScript the host can run: these fixed sources, compiled once. Arguments reach the `run` handler
/// as an Apple event list (like osascript's argv), never as script text, so they are always data.
struct Template {
  let source: String
  /// Checks and normalises the arguments; throws on anything unexpected.
  let args: ([String]) throws -> [String]
}

private func handler(_ lines: String...) -> String {
  (["on run argv", "with timeout of 10 seconds"] + lines + ["end timeout", "end run"]).joined(separator: "\n")
}
private func none(_ a: [String]) throws -> [String] {
  guard a.isEmpty else { throw HostError.invalid("this template takes no args") }
  return a
}
private func escapeHtml(_ s: String) -> String {
  s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
}
private func text(_ a: [String], count: Int, max: [Int]) throws -> [String] {
  guard a.count == count else { throw HostError.invalid("this template takes \(count) args") }
  for (s, m) in zip(a, max) where s.utf8.count > m || s.contains("\0") { throw HostError.invalid("arg too long or invalid") }
  return a
}

#if REZE_TEST
// Test build only: returns its argument, to prove argv arrives as data (no side effects on the Mac).
private let TEST_TEMPLATES: [String: Template] = ["debug.echo": Template(source: handler("return item 1 of argv")) { a in try text(a, count: 1, max: [20_000]) }]
#else
private let TEST_TEMPLATES: [String: Template] = [:]
#endif

let TEMPLATES: [String: Template] = TEST_TEMPLATES.merging([
  "volume.get": Template(source: handler("return output volume of (get volume settings)"), args: none),
  "volume.set": Template(source: handler("set volume output volume ((item 1 of argv) as integer)", "return output volume of (get volume settings)")) { a in
    guard a.count == 1, let n = Int(a[0]), (0...100).contains(n) else { throw HostError.invalid("volume must be 0…100") }
    return [String(n)]
  },
  "music.playpause": Template(source: handler("tell application \"Music\" to playpause", "tell application \"Music\" to return player state as text"), args: none),
  "music.next": Template(source: handler("tell application \"Music\" to next track", "return \"ok\""), args: none),
  "spotify.playpause": Template(source: handler("tell application \"Spotify\" to playpause", "tell application \"Spotify\" to return player state as text"), args: none),
  "music.play": Template(source: handler("tell application \"Music\" to play", "tell application \"Music\" to return player state as text"), args: none),
  "music.pause": Template(source: handler("tell application \"Music\" to pause", "tell application \"Music\" to return player state as text"), args: none),
  "spotify.play": Template(source: handler("tell application \"Spotify\" to play", "tell application \"Spotify\" to return player state as text"), args: none),
  "spotify.pause": Template(source: handler("tell application \"Spotify\" to pause", "tell application \"Spotify\" to return player state as text"), args: none),
  "spotify.next": Template(source: handler("tell application \"Spotify\" to next track", "return \"ok\""), args: none),
  "notes.new": Template(source: handler("tell application \"Notes\" to make new note with properties {name:(item 1 of argv), body:(item 2 of argv)}", "return \"ok\"")) { a in
    let t = try text(a, count: 2, max: [800, 20_000])
    return [t[0], escapeHtml(t[1])] // Notes reads the body as HTML
  },
  "reminders.new": Template(source: handler("tell application \"Reminders\" to tell default list to make new reminder with properties {name:(item 1 of argv), body:(item 2 of argv)}", "return \"ok\"")) { a in
    try text(a, count: 2, max: [800, 8_000])
  },
]) { a, _ in a }

enum Scripts {
  private static var compiled: [String: NSAppleScript] = [:] // main queue only

  /// Compiles every template (warm-up); returns how long it took.
  static func compileAll() throws -> Double {
    let t = DispatchTime.now().uptimeNanoseconds
    for name in TEMPLATES.keys { _ = try script(name) }
    return Double(DispatchTime.now().uptimeNanoseconds - t) / 1e6
  }

  private static func script(_ name: String) throws -> NSAppleScript {
    if let s = compiled[name] { return s }
    guard let template = TEMPLATES[name], let s = NSAppleScript(source: template.source) else { throw HostError.invalid("unknown template") }
    var error: NSDictionary?
    guard s.compileAndReturnError(&error) else { throw HostError("SCRIPT_COMPILE_FAILED", "Template \(name) did not compile.") }
    compiled[name] = s
    return s
  }

  static func run(_ params: Params) throws -> [String: Any] {
    guard let name = try params.string("template", max: 64), let template = TEMPLATES[name] else { throw HostError.invalid("unknown template") }
    let args = try template.args(try params.strings("args", maxCount: 4, maxEach: 20_000))
    let script = try script(name)
    let list = NSAppleEventDescriptor.list()
    for (i, a) in args.enumerated() { list.insert(NSAppleEventDescriptor(string: a), at: i + 1) }
    let event = NSAppleEventDescriptor(eventClass: AEEventClass(kCoreEventClass), eventID: AEEventID(kAEOpenApplication), targetDescriptor: nil, returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID))
    event.setParam(list, forKeyword: AEKeyword(keyDirectObject))
    var error: NSDictionary?
    let result = script.executeAppleEvent(event, error: &error)
    if let error {
      let number = (error[NSAppleScript.errorNumber] as? Int) ?? 0
      if number == -1743 { throw HostError("AUTOMATION_DENIED", "I’m not allowed to control that app. Allow it in System Settings, Privacy & Security, Automation.") }
      if number == -1712 { throw HostError("TIMEOUT", "The app took too long to answer.") }
      if number == -600 || number == -10810 { throw HostError("APP_NOT_RUNNING", "That app isn’t running.") }
      throw HostError("SCRIPT_FAILED", "The app didn’t do it (error \(number)).")
    }
    return ["value": result.stringValue ?? ""]
  }
}
