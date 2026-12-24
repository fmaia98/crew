import SwiftUI

struct MermaidArtifactView: View {
    let reference: ArtifactReference
    let yard: Yard
    let openArtifact: (String) -> Void
    @Environment(\.colorScheme) private var colorScheme
    @State private var result: Result<MermaidDocument, YardError>?
    @State private var tab = Tab.diagram
    @State private var draft: String?
    @State private var renderedSource: String?
    @State private var renderState = MermaidRenderState.drawing
    @State private var retry = 0
    @State private var busy = false
    @State private var conversion: MermaidWebView.Conversion?
    @State private var notice: String?
    @FocusState private var sourceFocused: Bool

    private enum Tab: String, CaseIterable, Identifiable {
        case diagram = "Diagram", source = "Source", split = "Split"
        var id: Self { self }
    }

    private struct LoadRequest: Equatable {
        let reference: ArtifactReference
        let attempt: Int
    }

    private var latest: ArtifactReference {
        for item in yard.items(reference.sessionId) {
            if case .artifact(_, let updated, _) = item,
               updated.id == reference.id, updated.sessionId == reference.sessionId { return updated }
        }
        return reference
    }

    var body: some View {
        let request = LoadRequest(reference: latest, attempt: retry)
        Group {
            switch result {
            case .success(let document):
                viewer(document)
            case .failure(let error):
                ContentUnavailableView {
                    Label("Couldn’t open Mermaid diagram", systemImage: "arrow.triangle.branch")
                } description: {
                    Text(error.message)
                } actions: {
                    Button("Retry") { retry += 1 }
                }
            case nil:
                ProgressView("Loading diagram")
            }
        }
        .task(id: request) {
            let reply = await yard.loadArtifact(request.reference)
            guard !Task.isCancelled else { return }
            result = reply.flatMap { artifact in
                if let document = MermaidDocument(artifact) {
                    if draft == document.source { draft = nil }
                    return .success(document)
                }
                return .failure(YardError("This artifact has no Mermaid source."))
            }
        }
    }

    private func viewer(_ document: MermaidDocument) -> some View {
        let source = draft ?? document.source
        return VStack(spacing: 12) {
            Picker("Mermaid view", selection: $tab) {
                ForEach(Tab.allCases) { choice in Text(choice.rawValue).tag(choice) }
            }
            .pickerStyle(.segmented)

            HStack {
                Button("Open as board", systemImage: "point.3.connected.trianglepath.dotted") {
                    notice = nil
                    busy = true
                    conversion = MermaidWebView.Conversion(source: source)
                    sourceFocused = false
                }
                .disabled(busy || renderedSource != source || renderState != .ready(canConvert: true))
                Spacer()
                if busy { ProgressView().controlSize(.small) }
                Button("Save") { save(source, from: document) }
                    .buttonStyle(.borderedProminent)
                    .disabled(busy || source == document.source || document.reference.revision != latest.revision)
            }

            if let notice {
                Label(notice, systemImage: "exclamationmark.triangle")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if renderedSource == source, !source.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
               case .failed(let detail, let line, let hasPreview) = renderState {
                parseError(detail: detail, line: line, hasPreview: hasPreview)
            }

            panes(document, source: source)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .onChange(of: tab) { _, value in if value == .diagram { sourceFocused = false } }
    }

    private func panes(_ document: MermaidDocument, source: String) -> some View {
        GeometryReader { geometry in
            let gap: CGFloat = 12
            let split = tab == .split
            let wide = geometry.size.width >= 640
            let width = split && wide ? max(0, (geometry.size.width - gap) / 2) : geometry.size.width
            let height = split && !wide ? max(0, (geometry.size.height - gap) / 2) : geometry.size.height
            ZStack(alignment: .topLeading) {
                preview(source)
                    .frame(width: width, height: height)
                    .opacity(tab == .source ? 0 : 1)
                    .allowsHitTesting(tab != .source)
                    .accessibilityHidden(tab == .source)

                TextEditor(text: Binding(
                    get: { draft ?? document.source },
                    set: { value in
                        draft = value
                        notice = nil
                    }
                ))
                .font(.system(.body, design: .monospaced))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .scrollContentBackground(.hidden)
                .padding(8)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 19))
                .focused($sourceFocused)
                .accessibilityIdentifier("mermaid-source")
                .frame(width: width, height: height)
                .offset(x: split && wide ? width + gap : 0, y: split && !wide ? height + gap : 0)
                .opacity(tab == .diagram ? 0 : 1)
                .allowsHitTesting(tab != .diagram)
                .accessibilityHidden(tab == .diagram)
            }
        }
    }

    private func preview(_ source: String) -> some View {
        let empty = source.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return ZStack(alignment: .bottomTrailing) {
            MermaidWebView(source: source, darkMode: colorScheme == .dark, conversion: conversion,
                           onRender: { source, state in
                               renderedSource = source
                               renderState = state
                           }, onConvert: convert)
                .clipShape(RoundedRectangle(cornerRadius: 19))
                .opacity(empty ? 0 : 1)
                .accessibilityHidden(empty)
            if empty {
                ContentUnavailableView("Empty Mermaid diagram", systemImage: "arrow.triangle.branch",
                                       description: Text("Enter Mermaid source to see a preview."))
            } else if case .ready = renderState, renderedSource == source {
                Label("Pinch to zoom", systemImage: "arrow.up.left.and.arrow.down.right")
                    .font(.footnote.weight(.medium))
                    .padding(8)
                    .background(.regularMaterial, in: Capsule())
                    .padding(8)
                    .allowsHitTesting(false)
            } else if renderState == .drawing || renderedSource != source {
                ProgressView("Drawing diagram")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .allowsHitTesting(false)
            }
        }
    }

    private func parseError(detail: String, line: Int?, hasPreview: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "exclamationmark.triangle")
            VStack(alignment: .leading, spacing: 4) {
                Text(line.map { "Line \($0): \(detail)" } ?? detail)
                    .font(.subheadline.weight(.medium))
                if hasPreview {
                    Text("Showing the last diagram that rendered.").font(.footnote)
                }
            }
            Spacer(minLength: 0)
            if tab == .diagram {
                Button("Source") { tab = .source }
            }
        }
        .padding(12)
        .background(Color.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 14))
    }

    private func save(_ source: String, from document: MermaidDocument) {
        busy = true
        notice = nil
        sourceFocused = false
        Task {
            defer { busy = false }
            let reply = await yard.editArtifact(document.reference, patch: ["data": ["source": .string(source)]],
                                                change: "updated the Mermaid source")
            if case .failure(let error) = reply { notice = error.message }
        }
    }

    private func convert(_ result: Result<JSON, YardError>) {
        conversion = nil
        switch result {
        case .failure(let error):
            notice = error.message
            busy = false
        case .success(let graph):
            Task {
                defer { busy = false }
                switch await yard.convertMermaid(reference, graph: graph) {
                case .success(let id): openArtifact(id)
                case .failure(let error): notice = error.message
                }
            }
        }
    }
}
