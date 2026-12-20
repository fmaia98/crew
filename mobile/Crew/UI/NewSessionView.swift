import SwiftUI

/// A full page with the prompt first, as on the desktop: what to do, then
/// where and with which engine.
struct NewSessionView: View {
    let yard: Yard
    @Environment(AppModel.self) private var app
    @Environment(VoiceController.self) private var voice
    @Environment(\.dismiss) private var dismiss
    @AppStorage("new.engine") private var engineRaw = Engine.claude.rawValue
    @AppStorage("new.model") private var savedModel = ""
    @AppStorage("new.effort") private var savedEffort = ""
    @AppStorage("new.permission") private var permissionRaw = Permission.ask.rawValue
    @AppStorage("new.cwd") private var savedCwd = ""
    @State private var host = "local"
    @State private var remoteFolders: [String: String] = [:]
    @State private var uploads: [UploadDraft] = []
    @State private var starting = false
    @State private var problem: String?
    @State private var pickFolder = false

    private var engine: Engine { Engine(rawValue: engineRaw) ?? .claude }
    private var models: [ModelInfo] { yard.modelsOn(host)[engine] ?? [] }
    private var model: ModelInfo? { models.first { $0.id == savedModel } ?? models.first(where: \.isDefault) ?? models.first }
    private var effort: String {
        guard let model else { return savedEffort }
        return model.efforts.contains(savedEffort) ? savedEffort : model.effortOrDefault
    }
    private var permission: Permission { Permission(rawValue: permissionRaw) ?? .ask }
    private var cwd: String {
        let saved = host == "local" ? savedCwd : (remoteFolders[host] ?? "")
        return yard.projectPath(for: saved, host: host)
            ?? yard.recentFolders(host: host).first
            ?? yard.projectPath(for: yard.workspace[host] ?? "", host: host)
            ?? ""
    }
    private var draft: Binding<String> { Binding(get: { yard.drafts[""] ?? "" }, set: { yard.drafts[""] = $0 }) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    enginePicker
                    settings
                    if let problem {
                        ErrorCard(message: problem)
                    }
                }
                .padding(.horizontal, 18)
                .padding(.bottom, 20)
                .frame(maxWidth: 700)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .tint(Color.yardAccent)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Composer(
                    text: draft, uploads: $uploads,
                    placeholder: "Describe the task",
                    skillScope: PromptSkillScope(yard: yard, host: host, cwd: cwd),
                    onSend: start,
                    upload: { name, mime, data in await yard.upload(name: name, mime: mime, data: data, sessionId: nil, host: host) }
                )
                .disabled(starting)
                .frame(maxWidth: 700)
            }
            .navigationTitle("New session")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                if starting {
                    ToolbarItem(placement: .confirmationAction) { ProgressView() }
                }
            }
            .navigationDestination(isPresented: $pickFolder) {
                FolderPicker(yard: yard, host: host, start: cwd, title: "Project") { picked in
                    if host == "local" { savedCwd = picked }
                    else { remoteFolders[host] = picked }
                    pickFolder = false
                }
            }
        }
        .onAppear {
            voice.attach(VoiceTarget(id: "", text: { yard.drafts[""] ?? "" }, setText: { yard.drafts[""] = $0 }, submit: start), cueKey: nil)
        }
        .onDisappear { voice.detach("") }
    }

    private var enginePicker: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            GlassEffectContainer(spacing: 8) {
                HStack(spacing: 8) {
                    ForEach(yard.engines(on: host)) { e in
                        Button {
                            withAnimation(.snappy) { engineRaw = e.rawValue }
                        } label: {
                            HStack(spacing: 8) {
                                EngineBadge(engine: e, size: 24)
                                Text(e.name).font(.subheadline.weight(.semibold))
                            }
                            .padding(.leading, 6)
                            .padding(.trailing, 14)
                            .padding(.vertical, 6)
                        }
                        .buttonStyle(.plain)
                        .background(e == engine ? Color.yardBubble : Color.clear, in: .rect(cornerRadius: 12))
                        .accessibilityAddTraits(e == engine ? .isSelected : [])
                    }
                }
                .padding(.vertical, 4)
            }
        }
    }

    private var settings: some View {
        VStack(spacing: 0) {
            if yard.launchHosts.count > 1 {
                row("Host", "server.rack") {
                    Picker("Host", selection: $host) {
                        ForEach(yard.launchHosts, id: \.self) { Text(yard.hostLabel($0)).tag($0) }
                    }
                }
                Divider().padding(.leading, 48)
            }
            Button {
                pickFolder = true
            } label: {
                row("Project", "folder") {
                    HStack(spacing: 6) {
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(cwd.isEmpty ? "Choose a project" : SessionMeta.name(of: cwd))
                                .font(.subheadline.weight(.semibold))
                            if !cwd.isEmpty, cwd != yard.home[host] {
                                Text(tildePath((cwd as NSString).deletingLastPathComponent, home: yard.home[host]))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                    .truncationMode(.head)
                            }
                        }
                        .multilineTextAlignment(.trailing)
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                    }
                }
            }
            .buttonStyle(.plain)
            Divider().padding(.leading, 48)
            row("Model", "cpu") {
                Menu {
                    Picker("Model", selection: Binding(get: { model?.id ?? "" }, set: { savedModel = $0 })) {
                        ForEach(models) { Text($0.name).tag($0.id) }
                    }
                    if let model, !model.efforts.isEmpty {
                        Picker("Effort", selection: Binding(get: { effort }, set: { savedEffort = $0 })) {
                            ForEach(model.efforts, id: \.self) { Text($0.capitalized).tag($0) }
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(model.map { "\($0.name)\(effort.isEmpty ? "" : " · \(effort.capitalized)")" } ?? "Default")
                        Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(.tint)
                    }
                    .foregroundStyle(.primary)
                }
            }
            Divider().padding(.leading, 48)
            row("Permission", permission.symbol) {
                Picker("Permission", selection: $permissionRaw) {
                    ForEach(Permission.allCases) { Text($0.label).tag($0.rawValue) }
                }
            }
        }
        .pickerStyle(.menu)
        .padding(.vertical, 4)
        .overlay { RoundedRectangle(cornerRadius: 16).stroke(.quaternary) }
    }

    private func row<Trailing: View>(_ title: String, _ symbol: String, @ViewBuilder trailing: () -> Trailing) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol)
                .foregroundStyle(.secondary)
                .frame(width: 24)
            Text(title)
            Spacer(minLength: 12)
            trailing()
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 50)
        .contentShape(.rect)
    }

    private func start() {
        let text = draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let attachments = uploads.compactMap(\.attachment)
        guard !text.isEmpty || !attachments.isEmpty, !starting else { return }
        guard let model else { problem = "\(engine.name) has no models on \(yard.hostLabel(host)). Is it installed and logged in?"; return }
        guard !cwd.isEmpty else { problem = "Choose a project for the session."; return }
        starting = true
        problem = nil
        voice.sent()
        let request = Yard.NewSession(engine: engine, model: model.id, effort: effort, cwd: cwd, text: text, permission: permission, worktree: true, host: host, attachments: attachments)
        Task {
            let result = await yard.create(request)
            starting = false
            switch result {
            case .success(let id):
                yard.drafts[""] = ""
                uploads = []
                app.selected = id
                dismiss()
            case .failure(let e):
                problem = e.message
                if voice.voiceOn { voice.turnOff() }
            }
        }
    }
}

