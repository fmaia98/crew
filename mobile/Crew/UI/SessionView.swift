import QuickLook
import SwiftUI

struct SessionView: View {
    let yard: Yard
    let id: String
    @Environment(AppModel.self) private var app
    @Environment(VoiceController.self) private var voice
    @Environment(\.openURL) private var openURL
    @State private var uploads: [UploadDraft] = []
    @State private var renaming = false
    @State private var mateTab: MateTab = .chat
    @State private var profileShown = false
    @State private var newTitle = ""
    @State private var attachmentPreview: URL?
    @State private var attachmentDirectory: URL?
    @State private var selectedArtifact: ArtifactReference?
    @State private var openedMarkdown: MarkdownSource?
    @State private var askingForMarkdown = false
    @State private var markdownPath = ""
    @State private var pendingArtifactID: String?
    @State private var openingAttachment = false
    @State private var attachmentError: String?

    private func openAttachment(_ attachment: Attachment) {
        guard !openingAttachment else { return }
        openingAttachment = true
        let openedAt = app.notificationOpen
        Task {
            defer { openingAttachment = false }
            let result = await yard.attachmentData(sessionId: id, attachment: attachment)
            guard openedAt == app.notificationOpen else { return }
            switch result {
            case .success(let data):
                let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                do {
                    let name = (attachment.name as NSString).lastPathComponent
                    let filename = ["", ".", ".."].contains(name) ? "Attachment" : name
                    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                    let url = directory.appendingPathComponent(filename)
                    try data.write(to: url, options: .atomic)
                    removeAttachmentPreview()
                    attachmentDirectory = directory
                    attachmentPreview = url
                } catch {
                    try? FileManager.default.removeItem(at: directory)
                    attachmentError = error.localizedDescription
                }
            case .failure(let error):
                attachmentError = error.message
            }
        }
    }

    private func removeAttachmentPreview() {
        if let attachmentDirectory { try? FileManager.default.removeItem(at: attachmentDirectory) }
        attachmentDirectory = nil
    }

    private var session: SessionMeta? { yard.sessions[id] }

    private var pendingArtifact: ArtifactReference? {
        guard let pendingArtifactID else { return nil }
        for item in yard.items(id) {
            if case .artifact(_, let reference, _) = item, reference.id == pendingArtifactID, reference.sessionId == id {
                return reference
            }
        }
        return nil
    }
    private var draft: Binding<String> {
        Binding(get: { yard.drafts[id] ?? "" }, set: { yard.drafts[id] = $0 })
    }

