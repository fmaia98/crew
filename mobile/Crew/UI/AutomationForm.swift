import SwiftUI

/// Create or edit an automation: the web form's fields (ui/src/AutomationsPage.tsx `AutomationForm`).
struct AutomationFormView: View {
    let yard: Yard
    let existing: Automation?
    @Environment(\.dismiss) private var dismiss
    @State private var host: String
    @State private var name: String
    @State private var prompt: String
    @State private var cwd: String
    @State private var base: String
    @State private var choice: RunChoice
    @State private var permission: Permission
    @State private var kind: Schedule.Kind
    @State private var every: Int
    @State private var hours: Bool
    @State private var time: String
    @State private var day: Int
    @State private var limited: Bool
    @State private var start: String
    @State private var end: String
    @State private var days: [Int]
    @State private var skip: Bool
    @State private var fiveHour: String
    @State private var week: String
    @State private var saving = false
    @State private var problem: String?
    @State private var confirmDelete = false
    @State private var pickFolder = false

    init(yard: Yard, host: String, id: String) {
        self.yard = yard
        let a = yard.automations[host]?.first { $0.id == id }
        existing = a
        _host = State(initialValue: host)
        _name = State(initialValue: a?.name ?? "")
        _prompt = State(initialValue: a?.prompt ?? "")
        _cwd = State(initialValue: a?.cwd ?? (yard.recentFolders(host: host).first ?? yard.workspace[host] ?? ""))
        _base = State(initialValue: a?.base ?? "")
        let models = yard.modelsOn(host)
        // An automation being edited keeps its saved model even when the host no longer lists it.
        _choice = State(initialValue: a.map { RunChoice(engine: $0.engine, model: $0.model, effort: $0.effort) } ?? .resolve(.claude, model: "", effort: "", models: models))
        _permission = State(initialValue: a?.permission ?? .ask)
        let s = a?.schedule ?? .daily(time: "09:00")
        _kind = State(initialValue: s.kind)
        var every = 1, hours = true, time = "09:00", day = 1
        switch s {
        case .interval(let e, let h): every = e; hours = h
        case .daily(let t): time = t
        case .weekly(let d, let t): day = d; time = t
        case .manual: break
        }
        _every = State(initialValue: every)
        _hours = State(initialValue: hours)
        _time = State(initialValue: time)
        _day = State(initialValue: day)
        _limited = State(initialValue: a?.window != nil)
        _start = State(initialValue: a?.window?.start ?? "21:00")
        _end = State(initialValue: a?.window?.end ?? "09:00")
        _days = State(initialValue: a?.window?.days ?? [])
        _skip = State(initialValue: a?.skipWhileRunning ?? true)
        _fiveHour = State(initialValue: a?.maxFiveHour.map { String(Int($0)) } ?? "")
        _week = State(initialValue: a?.maxWeek.map { String(Int($0)) } ?? "")
    }

    private var schedule: Schedule {
        switch kind {
        case .interval: .interval(every: every, hours: hours)
        case .daily: .daily(time: time)
        case .weekly: .weekly(day: day, time: time)
        case .manual: .manual
        }
    }

    private var window: AutomationWindow? {
        kind == .interval && limited ? AutomationWindow(start: start, end: end, days: days.isEmpty ? nil : days) : nil
    }

    private var caps: UsageCaps { UsageCaps(choice.engine) }

