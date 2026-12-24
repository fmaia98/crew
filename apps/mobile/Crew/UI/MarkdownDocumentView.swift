import SwiftUI
import UIKit

enum MarkdownSource: Identifiable {
    case artifact(ArtifactReference)
    case file(String)

    var id: String {
        switch self {
        case .artifact(let reference): return reference.id
        case .file(let path): return path
        }
    }
}

struct MarkdownDocumentView: View {
    let yard: Yard
    let sessionId: String
    let source: MarkdownSource

    private enum Mode: String, CaseIterable {
        case edit = "Edit", preview = "Preview", split = "Split"
    }

    private struct Review {
        let range: NSRange
        let blocks: [MarkdownChange]
        var decisions: [Int: Bool] = [:]

        var pending: [Int] {
            blocks.indices.filter { blocks[$0].before != blocks[$0].after && decisions[$0] == nil }
        }

        func replacement() -> String {
            blocks.enumerated().map { decisions[$0.offset] == true ? $0.element.after : $0.element.before }.joined()
        }
    }

    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var mode = Mode.preview
    @State private var path: String?
    @State private var fallback: String?
    @State private var base: String?
    @State private var text = ""
    @State private var selection = NSRange()
    @State private var saving = false
    @State private var loading = true
    @State private var error: String?
    @State private var confirmingClose = false
    @State private var confirmingReload = false
    @State private var rewrite: MarkdownRewrite?
    @State private var request: MarkdownRewrite?
    @State private var instruction = ""
    @State private var review: Review?

