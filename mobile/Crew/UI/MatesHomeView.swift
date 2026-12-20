import SwiftUI

/// The iPhone home, Mates first (design round 3, Home A): a header of glass
/// pills, the Mates title, the mates that need you above the rest, and a
/// floating glass bar for Mates, Sessions and Automations with search beside it.
struct MatesHomeView: View {
    let yard: Yard
    @Environment(AppModel.self) private var app
    @Environment(\.reportWindowAnchor) private var anchor
    private var tab: HomeTab { app.homeTab }
    @State private var query = ""
    @State private var searching = false
    @State private var deleting: AgentInfo?
    @State private var report: ReportDraft?
    @State private var reportSent = false
    @FocusState private var searchFocused: Bool

    var body: some View {
        ZStack(alignment: .bottom) {
            content
                .safeAreaInset(edge: .top, spacing: 0) { topBar }
            tabBar
        }
        .toolbar(.hidden, for: .navigationBar)
        .sheet(item: $report) { draft in
            BugReportView(yard: yard, draft: draft) { reportSent = true }
        }
        .alert("Report sent", isPresented: $reportSent) {
            Button("OK", role: .cancel) {}
        }
        .confirmationDialog("Delete this mate?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { agent in
            Button("Delete \(agent.name)", role: .destructive) {
                Task { if let problem = await yard.deleteAgent(agent.id) { yard.problem = problem } }
            }
        } message: { _ in
            Text("Its conversation goes too.")
        }
    }

    // MARK: Header

    /// The header is an inset, not a row: the list's scroll edge effect then
    /// starts under it instead of washing over the glass.
    private var topBar: some View {
        VStack(spacing: 0) {
            header
                .padding(.horizontal, 16)
                .padding(.top, 2)
            if searching {
                searchField
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
            } else {
                Color.clear.frame(height: 6)
            }
        }
        .background(Color(uiColor: .systemBackground))
    }

    private var header: some View {
        HStack(spacing: 8) {
            HostMenu(yard: yard)
                .padding(.horizontal, 12)
                .frame(height: 44)
                .glassEffect(.regular.interactive(), in: .capsule)

            Spacer(minLength: 0)

            HStack(spacing: 0) {
                Button {
                    if tab == .automations {
                        app.automationForm = FormRoute(host: "local", id: "new")
                    } else {
                        app.agentForm = FormRoute(host: "local", id: "new")
                    }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 18, weight: .semibold))
                        .frame(width: 48, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(tab == .automations ? "New automation" : "New mate")
                .accessibilityIdentifier(tab == .automations ? "new-automation" : "new-agent")
                Menu {
                    more
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 18, weight: .semibold))
                        .frame(width: 48, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("More")
                .accessibilityIdentifier("compose-menu")
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: .capsule)
        }
    }

