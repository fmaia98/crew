import SwiftUI

/// The Slack threads a mate was asked in, from yardd's places, with the state
/// of the session working there (design: "Mate's Slack sessions · iPhone").
struct MateSlackThread: Identifiable {
    let key: String
    let thread: String?
    let name: String
    let session: SessionMeta?
    let mood: MateMood

    var id: String { key }
    var needsYou: Bool { mood == .waiting || mood == .blocked }
    var active: Bool { mood == .working || mood == .thinking }
    var preview: String? {
        guard let said = session?.lastMessage?.trimmingCharacters(in: .whitespacesAndNewlines), !said.isEmpty else { return nil }
        return said.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
    /// "#eng-alerts · thread", or the channel alone.
    var label: String {
        guard let thread, !thread.isEmpty, !name.localizedCaseInsensitiveContains("thread") else { return name }
        return "\(name) · thread"
    }
    // A mate's Slack app can have access even when the owner has no inbox.
    var route: FeedRoute? { session.map { .session($0.id) } }
}

extension Yard {
    /// What a mate was asked in Slack, newest first, grouped by what it needs.
    func mateSlackThreads(_ agent: AgentInfo) -> (needsYou: [MateSlackThread], active: [MateSlackThread], done: [MateSlackThread]) {
        let all: [MateSlackThread] = slack.view["places"].list.compactMap { place in
            guard place["agentId"].string == agent.id else { return nil }
            let key = place["key"].string ?? ""
            let parts = key.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
            guard parts.count >= 2 else { return nil }
            let chat = place["sessionId"].string.flatMap { sessions[$0] }
            let mood = MateEntry.mood(agent, chat: chat, offline: agent.host != "local" && !isOnline(agent.host))
            return MateSlackThread(
                key: key, thread: parts.count > 2 && !parts[2].isEmpty ? parts[2] : nil,
                name: place["name"].string ?? "#\(parts[1])", session: chat, mood: mood)
        }
        .sorted { ($0.session?.updatedAt ?? 0) > ($1.session?.updatedAt ?? 0) }
        return (all.filter(\.needsYou), all.filter { !$0.needsYou && $0.active }, all.filter { !$0.needsYou && !$0.active })
    }
}

/// Chat | Slack under a mate's title: the conversation, or the threads it was
/// asked in.
enum MateTab: String, CaseIterable, Identifiable {
    case chat, slack
    var id: String { rawValue }
    var title: String { self == .chat ? "Chat" : "Slack" }
}

struct MateSlackSessionsView: View {
    let yard: Yard
    let mate: AgentInfo
    @Binding var tab: MateTab
    @Environment(AppModel.self) private var app

    var body: some View {
        let groups = yard.mateSlackThreads(mate)
        let paint = MatePaint(mate.color)
        VStack(alignment: .leading, spacing: 2) {
            if groups.needsYou.isEmpty && groups.active.isEmpty && groups.done.isEmpty {
                Text("No Slack threads yet").font(.subheadline.weight(.semibold))
                    .padding(.vertical, 12)
            }
            group("Needs you", groups.needsYou, paint: paint)
            group("Active", groups.active, paint: paint)
            group("Done", groups.done, paint: paint)
            Text("Every Slack thread \(mate.name) is asked in becomes its own conversation here.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.top, 14)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("mate-slack-sessions")
    }

    @ViewBuilder private func group(_ title: String, _ threads: [MateSlackThread], paint: MatePaint) -> some View {
        if !threads.isEmpty {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(.secondary)
                .padding(.top, 14)
                .padding(.bottom, 2)
            ForEach(threads) { thread in row(thread, paint: paint) }
        }
    }

    private func row(_ thread: MateSlackThread, paint: MatePaint) -> some View {
        Button {
            if let route = thread.route {
                tab = .chat
                app.selection = route
            }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(thread.label)
                        .font(.system(size: 15, weight: .semibold))
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if let chat = thread.session {
                        Text(shortAge(chat.updated))
                            .font(.system(size: 13))
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                    if thread.needsYou {
                        Text("Needs you")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 1)
                            .background(paint.fill, in: .capsule)
                    }
                }
                if let preview = thread.preview {
                    Text(preview)
                        .font(.system(size: 14))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(thread.route == nil)
    }
}

/// A mate's profile: who it is, what it was told, and where it works.
struct MateProfileView: View {
    let yard: Yard
    let mate: AgentInfo
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Binding var tab: MateTab
    @State private var editing = false

    private var paint: MatePaint { MatePaint(mate.color) }
    private var threads: [MateSlackThread] {
        let groups = yard.mateSlackThreads(mate)
        return groups.needsYou + groups.active + groups.done
    }
    private var status: AgentStatus {
        let chat = mate.chat.flatMap { yard.sessions[$0] }
        let offline = mate.host != "local" && !yard.isOnline(mate.host)
        return AgentStatus(mate, chat: chat, now: Date.now.timeIntervalSince1970 * 1000, offline: offline ? yard.hostLabel(mate.host) : nil)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    HStack(alignment: .center, spacing: 14) {
                        MateFace(color: mate.color, face: mate.face, mood: MateEntry.mood(mate, chat: mate.chat.flatMap { yard.sessions[$0] }, offline: false), size: 72)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(mate.name).font(.system(size: 26, weight: .bold))
                            Text(status.text).font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                    }

                    Button {
                        tab = .chat
                        dismiss()
                        if let chat = mate.chat, yard.sessions[chat] != nil {
                            app.selected = chat
                        } else {
                            app.selection = .agent(mate.id)
                        }
                    } label: {
                        Label("Message", systemImage: "bubble.left")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .background(paint.fill, in: .capsule)
                            .foregroundStyle(.white)
                    }
                    .buttonStyle(.plain)

                    if !mate.about.isEmpty {
                        Text(mate.about).font(.body)
                    }

                    if !mate.instructions.isEmpty {
                        section("Instructions", paint: paint) {
                            Text(mate.instructions).font(.callout)
                        }
                        Button("Edit instructions", systemImage: "pencil") {
                            editing = true
                        }
                        .font(.footnote.weight(.semibold))
                    }

                    section("Colour", paint: paint) {
                        HStack(spacing: 8) {
                            Circle().fill(paint.accent).frame(width: 18, height: 18)
                            Text(mate.color.hasPrefix("#") ? mate.color.uppercased() : mate.color.capitalized)
                                .font(.callout)
                        }
                    }

                    if !threads.isEmpty {
                        section("Slack threads · \(threads.count)", paint: paint) {
                            VStack(alignment: .leading, spacing: 6) {
                                ForEach(threads) { thread in
                                    HStack(spacing: 6) {
                                        Image(systemName: "number").font(.caption2).foregroundStyle(.secondary)
                                        Text(thread.name).font(.callout)
                                        Spacer(minLength: 0)
                                    }
                                }
                            }
                        }
                    }

                    if !mate.memory.isEmpty {
                        section("Memory", paint: paint) {
                            Text(mate.memory).font(.callout)
                        }
                    }

                    Button("Edit \(mate.name)", systemImage: "slider.horizontal.3") {
                        editing = true
                    }
                    .font(.footnote.weight(.semibold))
                    .frame(maxWidth: .infinity)
                }
                .padding(20)
            }
            .sheet(isPresented: $editing) {
                AgentFormView(yard: yard, id: mate.id)
            }
            .navigationTitle(mate.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
    }

    @ViewBuilder private func section<Content: View>(_ title: String, paint: MatePaint, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
            content()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(.fill.quinary, in: .rect(cornerRadius: 14, style: .continuous))
        }
    }
}