    private var dirty: Bool { base.map { !$0.utf8.elementsEqual(text.utf8) } ?? false }
    private var title: String {
        if let path { return (path as NSString).lastPathComponent }
        if case .artifact(let reference) = source { return reference.title }
        return "Markdown"
    }
    private var latestCompletedTurn: String? {
        yard.items(sessionId).reversed().compactMap { item in
            if case .turn(let key, _, .some, _) = item { return key }
            return nil
        }.first
    }
    private var canRewrite: Bool {
        guard yard.link == .online, let status = yard.sessions[sessionId]?.status,
              yard.sessions[sessionId]?.pending.isEmpty == true else { return false }
        return status == .idle || status == .error
    }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close", systemImage: "xmark") {
                            if dirty || review != nil || request != nil { confirmingClose = true }
                            else { dismiss() }
                        }
                        .disabled(saving)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") { Task { await save() } }
                            .disabled(!dirty || saving || loading || request != nil || review != nil)
                    }
                }
                .confirmationDialog("Discard unsaved Markdown changes?", isPresented: $confirmingClose, titleVisibility: .visible) {
                    Button("Discard and close", role: .destructive) { dismiss() }
                }
                .confirmationDialog("Reload the file from the host?", isPresented: $confirmingReload, titleVisibility: .visible) {
                    Button("Reload file", role: .destructive) { Task { await load() } }
                } message: {
                    Text("Your local changes will be discarded.")
                }
                .sheet(item: $rewrite, content: rewriteForm)
        }
        .interactiveDismissDisabled(dirty || saving || request != nil || review != nil)
        .onAppear { yard.view(sessionId) }
        .onDisappear { yard.unview(sessionId) }
        .task { await load() }
        .onChange(of: sizeClass) { _, next in
            if next == .compact && mode == .split { mode = .preview }
        }
        .onChange(of: request.flatMap { $0.reply(in: yard.items(sessionId)) }) { _, response in
            guard let response, let request else { return }
            finishRewrite(response, request: request)
        }
        .onChange(of: latestCompletedTurn) { _, turn in
            guard turn != nil, request == nil else { return }
            Task { await checkForDiskChanges() }
        }
    }

    @ViewBuilder
    private var content: some View {
        if loading {
            ProgressView("Opening Markdown…")
        } else if base == nil {
            if let fallback {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(error ?? "The file is unavailable.").foregroundStyle(.secondary)
                        Button("Try again") { Task { await load() } }
                        MarkdownView(text: fallback)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
                }
            } else {
                ContentUnavailableView {
                    Label("Couldn’t open Markdown", systemImage: "doc.text")
                } description: {
                    Text(error ?? "The file is unavailable.")
                } actions: {
                    Button("Try again") { Task { await load() } }
                }
            }
        } else {
            VStack(spacing: 8) {
                Text(saving ? "Saving…" : dirty ? "Unsaved changes" : "Saved")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("markdown-save-status")
                Picker("Markdown view", selection: $mode) {
                    ForEach(sizeClass == .regular ? Mode.allCases : [.edit, .preview], id: \.self) { mode in
                        Text(mode.rawValue).tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal)
                if let error {
                    VStack(spacing: 4) {
                        Text(error).foregroundStyle(.secondary)
                        if error.contains("changed on disk") {
                            Button("Reload file") { confirmingReload = true }
                        }
                    }
                    .font(.footnote)
                    .padding(.horizontal)
                }
                if request != nil {
                    HStack {
                        ProgressView()
                        Text("Waiting for the agent…")
                        Button("Dismiss") { request = nil }
                    }
                    .font(.footnote)
                }
                if review != nil && mode == .edit {
                    preview
                } else if mode == .split {
                    HStack(spacing: 0) {
                        editor.frame(maxWidth: .infinity)
                        Divider()
                        preview.frame(maxWidth: .infinity)
                    }
                } else if mode == .edit {
                    editor
                } else {
                    preview
                }
                if let review {
                    HStack {
                        Text("\(review.pending.count) changes").font(.subheadline.weight(.semibold))
                        Spacer()
                        Button("Reject all") { decide(false, at: review.pending) }
                            .buttonStyle(.bordered)
                        Button("Accept all") { decide(true, at: review.pending) }
                            .buttonStyle(.borderedProminent)
                    }
                    .padding(.horizontal)
                    .padding(.bottom, 8)
                }
            }
        }
    }

    private var editor: some View {
        VStack(spacing: 0) {
            if selection.length > 0, canRewrite, review == nil, request == nil {
                Button("Ask the agent to rewrite", systemImage: "sparkles", action: chooseRewrite)
                    .font(.subheadline)
                    .padding(.vertical, 6)
            }
            MarkdownTextInput(text: $text, selection: $selection, editable: !saving && review == nil && request == nil)
        }
    }

    private var preview: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                if let review, let range = Range(review.range, in: text) {
                    MarkdownView(text: String(text[..<range.lowerBound]))
                    ForEach(review.blocks.indices, id: \.self) { index in
                        let block = review.blocks[index]
                        if review.pending.contains(index) {
                            VStack(alignment: .leading, spacing: 8) {
                                if !block.before.isEmpty {
                                    Text(block.before).strikethrough().foregroundStyle(.red)
                                        .accessibilityLabel("Removed: \(block.before)")
                                }
                                if !block.after.isEmpty {
                                    Text(block.after).foregroundStyle(Color.yardOk)
                                        .accessibilityLabel("Added: \(block.after)")
                                }
                                HStack {
                                    Button("Reject") { decide(false, at: [index]) }
                                        .accessibilityLabel("Reject change \(index + 1)")
                                    Button("Accept") { decide(true, at: [index]) }
                                        .accessibilityLabel("Accept change \(index + 1)")
                                }
                                .buttonStyle(.bordered)
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
                        } else {
                            MarkdownView(text: review.decisions[index] == true ? block.after : block.before)
                        }
                    }
                    MarkdownView(text: String(text[range.upperBound...]))
                } else if text.isEmpty {
                    Text("This file is empty.").foregroundStyle(.secondary)
                } else {
                    MarkdownView(text: text)
                }
            }
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding()
        }
    }

    private func rewriteForm(_ draft: MarkdownRewrite) -> some View {
        NavigationStack {
            Form {
                TextField("How should the agent rewrite this?", text: $instruction, axis: .vertical)
                Text(draft.selection).font(.callout).foregroundStyle(.secondary)
            }
            .navigationTitle("Rewrite selection")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { rewrite = nil } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") {
                        guard let path else { return }
                        request = draft
                        rewrite = nil
                        error = nil
                        yard.sendMessage(sessionId, text: draft.prompt(path: path, instruction: instruction.trimmingCharacters(in: .whitespacesAndNewlines)))
                        instruction = ""
                    }
                    .disabled(!canRewrite || instruction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        error = nil
        if path == nil {
            switch source {
            case .file(let file):
                if case .failure(let failure) = await yard.openMarkdown(sessionId, path: file) {
                    error = failure.message
                    return
                }
                path = file
            case .artifact(let reference):
                switch await yard.loadArtifact(reference) {
                case .success(let artifact):
                    path = artifact.data["path"]?.string
                    fallback = artifact.data["preview"]?.string
                case .failure(let failure):
                    error = failure.message
                    return
                }
            }
        }
        guard let path else {
            error = "This artifact has no linked Markdown file."
            return
        }
        switch await yard.readMarkdown(sessionId, path: path) {
        case .success(let file):
            base = file
            text = file
            review = nil
            selection = NSRange()
        case .failure(let failure):
            error = failure.message
        }
    }

    private func save() async {
        guard let path, let base, dirty, !saving, !loading, review == nil, request == nil else { return }
        saving = true
        defer { saving = false }
        error = nil
        let snapshot = text
        switch await yard.saveMarkdown(sessionId, path: path, base: base, text: snapshot) {
        case .success: self.base = snapshot
        case .failure(let failure): error = failure.message
        }
    }

    private func checkForDiskChanges() async {
        guard let path, let base, !dirty, !saving, !loading, request == nil, review == nil else { return }
        guard case .success(let revised) = await yard.readMarkdown(sessionId, path: path),
              !revised.utf8.elementsEqual(base.utf8), self.base == base,
              !dirty, !saving, !loading, request == nil, review == nil else { return }
        let blocks = MarkdownChange.blocks(from: text, to: revised)
        self.base = revised
        if blocks.contains(where: { $0.before != $0.after }) {
            review = Review(range: NSRange(text.startIndex..., in: text), blocks: blocks)
        } else {
            text = revised
        }
    }

    private func chooseRewrite() {
        guard let range = Range(selection, in: text), !range.isEmpty else { return }
        let selected = String(text[range])
        guard selected.count <= 20_000 else {
            error = "Select up to 20,000 characters to rewrite."
            return
        }
        instruction = ""
        rewrite = MarkdownRewrite(range: selection, selection: selected)
    }

    private func finishRewrite(_ reply: MarkdownRewrite.Reply, request: MarkdownRewrite) {
        self.request = nil
        guard case .replacement(let replacement) = reply else {
            error = "The agent did not return a proposed replacement."
            return
        }
        guard request.selection != replacement else {
            error = "The agent returned the selection unchanged."
            return
        }
        review = Review(range: request.range, blocks: MarkdownChange.blocks(from: request.selection, to: replacement))
    }

    private func decide(_ accept: Bool, at indices: [Int]) {
        guard var review, let range = Range(review.range, in: text) else { return }
        for index in indices { review.decisions[index] = accept }
        if review.pending.isEmpty {
            text.replaceSubrange(range, with: review.replacement())
            selection = NSRange()
            self.review = nil
        } else {
            self.review = review
        }
    }
}

private struct MarkdownTextInput: UIViewRepresentable {
    @Binding var text: String
    @Binding var selection: NSRange
    let editable: Bool

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 16, weight: .regular))
        view.adjustsFontForContentSizeCategory = true
        view.textContainerInset = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
        view.autocorrectionType = .no
        view.autocapitalizationType = .none
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.keyboardDismissMode = .interactive
        view.accessibilityIdentifier = "markdown-source"
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.input = self
        view.isEditable = editable
        if !(view.text ?? "").utf8.elementsEqual(text.utf8) { view.text = text }
    }

    func makeCoordinator() -> Coordinator { Coordinator(input: self) }

    final class Coordinator: NSObject, UITextViewDelegate {
        var input: MarkdownTextInput
        init(input: MarkdownTextInput) { self.input = input }

        func textViewDidChange(_ textView: UITextView) { input.text = textView.text }
        func textViewDidChangeSelection(_ textView: UITextView) { input.selection = textView.selectedRange }
    }
}
