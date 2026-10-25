// Agent Town for macOS: a tiny native window around the local town page.
// Opening the app starts the town (if it isn't running); quitting the app
// closes it. Built locally by `agent-town app install`; no Xcode project.

import Cocoa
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

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: TownWebView!
    var port: Int?
    var closedFromPage = false

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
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
        window.center()
        window.setFrameAutosaveName("AgentTownMain")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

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
    }

    func showMessage(_ title: String, detail: String) {
        web.loadHTMLString("""
        <html><body style="font:14px -apple-system,system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#f7f5f1;color:#2b2622;text-align:center">
        <div><div style="font-size:18px;font-weight:600">\(title)</div><p style="color:#8a817a">\(detail)</p></div></body></html>
        """, baseURL: nil)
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

    // The page's "Close town" button already stopped the server; just quit.
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.body as? String == "closed" { closedFromPage = true; NSApp.terminate(nil) }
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