    @ViewBuilder private var more: some View {
        Button("New session", systemImage: "square.and.pencil") { app.showNew = true }
            .accessibilityIdentifier("new-session")
        Button("Automations", systemImage: "clock.arrow.2.circlepath") { open(.automations) }
        if let url = slackConnectorsURL(yard.host) {
            Link(destination: url) { Label("Connectors", systemImage: "powerplug") }
        }
        Button("Settings", systemImage: "gearshape") { app.showSettings = true }
        Divider()
        Button("Report a bug", systemImage: "ladybug") {
            report = ReportDraft(page: tab == .automations ? "#/automations" : "#/", screenshot: anchor?.windowScreenshot)
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(.secondary)
            TextField("Search " + tab.rawValue, text: $query)
                .textFieldStyle(.plain)
                .focused($searchFocused)
                .submitLabel(.done)
                .onSubmit { searching = false }
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .glassEffect(.regular, in: .capsule)
        .onAppear { searchFocused = true }
    }

    // MARK: Content

    @ViewBuilder private var content: some View {
        switch tab {
        case .mates: matesList
        case .sessions: sessionsList
        case .automations: AutomationsView(yard: yard, query: query)
        }
    }

    private var matesList: some View {
        @Bindable var app = app
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let all = yard.mateEntries().filter { entry in
            search.isEmpty
                || entry.agent.name.localizedStandardContains(search)
                || entry.agent.handle.localizedStandardContains(search)
                || entry.agent.about.localizedStandardContains(search)
        }
        let groups = MateEntry.needsYouFirst(all)
        // A plain session waiting for an approval or stopped by an error still
        // needs you: it keeps the top of the home, above the mates.
        let sessions = yard.sessionsNeedingYou.filter { search.isEmpty || FeedItem.session($0).matches(search) }
        return List(selection: $app.selection) {
            title("Mates")
            offlineRow
            if !sessions.isEmpty || !groups.needsYou.isEmpty {
                section("Needs you")
                ForEach(sessions) { session in sessionRow(session) }
                ForEach(groups.needsYou) { entry in mateRow(entry) }
            }
            if !groups.rest.isEmpty {
                section("All mates")
                ForEach(groups.rest) { entry in mateRow(entry) }
            }
            if all.isEmpty && sessions.isEmpty {
                emptyMates(search)
            }
        }
        .listStyle(.plain)
        .contentMargins(.bottom, 100, for: .scrollContent)
        .refreshable { yard.refresh() }
    }

    private var sessionsList: some View {
        @Bindable var app = app
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let sessions = yard.sessionTabSessions.filter { search.isEmpty || FeedItem.session($0).matches(search) }
        // Searching still finds what was archived, so it can be brought back.
        let archived = search.isEmpty ? [] : yard.homeSessions
            .filter { $0.archived && FeedItem.session($0).matches(search) }
            .sorted { $0.updatedAt > $1.updatedAt }
        return List(selection: $app.selection) {
            title("Sessions")
            offlineRow
            if sessions.isEmpty && archived.isEmpty {
                ContentUnavailableView(
                    search.isEmpty ? "No sessions" : "No sessions found",
                    systemImage: "bubble.left.and.bubble.right",
                    description: Text(search.isEmpty ? "Start one with New session." : "Try another word."))
                    .listRowSeparator(.hidden)
            }
            ForEach(sessions) { session in sessionRow(session) }
            if !archived.isEmpty {
                section("Archived")
                ForEach(archived) { session in sessionRow(session) }
            }
        }
        .listStyle(.plain)
        .contentMargins(.bottom, 100, for: .scrollContent)
        .refreshable { yard.refresh() }
    }

    @ViewBuilder private var offlineRow: some View {
        if case .offline(let why) = yard.link {
            OfflineRow(reason: why) { yard.resume() }
                .listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
        }
    }

    // MARK: Rows

    private func title(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 34, weight: .bold))
            .listRowInsets(EdgeInsets(top: 14, leading: 20, bottom: 6, trailing: 20))
            .listRowSeparator(.hidden)
    }

    private func section(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.secondary)
            .textCase(nil)
            .listRowInsets(EdgeInsets(top: 12, leading: 20, bottom: 2, trailing: 20))
            .listRowSeparator(.hidden)
    }

    private func sessionRow(_ session: SessionMeta) -> some View {
        SessionRow(session: session, hostLabel: session.isRemote ? yard.hostLabel(session.host) : nil)
            .tag(FeedRoute.session(session.id))
            .accessibilityIdentifier("session-row-\(session.id)")
            .listRowInsets(EdgeInsets(top: 6, leading: 20, bottom: 6, trailing: 20))
            .swipeActions(edge: .leading) {
                Button(session.pinned ? "Unpin" : "Pin", systemImage: session.pinned ? "pin.slash" : "pin") {
                    yard.setPinned(session.id, !session.pinned)
                }
                .tint(.yardWarn)
            }
            .swipeActions(edge: .trailing) {
                Button(session.archived ? "Unarchive" : "Archive", systemImage: "archivebox") {
                    yard.setArchived(session.id, !session.archived)
                    if !session.archived, app.selected == session.id { app.selected = nil }
                }
                .tint(.indigo)
            }
            .contextMenu {
                Button(session.pinned ? "Unpin" : "Pin", systemImage: session.pinned ? "pin.slash" : "pin") {
                    yard.setPinned(session.id, !session.pinned)
                }
                Button(session.archived ? "Unarchive" : "Archive", systemImage: "archivebox") {
                    yard.setArchived(session.id, !session.archived)
                }
                if session.status == .running {
                    Button("Stop", systemImage: "stop.circle", role: .destructive) { yard.interrupt(session.id) }
                }
            }
    }

    private func mateRow(_ entry: MateEntry) -> some View {
        MateRow(entry: entry)
            .tag(entry.route)
            .accessibilityIdentifier("mate-row-\(entry.id)")
            .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
            .listRowSeparator(.hidden)
            .swipeActions(edge: .leading) {
                if let chat = entry.chat {
                    Button(chat.pinned ? "Unpin" : "Pin", systemImage: chat.pinned ? "pin.slash" : "pin") {
                        yard.setPinned(chat.id, !chat.pinned)
                    }
                    .tint(.yardWarn)
                }
            }
            .swipeActions(edge: .trailing) {
                if !entry.agent.builtin {
                    Button("Delete", systemImage: "trash", role: .destructive) { deleting = entry.agent }
                }
            }
            .contextMenu {
                Button("Edit", systemImage: "pencil") { app.agentForm = FormRoute(host: entry.agent.host, id: entry.agent.id) }
                if !entry.agent.builtin {
                    Button("Delete", systemImage: "trash", role: .destructive) { deleting = entry.agent }
                }
            }
    }

    @ViewBuilder private func emptyMates(_ search: String) -> some View {
        if !yard.ready, case .connecting = yard.link {
            ProgressView("Connecting…").listRowSeparator(.hidden)
        } else if !search.isEmpty {
            ContentUnavailableView.search(text: search).listRowSeparator(.hidden)
        } else {
            ContentUnavailableView("No mates yet", systemImage: "person.2", description: Text("Make one with + above."))
                .listRowSeparator(.hidden)
        }
    }

    // MARK: The floating bar

    private var tabBar: some View {
        GlassEffectContainer(spacing: 10) {
            HStack(spacing: 10) {
                HStack(spacing: 0) {
                    ForEach(HomeTab.allCases) { item in
                        Button {
                            open(item)
                        } label: {
                            VStack(spacing: 2) {
                                Image(systemName: item.symbol)
                                    .font(.system(size: 19, weight: .semibold))
                                Text(item.title)
                                    .font(.system(size: 11, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity, minHeight: 50)
                            .background(tab == item ? Color.primary.opacity(0.06) : .clear, in: .capsule)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(tab == item ? .isSelected : [])
                    }
                }
                .padding(4)
                .glassEffect(.regular.interactive(), in: .capsule)

                Button {
                    withAnimation(.snappy) {
                        searching.toggle()
                        if !searching { query = "" }
                    }
                } label: {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 18, weight: .semibold))
                        .frame(width: 58, height: 58)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .glassEffect(.regular.interactive(), in: .circle)
                .accessibilityLabel("Search")
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 6)
    }

    private func open(_ item: HomeTab) {
        withAnimation(.snappy) {
            app.homeTab = item
            query = ""
            searching = false
        }
    }
}

/// One mate on the home: its face and its state, its name and time, then the
/// one line that says what it is doing and the last thing it said.
struct MateRow: View {
    let entry: MateEntry

    var body: some View {
        let paint = MatePaint(entry.agent.color)
        HStack(spacing: 14) {
            MateFace(color: entry.agent.color, face: entry.agent.face, mood: entry.mood, size: 56)
            VStack(alignment: .leading, spacing: 1) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(entry.agent.name)
                        .font(.system(size: 17, weight: .semibold))
                        .lineLimit(1)
                    if entry.pinned {
                        Image(systemName: "pin.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                    if let chat = entry.chat {
                        Text(shortAge(chat.updated))
                            .font(.system(size: 15))
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                }
                HStack(spacing: 6) {
                    if entry.needsYou {
                        Text("Needs you")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 1)
                            .background(paint.fill, in: .capsule)
                    } else {
                        Circle()
                            .fill(paint.accent)
                            .frame(width: 8, height: 8)
                    }
                    Text(entry.line)
                        .font(.system(size: 15, weight: .semibold))
                        .lineLimit(1)
                }
                if let preview = entry.preview {
                    Text(preview)
                        .font(.system(size: 15))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
        }
        .padding(.vertical, 9)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

extension MateMood {
    /// The short line under the name; the last message sits below it.
    var phrase: String {
        switch self {
        case .idle: "Idle"
        case .thinking: "Thinking…"
        case .working: "Working…"
        case .waiting: "Waiting for you"
        case .blocked: "Blocked"
        case .done: "Done"
        }
    }
}
