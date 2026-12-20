import SwiftUI

/// Engine, model and effort as the forms pick them: the host's models, with
/// the effort kept to one the model has.
struct RunChoice: Equatable {
    var engine: Engine
    var model: String
    var effort: String

    /// A saved model the host does not list stays as it is: a default would switch it on save.
    static func resolve(_ engine: Engine, model: String, effort: String, models: Models) -> RunChoice {
        let list = models[engine] ?? []
        guard let m = model.isEmpty ? (list.first(where: \.isDefault) ?? list.first) : list.first(where: { $0.id == model }) else {
            return RunChoice(engine: engine, model: model, effort: effort)
        }
        return RunChoice(engine: engine, model: m.id, effort: m.efforts.isEmpty ? "" : (m.efforts.contains(effort) ? effort : m.effortOrDefault))
    }
}

/// The rows a form picks engine, model, effort and permission with.
struct RunPickers: View {
    let yard: Yard
    let host: String
    @Binding var choice: RunChoice
    @Binding var permission: Permission

    var body: some View {
        let models = yard.modelsOn(host)
        let list = models[choice.engine] ?? []
        Picker("Engine", selection: Binding(get: { choice.engine }, set: { choice = .resolve($0, model: "", effort: choice.effort, models: models) })) {
            ForEach(engines(models)) { Text($0.name).tag($0) }
        }
        Picker("Model", selection: Binding(get: { choice.model }, set: { choice = .resolve(choice.engine, model: $0, effort: choice.effort, models: models) })) {
            if !list.contains(where: { $0.id == choice.model }) {
                Text(choice.model.isEmpty ? "Default" : choice.model).tag(choice.model)
            }
            ForEach(list) { Text($0.name).tag($0.id) }
        }
        if let efforts = list.first(where: { $0.id == choice.model })?.efforts, !efforts.isEmpty {
            Picker("Effort", selection: $choice.effort) {
                ForEach(efforts, id: \.self) { Text($0.capitalized).tag($0) }
            }
        }
        Picker("Permission", selection: $permission) {
            ForEach(Permission.allCases) { Label($0.label, systemImage: $0.symbol).tag($0) }
        }
    }

    private func engines(_ models: Models) -> [Engine] {
        let list = yard.engines(on: host)
        return list.contains(choice.engine) ? list : list + [choice.engine]
    }
}

/// A folder row that opens the host's folder browser (`folderPicker`); `empty` names what no folder means.
struct FolderRow: View {
    let yard: Yard
    let host: String
    let cwd: String
    var empty = "Choose a folder"
    @Binding var picking: Bool

    var body: some View {
        Button {
            picking = true
        } label: {
            LabeledContent("Folder") {
                Text(cwd.isEmpty ? empty : tildePath(cwd, home: yard.home[host]))
                    .lineLimit(1)
                    .truncationMode(.head)
            }
        }
        .foregroundStyle(.primary)
    }
}

extension View {
    /// The folder browser a `FolderRow` opens; outside the Form, which is lazy.
    func folderPicker(_ picking: Binding<Bool>, yard: Yard, host: String, cwd: Binding<String>) -> some View {
        navigationDestination(isPresented: picking) {
            FolderPicker(yard: yard, host: host, start: cwd.wrappedValue.isEmpty ? (yard.workspace[host] ?? "") : cwd.wrappedValue) { picked in
                cwd.wrappedValue = picked
                picking.wrappedValue = false
            }
        }
    }
}

/// Create or edit an agent: the web form's fields (ui/src/AgentsPage.tsx `AgentForm`).
struct AgentFormView: View {
    let yard: Yard
    let existing: AgentInfo?
    @Environment(\.dismiss) private var dismiss
    @State private var host: String
    @State private var name: String
    @State private var color: String
    @State private var face: String
    @State private var about: String
    @State private var instructions: String
    @State private var memory: String
    @State private var cwd: String
    @State private var permission: Permission
    @State private var choice: RunChoice
    @State private var saving = false
    @State private var problem: String?
    @State private var confirmDelete = false
    @State private var pickFolder = false

    init(yard: Yard, id: String) {
        self.yard = yard
        let a = yard.agents.first { $0.id == id }
        existing = a
        let host = a?.host ?? "local"
        let n = yard.agents.count
        _host = State(initialValue: host)
        _name = State(initialValue: a?.name ?? "")
        _color = State(initialValue: a?.color ?? AgentRules.colors[n % AgentRules.colors.count])
        _face = State(initialValue: a?.face ?? AgentRules.faces[(n * 3 + 1) % AgentRules.faces.count])
        _about = State(initialValue: a?.about ?? "")
        _instructions = State(initialValue: a?.instructions ?? "")
        _memory = State(initialValue: a?.memory ?? "")
        _cwd = State(initialValue: a?.cwd ?? "")
        _permission = State(initialValue: a?.permission ?? .ask)
        let models = yard.modelsOn(host)
        _choice = State(initialValue: a.map { RunChoice.resolve($0.engine, model: $0.model, effort: $0.effort, models: models) } ?? RunChoice.resolve(.claude, model: "", effort: "", models: models))
    }