    var body: some View {
        let items = yard.items(id)
        let mate = session.flatMap { yard.agentOf($0) }
        let matePaint = mate.map { MatePaint($0.color) }
        let rows = ThreadRow.build(items, compactWork: true, keepTiming: mate == nil)
        let cue = VoiceRules.cue(items)
        let running = session?.status == .running || session?.status == .queued

        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                if let session, mate == nil { SessionHeader(session: session, yard: yard) }
                if mate == nil || mateTab == .chat {
                    if !yard.loaded(id) {
                        VStack(alignment: .leading, spacing: 12) {
                            if let preview = session?.lastMessage, !preview.isEmpty {
                                Text(preview).lineLimit(5).foregroundStyle(.secondary)
                            }
                            HStack {
                                ProgressView().controlSize(.small)
                                Text("Loading conversation…").font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                        .padding(14)
                    } else if yard.hasEarlier(id) {
                        Button(yard.loadingEarlier.contains(id) ? "Loading…" : "Load earlier messages") {
                            yard.loadEarlier(id)
                        }
                        .disabled(yard.loadingEarlier.contains(id) || yard.link != .online)
                        .frame(maxWidth: .infinity)
                    }
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        rowView(row, at: index, of: rows, mate: mate, matePaint: matePaint)
                    }
                    if running, !streamingLast(items, rows: rows) {
                        if let mate {
                            // The first response has not streamed yet.
                            MateWorkingLine(mate: mate, line: MateWorking.line(items))
                                .padding(.top, 2)
                        } else {
                            WorkingIndicator(since: turnStart(items), engine: session?.engine ?? .claude)
                                .padding(.top, 2)
                        }
                    }
                    if session?.status == .queued, let reason = queuedReason(items) {
                        NoteLine(text: reason, symbol: "hourglass")
                    }
                } else if let mate {
                    MateSlackSessionsView(yard: yard, mate: mate, tab: $mateTab)
                }
                Color.clear.frame(height: 4).id("end")
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .fullScreenCover(item: $selectedArtifact) { reference in
            if reference.kind == "board" {
                BoardScreen(reference: reference, yard: yard)
            } else {
                ArtifactScreen(reference: reference, yard: yard, openArtifact: { pendingArtifactID = $0 })
            }
        }
        .onChange(of: pendingArtifact) { _, artifact in
            if let artifact {
                pendingArtifactID = nil
                selectedArtifact = artifact
            }
        }
        .task(id: yard.loaded(id)) {
            guard yard.loaded(id), yard.demo,
                  let screen = app.screen, screen.hasPrefix("artifact:") else { return }
            let parts = screen.split(separator: ":", maxSplits: 2)
            guard parts.count == 3, parts[1] == id else { return }
            for item in yard.items(id) {
                if case .artifact(_, let reference, _) = item, reference.id == String(parts[2]) {
                    openArtifact(reference)
                    break
                }
            }
        }
        .quickLookPreview($attachmentPreview)
        .onChange(of: attachmentPreview) { _, url in
            if url == nil { removeAttachmentPreview() }
        }
        .alert("Couldn’t open attachment", isPresented: Binding(
            get: { attachmentError != nil },
            set: { if !$0 { attachmentError = nil } }
        )) {
            Button("OK") { attachmentError = nil }
        } message: {
            Text(attachmentError ?? "")
        }
        .defaultScrollAnchor(mateTab == .slack ? .top : .bottom)
        .defaultScrollAnchor(mateTab == .slack ? .top : .bottom, for: .sizeChanges)
        .safeAreaInset(edge: .top, spacing: 0) {
            if let mate { threadPicker(mate) }
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 8) {
                if session?.status == .running, let plan = items.latestTodo {
                    TodoProgressLine(reference: plan) { selectedArtifact = plan }
                        .padding(.horizontal, 12)
                        .frame(maxWidth: 760)
                }
                if let pending = session?.pending, !pending.isEmpty {
                    QueuedMessages(pending: pending) { m, drop in yard.unqueue(id, messageId: m.id, drop: drop) }
                        .padding(.horizontal, 12)
                }
                if mate == nil || mateTab == .chat {
                Composer(
                    text: draft, uploads: $uploads,
                    placeholder: placeholder(mateName: mate?.name),
                    running: running,
                    skillScope: PromptSkillScope(yard: yard, host: session?.host ?? "local", cwd: session?.cwd ?? ""),
                    onSend: send,
                    onStop: { yard.interrupt(id) },
                    upload: { name, mime, data in await yard.upload(name: name, mime: mime, data: data, sessionId: id, host: session?.host ?? "local") }
                )
                .frame(maxWidth: 760)
                }
            }
        }
        .navigationTitle(session?.displayTitle ?? "Session")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let session, let agent = yard.agentOf(session) {
                ToolbarItem(placement: .principal) {
                    Button {
                        profileShown = true
                    } label: {
                        HStack(spacing: 6) {
                            MateFace(color: agent.color, face: agent.face, mood: MateEntry.mood(agent, chat: session, offline: false), size: 30)
                            Text(agent.name).font(.headline).lineLimit(1)
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("agent-conversation-title")
                    .accessibilityLabel("\(agent.name) profile")
                }
            }
            ToolbarItem(placement: .topBarTrailing) { menu }
        }
        .onAppear {
            yard.view(id)
            voice.attach(VoiceTarget(id: id, text: { yard.drafts[id] ?? "" }, setText: { yard.drafts[id] = $0 }, submit: send), cueKey: cue?.key)
        }
        .onDisappear {
            yard.unview(id)
            voice.detach(id)
        }
        .onChange(of: app.notificationOpen) {
            guard app.selected == id else { return }
            mateTab = .chat
            profileShown = false
            selectedArtifact = nil
            openedMarkdown = nil
            pendingArtifactID = nil
            askingForMarkdown = false
            renaming = false
            attachmentError = nil
            // Quick Look releases the file before the existing cleanup runs.
            attachmentPreview = nil
        }
        .onChange(of: cue?.key) { _, key in
            voice.observe(cueKey: key, cue: cue?.cue, for: id)
        }
        .onChange(of: yard.returned[id]) { _, back in
            guard let back else { return }
            yard.returned[id] = nil
            draft.wrappedValue = VoiceRules.joinDictation(draft.wrappedValue, back)
        }
        .alert("Rename session", isPresented: $renaming) {
            TextField("Title", text: $newTitle)
            Button("Rename") {
                let title = newTitle
                Task { if let problem = await yard.rename(id, title: title) { yard.problem = problem } }
            }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Open Markdown file", isPresented: $askingForMarkdown) {
            TextField("Path in this session", text: $markdownPath)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Open") {
                let path = markdownPath.trimmingCharacters(in: .whitespacesAndNewlines)
                if !path.isEmpty { openedMarkdown = .file(path) }
            }
            Button("Cancel", role: .cancel) {}
        }
        .fullScreenCover(item: $openedMarkdown) { source in
            MarkdownDocumentView(yard: yard, sessionId: id, source: source)
        }
        .sheet(isPresented: $profileShown) {
            if let mate { MateProfileView(yard: yard, mate: mate, tab: $mateTab) }
        }
    }

