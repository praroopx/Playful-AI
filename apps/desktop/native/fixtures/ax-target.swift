import AppKit

// Test fixture for reze-host's Accessibility actions: a small window that never takes focus (accessory app,
// ordered front without activating). Pressing "Bump" counts up in the label and prints "bump N", so tests can prove
// an action ran exactly once. stdin commands make changes Reze did NOT cause (Cooperative Control tests):
// "window" opens another window, "focus" moves focus to the plain field. Quits when stdin closes.
final class Target: NSObject {
  let label = NSTextField(labelWithString: "count 0")
  var count = 0
  @objc func bump() { count += 1; label.stringValue = "count \(count)"; print("bump \(count)"); fflush(stdout) }
  var extra: [NSWindow] = []
  func openWindow() {
    let w = NSWindow(contentRect: NSRect(x: 400, y: 40, width: 220, height: 80), styleMask: [.titled], backing: .buffered, defer: false)
    w.title = "extra \(extra.count + 1)"; w.isReleasedWhenClosed = false; w.orderFrontRegardless(); extra.append(w)
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let target = Target()
let window = NSWindow(contentRect: NSRect(x: 40, y: 40, width: 320, height: 150), styleMask: [.titled], backing: .buffered, defer: false)
window.title = "reze-host test target"
let field = NSTextField(frame: NSRect(x: 20, y: 100, width: 280, height: 24)); field.placeholderString = "Plain field"
let secure = NSSecureTextField(frame: NSRect(x: 20, y: 70, width: 280, height: 24)); secure.placeholderString = "Password field"
let button = NSButton(title: "Bump", target: target, action: #selector(Target.bump)); button.frame = NSRect(x: 20, y: 30, width: 100, height: 30)
target.label.frame = NSRect(x: 140, y: 36, width: 160, height: 20)
field.setAccessibilityLabel("Plain field")
secure.setAccessibilityLabel("Password")
for v in [field, secure, button, target.label] { window.contentView!.addSubview(v) }
window.orderFrontRegardless()
Thread {
  while let line = readLine() {
    DispatchQueue.main.async {
      if line == "window" { target.openWindow() }
      if line == "focus" { window.makeFirstResponder(field) }
    }
  }
  DispatchQueue.main.async { exit(0) }
}.start()
print("ready \(getpid())")
fflush(stdout)
app.run()
