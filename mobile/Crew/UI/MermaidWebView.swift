import SwiftUI
import WebKit

struct MermaidWebView: UIViewRepresentable {
    let source: String
    let darkMode: Bool
    let conversion: Conversion?
    let onRender: (String, MermaidRenderState) -> Void
    let onConvert: (Result<JSON, YardError>) -> Void

    struct Conversion: Equatable {
        let id = UUID()
        let source: String
    }

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.allowsLinkPreview = false
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.contentInsetAdjustmentBehavior = .never
        context.coordinator.load(view)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.onRender = onRender
        context.coordinator.onConvert = onConvert
        context.coordinator.update(Request(source: source, darkMode: darkMode), conversion: conversion, in: view)
    }

    struct Request: Equatable {
        let source: String
        let darkMode: Bool
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        var onRender: ((String, MermaidRenderState) -> Void)?
        var onConvert: ((Result<JSON, YardError>) -> Void)?
        private var conversion: Conversion?
        private let page = Bundle.main.url(forResource: "CrewMermaid", withExtension: "html")
        private var loaded = false
        private var pending: Request?
        private var requested: Request?
        private var rendering: Task<Void, Never>?

        func load(_ view: WKWebView) {
            guard let page else {
                Task { unavailable() }
                return
            }
            view.loadFileURL(page, allowingReadAccessTo: page)
        }

        func update(_ request: Request, conversion: Conversion?, in view: WKWebView) {
            pending = request
            render(in: view)
            if loaded, let conversion, conversion != self.conversion {
                self.conversion = conversion
                convert(conversion, in: view)
            }
        }

        private func unavailable() {
            if let pending { onRender?(pending.source, .unavailable) }
        }

        private func convert(_ request: Conversion, in view: WKWebView) {
            Task { [weak self, weak view] in
                guard let view else { return }
                let result: Result<JSON, YardError>
                do {
                    let reply = try await view.callAsyncJavaScript(
                        "return convertDiagram(source)", arguments: ["source": request.source],
                        in: nil, contentWorld: .page
                    )
                    let value = JSON(any: reply ?? NSNull())
                    let graph = value["graph"]
                    if !graph["nodes"].list.isEmpty, graph["edges"].array != nil {
                        result = .success(graph)
                    } else {
                        result = .failure(YardError(value["detail"].string ?? "This diagram has no board nodes."))
                    }
                } catch {
                    result = .failure(YardError("The diagram could not be converted."))
                }
                guard self?.conversion == request else { return }
                self?.onConvert?(result)
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            loaded = true
            render(in: webView)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
            unavailable()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
            unavailable()
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            unavailable()
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction
        ) async -> WKNavigationActionPolicy {
            let isPage = navigationAction.request.url?.standardizedFileURL == page?.standardizedFileURL
            return isPage && navigationAction.targetFrame?.isMainFrame == true ? .allow : .cancel
        }

        private func render(in view: WKWebView) {
            guard loaded, let pending, pending != requested else { return }
            requested = pending
            rendering?.cancel()
            rendering = Task { [weak self, weak view] in
                guard let view, !Task.isCancelled else { return }
                self?.onRender?(pending.source, .drawing)
                try? await Task.sleep(for: .milliseconds(180))
                guard !Task.isCancelled else { return }
                let state: MermaidRenderState
                do {
                    let result = try await view.callAsyncJavaScript(
                        "return renderDiagram(source, darkMode)",
                        arguments: ["source": pending.source, "darkMode": pending.darkMode],
                        in: nil, contentWorld: .page
                    )
                    state = MermaidRenderState(JSON(any: result ?? NSNull()))
                } catch {
                    state = .unavailable
                }
                if !Task.isCancelled { self?.onRender?(pending.source, state) }
            }
        }
    }
}