    private func openArtifact(_ reference: ArtifactReference) {
        if reference.kind == "markdown" {
            openedMarkdown = .artifact(reference)
        } else {
            selectedArtifact = reference
        }
    }

    /// Keep the switch reachable even hundreds of messages into a chat.
    private func threadPicker(_ mate: AgentInfo) -> some View {
        let threads = yard.mateSlackThreads(mate)
        let count = threads.needsYou.count + threads.active.count + threads.done.count
        return Picker("View", selection: $mateTab) {
            ForEach(MateTab.allCases) { tab in
                Text(tab == .slack && count > 0 ? "Slack \(count)" : tab.title).tag(tab)
            }
        }
        .pickerStyle(.segmented)
        .accessibilityIdentifier("mate-view-switch")
        .frame(maxWidth: 728)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .background(.background)
    }

    private func placeholder(mateName: String?) -> String {
        guard let session else { return "Reply" }
        if session.status == .running { return session.engine.canSteer ? "Steer the agent" : "Queue a message" }
        return "Reply to \(mateName ?? session.engine.name)"
    }

    /// Whether the row above is a message from the same side, so this bubble's
    /// top corner tightens, and whether the row below is, so a mate's face comes
    /// under the last reply of a run.
    private func same(_ row: ThreadRow, _ other: ThreadRow?) -> Bool {
        guard let other, case .item(let a) = row, case .item(let b) = other else { return false }
        switch (a, b) {
        case (.user, .user), (.assistant, .assistant): return true
        default: return false
        }
    }

    @ViewBuilder
    private func rowView(_ row: ThreadRow, at index: Int, of rows: [ThreadRow], mate: AgentInfo?, matePaint: MatePaint?) -> some View {
        let above = index > 0 ? rows[index - 1] : nil
        let below = index + 1 < rows.count ? rows[index + 1] : nil
        let topFlush = same(row, above)
        switch row {
        case .activity(_, let entries):
            ActivityCard(mate: mate, engine: session?.engine ?? .claude, entries: entries, live: below == nil && session?.status == .running, since: turnStart(yard.items(id)))
        case .tools(_, let nodes):
            ToolGroupView(nodes: nodes, accent: (session?.engine ?? .claude).tint)
        case .item(let item):
            switch item {
            case .user(_, let text, let attachments, let steered):
                UserBubble(text: text, attachments: attachments, steered: steered, topFlush: topFlush, openAttachment: openAttachment)
            case .assistant(_, _, let text, let streaming):
                AssistantText(text: text, streaming: streaming, mate: mate, topFlush: topFlush, showFace: mate != nil && !same(row, below))
            case .reasoning(_, _, let text, let streaming):
                ReasoningView(text: text, streaming: streaming)
            case .turn(_, let start, let end, let status):
                TurnFooter(start: start, end: end, status: status)
            case .tool(let t):
                ToolGroupView(nodes: [ToolNode(tool: t, children: [])])
            case .artifact(_, let reference, _):
                ArtifactCard(reference: reference) { openArtifact(reference) }
            case .diff(_, let files):
                DiffCard(files: files)
            case .approval(let a):
                if let mate, let matePaint {
                    MateApprovalCard(approval: a, mate: mate, paint: matePaint) { decision in
                        yard.approve(id, requestId: a.requestId, decision: decision)
                    }
                } else {
                    ApprovalCard(approval: a) { decision in yard.approve(id, requestId: a.requestId, decision: decision) }
                }
            case .error(_, let message):
                ErrorCard(message: message)
            case .note(_, let text):
                NoteLine(text: text)
            case .queued(_, let reason):
                NoteLine(text: "Waiting for room on the host: \(reason)", symbol: "hourglass")
            }
        }
    }

    private func streamingLast(_ items: [Item], rows: [ThreadRow]) -> Bool {
        if case .assistant(_, _, _, true)? = items.last { return true }
        if case .activity? = rows.last { return true }
        if case .approval(let a)? = items.last, a.decision == nil { return true }
        return false
    }

    private func turnStart(_ items: [Item]) -> Date? {
        for it in items.reversed() { if case .turn(_, let start?, nil, _) = it { return Date(timeIntervalSince1970: start / 1000) } }
        return nil
    }

    private func queuedReason(_ items: [Item]) -> String? {
        for it in items.reversed() { if case .queued(_, let reason) = it { return reason } }
        return nil
    }