/// Recent projects and the host's directory browser.
struct FolderPicker: View {
    let yard: Yard
    let host: String
    let start: String
    var title = "Folder"
    let pick: (String) -> Void
    @State private var path: String?
    @State private var query = ""

    var body: some View {
        let home = yard.home[host] ?? "/"
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let projects = yard.recentProjects(host: host).filter {
            search.isEmpty || $0.name.localizedStandardContains(search) || $0.path.localizedStandardContains(search)
        }
        List {
            if let path {
                directory(path, search: search)
            } else {
                if !projects.isEmpty {
                    Section("Recent") {
                        ForEach(projects) { project in
                            Button {
                                pick(project.path)
                            } label: {
                                HStack {
                                    Label {
                                        VStack(alignment: .leading, spacing: 3) {
                                            Text(project.name)
                                            let parent = (project.path as NSString).deletingLastPathComponent
                                            Text("\(tildePath(parent, home: home)) · \(project.sessionCount) \(project.sessionCount == 1 ? "session" : "sessions")")
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                        }
                                    } icon: {
                                        Image(systemName: project.isRepository ? "folder.fill" : "folder")
                                    }
                                    Spacer()
                                    if project.path == start { Image(systemName: "checkmark").foregroundStyle(.tint) }
                                }
                            }
                        }
                    }
                }
                if search.isEmpty {
                    Section("Browse") {
                        Button("Home", systemImage: "house") { go(home) }
                        if let workspace = yard.projectPath(for: yard.workspace[host] ?? "", host: host),
                           workspace != home {
                            Button(SessionMeta.name(of: workspace), systemImage: "folder") { go(workspace) }
                        }
                    }
                } else if projects.isEmpty {
                    ContentUnavailableView.search(text: search)
                }
            }
        }
        .foregroundStyle(.primary)
        .crewList()
        .navigationTitle(path.map { SessionMeta.name(of: $0) } ?? title)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: path == nil ? "Search projects" : "Filter folders")
    }

    @ViewBuilder private func directory(_ path: String, search: String) -> some View {
        let listing = yard.dirs[DirListing.key(host, path)]
        Section {
            Button("Use \(SessionMeta.name(of: path))", systemImage: "checkmark.circle.fill") { pick(path) }
                .font(.headline)
        } footer: {
            Text(tildePath(path, home: yard.home[host]))
        }
        Section("Folders") {
            Button("Recent projects", systemImage: "clock.arrow.circlepath") { self.path = nil; query = "" }
            if path != "/" {
                Button("Up", systemImage: "arrow.up.left") { go((path as NSString).deletingLastPathComponent) }
            }
            if let listing {
                if let error = listing.error { Text(error).foregroundStyle(Color.yardBad) }
                ForEach(listing.dirs.filter {
                    !$0.name.hasPrefix(".") && (search.isEmpty || $0.name.localizedStandardContains(search))
                }) { dir in
                    Button {
                        go((path as NSString).appendingPathComponent(dir.name))
                    } label: {
                        HStack {
                            Label(dir.name, systemImage: dir.git ? "folder.fill" : "folder")
                            Spacer()
                            Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                        }
                    }
                }
            } else {
                ProgressView()
            }
        }
    }

    private func go(_ p: String) {
        let next = p.isEmpty ? "/" : p
        path = next
        query = ""
        yard.listDirs(next, host: host)
    }
}
