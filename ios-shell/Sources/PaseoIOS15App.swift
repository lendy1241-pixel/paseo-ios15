import SwiftUI
import UIKit
import WebKit

@main
struct PaseoIOS15App: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }
}

struct ContentView: View {
    @AppStorage("paseo_server_url") private var savedURL: String = ""
    @State private var inputURL: String = ""
    @State private var showSettings: Bool = false
    @State private var reloadTrigger: UUID = UUID()

    var body: some View {
        ZStack {
            Color(red: 24/255, green: 27/255, blue: 26/255)
                .ignoresSafeArea()

            if let url = URL(string: savedURL), !savedURL.isEmpty {
                PaseoWebView(url: url, reloadTrigger: reloadTrigger) {
                    inputURL = savedURL
                    showSettings = true
                }
                .ignoresSafeArea(.container, edges: .bottom)
            } else {
                setupView
            }
        }
        .sheet(isPresented: $showSettings) {
            settingsSheet
        }
        .onAppear {
            inputURL = savedURL.isEmpty ? "http://192.168.0.103:6789" : savedURL
        }
    }

    private var setupView: some View {
        VStack(spacing: 20) {
            Text("Paseo iOS 15")
                .font(.title.bold())
                .foregroundColor(.white)

            Text("请输入电脑端 paseo-ios15-compat 代理地址\n（例如 http://192.168.0.103:6789 或公网 HTTPS 地址）")
                .font(.footnote)
                .foregroundColor(.gray)
                .multilineTextAlignment(.center)

            TextField("http://192.168.0.103:6789", text: $inputURL)
                .textInputAutocapitalization(.never)
                .disableAutocorrection(true)
                .keyboardType(.URL)
                .padding(12)
                .background(Color.white.opacity(0.1))
                .cornerRadius(10)
                .foregroundColor(.white)

            Button(action: applyURL) {
                Text("连接")
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(12)
                    .background(Color.blue)
                    .foregroundColor(.white)
                    .cornerRadius(10)
            }

            Text("提示：进入界面后，双指长按屏幕 0.8 秒可随时切换地址或刷新")
                .font(.caption2)
                .foregroundColor(.gray)
        }
        .padding(24)
    }

    private var settingsSheet: some View {
        NavigationView {
            Form {
                Section(header: Text("服务器地址")) {
                    TextField("http://192.168.0.103:6789", text: $inputURL)
                        .textInputAutocapitalization(.never)
                        .disableAutocorrection(true)
                        .keyboardType(.URL)
                }

                Section {
                    Button("保存并打开") {
                        applyURL()
                        showSettings = false
                    }
                    Button("刷新当前页面") {
                        reloadTrigger = UUID()
                        showSettings = false
                    }
                    Button("清除浏览器缓存与 Cookie", role: .destructive) {
                        clearWebData()
                        reloadTrigger = UUID()
                        showSettings = false
                    }
                }
            }
            .navigationTitle("Paseo iOS 15 设置")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { showSettings = false }
                }
            }
        }
    }

    private func applyURL() {
        var trimmed = inputURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty && !trimmed.contains("://") {
            trimmed = "http://" + trimmed
        }
        savedURL = trimmed
        reloadTrigger = UUID()
    }

    private func clearWebData() {
        let store = WKWebsiteDataStore.default()
        store.fetchDataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes()) { records in
            store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), for: records, completionHandler: {})
        }
    }
}

struct PaseoWebView: UIViewRepresentable {
    let url: URL
    let reloadTrigger: UUID
    let onOpenSettings: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onOpenSettings: onOpenSettings)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 24/255, green: 27/255, blue: 26/255, alpha: 1)
        webView.scrollView.backgroundColor = webView.backgroundColor
        webView.scrollView.bounces = false
        webView.allowsBackForwardNavigationGestures = false

        // Two-finger long press (0.8s) opens server settings sheet
        let press = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleTwoFingerPress(_:)))
        press.numberOfTouchesRequired = 2
        press.minimumPressDuration = 0.8
        webView.addGestureRecognizer(press)

        context.coordinator.lastReloadTrigger = reloadTrigger
        context.coordinator.lastLoadedURL = url
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        if context.coordinator.lastReloadTrigger != reloadTrigger || context.coordinator.lastLoadedURL != url {
            context.coordinator.lastReloadTrigger = reloadTrigger
            context.coordinator.lastLoadedURL = url
            webView.load(URLRequest(url: url))
        }
    }

    class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let onOpenSettings: () -> Void
        var lastReloadTrigger: UUID?
        var lastLoadedURL: URL?

        init(onOpenSettings: @escaping () -> Void) {
            self.onOpenSettings = onOpenSettings
        }

        @objc func handleTwoFingerPress(_ gesture: UILongPressGestureRecognizer) {
            if gesture.state == .began {
                onOpenSettings()
            }
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if navigationAction.targetFrame == nil, let targetURL = navigationAction.request.url {
                webView.load(URLRequest(url: targetURL))
            }
            return nil
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            let escaped = error.localizedDescription.replacingOccurrences(of: "<", with: "&lt;")
            let html = """
            <html><body style="background:#181B1A;color:#eee;font-family:-apple-system;padding:32px;">
            <h3>无法连接到 Paseo 代理</h3>
            <p style="color:#aaa;">\(escaped)</p>
            <p style="color:#888;font-size:13px;">双指长按屏幕 0.8 秒可修改服务器地址或刷新。</p>
            </body></html>
            """
            webView.loadHTMLString(html, baseURL: nil)
        }
    }
}