    private func send() {
        let text = draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let attachments = uploads.compactMap(\.attachment)
        guard !text.isEmpty || !attachments.isEmpty else { return }
        yard.sendMessage(id, text: text, attachments: attachments)
        draft.wrappedValue = ""
        uploads = []
        voice.sent()
    }

    private var webPage: URL? {
        var url = URLComponents(url: yard.host, resolvingAgainstBaseURL: false)
        url?.path = "/"
        url?.fragment = "/s/\(id)"
        return url?.url
    }

    private var menu: some View {
        Menu {
            if let session {
                Button("Terminal", systemImage: "terminal") {
                    app.workspaceTab = .terminal
                    app.workspace = id
                }
                Button("Processes", systemImage: "cpu") {
                    app.workspaceTab = .processes
                    app.workspace = id
                }
                Button("Open Markdown file", systemImage: "doc.text") {
                    markdownPath = ""
                    askingForMarkdown = true
                }
                Divider()
                let models = yard.modelsOn(session.host)[session.engine] ?? []
                if !models.isEmpty {
                    Picker(selection: Binding(get: { session.model }, set: { m in
                        let effort = models.first { $0.id == m }?.effortOrDefault ?? session.effort
                        yard.setModel(id, model: m, effort: effort)
                    })) {
                        ForEach(models) { Text($0.name).tag($0.id) }
                    } label: {
                        Label("Model", systemImage: "cpu")
                    }
                    .pickerStyle(.menu)
                    let efforts = models.first { $0.id == session.model }?.efforts ?? []
                    if !efforts.isEmpty {
                        Picker(selection: Binding(get: { session.effort }, set: { yard.setModel(id, model: session.model, effort: $0) })) {
                            ForEach(efforts, id: \.self) { Text($0.capitalized).tag($0) }
                        } label: {
                            Label("Effort", systemImage: "gauge.with.dots.needle.50percent")
                        }
                        .pickerStyle(.menu)
                    }
                }
                Picker(selection: Binding(get: { session.permission }, set: { yard.setPermission(id, $0) })) {
                    ForEach(Permission.allCases) { Label($0.label, systemImage: $0.symbol).tag($0) }
                } label: {
                    Label("Permission", systemImage: "lock.shield")
                }
                .pickerStyle(.menu)
                Divider()
                Button(session.pinned ? "Unpin" : "Pin", systemImage: session.pinned ? "pin.slash" : "pin") { yard.setPinned(id, !session.pinned) }
                Button("Rename", systemImage: "pencil") {
                    newTitle = session.title
                    renaming = true
                }
                if !yard.demo, let page = webPage {
                    Button("Open on the web", systemImage: "safari") { openURL(page) }
                }
                Divider()
                if session.status == .running {
                    Button("Stop", systemImage: "stop.circle", role: .destructive) { yard.interrupt(id) }
                }
                Button(session.archived ? "Unarchive" : "Archive", systemImage: "archivebox") {
                    yard.setArchived(id, !session.archived)
                    if !session.archived { app.selected = nil }
                }
            }
        } label: {
            Image(systemName: "ellipsis")
        }
        .accessibilityLabel("Session options")
    }
}

/// The session's engine, model and place, above its thread.
struct SessionHeader: View {
    let session: SessionMeta
    let yard: Yard

    var body: some View {
        let model = yard.modelsOn(session.host)[session.engine]?.first { $0.id == session.model }?.name ?? session.model
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                EngineBadge(engine: session.engine, size: 22)
                Text("\(session.engine.name) · \(model)\(session.effort.isEmpty ? "" : " · \(session.effort)")")
                    .font(.footnote.weight(.medium))
                Spacer(minLength: 0)
                Label(session.permission.label, systemImage: session.permission.symbol)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            HStack(spacing: 6) {
                Image(systemName: session.isRemote ? "cloud" : "folder")
                Text(session.projectName)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            .font(.caption.monospaced())
            .foregroundStyle(.secondary)
        }
        .padding(12)
        .background(.fill.quinary, in: .rect(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// Messages sent while the agent worked, waiting for their turn.
struct QueuedMessages: View {
    let pending: [PendingMessage]
    let take: (PendingMessage, Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(pending) { m in
                HStack(spacing: 8) {
                    Image(systemName: "tray.full").foregroundStyle(.secondary)
                    Text(m.text.isEmpty ? "\(m.attachments.count) attachment(s)" : m.text)
                        .font(.subheadline)
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button("Edit") { take(m, false) }
                        .font(.footnote.weight(.semibold))
                    Button {
                        take(m, true)
                    } label: {
                        Image(systemName: "xmark").font(.caption.weight(.bold))
                    }
                    .accessibilityLabel("Remove queued message")
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .glassEffect(.regular, in: .rect(cornerRadius: 18))
            }
        }
    }
}
