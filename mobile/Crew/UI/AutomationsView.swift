import SwiftUI

/// Each host's automations: schedule, next run, how the last one went, and
/// their runs (sessions kept out of the Sessions list), which open as sessions.
struct AutomationsView: View {
    let yard: Yard
    let query: String
    @Environment(AppModel.self) private var app
    /// Automations showing every run, not just the newest few.
    @State private var expanded = Set<String>()
    @State private var starting = Set<String>()
    @State private var deleting: FormRoute?

    private static let shown = 3

    var body: some View {
        @Bindable var app = app
        let groups = hostGroups
        let live = yard.sessions.values.contains { $0.automation != nil && $0.isBusy }
        TimelineView(.periodic(from: .now, by: live ? 1 : 15)) { context in
            let now = context.date.timeIntervalSince1970 * 1000
            List(selection: $app.selected) {
                Text("Automations")
                    .font(.system(size: 34, weight: .bold))
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                if case .offline(let why) = yard.link {
                    OfflineRow(reason: why) { yard.resume() }
                        .listRowSeparator(.hidden)
                }
                ForEach(groups) { group in
                    ForEach(group.list) { a in
                        // With more than one host, each host's first automation names it.
                        automation(a, host: group.host, now: now, header: groups.count > 1 && a.id == group.list.first?.id ? yard.hostLabel(group.host) : nil)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .contentMargins(.bottom, 100, for: .scrollContent)
        }
        .overlay {
            if !yard.ready, case .connecting = yard.link {
                ProgressView("Connecting to \(yard.host.host ?? "host")…")
            } else if yard.ready, groups.isEmpty, !query.isEmpty {
                ContentUnavailableView.search(text: query)
            } else if yard.ready, groups.isEmpty {
                ContentUnavailableView {
                    Label("No automations yet", systemImage: "clock.arrow.2.circlepath")
                } description: {
                    Text("An automation starts a session on a schedule. Its runs are listed here.")
                } actions: {
                    Button("New automation", systemImage: "plus") { app.automationForm = FormRoute(host: "local", id: "new") }
                        .buttonStyle(.glassProminent)
                }
            }
        }
        .refreshable { yard.refresh() }
        .confirmationDialog("Delete this automation?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { route in
            Button("Delete automation", role: .destructive) { yard.deleteAutomation(host: route.host, id: route.id) }
        } message: { _ in
            Text("Its runs stay as sessions.")
        }
    }

    private var hostGroups: [HostGroup<Automation>] {
        (["local"] + yard.hosts.map(\.id)).compactMap { h in
            let list = (yard.automations[h] ?? []).filter { query.isEmpty || $0.name.localizedStandardContains(query) }
            return list.isEmpty ? nil : HostGroup(host: h, list: list)
        }
    }

    @ViewBuilder
    private func automation(_ a: Automation, host: String, now: Double, header: String?) -> some View {
        let runs = yard.automationRuns(host, a.id)
        let key = "\(host)/\(a.id)"
        let open = expanded.contains(key)
        let online = yard.isOnline(host)
        Section {
            AutomationRow(
                automation: a, now: now, status: RunStatus(a, runs: runs, now: now), online: online, starting: starting.contains(key),
                setEnabled: { yard.setAutomationEnabled(host: host, id: a.id, $0) },
                edit: { app.automationForm = FormRoute(host: host, id: a.id) },
                run: { run(a, host: host) }
            )
            .swipeActions(edge: .leading) {
                Button { run(a, host: host) } label: { Label("Run now", systemImage: "play.fill") }
                    .tint(.yardInfo)
            }
            .swipeActions(edge: .trailing) {
                Button { deleting = FormRoute(host: host, id: a.id) } label: { Label("Delete", systemImage: "trash") }
                    .tint(.yardBad)
                Button { app.automationForm = FormRoute(host: host, id: a.id) } label: { Label("Edit", systemImage: "pencil") }
            }
            .contextMenu {
                Button("Run now", systemImage: "play") { run(a, host: host) }.disabled(!online)
                Button("Edit", systemImage: "pencil") { app.automationForm = FormRoute(host: host, id: a.id) }.disabled(!online)
                Button("Delete", systemImage: "trash", role: .destructive) { deleting = FormRoute(host: host, id: a.id) }
            }
            ForEach(open ? runs : Array(runs.prefix(Self.shown))) { run in
                RunRow(run: run, now: now).tag(run.id)
            }
            if runs.count > Self.shown {
                Button(open ? "Show fewer runs" : "All \(runs.count) runs") {
                    if open { expanded.remove(key) } else { expanded.insert(key) }
                }
                .font(.subheadline)
            }
        } header: {
            if let header {
                Label(header, systemImage: host == "local" ? "desktopcomputer" : "cloud")
            }
        }
    }

    private func run(_ a: Automation, host: String) {
        let key = "\(host)/\(a.id)"
        guard !starting.contains(key) else { return }
        starting.insert(key)
        Task {
            let result = await yard.runAutomation(host: host, id: a.id)
            starting.remove(key)
            switch result {
            case .success(let sid?): app.selected = sid
            case .success(nil): break
            case .failure(let e): yard.problem = e.message
            }
        }
    }
}

struct AutomationRow: View {
    let automation: Automation
    let now: Double
    let status: RunStatus
    let online: Bool
    let starting: Bool
    let setEnabled: (Bool) -> Void
    let edit: () -> Void
    let run: () -> Void

    var body: some View {
        let parts = AutomationText.parts(automation, now: now)
        HStack(alignment: .top, spacing: 12) {
            Button(action: edit) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(automation.name).font(.body.weight(.semibold)).lineLimit(2)
                    Text("\(parts.0) · \(parts.1)")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                    HStack(spacing: 6) {
                        RunStatusMark(tone: status.tone)
                        Text(status.text).lineLimit(2)
                    }
                    .font(.caption)
                    .foregroundStyle(status.tone == .bad ? Color.yardBad : .secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .disabled(!online)
            Button(action: run) {
                Group {
                    if starting { ProgressView() } else { Image(systemName: "play.fill").foregroundStyle(.primary) }
                }
                .frame(width: 22, height: 22)
            }
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .disabled(!online || starting)
            .accessibilityLabel("Run now: \(automation.name)")
            Toggle("Enabled", isOn: Binding(get: { automation.enabled }, set: setEnabled))
                .labelsHidden()
                .disabled(!online)
                .accessibilityLabel("Enabled: \(automation.name)")
        }
        .padding(.vertical, 2)
    }
}

struct RunStatusMark: View {
    let tone: RunStatus.Tone

    var body: some View {
        switch tone {
        case .live: PulsingDot(color: .yardInfo)
        case .approval: Image(systemName: "hand.raised.fill").foregroundStyle(Color.yardWarn)
        case .ok: Image(systemName: "checkmark.circle")
        case .warn: Image(systemName: "forward.end.circle").foregroundStyle(Color.yardWarn)
        case .bad: Image(systemName: "exclamationmark.circle").foregroundStyle(Color.yardBad)
        case .quiet: Image(systemName: "circle.dashed")
        }
    }
}

/// One run: when it started, how it went, how long it took.
struct RunRow: View {
    let run: SessionMeta
    let now: Double

    var body: some View {
        let outcome = RunOutcome(run)
        HStack(spacing: 10) {
            mark(outcome).frame(width: 18)
            Text(AutomationText.runTime(run.createdAt, now: now)).monospacedDigit()
            Text(outcome.label).foregroundStyle(.secondary)
            Spacer(minLength: 6)
            Text(duration(RunStatus.took(run, now: now))).monospacedDigit().foregroundStyle(.secondary)
        }
        .font(.subheadline)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func mark(_ o: RunOutcome) -> some View {
        switch o {
        case .working: PulsingDot(color: .yardInfo)
        case .approval: Image(systemName: "hand.raised.fill").foregroundStyle(Color.yardWarn)
        case .queued: Image(systemName: "hourglass").foregroundStyle(.secondary)
        case .failed: Image(systemName: "exclamationmark.circle").foregroundStyle(Color.yardBad)
        case .stopped: Image(systemName: "stop.circle").foregroundStyle(.secondary)
        case .done: Image(systemName: "checkmark.circle").foregroundStyle(.secondary)
        }
    }
}