    private var blocker: String? {
        if name.trimmingCharacters(in: .whitespaces).isEmpty { return "Give it a name." }
        if prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Write the prompt it runs." }
        if cwd.isEmpty { return "Choose a folder." }
        if let p = AutomationText.problem(schedule, window: window) { return p }
        let limits = [caps.fiveHour ? fiveHour : "", caps.week ? week : ""]
        if limits.contains(where: { t in !t.trimmingCharacters(in: .whitespaces).isEmpty && !(Double(t).map { (0...100).contains($0) } ?? false) }) {
            return "A usage limit is a percentage from 0 to 100."
        }
        return nil
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Label {
                        TextField("Automation name", text: $name)
                            .font(.title3.weight(.semibold))
                    } icon: {
                        Image(systemName: "clock.arrow.2.circlepath")
                    }
                    .accessibilityLabel("Automation name")
                }
                Section("Prompt") {
                    TextField("What each run should do", text: $prompt, axis: .vertical)
                        .lineLimit(4...12)
                        .accessibilityLabel("Prompt")
                }
                Section {
                    if existing == nil, yard.launchHosts.count > 1 {
                        Picker("Host", selection: Binding(get: { host }, set: { h in
                            guard h != host else { return }
                            host = h
                            cwd = yard.recentFolders(host: h).first ?? yard.workspace[h] ?? ""
                            base = ""
                            choice = .resolve(choice.engine, model: "", effort: choice.effort, models: yard.modelsOn(h))
                        })) {
                            ForEach(yard.launchHosts, id: \.self) { Text(yard.hostLabel($0)).tag($0) }
                        }
                    } else if host != "local" {
                        LabeledContent("Host", value: yard.hostLabel(host))
                    }
                    FolderRow(yard: yard, host: host, cwd: cwd, picking: $pickFolder)
                    TextField("Base branch (default branch)", text: $base)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.body.monospaced())
                    RunPickers(yard: yard, host: host, choice: $choice, permission: $permission)
                } header: {
                    Text("Workspace")
                } footer: {
                    Text("Each Git run gets a fresh worktree from \(base.isEmpty ? "the default branch" : base), fetched first. Other folders run in place, one at a time.")
                }
                scheduleSection
                Section {
                    Toggle("While the previous run is still going", isOn: $skip)
                    if caps.fiveHour {
                        limitRow("5-hour usage above", text: $fiveHour)
                    }
                    if caps.week {
                        limitRow(caps.weekLabel, text: $week)
                    }
                } header: {
                    Text("Skip a run")
                } footer: {
                    Text(caps.note)
                }
                if let message = problem ?? blocker {
                    Section { Text(message).foregroundStyle(problem != nil ? Color.yardBad : .secondary) }
                }
                if existing != nil {
                    Section {
                        Button("Delete automation", role: .destructive) { confirmDelete = true }
                    }
                }
            }
            .crewList()
            .pickerStyle(.menu)
            .folderPicker($pickFolder, yard: yard, host: host, cwd: $cwd)
            .navigationTitle(existing == nil ? "New automation" : "Edit automation")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Save", systemImage: "checkmark") { save() }
                            .disabled(blocker != nil || !yard.isOnline(host))
                    }
                }
            }
            .confirmationDialog("Delete \(existing?.name ?? "this automation")?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete automation", role: .destructive) {
                    if let existing { yard.deleteAutomation(host: host, id: existing.id) }
                    dismiss()
                }
            } message: {
                Text("Its runs stay as sessions.")
            }
        }
    }

    private var scheduleSection: some View {
        Section {
            Picker("Repeat", selection: $kind) {
                ForEach(Schedule.Kind.allCases) { Text($0.label).tag($0) }
            }
            switch kind {
            case .interval:
                Stepper(value: $every, in: 1...999) {
                    LabeledContent("Every", value: "\(every)")
                }
                Picker("Unit", selection: $hours) {
                    Text("minutes").tag(false)
                    Text("hours").tag(true)
                }
                Toggle("Only between", isOn: $limited)
                if limited {
                    DatePicker("Window starts", selection: clock($start), displayedComponents: .hourAndMinute)
                    DatePicker("Window ends", selection: clock($end), displayedComponents: .hourAndMinute)
                    dayChips
                }
            case .daily:
                DatePicker("Time", selection: clock($time), displayedComponents: .hourAndMinute)
            case .weekly:
                Picker("Day", selection: $day) {
                    ForEach(AutomationText.days.indices, id: \.self) { Text(AutomationText.days[$0]).tag($0) }
                }
                DatePicker("Time", selection: clock($time), displayedComponents: .hourAndMinute)
            case .manual:
                EmptyView()
            }
        } header: {
            Text("Schedule")
        } footer: {
            Text(kind == .manual
                 ? "Runs only when started, with Run now or by a script."
                 : "\(AutomationText.describe(schedule, window: window)), in \(yard.hostLabel(host))'s local time zone. A run missed while Crew was off starts once when it is back\(window != nil ? ", only inside the window" : "").\(limited && kind == .interval ? (days.isEmpty ? " Every day." : " Days name when the window starts.") : "")")
        }
    }

    /// Which days the window starts on; none picked is every day.
    private var dayChips: some View {
        HStack(spacing: 6) {
            ForEach([1, 2, 3, 4, 5, 6, 0], id: \.self) { d in
                let on = days.contains(d)
                Button {
                    if on { days.removeAll { $0 == d } } else { days = (days + [d]).sorted() }
                } label: {
                    Text(AutomationText.days[d].prefix(2))
                        .font(.footnote.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 32)
                        .background(on ? Color.primary.opacity(0.16) : Color.secondary.opacity(0.08), in: .capsule)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Window starts on \(AutomationText.days[d])")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private func limitRow(_ title: String, text: Binding<String>) -> some View {
        LabeledContent(title) {
            HStack(spacing: 2) {
                TextField("no limit", text: text)
                    .keyboardType(.numberPad)
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 80)
                Text("%").foregroundStyle(.secondary)
            }
        }
    }

    /// An HH:MM string as a time of day for a DatePicker, and back.
    private func clock(_ text: Binding<String>) -> Binding<Date> {
        Binding(
            get: {
                let parts = text.wrappedValue.split(separator: ":").compactMap { Int($0) }
                return Calendar.current.date(bySettingHour: parts.first ?? 9, minute: parts.count > 1 ? parts[1] : 0, second: 0, of: Date(timeIntervalSince1970: 0)) ?? .now
            },
            set: { date in
                let c = Calendar.current.dateComponents([.hour, .minute], from: date)
                text.wrappedValue = String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
            }
        )
    }

    private func percent(_ t: String) -> JSON {
        Double(t.trimmingCharacters(in: .whitespaces)).map { .number($0) } ?? .null
    }

    private func save() {
        let models = yard.modelsOn(host)[choice.engine] ?? []
        let effort = models.first { $0.id == choice.model }.map { m in m.efforts.isEmpty ? "" : (m.efforts.contains(choice.effort) ? choice.effort : m.effortOrDefault) } ?? choice.effort
        var a: [String: JSON] = [
            "name": .string(name), "prompt": .string(prompt), "cwd": .string(cwd),
            "engine": .string(choice.engine.rawValue), "model": .string(choice.model), "effort": .string(effort),
            "permission": .string(permission.rawValue), "base": .string(base),
            "schedule": schedule.json, "window": window?.json ?? .null, "skipWhileRunning": .bool(skip),
            "maxFiveHour": caps.fiveHour ? percent(fiveHour) : .null,
            "maxWeek": caps.week ? percent(week) : .null,
        ]
        if let existing {
            a["id"] = .string(existing.id)
        } else {
            // As on the web: a new automation's runs start with no connectors.
            a["mcp"] = []
        }
        saving = true
        problem = nil
        Task {
            let refusal = await yard.saveAutomation(host: host, a)
            saving = false
            if let refusal { problem = refusal } else { dismiss() }
        }
    }
}
