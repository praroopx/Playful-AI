import AppKit
import ApplicationServices
import Carbon
import CoreGraphics
import Foundation

// Cooperative Control, P1 (hybrid design from the P0/P0b spikes). While a run is armed, notices that a PERSON is
// acting on Reze's target app and latches: the first activity is reported once and every mutating job that has not
// started fails with INTERRUPTED until the main process clears it (only on the user's explicit Continue).
//
// Primary: Accessibility notifications from the target pid only (measured 2–10 ms; no new permission). The callback
// maps the notification NAME to a kind and reads nothing from the element: no values, titles or text.
// Backstop: the system's per-type "seconds since the last input" counters, polled every 50 ms, counted only while
// the target app is in front (they update on a ~0.5 s tick, P0). They reveal THAT an input happened, never which
// key or where.
// Reze's own actions fire the same AX notifications (P0b): mutating host methods open an "own" window and
// notifications inside it are ignored. The counters are never suppressed (Reze's actions make no input events).
//
// Privacy: no event tap, no key codes or characters, no pointer coordinates, nothing stored or logged.

/// Everything an activity event may say. No associated values, by design: an event cannot carry content.
enum ActivityKind: String {
  case focus, window, value, app, click, scroll, key, gone
  case secureInput = "secure-input", screenLocked = "screen-locked", sleep, session
}

final class Monitor {
  static let shared = Monitor()
  private let lock = NSLock()
  private var thread: Thread?
  private var runLoop: CFRunLoop?
  private var observer: AXObserver?
  private var appElement: AXUIElement?
  private var targetPid: pid_t = 0
  private var armed = false
  private var latched = false
  private var ownDepth = 0
  private var ownUntil: UInt64 = 0
  private var timer: Timer?
  private var lastCounters: [CGEventType: Double] = [:]
  private var armedAt: Double = 0          // uptime seconds of the last watch
  private var targetFrontAtArm = true
  private var secureWasOn = false

  private static let NOTIFICATIONS: [(String, ActivityKind)] = [
    (kAXFocusedUIElementChangedNotification, .focus), (kAXFocusedWindowChangedNotification, .window),
    (kAXMainWindowChangedNotification, .window), (kAXWindowCreatedNotification, .window),
    (kAXUIElementDestroyedNotification, .window), (kAXValueChangedNotification, .value),
    (kAXApplicationActivatedNotification, .app), (kAXApplicationDeactivatedNotification, .app),
  ]
  private static let COUNTERS: [(CGEventType, ActivityKind)] = [
    (.leftMouseDown, .click), (.rightMouseDown, .click), (.otherMouseDown, .click), (.scrollWheel, .scroll), (.keyDown, .key),
  ]

