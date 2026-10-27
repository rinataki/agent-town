// Agent Town for macOS: a tiny native window around the local town page.
// Opening the app starts the town (if it isn't running); quitting the app
// closes it. Built locally by `agent-town app install`; no Xcode project.
//
// It also shows a floating widget: a small glass panel that stays above every
// app (and full-screen apps) with your citizens at a glance. It loads the same
// page with ?widget, which draws only the content; the glass, dragging and
// corner snapping live here.

import Cocoa
import QuartzCore
import WebKit

let bundleInfo = Bundle.main.infoDictionary ?? [:]
let nodePath = bundleInfo["AgentTownNode"] as? String ?? "/usr/local/bin/node"
let cliPath = bundleInfo["AgentTownCLI"] as? String ?? ""
let townHome = (NSHomeDirectory() as NSString).appendingPathComponent(".agent-town")

func runningPort() -> Int? {
    let file = (townHome as NSString).appendingPathComponent("server.json")
    guard let data = FileManager.default.contents(atPath: file),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let port = obj["port"] as? Int,
          let url = URL(string: "http://127.0.0.1:\(port)/api/ping") else { return nil }
    var ok = false
    let done = DispatchSemaphore(value: 0)
    var req = URLRequest(url: url, timeoutInterval: 1)
    req.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: req) { data, _, _ in
        if let data, let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any], j["app"] as? String == "agent-town" { ok = true }
        done.signal()
    }.resume()
    _ = done.wait(timeout: .now() + 1.5)
    return ok ? port : nil
}

func jsString(_ s: String) -> String {
    let data = try? JSONSerialization.data(withJSONObject: [s])
    let arr = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
    return String(arr.dropFirst().dropLast())
}

final class TownWebView: WKWebView {}

// The widget takes clicks even while another app is in front.
final class WidgetWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// A borderless panel that floats over everything and never takes focus from
// whatever you're typing in.
final class WidgetPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