    private var neighbours: [AgentInfo] { AgentRules.onHost(yard.agents, host) }
    private var nameIssue: String? { AgentRules.nameProblem(name, among: neighbours, id: existing?.id) }
    private var blocker: String? { nameIssue ?? (choice.model.isEmpty ? "Pick a model." : nil) }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 14) {
                        AgentAvatar(id: existing?.id ?? "new", color: color, face: face, size: 56)
                        TextField("Mate name", text: $name)
                            .font(.title3.weight(.semibold))
                            .textInputAutocapitalization(.words)
                            .accessibilityLabel("Name")
                    }
                } footer: {
                    if !name.isEmpty, let nameIssue {
                        Text(nameIssue).foregroundStyle(Color.yardBad)
                    } else {
                        Text(name.trimmingCharacters(in: .whitespaces).isEmpty ? "Give your mate a name to create its @handle." : "Mention it as @\(AgentRules.handleBase(AgentRules.cleanName(name))) in any message.")
                    }
                }
                Section("Appearance") {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 36), spacing: 0)]) {
                        ForEach(AgentRules.colors, id: \.self) { c in
                            Button {
                                color = c
                            } label: {
                                Circle().fill(MatePaint(c).accent)
                                    .frame(width: 26, height: 26)
                                    .overlay { if c == color { Circle().strokeBorder(.primary, lineWidth: 2).padding(-4) } }
                                    .padding(5)
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Colour: \(c)")
                            .accessibilityAddTraits(c == color ? .isSelected : [])
                        }
                    }
                    ColorPicker("Custom colour", selection: Binding(
                        get: { MatePaint(color).accent },
                        set: { if let hex = MatePaint.hex($0) { color = hex } }
                    ), supportsOpacity: false)
                    Picker("Face", selection: $face) {
                        ForEach(AgentRules.faces, id: \.self) { Text($0.capitalized).tag($0) }
                        if !AgentRules.faces.contains(face) { Text("From its id").tag(face) }
                    }
                }
                Section("Description") {
                    TextField("Reviews my pull requests", text: $about)
                }
                Section {
                    TextField("Who it is and how it works: tone, what to check, what never to do", text: $instructions, axis: .vertical)
                        .lineLimit(3...10)
                } header: {
                    Text("Instructions")
                } footer: {
                    Text("Changes take effect on the next message.")
                }
                Section {
                    TextField("Facts to keep in mind: names, conventions, where things live", text: $memory, axis: .vertical)
                        .lineLimit(2...8)
                } header: {
                    Text("Memory")
                } footer: {
                    Text("Your mate can also update these notes.")
                }
                Section {
                    if yard.launchHosts.count > 1 || host != "local" {
                        Picker("Host", selection: Binding(get: { host }, set: { h in
                            guard h != host else { return }
                            host = h
                            // A folder on one host means nothing on another.
                            cwd = ""
                            choice = .resolve(choice.engine, model: choice.model, effort: choice.effort, models: yard.modelsOn(h))
                        })) {
                            ForEach(Array(Set(yard.launchHosts + [host])).sorted(), id: \.self) { Text(yard.hostLabel($0)).tag($0) }
                        }
                    }
                    FolderRow(yard: yard, host: host, cwd: cwd, empty: "Its own folder", picking: $pickFolder)
                    if !cwd.isEmpty {
                        Button("Use its own folder") { cwd = "" }
                    }
                    RunPickers(yard: yard, host: host, choice: $choice, permission: $permission)
                } header: {
                    Text("Workspace")
                } footer: {
                    Text(whereNote)
                }
                if let problem {
                    Section { Text(problem).foregroundStyle(Color.yardBad) }
                }
                if let existing, !existing.builtin {
                    Section {
                        Button("Delete mate", role: .destructive) { confirmDelete = true }
                    }
                }
            }
            .crewList()
            .pickerStyle(.menu)
            .folderPicker($pickFolder, yard: yard, host: host, cwd: $cwd)
            .navigationTitle(existing.map { "Edit \($0.name)" } ?? "New mate")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button(existing == nil ? "Create" : "Save", systemImage: "checkmark") { save() }
                            .disabled(blocker != nil || !yard.isOnline(host))
                    }
                }
            }
            .confirmationDialog("Delete \(existing?.name ?? "")?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete agent", role: .destructive) { remove() }
            } message: {
                Text("Its conversation goes too.")
            }
        }
    }

    private var whereNote: String {
        var note = cwd.isEmpty ? "It works in a folder of its own on \(yard.hostLabel(host))." : "It works in \(tildePath(cwd, home: yard.home[host])), one writer at a time."
        if permission == .full { note += " Full access: it runs anything without asking." }
        if let existing, existing.host != host {
            note += existing.chat == nil ? " It moves to \(yard.hostLabel(host))." : " Its conversation stays readable where it is; the next message starts a new one on \(yard.hostLabel(host))."
        }
        if !yard.isOnline(host) { note += " \(yard.hostLabel(host)) is offline: changes can be saved once it is back." }
        return note
    }

    private func save() {
        var a: [String: JSON] = [
            "name": .string(AgentRules.cleanName(name)), "color": .string(color), "face": .string(face),
            "about": .string(about), "instructions": .string(instructions),
            "engine": .string(choice.engine.rawValue), "model": .string(choice.model), "effort": .string(choice.effort),
            "account": .string(existing?.account ?? "default"), "cwd": .string(cwd),
            "permission": .string(permission.rawValue), "host": .string(host),
        ]
        if let existing {
            a["id"] = .string(existing.id)
            // The agent edits its own memory: send it only when changed here.
            if memory != existing.memory { a["memory"] = .string(memory) }
        } else {
            a["memory"] = .string(memory)
            // As on the web: a new agent starts with no connectors; the owner adds them.
            a["mcp"] = []
        }
        saving = true
        problem = nil
        Task {
            let refusal = await yard.saveAgent(a)
            saving = false
            if let refusal { problem = refusal } else { dismiss() }
        }
    }

    private func remove() {
        guard let existing else { return }
        Task {
            if let refusal = await yard.deleteAgent(existing.id) { problem = refusal } else { dismiss() }
        }
    }
}