  private init() {
    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: nil) { _ in Monitor.shared.human(.sleep) }
    ws.addObserver(forName: NSWorkspace.screensDidSleepNotification, object: nil, queue: nil) { _ in Monitor.shared.human(.sleep) }
    ws.addObserver(forName: NSWorkspace.sessionDidResignActiveNotification, object: nil, queue: nil) { _ in Monitor.shared.human(.session) }
    ws.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: nil) { note in
      let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
      if let app, app.processIdentifier == Monitor.shared.currentTarget { Monitor.shared.human(.gone) }
    }
    DistributedNotificationCenter.default().addObserver(forName: NSNotification.Name("com.apple.screenIsLocked"), object: nil, queue: nil) { _ in Monitor.shared.human(.screenLocked) }
  }

  private var currentTarget: pid_t { lock.lock(); defer { lock.unlock() }; return armed ? targetPid : 0 }
  /// True after a person acted, until clear. Mutating jobs check this (Job.check).
  var isLatched: Bool { lock.lock(); defer { lock.unlock() }; return latched }

  // MARK: Reze's own actions

  /// A mutating host method is about to act: notifications until `endOwn` (plus grace) are Reze's.
  func beginOwn() { lock.lock(); ownDepth += 1; lock.unlock() }
  func endOwn(graceMs: Int) {
    lock.lock()
    ownDepth = max(0, ownDepth - 1)
    ownUntil = max(ownUntil, DispatchTime.now().uptimeNanoseconds + UInt64(graceMs) * 1_000_000)
    lock.unlock()
  }
  private func isOwnNow() -> Bool { lock.lock(); defer { lock.unlock() }; return ownDepth > 0 || DispatchTime.now().uptimeNanoseconds <= ownUntil }

  // MARK: Arming

  /// Watches `pid` (re-targets if already armed). `clear` resets the latch: only at run start and on the user's Continue.
  func watch(pid: pid_t, clear: Bool) throws {
    guard AXIsTrusted() else { throw HostError("ACCESSIBILITY_DENIED", "I need the Accessibility permission to notice when you take over.", retry: "safe") }
    startThreadIfNeeded()
    var failure: HostError?
    let done = DispatchSemaphore(value: 0)
    perform {
      self.detachObserver()
      var obs: AXObserver?
      let callback: AXObserverCallback = { _, _, name, _ in Monitor.shared.notification(name as String) }
      guard AXObserverCreate(pid, callback, &obs) == .success, let obs else { failure = HostError("MONITOR_FAILED", "I can’t watch that app.", retry: "safe"); done.signal(); return }
      let app = AXUIElementCreateApplication(pid)
      var registered = 0
      for (name, _) in Monitor.NOTIFICATIONS where AXObserverAddNotification(obs, app, name as CFString, nil) == .success { registered += 1 }
      guard registered > 0 else { failure = HostError("MONITOR_FAILED", "That app doesn’t report changes I can watch.", retry: "safe"); done.signal(); return }
      CFRunLoopAddSource(self.runLoop, AXObserverGetRunLoopSource(obs), .defaultMode)
      self.lock.lock()
      let inFront = Monitor.isFront(app)
      self.observer = obs; self.appElement = app; self.targetPid = pid; self.armed = true
      self.armedAt = Monitor.uptime(); self.targetFrontAtArm = inFront
      if clear { self.latched = false }
      self.lastCounters = [:]
      for (t, _) in Monitor.COUNTERS { self.lastCounters[t] = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: t) }
      self.secureWasOn = IsSecureEventInputEnabled()
      self.lock.unlock()
      if self.timer == nil {
        let t = Timer(timeInterval: 0.05, repeats: true) { _ in Monitor.shared.poll() }
        RunLoop.current.add(t, forMode: .default)
        self.timer = t
      }
      done.signal()
    }
    done.wait()
    if let failure { throw failure }
  }

  func stop() {
    guard thread != nil else { return }
    let done = DispatchSemaphore(value: 0)
    perform {
      self.detachObserver()
      self.timer?.invalidate(); self.timer = nil
      // Disarming ends the run: the latch is reset too, so the next task does not start "taken over".
      self.lock.lock(); self.armed = false; self.targetPid = 0; self.latched = false; self.lock.unlock()
      done.signal()
    }
    done.wait()
  }

  // MARK: Detection

  private func notification(_ name: String) {
    guard let kind = Monitor.NOTIFICATIONS.first(where: { $0.0 == name })?.1 else { return }
    if isOwnNow() { return } // Reze's own action caused it (P0b: ≤ 0.1 ms after the action)
    human(kind)
  }

  /// The backstop: an input counter went down (a new input of that type) while the target app is in front.
  private func poll() {
    lock.lock(); let app = appElement; let isArmed = armed; let pid = targetPid; lock.unlock()
    guard isArmed, let app else { return }
    // System states, polled because a plain (non-NSApplication) process may never get NSWorkspace's notifications.
    if kill(pid, 0) != 0 && errno == ESRCH { human(.gone); return }
    if let session = CGSessionCopyCurrentDictionary() as? [String: Any] {
      if (session["CGSSessionScreenIsLocked"] as? Bool) == true { human(.screenLocked); return }
      if (session[kCGSessionOnConsoleKey as String] as? Bool) == false { human(.session); return }
    }
    let secure = IsSecureEventInputEnabled()
    lock.lock(); let turnedOn = secure && !secureWasOn; secureWasOn = secure; lock.unlock()
    if turnedOn { human(.secureInput) }
    let targetInFront = Monitor.isFront(app)
    lock.lock(); let armedAt = self.armedAt, frontAtArm = targetFrontAtArm; lock.unlock()
    for (type, kind) in Monitor.COUNTERS {
      let now = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: type)
      lock.lock(); let previous = lastCounters[type] ?? now; lastCounters[type] = now; lock.unlock()
      guard now + 0.0005 < previous && targetInFront else { continue }
      if Monitor.beforeArming(age: now, at: Monitor.uptime(), armedAt: armedAt, targetFrontAtArm: frontAtArm) { continue }
      human(kind); return
    }
  }

  /// The ONE attribute the monitor reads: is the target app in front? Never a value, title or text.
  static func isFront(_ app: AXUIElement) -> Bool {
    var front: CFTypeRef?
    return AXUIElementCopyAttributeValue(app, kAXFrontmostAttribute as CFString, &front) == .success && (front as? Bool) == true
  }

  static func uptime() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e9 }

  /// Pre-arm false pause (P3 closure, option C). The counters date an input to the START of the ~500 ms system tick
  /// it fell in (measured: the age read at the update is always ~0.5 s), so input just before and just after arming
  /// can look the same. When the target was NOT in front at arming (the person was elsewhere, such as typing into
  /// the notch), an input whose tick began before arming is taken as theirs elsewhere and ignored. When the target
  /// WAS in front, it still counts: a false pause is safe, a missed person is not.
  static func beforeArming(age: Double, at now: Double, armedAt: Double, targetFrontAtArm: Bool) -> Bool {
    !targetFrontAtArm && now - age < armedAt - 0.01
  }

  /// A person acted: latch, and report it once (edge-triggered: nothing more until clear).
  func human(_ kind: ActivityKind) {
    lock.lock()
    guard armed, !latched else { lock.unlock(); return }
    latched = true
    lock.unlock()
    emit(kind)
  }

  /// The ONLY way activity leaves the host: a kind and a coarse time (rounded to 100 ms). Nothing else, ever.
  private func emit(_ kind: ActivityKind) {
    let ms = Int(DispatchTime.now().uptimeNanoseconds / 1_000_000)
    Out.send(["event": "activity", "kind": kind.rawValue, "at": ms - ms % 100])
  }

  // MARK: Run loop

  private func startThreadIfNeeded() {
    guard thread == nil else { return }
    let ready = DispatchSemaphore(value: 0)
    let t = Thread {
      self.runLoop = CFRunLoopGetCurrent()
      // A port keeps the run loop alive between observers and timers.
      RunLoop.current.add(NSMachPort(), forMode: .default)
      ready.signal()
      RunLoop.current.run()
    }
    t.name = "reze.monitor"
    t.start()
    ready.wait()
    thread = t
  }

  private func perform(_ block: @escaping () -> Void) {
    CFRunLoopPerformBlock(runLoop, CFRunLoopMode.defaultMode.rawValue, block)
    CFRunLoopWakeUp(runLoop)
  }

  private func detachObserver() {
    if let obs = observer { CFRunLoopRemoveSource(runLoop, AXObserverGetRunLoopSource(obs), .defaultMode) }
    lock.lock(); observer = nil; appElement = nil; lock.unlock()
  }
}
