import SwiftUI
import UniformTypeIdentifiers

struct BoardScreen: View {
    let reference: ArtifactReference
    let yard: Yard
    @Environment(\.dismiss) private var dismiss
    @State private var selectedRevision: Int?
    @State private var current: CanvasArtifact?
    @State private var document: BoardDocument?
    @State private var layout: BoardLayout?
    @State private var liveLayout: BoardLayout?
    @State private var changes: [String: BoardDocument.Change] = [:]
    @State private var selection: String?
    @State private var sketch = true
    @State private var tool: BoardTool = .select
    @State private var fit = 0
    @State private var retry = 0
    @State private var saving = false
    @State private var problem: String?
    @State private var editError: String?
    @State private var notePosition = CGPoint.zero
    @State private var noteText = ""
    @State private var editingNote = false
    @State private var export: BoardExport?
    @State private var exporting = false

    private var history: [ArtifactReference] {
        let history = yard.boardHistory(reference)
        return history.isEmpty ? [reference] : history
    }
    private var shown: ArtifactReference {
        history.first { $0.revision == selectedRevision } ?? history.last ?? reference
    }
    private var latest: Bool { shown.revision == history.last?.revision }
    private var editable: Bool { latest && !saving && current?.reference.revision == shown.revision }
    private var versionLabel: String { shown.turn.map { "Turn \($0)" } ?? "Version \(shown.revision)" }
    private var activity: String? {
        guard latest, let session = yard.sessions[reference.sessionId], session.status == .running,
              yard.items(reference.sessionId).contains(where: { item in
                  if case .tool(let row) = item { return row.toolKind == "board" && row.state == .running }
                  return false
              }) else { return nil }
        return "\(session.engine.name) is updating a board"
    }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(reference.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close", systemImage: "xmark") { dismiss() }
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Menu("Board options", systemImage: "ellipsis") {
                            Picker("Appearance", selection: $sketch) {
                                Text("Sketch").tag(true)
                                Text("Clean").tag(false)
                            }
                            Button("Fit board", systemImage: "arrow.up.left.and.arrow.down.right") { fit += 1 }
                            Button("Export Excalidraw", systemImage: "square.and.arrow.up") {
                                guard let document, let layout else { return }
                                export = BoardExport(board: document, layout: layout, sketch: sketch)
                                exporting = true
                            }
                            .disabled(document == nil)
                        }
                    }
                }
        }
        .task(id: LoadKey(shown: shown, retry: retry, latest: latest)) {
            await load(shown, isLatest: latest)
        }
        .alert("Sticky note", isPresented: $editingNote) {
            TextField("Note", text: $noteText)
                .accessibilityIdentifier("board-note-text")
            Button("Cancel", role: .cancel) {}
            Button("Add note") {
                let text = String(noteText.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.prefix(160))
                guard !text.isEmpty, let document else { return }
                save(document.addNote(text, at: notePosition), change: "added note \(text)")
                tool = .select
            }
        }
        .alert("Board action failed", isPresented: Binding(
            get: { editError != nil }, set: { if !$0 { editError = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(editError ?? "")
        }
        .fileExporter(isPresented: $exporting, document: export, contentType: .excalidraw, defaultFilename: exportName) { result in
            if case .failure(let error) = result { editError = error.localizedDescription }
        }
    }

    private var exportName: String {
        let name = reference.title.components(separatedBy: CharacterSet(charactersIn: "/\\:*?\"<>|")).joined(separator: "-")
        return name.isEmpty ? "Board" : name
    }

    @ViewBuilder private var content: some View {
        if let problem {
            ContentUnavailableView {
                Label("Couldn’t open board", systemImage: "exclamationmark.triangle")
            } description: {
                Text(problem)
            } actions: {
                Button("Try again") { retry += 1 }
            }
        } else if let document, let layout {
            VStack(spacing: 0) {
                header
                if document.nodes.isEmpty && document.strokes.isEmpty && tool == .select {
                    emptyBoard
                } else {
                    BoardCanvas(board: document, layout: layout, sketch: sketch, tool: tool, changes: changes,
                                editable: editable, fit: fit, selection: $selection,
                                move: { id, point in
                                    if let node = document.nodes.first(where: { $0.id == id }) {
                                        save(document.move(id, to: point), change: "moved \(node.label)")
                                    }
                                }, note: { point in
                                    notePosition = point
                                    noteText = ""
                                    editingNote = true
                                }, draw: { points in
                                    guard document.strokes.count < 100 else {
                                        editError = "This board already has 100 strokes."
                                        return
                                    }
                                    save(document.addStroke(points), change: "drew on the board")
                                })
                }
                if let node = document.nodes.first(where: { $0.id == selection }), latest {
                    selectedNode(node)
                }
                controls
            }
        } else {
            ProgressView("Loading board")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var emptyBoard: some View {
        ContentUnavailableView("This board is empty", systemImage: "point.3.connected.trianglepath.dotted",
                               description: Text("Add a sticky note or ask the agent to draw."))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var header: some View {
        HStack {
            if let activity {
                Label(activity, systemImage: "circle.dotted")
            } else {
                Text("Board · \(sketch ? "Sketch" : "Clean")")
            }
            Spacer()
            if history.count > 1 {
                Menu {
                    ForEach(history, id: \.revision) { version in
                        let label = version.turn.map { "Turn \($0)" } ?? "Version \(version.revision)"
                        Button(version == history.last ? "\(label) · Latest" : label) { select(version) }
                    }
                } label: {
                    Label(versionLabel, systemImage: "clock")
                }
                .accessibilityIdentifier("board-history")
            } else {
                Text(versionLabel)
            }
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .padding(.horizontal)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private func selectedNode(_ node: BoardDocument.Node) -> some View {
        HStack {
            VStack(alignment: .leading) {
                Text(node.label).font(.headline).lineLimit(2)
                if let note = node.note { Text(note).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
            }
            Spacer()
            Button("Ask the agent", systemImage: "bubble.left.and.text.bubble.right") {
                let context: JSON = ["board": .string(reference.id), "node": .string(node.id)]
                let question = "Tell me about \(node.label) on \(reference.title).\n\nBoard selection: \(context.encoded())"
                let previous = yard.drafts[reference.sessionId] ?? ""
                yard.drafts[reference.sessionId] = previous.isEmpty ? question : previous + "\n\n" + question
                dismiss()
            }
            .buttonStyle(.borderedProminent)
            .accessibilityIdentifier("board-ask")
        }
        .padding()
        .background(.regularMaterial)
    }

    private var controls: some View {
        HStack {
            if latest {
                ForEach(BoardTool.allCases) { choice in
                    Button {
                        tool = choice
                        if choice != .select { selection = nil }
                    } label: {
                        Image(systemName: choice.symbol)
                            .frame(minWidth: 44, minHeight: 44)
                            .background(choice == tool ? Color.accentColor.opacity(0.16) : Color.clear, in: Circle())
                    }
                    .accessibilityLabel(choice.label)
                    .accessibilityAddTraits(choice == tool ? .isSelected : [])
                    .disabled(!editable && (choice == .draw || choice == .note))
                }
            } else {
                Label("Earlier version", systemImage: "clock")
                Spacer()
                Button("Latest") { if let current = history.last { select(current) } }
            }
            if saving { ProgressView().padding(.leading, 8) }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal)
        .padding(.vertical, 6)
        .background(.bar)
    }

    private struct LoadKey: Equatable {
        let shown: ArtifactReference
        let retry: Int
        let latest: Bool
    }

    private func select(_ version: ArtifactReference) {
        selectedRevision = version == history.last ? nil : version.revision
        selection = nil
        tool = .select
        fit += 1
    }

    private func load(_ version: ArtifactReference, isLatest: Bool) async {
        problem = nil
        let result = await yard.loadArtifact(version)
        guard !Task.isCancelled else { return }
        switch result {
        case .failure(let error):
            problem = error.message
        case .success(let artifact):
            guard let next = BoardDocument(artifact.data) else {
                problem = "This artifact does not contain a board graph."
                return
            }
            let nextLayout = BoardLayout.make(next, previous: isLatest ? liveLayout : nil)
            if isLatest { liveLayout = nextLayout }
            current = artifact
            document = next
            layout = nextLayout
            changes = [:]
            if let index = history.firstIndex(of: version), index > 0 {
                let prior = await yard.loadArtifact(history[index - 1])
                if !Task.isCancelled, case .success(let old) = prior {
                    changes = next.changes(from: BoardDocument(old.data))
                }
            }
        }
    }

    private func save(_ patch: [String: JSON], change: String) {
        guard editable, let current else { return }
        saving = true
        Task {
            defer { saving = false }
            let response = await yard.editArtifact(current.reference, patch: patch, change: change)
            if case .failure(let error) = response { editError = error.message }
        }
    }
}
