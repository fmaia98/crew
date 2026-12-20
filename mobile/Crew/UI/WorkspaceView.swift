import SwiftUI

enum WorkspaceTab: String, CaseIterable, Identifiable {
    case terminal, processes
    var id: String { rawValue }

    var label: String {
        switch self {
        case .terminal: "Terminal"
        case .processes: "Processes"
        }
    }
}

/// The session's native terminals and processes.
struct WorkspaceView: View {
    let yard: Yard
    let sessionId: String
    /// Demo screenshots: focus the terminal.
    var focusTerminal = false
    @State private var tab: WorkspaceTab
    @State private var terminal: TerminalPaneModel
    @Environment(\.dismiss) private var dismiss

    init(yard: Yard, sessionId: String, tab: WorkspaceTab = .terminal, focusTerminal: Bool = false) {
        self.yard = yard
        self.sessionId = sessionId
        self.focusTerminal = focusTerminal
        _tab = State(initialValue: tab)
        _terminal = State(initialValue: TerminalPaneModel(yard: yard, sessionId: sessionId))
    }

    private var session: SessionMeta? { yard.sessions[sessionId] }

    var body: some View {
        NavigationStack {
            content
                .safeAreaInset(edge: .top, spacing: 0) {
                    Picker("Workspace", selection: $tab) {
                        ForEach(WorkspaceTab.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                    .background(.bar)
                }
                .navigationTitle(session?.displayTitle ?? "Workspace")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        BugReportButton(yard: yard, page: "#/s/\(sessionId) (\(tab.label))")
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done", systemImage: "checkmark") { dismiss() }
                    }
                }

        }
        .onChange(of: tab, initial: true) { _, t in if t == .terminal { terminal.start() } }
        .onChange(of: yard.link) { _, link in if link == .online { terminal.reconnected() } }
        .onDisappear { terminal.stop() }
    }

    @ViewBuilder private var content: some View {
        switch tab {
        case .terminal: TerminalPane(model: terminal, focus: focusTerminal)
        case .processes: ProcessesPane(yard: yard, sessionId: sessionId)
        }
    }
}

// MARK: Processes

struct ProcessesPane: View {
    let yard: Yard
    let sessionId: String
    /// The tab's last stop of each pid; yardd keeps no record of them.
    @State private var kills: [Int: KillState] = [:]
    @State private var expanded: Set<Int> = []

    struct KillState: Equatable {
        var start: Int?
        var signal: String
        var tree: Bool
        var result: KillResult?
        /// SIGTERM did not end it: Force kill is next.
        var stillRunning: Bool { result == .running }
    }

    var body: some View {
        Group {
            if yard.link != .online {
                ContentUnavailableView("Host offline", systemImage: "wifi.slash", description: Text("Processes are available when the host reconnects."))
            } else if let rows = yard.work.procs[sessionId] {
                if rows.isEmpty {
                    ContentUnavailableView("Nothing running", systemImage: "cpu", description: Text("Nothing is running for this session."))
                } else {
                    list(rows)
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        // The host samples every 3 s.
        .task(id: yard.link == .online) {
            while !Task.isCancelled, yard.link == .online {
                yard.loadProcs(sessionId)
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    private func list(_ rows: [ProcRow]) -> some View {
        List {
            Section {
                ForEach(Procs.tree(rows)) { item in
                    let row = item.row
                    let kill = kills[row.pid].flatMap { k in k.start == nil || row.start == nil || k.start == row.start ? k : nil }
                    ProcRowView(row: row, depth: item.depth, expanded: expanded.contains(row.pid), kill: kill)
                        .contentShape(.rect)
                        .onTapGesture {
                            if expanded.contains(row.pid) { expanded.remove(row.pid) } else { expanded.insert(row.pid) }
                        }
                        .contextMenu { actions(row, rows: rows, kill: kill) }
                        .swipeActions(edge: .trailing) {
                            if !row.engine {
                                if kill?.stillRunning == true {
                                    Button("Force kill", role: .destructive) { stop(row, "kill", kill?.tree ?? false) }
                                } else {
                                    Button("Stop", role: .destructive) { stop(row, "term", false) }
                                }
                            }
                        }
                }
            } header: {
                Text(Procs.summary(rows)).textCase(nil)
            } footer: {
                Text("Swipe or touch and hold a process to stop it.")
            }
        }
        .crewList()
    }

    @ViewBuilder private func actions(_ row: ProcRow, rows: [ProcRow], kill: KillState?) -> some View {
        if row.engine {
            Text("The session's agent. Use Stop or Archive to end it.")
        } else {
            Button("Stop", systemImage: "stop.circle", role: .destructive) { stop(row, "term", false) }
            if rows.contains(where: { $0.ppid == row.pid && $0.pid != row.pid }) {
                Button("Stop with children", systemImage: "stop.circle.fill", role: .destructive) { stop(row, "term", true) }
            }
            if kill?.stillRunning == true {
                Button("Force kill", systemImage: "bolt.slash", role: .destructive) { stop(row, "kill", kill?.tree ?? false) }
            }
        }
        Button("Copy command", systemImage: "doc.on.doc") { UIPasteboard.general.string = row.cmd }
    }

    private func stop(_ row: ProcRow, _ signal: String, _ tree: Bool) {
        kills[row.pid] = KillState(start: row.start, signal: signal, tree: tree, result: nil)
        Task {
            let result = await yard.kill(sessionId, row: row, signal: signal, tree: tree)
            kills[row.pid] = KillState(start: row.start, signal: signal, tree: tree, result: result)
            yard.loadProcs(sessionId)
        }
    }
}

struct ProcRowView: View {
    let row: ProcRow
    let depth: Int
    let expanded: Bool
    let kill: ProcessesPane.KillState?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                if depth == 0 {
                    Text(row.engine ? "engine" : row.origin)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(.fill.tertiary, in: .capsule)
                }
                Text(expanded ? row.cmd : Procs.shortCommand(row.cmd, max: 60))
                    .font(.footnote.monospaced())
                    .lineLimit(expanded ? nil : 1)
                    .truncationMode(.tail)
            }
            Text("\(String(row.pid)) · \(Int(row.cpu.rounded()))% CPU · \(Procs.mem(row.memBytes)) · \(duration(row.ageSecs * 1000))")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
            if let note {
                Text(note.text).font(.caption).foregroundStyle(note.bad ? Color.yardBad : .secondary)
            }
        }
        .padding(.vertical, 4)
        .padding(.leading, CGFloat(min(depth, 6)) * 12)
        .accessibilityElement(children: .combine)
    }

    private var note: (text: String, bad: Bool)? {
        guard let kill else { return nil }
        guard let result = kill.result else { return (kill.signal == "kill" ? "Force killing…" : "Stopping…", false) }
        switch result {
        case .killed: return (kill.tree ? "Stopped with its children." : "Stopped.", false)
        case .running: return ("Still running after \(kill.signal == "kill" ? "SIGKILL" : "SIGTERM"). Swipe to force kill.", false)
        case .refused(let reason): return ("Not stopped: \(reason).", true)
        case .failed(let reason): return (reason, true)
        }
    }
}