// Same easing as the page: cubic-bezier(.2,0,0,1).
let townEase = CAMediaTimingFunction(controlPoints: 0.2, 0, 0, 1)
let widgetMargin: CGFloat = 12
let widgetRadius: CGFloat = 20

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: TownWebView!
    var port: Int?
    var closedFromPage = false

    // Floating widget state.
    var widget: WidgetPanel?
    var widgetWeb: WidgetWebView?
    var widgetSize = NSSize(width: 160, height: 40)
    var widgetOpen = false
    var widgetReady = false // the page has told us its size at least once
    var widgetCorner = UserDefaults.standard.string(forKey: "widgetCorner") ?? "tr"
    var widgetWanted = UserDefaults.standard.object(forKey: "widgetVisible") as? Bool ?? true
    var widgetMenuItem: NSMenuItem?
    var statusItem: NSStatusItem?
    var dragMonitor: Any?
    var dragStart = NSPoint.zero
    var dragOrigin = NSPoint.zero
    var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        buildStatusItem()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "agentTown")
        web = TownWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        if #available(macOS 13.3, *) { web.isInspectable = true }

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Agent Town"
        window.minSize = NSSize(width: 640, height: 480)
        window.contentView = web
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("AgentTownMain")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self, let panel = self.widget else { return }
            panel.setFrame(self.widgetFrame(self.widgetSize, corner: self.widgetCorner), display: true)
        }

        showMessage("Starting your town…", detail: "")
        DispatchQueue.global().async { self.startTown() }
    }

    func startTown() {
        if let p = runningPort() { return DispatchQueue.main.async { self.open(p) } }
        guard FileManager.default.isExecutableFile(atPath: nodePath), FileManager.default.fileExists(atPath: cliPath) else {
            return DispatchQueue.main.async {
                self.showMessage("Couldn't find Agent Town", detail: "Node or the agent-town CLI moved. Run <code>agent-town app install</code> again to rebuild this app.")
            }
        }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodePath)
        proc.arguments = [cliPath, "--no-open"]
        proc.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do { try proc.run() } catch {}
        proc.waitUntilExit() // the CLI starts the server in the background and returns
        for _ in 0..<60 {
            if let p = runningPort() { return DispatchQueue.main.async { self.open(p) } }
            Thread.sleep(forTimeInterval: 0.25)
        }
        DispatchQueue.main.async {
            self.showMessage("The town didn't start", detail: "See <code>~/.agent-town/server.log</code>, or try <code>agent-town</code> in a terminal.")
        }
    }

    func open(_ p: Int) {
        port = p
        web.load(URLRequest(url: URL(string: "http://127.0.0.1:\(p)/")!))
        openWidget(p)
    }

    func showMessage(_ title: String, detail: String) {
        web.loadHTMLString("""
        <html><body style="font:14px -apple-system,system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#f7f5f1;color:#2b2622;text-align:center">
        <div><div style="font-size:18px;font-weight:600">\(title)</div><p style="color:#8a817a">\(detail)</p></div></body></html>
        """, baseURL: nil)
    }

    // ---------- floating widget ----------

    func openWidget(_ p: Int) {
        if widget == nil {
            let panel = WidgetPanel(contentRect: NSRect(origin: .zero, size: widgetSize),
                                    styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            panel.level = .floating
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = true
            panel.hidesOnDeactivate = false
            panel.isReleasedWhenClosed = false
            panel.isMovable = false // we move it ourselves so it can snap to corners
            panel.acceptsMouseMovedEvents = true
            panel.animationBehavior = .none

            let config = WKWebViewConfiguration()
            config.userContentController.add(self, name: "agentTown")
            let wv = WidgetWebView(frame: NSRect(origin: .zero, size: widgetSize), configuration: config)
            wv.setValue(false, forKey: "drawsBackground") // see-through, so the glass shows
            wv.navigationDelegate = self
            wv.uiDelegate = self
            wv.autoresizingMask = [.width, .height]
            if #available(macOS 13.3, *) { wv.isInspectable = true }

            panel.contentView = makeGlass(around: wv)
            widget = panel
            widgetWeb = wv
        }
        widgetWeb?.load(URLRequest(url: URL(string: "http://127.0.0.1:\(p)/?widget")!))
    }

    // Liquid Glass on macOS 26 and later; the system vibrancy material before that.
    func makeGlass(around content: NSView) -> NSView {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView()
            glass.cornerRadius = widgetRadius
            glass.contentView = content
            return glass
        }
        #endif
        let v = NSVisualEffectView(frame: content.frame)
        v.material = .popover
        v.blendingMode = .behindWindow
        v.state = .active
        v.maskImage = roundedMask(widgetRadius)
        content.frame = v.bounds
        v.addSubview(content)
        return v
    }

    func roundedMask(_ r: CGFloat) -> NSImage {
        let d = r * 2 + 1
        let img = NSImage(size: NSSize(width: d, height: d), flipped: false) { rect in
            NSColor.black.setFill()
            NSBezierPath(roundedRect: rect, xRadius: r, yRadius: r).fill()
            return true
        }
        img.capInsets = NSEdgeInsets(top: r, left: r, bottom: r, right: r)
        img.resizingMode = .stretch
        return img
    }

    // Where the panel sits: a corner of the screen's usable area (below the
    // menu bar, beside the Dock), `widgetMargin` in from the edges.
    func widgetFrame(_ size: NSSize, corner: String, on screen: NSScreen? = nil) -> NSRect {
        let vf = (screen ?? widget?.screen ?? NSScreen.main)?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let x = corner.hasSuffix("l") ? vf.minX + widgetMargin : vf.maxX - widgetMargin - size.width
        let y = corner.hasPrefix("b") ? vf.minY + widgetMargin : vf.maxY - widgetMargin - size.height
        return NSRect(x: x, y: y, width: size.width, height: size.height)
    }

    func moveWidget(to f: NSRect, duration: Double) {
        guard let panel = widget else { return }
        if reduceMotion || !panel.isVisible {
            panel.setFrame(f, display: true)
            panel.invalidateShadow()
            return
        }
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = duration
            ctx.timingFunction = townEase
            panel.animator().setFrame(f, display: true)
        }, completionHandler: { panel.invalidateShadow() })
    }

    // The page measured itself. Expanding grows the glass out of the pill's
    // corner (0.24s); collapsing and count changes are quicker (0.18s).
    func resizeWidget(to size: NSSize, opening: Bool) {
        guard let panel = widget else { return }
        widgetSize = size
        let f = widgetFrame(size, corner: widgetCorner)
        if !widgetReady {
            widgetReady = true
            panel.setFrame(f, display: true)
            tellWidgetCorner()
            setWidgetVisible(widgetWanted && !NSApp.isActive)
            return
        }
        moveWidget(to: f, duration: opening ? 0.24 : 0.18)
    }

    func setWidgetVisible(_ on: Bool) {
        guard let panel = widget, widgetReady else { return }
        if on {
            if !panel.isVisible { panel.alphaValue = 0; panel.orderFrontRegardless() }
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = reduceMotion ? 0.12 : 0.2
                panel.animator().alphaValue = 1
            }
        } else if panel.isVisible {
            NSAnimationContext.runAnimationGroup({ ctx in
                ctx.duration = reduceMotion ? 0.12 : 0.15
                panel.animator().alphaValue = 0
            }, completionHandler: { if panel.alphaValue == 0 { panel.orderOut(nil) } })
        }
    }

    func tellWidgetCorner() {
        widgetWeb?.evaluateJavaScript("window.agentTownWidgetCorner ? window.agentTownWidgetCorner(\(jsString(widgetCorner))) : false", completionHandler: nil)
    }

    // The page asks to drag (after the pointer moves 4px on the pill or header).
    // Follow the mouse until it's released, then glide to the nearest corner.
    func beginWidgetDrag() {
        guard let panel = widget, dragMonitor == nil, NSEvent.pressedMouseButtons & 1 == 1 else { return }
        dragStart = NSEvent.mouseLocation
        dragOrigin = panel.frame.origin
        dragMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) { [weak self] e in
            guard let self else { return e }
            if e.type == .leftMouseUp { self.endWidgetDrag(); return e }
            let p = NSEvent.mouseLocation
            panel.setFrameOrigin(NSPoint(x: self.dragOrigin.x + p.x - self.dragStart.x, y: self.dragOrigin.y + p.y - self.dragStart.y))
            return e
        }
    }

    func endWidgetDrag() {
        guard let m = dragMonitor, let panel = widget else { return }
        NSEvent.removeMonitor(m)
        dragMonitor = nil
        let mid = NSPoint(x: panel.frame.midX, y: panel.frame.midY)
        let screen = NSScreen.screens.first { $0.frame.contains(mid) } ?? panel.screen ?? NSScreen.main
        guard let vf = screen?.visibleFrame else { return }
        widgetCorner = (mid.y > vf.midY ? "t" : "b") + (mid.x > vf.midX ? "r" : "l")
        UserDefaults.standard.set(widgetCorner, forKey: "widgetCorner")
        tellWidgetCorner()
        moveWidget(to: widgetFrame(widgetSize, corner: widgetCorner, on: screen), duration: 0.28)
    }

    // A face (or Show / Open town) in the widget: bring the town forward on that citizen.
    func focusTown(_ id: String?) {
        if window.isMiniaturized { window.deminiaturize(nil) }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        if let id { web.evaluateJavaScript("window.agentTownFocus ? window.agentTownFocus(\(jsString(id))) : false", completionHandler: nil) }
    }

    @objc func toggleWidget(_ sender: Any?) {
        widgetWanted.toggle()
        UserDefaults.standard.set(widgetWanted, forKey: "widgetVisible")
        widgetMenuItem?.state = widgetWanted ? .on : .off
        setWidgetVisible(widgetWanted)
    }

    // A menu bar icon that shows or hides the widget from any app, with how many need you.
    func buildStatusItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let b = item.button {
            b.image = NSImage(systemSymbolName: "building.2", accessibilityDescription: "Agent Town")
            b.imagePosition = .imageLeft
            b.target = self
            b.action = #selector(toggleWidget(_:))
            b.toolTip = "Show or hide the Agent Town widget"
        }
        statusItem = item
    }

    // The widget duplicates the right panel, so it steps aside while the town
    // itself is in front and comes back when you switch to another app.
    func applicationDidBecomeActive(_ note: Notification) { setWidgetVisible(false) }
    func applicationDidResignActive(_ note: Notification) { if widgetWanted { setWidgetVisible(true) } }

    // ---------- web views ----------

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === widgetWeb { tellWidgetCorner() }
    }

    // Links to other sites open in your normal browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, let host = url.host, !["127.0.0.1", "localhost"].contains(host), url.scheme?.hasPrefix("http") == true {
            NSWorkspace.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, createWebViewWith config: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { NSWorkspace.shared.open(url) }
        return nil
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        a.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }

    // Messages from the page. "closed": the page's "Close town" button already
    // stopped the server; just quit. {widget: …}: the floating widget.
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.body as? String == "closed" { closedFromPage = true; NSApp.terminate(nil); return }
        guard let m = message.body as? [String: Any], let kind = m["widget"] as? String else { return }
        switch kind {
        case "size":
            let w = (m["w"] as? NSNumber)?.doubleValue ?? 160, h = (m["h"] as? NSNumber)?.doubleValue ?? 40
            let open = (m["open"] as? NSNumber)?.boolValue ?? false
            let opening = open && !widgetOpen
            widgetOpen = open
            resizeWidget(to: NSSize(width: min(max(w, 40), 480), height: min(max(h, 40), 720)), opening: opening)
        case "drag": beginWidgetDrag()
        case "dragEnd": endWidgetDrag()
        case "open": focusTown(m["id"] as? String)
        case "need":
            let n = (m["n"] as? NSNumber)?.intValue ?? 0
            statusItem?.button?.title = n > 0 ? " \(n)" : ""
        default: break
        }
    }

    // Closing the town window quits, like before (the widget alone doesn't keep the app open).
    func windowWillClose(_ note: Notification) {
        if (note.object as? NSWindow) === window { NSApp.terminate(nil) }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

    // Quitting the app closes the town.
    func applicationWillTerminate(_ note: Notification) {
        guard !closedFromPage, let p = port ?? runningPort(), let url = URL(string: "http://127.0.0.1:\(p)/api/shutdown") else { return }
        var req = URLRequest(url: url, timeoutInterval: 1)
        req.httpMethod = "POST"
        req.setValue("1", forHTTPHeaderField: "X-Agent-Town")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = "{}".data(using: .utf8)
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: req) { _, _, _ in done.signal() }.resume()
        _ = done.wait(timeout: .now() + 1.5)
    }

    // ⌘V anywhere outside a text field parks the copied link in town;
    // otherwise it's a normal paste.
    @objc func parkOrPaste(_ sender: Any?) {
        let text = NSPasteboard.general.string(forType: .string) ?? ""
        web.evaluateJavaScript("window.agentTownPaste ? window.agentTownPaste(\(jsString(text))) : false") { result, _ in
            if (result as? Bool) != true { NSApp.sendAction(#selector(NSText.paste(_:)), to: nil, from: sender) }
        }
    }

    // Agent Town > Check for Updates… asks the page, which asks the server.
    @objc func checkForUpdates(_ sender: Any?) {
        web.evaluateJavaScript("window.agentTownCheckUpdates ? window.agentTownCheckUpdates() : false") { result, _ in
            if (result as? Bool) != true {
                let a = NSAlert(); a.messageText = "Couldn't check for updates"
                a.informativeText = "The town isn't open yet. Try again in a moment, or run agent-town update in a terminal."
                a.beginSheetModal(for: self.window) { _ in }
            }
        }
    }

    @objc func reload(_ sender: Any?) { if let p = port { open(p) } else { web.reload() } }
    @objc func replayIntro(_ sender: Any?) { if let p = port, let u = URL(string: "http://127.0.0.1:\(p)/?intro") { web.load(URLRequest(url: u)) } }
    @objc func openInBrowser(_ sender: Any?) { if let p = port, let u = URL(string: "http://127.0.0.1:\(p)/") { NSWorkspace.shared.open(u) } }

    func buildMenu() {
        let main = NSMenu()
        func item(_ title: String, _ action: Selector?, _ key: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key); i.keyEquivalentModifierMask = mods; return i
        }
        let appMenu = NSMenu()
        appMenu.addItem(item("About Agent Town", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""))
        appMenu.addItem(item("Check for Updates…", #selector(checkForUpdates(_:)), ""))
        appMenu.addItem(.separator())
        appMenu.addItem(item("Hide Agent Town", #selector(NSApplication.hide(_:)), "h"))
        appMenu.addItem(item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]))
        appMenu.addItem(.separator())
        appMenu.addItem(item("Quit Agent Town", #selector(NSApplication.terminate(_:)), "q"))
        let edit = NSMenu(title: "Edit")
        edit.addItem(item("Undo", Selector(("undo:")), "z"))
        edit.addItem(item("Redo", Selector(("redo:")), "z", [.command, .shift]))
        edit.addItem(.separator())
        edit.addItem(item("Cut", #selector(NSText.cut(_:)), "x"))
        edit.addItem(item("Copy", #selector(NSText.copy(_:)), "c"))
        edit.addItem(item("Paste", #selector(parkOrPaste(_:)), "v"))
        edit.addItem(item("Select All", #selector(NSText.selectAll(_:)), "a"))
        let view = NSMenu(title: "View")
        view.addItem(item("Reload", #selector(reload(_:)), "r"))
        view.addItem(item("Replay Loading Screen", #selector(replayIntro(_:)), ""))
        view.addItem(item("Open in Browser", #selector(openInBrowser(_:)), "o", [.command, .shift]))
        view.addItem(.separator())
        let w = item("Floating Widget", #selector(toggleWidget(_:)), "t", [.command, .option])
        w.state = widgetWanted ? .on : .off
        widgetMenuItem = w
        view.addItem(w)
        let win = NSMenu(title: "Window")
        win.addItem(item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"))
        win.addItem(item("Close", #selector(NSWindow.performClose(_:)), "w"))
        for (title, sub) in [("Agent Town", appMenu), ("Edit", edit), ("View", view), ("Window", win)] {
            let top = NSMenuItem(title: title, action: nil, keyEquivalent: ""); top.submenu = sub; main.addItem(top)
        }
        NSApp.mainMenu = main
        NSApp.windowsMenu = win
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
