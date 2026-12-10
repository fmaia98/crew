import SwiftUI
import UIKit

struct RootView: View {
    @Environment(AppModel.self) private var app
    @State private var reportWindowAnchor = UIView()

    var body: some View {
        @Bindable var app = app
        Group {
            if let yard = app.yard {
                MainView(yard: yard)
            } else {
                ConnectView()
            }
        }
        .background {
            ReportWindowAnchor(view: reportWindowAnchor)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
        .sheet(isPresented: $app.showConnect) {
            ConnectView(sheet: true)
                .presentationDetents([.large])
        }
        .environment(\.reportWindowAnchor, reportWindowAnchor)
    }
}

struct MainView: View {
    let yard: Yard
    @Environment(AppModel.self) private var app
    @State private var columns = NavigationSplitViewVisibility.all
    /// On a phone, which column shows: a session picked in code (a notification, a new session) opens.
    @State private var compact = NavigationSplitViewColumn.sidebar
    @Environment(\.horizontalSizeClass) private var size

    var body: some View {
        @Bindable var app = app
        split
        .sheet(isPresented: $app.showSlackCompose) {
            NewSlackMessageView(yard: yard)
        }
        .sheet(item: $app.agentForm) { route in
            AgentFormView(yard: yard, id: route.id)
        }
        .sheet(item: $app.automationForm) { route in
            AutomationFormView(yard: yard, host: route.host, id: route.id)
        }
        .sheet(isPresented: $app.showNew) {
            NewSessionView(yard: yard)
        }
        .sheet(isPresented: $app.showSettings) {
            SettingsView(yard: yard)
        }
        .sheet(item: Binding(get: { app.workspace.map(WorkspaceRoute.init) }, set: { app.workspace = $0?.id })) { route in
            WorkspaceView(yard: yard, sessionId: route.id, tab: app.workspaceTab,
                          focusTerminal: app.workspaceShot == "keys")
        }
        .overlay(alignment: .top) {
            ProblemBanner(yard: yard)
        }
    }

    private var split: some View {
        NavigationSplitView(columnVisibility: $columns, preferredCompactColumn: $compact) {
            if app.showAutomations {
                AutomationsView(yard: yard)
            } else {
                MatesHomeView(yard: yard)
            }
        } detail: {
            detail
        }
        .navigationSplitViewStyle(.balanced)
        .onChange(of: app.selection != nil, initial: true) { _, open in
            compact = open ? .detail : .sidebar
        }
        .onChange(of: compact) { _, column in
            if column == .sidebar, size == .compact { app.selection = nil }
        }
    }

    @ViewBuilder private var detail: some View {
        @Bindable var app = app
        switch app.selection {
        case .session(let id) where yard.sessions[id] != nil:
            SessionView(yard: yard, id: id).id(id)
        case .agent(let id):
            if let agent = yard.agents.first(where: { $0.id == id }) {
                AgentStartView(yard: yard, agent: agent).id(id)
            }
        case .slack(let team, let channel):
            NavigationStack(path: $app.slackPath) {
                SlackConversationView(yard: yard, team: team, channel: channel)
                    .navigationDestination(for: SlackRoute.self) { route in
                        switch route {
                        case .thread(let team, let channel, let ts):
                            SlackThreadView(yard: yard, team: team, channel: channel, ts: ts)
                        }
                    }
            }
            .id(app.selection)
            .tint(.primary)
        default:
            ContentUnavailableView("Open a conversation", systemImage: "bubble.left.and.text.bubble.right",
                                   description: Text("Choose a session or a mate."))
        }
    }
}

struct WorkspaceRoute: Identifiable {
    let id: String
}

/// yardd's refusals and failures, for a few seconds at the top.
struct ProblemBanner: View {
    let yard: Yard

    var body: some View {
        if let problem = yard.problem {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.yardBad)
                Text(problem).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    yard.problem = nil
                } label: {
                    Image(systemName: "xmark").font(.footnote.weight(.semibold))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dismiss")
            }
            .padding(14)
            .glassEffect(.regular, in: .rect(cornerRadius: 20))
            .padding(.horizontal)
            .transition(.move(edge: .top).combined(with: .opacity))
            .task(id: problem) {
                try? await Task.sleep(for: .seconds(6))
                withAnimation { yard.problem = nil }
            }
        }
    }
}
