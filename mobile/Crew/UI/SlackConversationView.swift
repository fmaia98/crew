import SwiftUI

/// One Slack conversation, drawn as Slack draws it: pictures, messages
/// grouped by author and day, app messages with their cards, reactions,
/// threads, and a reply box that posts as him.
struct SlackConversationView: View {
    let yard: Yard
    let team: String
    let channel: String

    private var online: Bool { yard.link == .online }

    var body: some View {
        let slack = yard.slack
        let conversation = slack.conversation(team, channel)
        let page = slack.pages[SlackState.pageKey(team, channel)]
        let newest = page?.messages.last(where: \.topLevel)?.ts
        Group {
            if let conversation {
                SlackMessageList(yard: yard, team: team, channel: channel, page: page, thread: nil)
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        SlackComposer(yard: yard, team: team, channel: channel, thread: nil, placeholder: "Message \(conversation.name)")
                    }
                    .toolbar {
                        ToolbarItem(placement: .principal) {
                            HStack(spacing: 6) {
                                if let agent = yard.slackAgent(conversation) {
                                    AgentAvatar(agent: agent, size: 34)
                                }
                                VStack(spacing: 0) {
                                    Text(conversation.name).font(.headline).lineLimit(1)
                                    Text(conversation.kindLabel).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                        ToolbarItem(placement: .topBarTrailing) {
                            Button {
                                yard.slackFavorite(team: team, channel: channel, on: !conversation.favorite)
                            } label: {
                                Label(conversation.favorite ? "Unpin" : "Pin", systemImage: conversation.favorite ? "pin.fill" : "pin")
                            }
                        }
                        if let muted = conversation.muted {
                            ToolbarItem(placement: .topBarTrailing) {
                                Button {
                                    yard.slackMute(team: team, channel: channel, on: !muted)
                                } label: {
                                    Label(muted ? "Unmute in Crew" : "Mute in Crew", systemImage: muted ? "bell.slash" : "bell")
                                }
                            }
                        }
                    }
            } else {
                ContentUnavailableView {
                    Label("Not in your inbox", systemImage: "number")
                } description: {
                    Text(slack.sync?.running ?? false ? "Your Slack is still importing. This conversation shows once it is loaded." : "This conversation is not in your Slack inbox.")
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .navigationTitle(conversation?.name ?? "Slack")
        .accessibilityIdentifier("slack-conversation-\(channel)")
        // Loaded once per connection; live messages keep it current.
        .task(id: online && slack.connected && conversation != nil ? slack.epoch : -1) {
            guard online, slack.connected, conversation != nil else { return }
            yard.slackLoad(team: team, channel: channel)
            await yard.slackPeople()
        }
        // Read up to the newest message shown, here and in Slack.
        .onChange(of: newest, initial: true) { _, ts in
            guard let ts, let c = yard.slack.conversation(team, channel), ts > c.lastRead else { return }
            yard.slackRead(team: team, channel: channel, ts: ts)
        }
    }
}

/// A thread: its first message, then the replies, and a box that answers in it.
struct SlackThreadView: View {
    let yard: Yard
    let team: String
    let channel: String
    let ts: String

    private var online: Bool { yard.link == .online }

    var body: some View {
        let page = yard.slack.pages[SlackState.pageKey(team, channel, thread: ts)]
        SlackMessageList(yard: yard, team: team, channel: channel, page: page, thread: ts)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                SlackComposer(yard: yard, team: team, channel: channel, thread: ts, placeholder: "Reply in the thread")
            }
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Text("Thread").font(.headline)
                        Text(yard.slack.conversation(team, channel)?.name ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
            }
            .navigationTitle("Thread")
            .navigationBarTitleDisplayMode(.inline)
            .task(id: online && yard.slack.connected ? yard.slack.epoch : -1) {
                guard online, yard.slack.connected else { return }
                yard.slackLoad(team: team, channel: channel, thread: ts)
                await yard.slackPeople()
            }
    }
}

struct SlackMessageList: View {
    let yard: Yard
    let team: String
    let channel: String
    let page: SlackPage?
    /// A thread's ts: its first message stands apart from the replies.
    let thread: String?
    @State private var problem: String?

    var body: some View {
        let messages = (page?.messages ?? []).filter { thread != nil || $0.topLevel }
        let me = yard.slack.meUser
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if thread == nil, let page, page.more, let first = messages.first {
                    Button(page.loading ? "Loading…" : "Load older messages") {
                        yard.slackLoad(team: team, channel: channel, before: first.ts)
                    }
                    .buttonStyle(.glass)
                    .disabled(page.loading)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                }
                if page == nil || (page?.loading ?? false) && messages.isEmpty {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                } else if messages.isEmpty {
                    Text("No messages in the last 60 days.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 40)
                }
                ForEach(Array(messages.enumerated()), id: \.element.ts) { i, m in
                    let prev = i > 0 ? messages[i - 1] : nil
                    if SlackLayout.newDay(prev, m) {
                        SlackSeparator(text: SlackLayout.dayLabel(m.date))
                    }
                    if thread != nil, i == 1 {
                        SlackSeparator(text: messages.count == 2 ? "1 reply" : "\(messages.count - 1) replies")
                    }
                    SlackMessageRow(
                        m: m, head: SlackLayout.startsGroup(prev, m) || (thread != nil && i == 1),
                        name: page?.name(m) ?? m.user, face: page?.face(m) ?? "", users: page?.users ?? [:], me: me,
                        thread: thread == nil ? SlackRoute.thread(team: team, channel: channel, ts: m.ts) : nil,
                        react: { name, add in react(m.ts, name, add) }
                    )
                }
                if let problem {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote)
                        .foregroundStyle(Color.yardBad)
                        .padding(.vertical, 6)
                }
                Color.clear.frame(height: 4)
            }
            .padding(.horizontal, 14)
            .padding(.top, 6)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .defaultScrollAnchor(.bottom)
        .defaultScrollAnchor(.bottom, for: .sizeChanges)
        .scrollDismissesKeyboard(.interactively)
    }

    private func react(_ ts: String, _ name: String, _ add: Bool) {
        Task {
            problem = await yard.slackReact(team: team, channel: channel, ts: ts, name: name, add: add)
        }
    }
}

struct SlackSeparator: View {
    let text: String

    var body: some View {
        HStack(spacing: 10) {
            Rectangle().fill(.separator).frame(height: 1)
            Text(text)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .fixedSize()
            Rectangle().fill(.separator).frame(height: 1)
        }
        .padding(.vertical, 10)
        .accessibilityAddTraits(.isHeader)
    }
}

struct SlackMessageRow: View {
    let m: SlackMessage
    let head: Bool
    let name: String
    let face: String
    let users: [String: String]
    let me: String
    /// Where "N replies" goes; nil inside a thread.
    let thread: SlackRoute?
    let react: (String, Bool) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Group {
                if head { SlackFace(name: name, src: face, size: 36) } else { Color.clear }
            }
            .frame(width: 36)
            VStack(alignment: .leading, spacing: 4) {
                if head {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(name).font(.subheadline.weight(.bold)).lineLimit(1)
                        if m.isApp {
                            Text("APP")
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 4)
                                .padding(.vertical, 1)
                                .background(Color.secondary.opacity(0.15), in: .rect(cornerRadius: 3))
                        }
                        Text(m.date.formatted(date: .omitted, time: .shortened))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                if m.deleted {
                    Text("This message was deleted.").font(.body).foregroundStyle(.secondary).italic()
                } else {
                    if !m.text.isEmpty || m.edited {
                        SlackTextView(text: m.text, users: users, edited: m.edited)
                    }
                    ForEach(Array(m.attachments.enumerated()), id: \.offset) { _, a in
                        SlackAttachmentCard(a: a, users: users)
                    }
                }
                if !m.files.isEmpty { files }
                if !m.reactions.isEmpty { reactions }
                if let thread, m.replyCount > 0 {
                    NavigationLink(value: thread) {
                        HStack(spacing: 6) {
                            Text(m.replyCount == 1 ? "1 reply" : "\(m.replyCount) replies").font(.footnote.weight(.semibold))
                            Text("View thread").font(.footnote).foregroundStyle(.secondary)
                            Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                        }
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, head ? 10 : 3)
        .contentShape(.rect)
        .contextMenu { if !m.deleted { menu } }
    }

    @ViewBuilder private var menu: some View {
        ControlGroup {
            ForEach(SlackText.quickReactions, id: \.self) { r in
                Button(SlackText.emojiChar(r) ?? r) { react(r, !mine(r)) }
            }
        }
        Menu("More reactions", systemImage: "face.smiling") {
            ForEach(SlackText.moreReactions, id: \.self) { r in
                Button("\(SlackText.emojiChar(r) ?? r)  :\(r):") { react(r, !mine(r)) }
            }
        }
        if let thread {
            NavigationLink(value: thread) { Label("Reply in thread", systemImage: "bubble.left.and.bubble.right") }
        }
        if !m.text.isEmpty {
            Button("Copy text", systemImage: "doc.on.doc") { UIPasteboard.general.string = SlackText.plain(m.text, names: users) }
        }
    }

    private func mine(_ r: String) -> Bool { m.reactions.contains { $0.name == r && $0.users.contains(me) } }

    private var files: some View {
        FlowLayout(spacing: 6) {
            ForEach(Array(m.files.enumerated()), id: \.offset) { _, f in
                let kind = f.kind.hasPrefix("image/") ? "Image" : f.kind.hasPrefix("video/") ? "Video" : f.kind.hasPrefix("audio/") ? "Audio" : "File"
                let symbol = f.kind.hasPrefix("image/") ? "photo" : f.kind.hasPrefix("video/") ? "film" : f.kind.hasPrefix("audio/") ? "waveform" : "doc"
                let label = HStack(spacing: 6) {
                    Image(systemName: symbol).foregroundStyle(.secondary)
                    Text(f.name.isEmpty ? kind : f.name).lineLimit(1)
                }
                .font(.footnote)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Color.secondary.opacity(0.1), in: .rect(cornerRadius: 8))
                // Its page in Slack: the file itself is not kept or loaded here.
                if let url = SlackLayout.pictureURL(f.url) {
                    Link(destination: url) { label }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(kind) \(f.name), open in Slack")
                } else {
                    label
                }
            }
        }
    }

    private var reactions: some View {
        FlowLayout(spacing: 6) {
            ForEach(m.reactions, id: \.name) { r in
                let on = r.users.contains(me)
                Button {
                    react(r.name, !on)
                } label: {
                    HStack(spacing: 4) {
                        Text(SlackText.emojiChar(r.name) ?? ":\(r.name):")
                        Text("\(r.users.count)").font(.caption.weight(.semibold).monospacedDigit())
                    }
                    .font(.footnote)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(on ? Color.primary.opacity(0.12) : Color.secondary.opacity(0.08), in: .capsule)
                    .overlay(Capsule().strokeBorder(on ? Color.primary.opacity(0.5) : Color.secondary.opacity(0.25), lineWidth: 1))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(r.name), \(r.users.count)\(on ? ", yours" : "")")
            }
        }
    }
}

/// An attachment as Slack draws one: its coloured bar, then its author,
/// title (a link when it has one), text, fields and footer.
struct SlackAttachmentCard: View {
    let a: SlackAttachment
    let users: [String: String]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if !a.pretext.isEmpty { SlackTextView(text: a.pretext, users: users) }
            HStack(alignment: .top, spacing: 10) {
                RoundedRectangle(cornerRadius: 2).fill(bar).frame(width: 4)
                VStack(alignment: .leading, spacing: 4) {
                    if !a.author.isEmpty {
                        Text(a.author).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    }
                    if !a.title.isEmpty {
                        if let url = link {
                            Link(destination: url) {
                                Text(SlackText.plain(a.title, names: users)).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                            }
                        } else {
                            Text(SlackText.plain(a.title, names: users)).font(.subheadline.weight(.semibold))
                        }
                    }
                    if !a.text.isEmpty { SlackTextView(text: a.text, users: users) }
                    if !a.fields.isEmpty { fields }
                    if !a.footer.isEmpty {
                        Text(a.footer).font(.caption).foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 2)
    }

    private var fields: some View {
        // Short fields sit two to a row, as in Slack.
        Grid(alignment: .topLeading, horizontalSpacing: 14, verticalSpacing: 6) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                GridRow {
                    ForEach(Array(row.enumerated()), id: \.offset) { _, f in
                        VStack(alignment: .leading, spacing: 1) {
                            if !f.title.isEmpty { Text(f.title).font(.caption.weight(.bold)) }
                            SlackTextView(text: f.value, users: users)
                        }
                        .gridCellColumns(row.count == 1 ? 2 : 1)
                    }
                }
            }
        }
    }

    private var rows: [[SlackAttachment.Field]] {
        var out: [[SlackAttachment.Field]] = []
        for f in a.fields {
            if f.short, let last = out.last, last.count == 1, last[0].short {
                out[out.count - 1].append(f)
            } else {
                out.append([f])
            }
        }
        return out
    }

    private var link: URL? {
        let l = a.titleLink.lowercased()
        return l.hasPrefix("https://") || l.hasPrefix("http://") ? URL(string: a.titleLink) : nil
    }

    private var bar: Color {
        switch a.color {
        case "good": return .yardOk
        case "warning": return .yardWarn
        case "danger": return .yardBad
        default:
            if let c = Color(slackHex: a.color) { return c }
            return Color.secondary.opacity(0.35)
        }
    }
}

extension Color {
    /// `#rrggbb` (or without the #), as Slack's attachments carry it.
    init?(slackHex: String) {
        let hex = slackHex.hasPrefix("#") ? String(slackHex.dropFirst()) : slackHex
        guard hex.count == 6, let v = UInt32(hex, radix: 16) else { return nil }
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

/// Slack's markup as SwiftUI text: inline runs as one attributed text,
/// code blocks and quotes as blocks of their own.
struct SlackTextView: View {
    let text: String
    let users: [String: String]
    var edited = false

    private enum Block {
        case inline([SlackNode])
        case pre(String)
        case quote([SlackNode])
    }

    var body: some View {
        let blocks = Self.blocks(SlackText.parse(text))
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { i, b in
                switch b {
                case .inline(let nodes):
                    Text(attributed(nodes, last: i == blocks.count - 1))
                        .font(.body)
                        .textSelection(.enabled)
                case .pre(let code):
                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(code).font(.system(.footnote, design: .monospaced)).padding(10)
                    }
                    .background(Color.secondary.opacity(0.1), in: .rect(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.secondary.opacity(0.2)))
                case .quote(let nodes):
                    HStack(alignment: .top, spacing: 8) {
                        RoundedRectangle(cornerRadius: 1.5).fill(Color.secondary.opacity(0.5)).frame(width: 3)
                        Text(attributed(nodes, last: false)).font(.body).foregroundStyle(.secondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
            if edited, !Self.endsInline(blocks) {
                Text("(edited)").font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private static func endsInline(_ blocks: [Block]) -> Bool {
        if case .inline? = blocks.last { return true }
        return false
    }

    private static func blank(_ run: [SlackNode]) -> Bool {
        guard run.count == 1, case .text(let t) = run[0] else { return run.isEmpty }
        return t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private static func blocks(_ nodes: [SlackNode]) -> [Block] {
        var out: [Block] = []
        var run: [SlackNode] = []
        func flush() {
            // A block's own line breaks stay out of the run around it.
            if !blank(run) { out.append(.inline(trim(run))) }
            run = []
        }
        for n in nodes {
            switch n {
            case .pre(let code): flush(); out.append(.pre(code))
            case .quote(let c): flush(); out.append(.quote(c))
            default: run.append(n)
            }
        }
        flush()
        return out
    }

    private static func trim(_ nodes: [SlackNode]) -> [SlackNode] {
        var nodes = nodes
        if case .text(let t)? = nodes.first { nodes[0] = .text(String(t.drop { $0 == "\n" })) }
        if case .text(let t)? = nodes.last { nodes[nodes.count - 1] = .text(String(t.reversed().drop { $0 == "\n" }.reversed())) }
        return nodes
    }

    private func attributed(_ nodes: [SlackNode], last: Bool) -> AttributedString {
        var out = build(nodes, intent: [])
        if edited, last {
            var mark = AttributedString(" (edited)")
            mark[SwiftUIKeys.ForegroundColorAttribute.self] = Color.secondary
            mark[SwiftUIKeys.FontAttribute.self] = Font.caption
            out += mark
        }
        return out
    }

    private func build(_ nodes: [SlackNode], intent: InlinePresentationIntent, strike: Bool = false) -> AttributedString {
        var out = AttributedString()
        for n in nodes {
            var piece: AttributedString
            switch n {
            case .text(let t):
                piece = AttributedString(t)
                if !intent.isEmpty { piece.inlinePresentationIntent = intent }
            case .bold(let c):
                piece = build(c, intent: intent.union(.stronglyEmphasized), strike: strike)
            case .italic(let c):
                piece = build(c, intent: intent.union(.emphasized), strike: strike)
            case .strike(let c):
                piece = build(c, intent: intent, strike: true)
            case .code(let t):
                piece = AttributedString(t)
                piece.inlinePresentationIntent = intent.union(.code)
                piece[SwiftUIKeys.BackgroundColorAttribute.self] = Color.secondary.opacity(0.15)
            case .pre(let t):
                piece = AttributedString(t)
            case .quote(let c):
                piece = build(c, intent: intent, strike: strike)
            case .link(let href, let c):
                piece = build(c, intent: intent, strike: strike)
                if let url = URL(string: href) {
                    piece.link = url
                    piece[SwiftUIKeys.UnderlineStyleAttribute.self] = Text.LineStyle.single
                }
            case .mention(let kind, let id, let label):
                piece = AttributedString(kind == "user" ? "@" + (users[id] ?? (label.isEmpty ? id : label)) : label)
                piece.inlinePresentationIntent = intent.union(.stronglyEmphasized)
                piece[SwiftUIKeys.BackgroundColorAttribute.self] = Color.secondary.opacity(0.15)
            case .emoji(let name, let char):
                piece = AttributedString(char ?? ":\(name):")
            }
            if strike { piece[SwiftUIKeys.StrikethroughStyleAttribute.self] = Text.LineStyle.single }
            out += piece
        }
        return out
    }
}

/// Chips that wrap onto as many lines as they need.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(proposal.width ?? .infinity, subviews)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(bounds.width, subviews) {
            var x = bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(_ maxWidth: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows: [Row] = [Row()]
        for i in subviews.indices {
            let size = subviews[i].sizeThatFits(.unspecified)
            let extra = rows[rows.count - 1].items.isEmpty ? size.width : size.width + spacing
            if rows[rows.count - 1].width + extra > maxWidth, !rows[rows.count - 1].items.isEmpty {
                rows.append(Row())
            }
            let gap = rows[rows.count - 1].items.isEmpty ? 0 : spacing
            rows[rows.count - 1].items.append(i)
            rows[rows.count - 1].width += size.width + gap
            rows[rows.count - 1].height = max(rows[rows.count - 1].height, size.height)
        }
        return rows.filter { !$0.items.isEmpty }
    }
}

/// SwiftUI's text attributes by name: UIKit has attributes of the same names.
private typealias SwiftUIKeys = AttributeScopes.SwiftUIAttributes
