import SwiftUI

/// What the thread draws: items, with consecutive tool calls grouped and a
/// subagent's steps nested under its call.
enum ThreadRow: Identifiable {
    case item(Item)
    case tools(key: String, nodes: [ToolNode])
    case activity(key: String, entries: [ThreadActivity])

    var id: String {
        switch self {
        case .item(let it): it.id
        case .tools(let key, _): "tools-\(key)"
        case .activity(let key, _): "activity-\(key)"
        }
    }

    static func build(_ items: [Item], compactWork: Bool = false, keepTiming: Bool = false) -> [ThreadRow] {
        // Steps under an Agent call are drawn inside it.
        var children: [String: [ToolItem]] = [:]
        var agents = Set<String>()
        for it in items { if case .tool(let t) = it, t.agent != nil { agents.insert(t.itemId) } }
        for it in items {
            if case .tool(let t) = it, let p = t.parent, agents.contains(p) { children[p, default: []].append(t) }
        }
        func node(_ t: ToolItem) -> ToolNode { ToolNode(tool: t, children: (children[t.itemId] ?? []).map(node)) }

        var rows: [ThreadRow] = []
        var run: [ToolNode] = []
        // A finished turn's "Worked for" goes under its last item, not where it started.
        var footer: Item?
        func flush() {
            if let first = run.first { rows.append(.tools(key: first.tool.key, nodes: run)) }
            run = []
        }
        func close() {
            flush()
            if let f = footer { rows.append(.item(f)) }
            footer = nil
        }
        for it in items {
            switch it {
            case .tool(let t):
                if let p = t.parent, agents.contains(p) { continue }
                run.append(node(t))
            case .turn(_, _, _, let status):
                close()
                if status != "running" { footer = it }
            default:
                if it.startsTurn { close() } else { flush() }
                rows.append(.item(it))
            }
        }
        close()
        return compactWork ? collapseActivity(rows, keepTiming: keepTiming) : rows
    }

    private static func collapseActivity(_ rows: [ThreadRow], keepTiming: Bool) -> [ThreadRow] {
        var result: [ThreadRow] = []
        var activity: [ThreadActivity] = []
        func flush() {
            if let first = activity.first { result.append(.activity(key: first.id, entries: activity)) }
            activity.removeAll(keepingCapacity: true)
        }
        for row in rows {
            switch row {
            case .tools(_, let nodes):
                activity.append(contentsOf: nodes.map(ThreadActivity.tool))
            case .item(.reasoning(let key, _, let text, let streaming)):
                activity.append(.thought(key: key, text: text, streaming: streaming))
            case .item(.diff(let key, let files)):
                activity.append(.diff(key: key, files: files))
            case .item(.turn(_, _, _, let status)):
                flush()
                if keepTiming || status == "failed" || status == "interrupted" { result.append(row) }
            case .item(.user):
                flush()
                result.append(row)
            default:
                result.append(row)
            }
        }
        flush()
        return result
    }
}

struct ToolNode: Identifiable {
    let tool: ToolItem
    let children: [ToolNode]
    var id: String { tool.key }
    var failed: Bool { tool.state == .failed || children.contains(where: \.failed) }
}

enum ThreadActivity: Identifiable {
    case tool(ToolNode)
    case thought(key: String, text: String, streaming: Bool)
    case diff(key: String, files: [ChangedFile])

    var failed: Bool {
        if case .tool(let node) = self { return node.failed }
        return false
    }

    var title: String {
        switch self {
        case .thought(_, _, let streaming): return streaming ? "Thinking" : "Thought"
        case .diff(_, let files): return files.count == 1 ? "1 file changed" : "\(files.count) files changed"
        case .tool(let node):
            let name = node.tool.title.trimmingCharacters(in: .whitespacesAndNewlines)
            let action = name.isEmpty ? node.tool.toolKind.capitalized : name
            return node.failed ? "\(action) · failed" : action
        }
    }

    var symbol: String {
        if failed { return "exclamationmark.triangle.fill" }
        switch self {
        case .thought: return "sparkles"
        case .diff: return "pencil.line"
        case .tool(let node):
            switch node.tool.toolKind {
            case "read": return "doc.text"
            case "search": return "magnifyingglass"
            case "command": return "terminal"
            case "edit", "write": return "pencil.line"
            default: return "wrench.and.screwdriver"
            }
        }
    }

    var id: String {
        switch self {
        case .tool(let node): node.id
        case .thought(let key, _, _), .diff(let key, _): key
        }
    }
}

// MARK: Messages

struct UserBubble: View {
    let text: String
    let attachments: [Attachment]
    let steered: Bool
    /// It follows another message of yours, so its top corner tightens.
    var topFlush = false
    /// A mate's chat draws the owner's side graphite; an ordinary session keeps
    /// the neutral bubble.
    var graphite = false
    let openAttachment: (Attachment) -> Void

    var body: some View {
        HStack {
            Spacer(minLength: 48)
            VStack(alignment: .trailing, spacing: 6) {
                if !attachments.isEmpty {
                    FlowChips(attachments: attachments, open: openAttachment)
                }
                if !text.isEmpty {
                    Text(MarkdownView.inline(text, ink: graphite ? MateGraphite.ink : nil))
                        .font(.body)
                        .foregroundStyle(graphite ? MateGraphite.ink : .primary)
                        .tint(graphite ? MateGraphite.ink : .primary)
                        .textSelection(.enabled)
                        .accessibilityLabel("You: \(text)")
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .background(graphite ? MateGraphite.bubble : Color.yardBubble, in: bubbleShape(leading: false, topFlush: topFlush))
                }
                if steered {
                    Label("Sent while it worked", systemImage: "arrow.turn.down.right")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }
}

struct FlowChips: View {
    let attachments: [Attachment]
    let open: (Attachment) -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) { chips }
            VStack(alignment: .trailing, spacing: 6) { chips }
        }
    }

    private var chips: some View {
        ForEach(attachments) { a in
            Button { open(a) } label: {
                Label(a.name, systemImage: a.isImage ? "photo" : "doc")
                    .font(.caption)
                    .lineLimit(1)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(.fill.tertiary, in: .capsule)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Open \(a.name)")
        }
    }
}

struct AssistantText: View {
    let text: String
    let streaming: Bool
    /// The mate this reply belongs to: its bubble colour, white text.
    var mate: AgentInfo?
    /// It follows another reply of the same mate, so its top corner tightens.
    var topFlush = false
    /// The last reply of a run shows the mate's face under it.
    var showFace = false
    @State private var expanded = false

    private var paint: MatePaint? { mate.map { MatePaint($0.color) } }

    var body: some View {
        if let mate, let paint {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .top, spacing: 0) {
                    content(ink: paint.ink)
                        .foregroundStyle(paint.ink)
                        .tint(paint.ink)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(paint.fill, in: bubbleShape(leading: true, topFlush: topFlush))
                    Spacer(minLength: 36)
                }
                if showFace {
                    MateFace(color: mate.color, face: mate.face, size: 26)
                        .padding(.leading, 2)
                        .padding(.top, 2)
                }
            }
        } else {
            content(ink: nil).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func content(ink: Color?) -> some View {
        let ink = ink ?? .primary
        return VStack(alignment: .leading, spacing: 6) {
            if let preview {
                if expanded {
                    MarkdownView(text: text, ink: ink)
                } else {
                    Text(MarkdownView.inline(preview, ink: ink))
                        .lineLimit(4)
                }
                Button {
                    expanded.toggle()
                } label: {
                    Text(expanded ? "Show less" : "Show full reply")
                        .font(.footnote.weight(.semibold))
                        .underline()
                }
                .buttonStyle(.plain)
            } else {
                MarkdownView(text: text, ink: mate == nil ? nil : ink)
            }
            if streaming {
                StreamingCaret().padding(.top, 4)
            }
        }
    }

    private var preview: String? {
        guard mate != nil, !streaming, text.count > 480 || text.split(separator: "\n").count > 8 else { return nil }
        let opening = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let paragraph = opening.range(of: "\n\n").map { opening[..<$0.lowerBound] } ?? opening[...]
        if paragraph.count <= 300 { return String(paragraph) + " …" }
        let prefix = paragraph.prefix(300)
        let end = prefix.lastIndex(where: \.isWhitespace) ?? prefix.endIndex
        return String(prefix[..<end]) + " …"
    }
}

struct StreamingCaret: View {
    @State private var on = false
    var body: some View {
        Capsule()
            .fill(Color.secondary)
            .frame(width: 18, height: 4)
            .opacity(on ? 1 : 0.25)
            .onAppear { withAnimation(.easeInOut(duration: 0.6).repeatForever()) { on = true } }
            .accessibilityHidden(true)
    }
}

struct ReasoningView: View {
    let text: String
    let streaming: Bool
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation(.snappy) { open.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "sparkles")
                        .symbolEffect(.pulse, isActive: streaming)
                    Text(streaming ? "Thinking" : "Thought")
                        .font(.subheadline.weight(.medium))
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .rotationEffect(.degrees(open ? 90 : 0))
                    Spacer(minLength: 0)
                }
                .foregroundStyle(.secondary)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Hides the thinking" : "Shows the thinking")
            if open || streaming {
                Text(Markdown.inline(open ? text : String(text.suffix(160))))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(open ? nil : 2)
                    .padding(.leading, 22)
                    .overlay(alignment: .leading) {
                        Capsule().fill(.quaternary).frame(width: 2).padding(.leading, 6)
                    }
                    .textSelection(.enabled)
            }
        }
    }
}

// MARK: Tools

struct ToolGroupView: View {
    let nodes: [ToolNode]
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            let shown = nodes.count > 4 && !expanded ? Array(nodes.suffix(3)) : nodes
            if nodes.count > 4, !expanded {
                Button {
                    withAnimation(.snappy) { expanded = true }
                } label: {
                    Label("\(nodes.count - 3) earlier steps", systemImage: "ellipsis")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                }
                .buttonStyle(.plain)
                Divider().padding(.leading, 14)
            }
            ForEach(Array(shown.enumerated()), id: \.element.id) { i, node in
                ToolRowView(node: node, depth: 0)
                if i < shown.count - 1 { Divider().padding(.leading, 46) }
            }
        }
        .background(.fill.quinary, in: .rect(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(.quaternary, lineWidth: 0.5))
    }
}

struct ToolRowView: View {
    let node: ToolNode
    let depth: Int
    @State private var open = false

    private var t: ToolItem { node.tool }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.snappy) { open.toggle() }
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: symbol)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(tint)
                        .frame(width: 22)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(label)
                            .font(.subheadline.weight(t.agent == nil ? .medium : .semibold))
                            .lineLimit(t.agent == nil ? 1 : 2)
                        if t.agent != nil, !node.children.isEmpty {
                            Text(node.children.count == 1 ? "1 step" : "\(node.children.count) steps")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        if !t.detail.isEmpty {
                            Text(t.detail)
                                .font(.caption.monospaced())
                                .foregroundStyle(.secondary)
                                .lineLimit(open ? 6 : 1)
                                .truncationMode(.middle)
                        }
                    }
                    Spacer(minLength: 4)
                    state
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(label), \(t.detail), \(stateText)")

            if open, let output = t.output, !output.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(String(output.prefix(4000)))
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                        .padding(10)
                }
                .frame(maxHeight: 220)
                .background(.fill.quaternary, in: .rect(cornerRadius: 10))
                .padding(.horizontal, 14)
                .padding(.bottom, 10)
            }
            if !node.children.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(node.children) { child in
                        ToolRowView(node: child, depth: depth + 1)
                    }
                }
                .padding(.leading, 22)
                .overlay(alignment: .leading) {
                    Rectangle().fill(.quaternary).frame(width: 1.5).padding(.leading, 24).padding(.vertical, 4)
                }
            }
        }
    }

    private var label: String {
        if let agent = t.agent { return "Subagent · \(agent)" }
        return t.title.isEmpty ? t.toolKind.capitalized : t.title
    }

    private var symbol: String {
        if t.agent != nil { return "person.2" }
        switch t.toolKind {
        case "command": return "terminal"
        case "read": return "doc.text"
        case "edit", "write", "patch": return "pencil"
        case "search", "grep", "glob": return "magnifyingglass"
        case "web", "fetch": return "globe"
        case "mcp": return "puzzlepiece.extension"
        case "todo", "plan": return "checklist"
        default: return "wrench.and.screwdriver"
        }
    }

    private var tint: Color {
        if t.asked == .denied || t.state == .failed { return .yardBad }
        if t.asked == .waiting { return .yardWarn }
        return .secondary
    }

    @ViewBuilder private var state: some View {
        if t.asked == .waiting {
            Image(systemName: "hand.raised.fill").foregroundStyle(Color.yardWarn).font(.footnote)
        } else if t.asked == .denied {
            Text("Denied").font(.caption.weight(.medium)).foregroundStyle(Color.yardBad)
        } else {
            switch t.state {
            case .running: ProgressView().controlSize(.small)
            case .ok:
                HStack(spacing: 4) {
                    if let ms = t.ms { Text(duration(ms)).font(.caption2).foregroundStyle(.tertiary) }
                    Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(Color.yardOk)
                }
            case .failed: Image(systemName: "xmark").font(.caption.weight(.bold)).foregroundStyle(Color.yardBad)
            }
        }
    }

    private var stateText: String {
        if t.asked == .waiting { return "waiting for approval" }
        if t.asked == .denied { return "denied" }
        switch t.state {
        case .running: return "running"
        case .ok: return "done"
        case .failed: return "failed"
        }
    }
}

// MARK: Cards

struct DiffCard: View {
    let files: [ChangedFile]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(files.count == 1 ? "Edited 1 file" : "Edited \(files.count) files", systemImage: "doc.badge.plus")
                .font(.subheadline.weight(.semibold))
            ForEach(files) { f in
                HStack(spacing: 8) {
                    Text((f.path as NSString).lastPathComponent)
                        .font(.footnote.monospaced())
                        .lineLimit(1)
                    Text((f.path as NSString).deletingLastPathComponent)
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                        .truncationMode(.head)
                    Spacer(minLength: 4)
                    if let a = f.added, a > 0 { Text("+\(a)").foregroundStyle(Color.yardOk) }
                    if let r = f.removed, r > 0 { Text("−\(r)").foregroundStyle(Color.yardBad) }
                }
                .font(.caption.monospacedDigit().weight(.medium))
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.fill.quinary, in: .rect(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(.quaternary, lineWidth: 0.5))
    }
}

struct ApprovalCard: View {
    let approval: ApprovalItem
    let decide: (Decision) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: approval.decision == nil && !approval.unanswered ? "hand.raised.fill" : "hand.raised")
                    .foregroundStyle(Color.yardWarn)
                Text(approval.heading())
                    .font(.subheadline.weight(.semibold))
                Spacer()
            }
            if !approval.title.isEmpty {
                Text(approval.title)
                    .font(.callout.monospaced())
                    .textSelection(.enabled)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.fill.tertiary, in: .rect(cornerRadius: 10))
            }
            if !approval.detail.isEmpty {
                Text(approval.detail).font(.footnote).foregroundStyle(.secondary)
            }
            if approval.decision == nil, !approval.unanswered {
                GlassEffectContainer(spacing: 8) {
                    HStack(spacing: 8) {
                        Button {
                            decide(.allow)
                        } label: {
                            Text("Allow once").lineLimit(1).fixedSize().frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.glassProminent)
                        Button {
                            decide(.allowAlways)
                        } label: {
                            Text("Always").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.glass)
                        Button(role: .destructive) {
                            decide(.deny)
                        } label: {
                            Text("Deny").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.glass)
                        .tint(.yardBad)
                    }
                    .controlSize(.regular)
                    .disabled(approval.sending)
                }
            }
        }
        .padding(14)
        .background(Color.yardWarn.opacity(0.08), in: .rect(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Color.yardWarn.opacity(0.35), lineWidth: 1))
    }
}

private extension ApprovalItem {
    func heading(pending: String = "Needs your approval") -> String {
        if sending { return "Sending…" }
        switch decision {
        case .allow: return "Allowed once"
        case .allowAlways: return "Always allowed"
        case .deny: return "Denied"
        case nil: return unanswered ? "Not answered" : pending
        }
    }
}

struct ErrorCard: View {
    let message: String
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.octagon.fill").foregroundStyle(Color.yardBad)
            Text(message)
                .font(.callout)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(14)
        .background(Color.yardBad.opacity(0.08), in: .rect(cornerRadius: 18, style: .continuous))
    }
}

struct NoteLine: View {
    let text: String
    var symbol = "info.circle"
    var body: some View {
        Label(text, systemImage: symbol)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity)
            .multilineTextAlignment(.center)
    }
}

/// "Worked for 1m 12s" under a finished turn.
struct TurnFooter: View {
    let start: Double?
    let end: Double?
    let status: String

    var body: some View {
        HStack(spacing: 8) {
            line
            Group {
                switch status {
                case "failed": Label("Turn failed", systemImage: "xmark.circle").foregroundStyle(Color.yardBad)
                case "interrupted": Label("Stopped", systemImage: "stop.circle")
                default:
                    if let start, let end, end > start { Text("Worked for \(duration(end - start))") } else { Text("Done") }
                }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .fixedSize()
            line
        }
        .padding(.vertical, 2)
    }

    private var line: some View { Rectangle().fill(.quaternary).frame(height: 0.5) }
}

/// Shown at the end of the thread while the agent works between messages.
struct WorkingIndicator: View {
    let since: Date?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Working")
                    .font(.subheadline.weight(.medium))
                if let since {
                    Text(duration(context.date.timeIntervalSince(since) * 1000))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.tertiary)
                }
            }
            .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}


// MARK: The mate's chat (design round 3)

/// An approval in the mate's own colour: "Firefighter wants to", the request,
/// then Allow in white, Always and Not now.
struct MateApprovalCard: View {
    let approval: ApprovalItem
    let mate: AgentInfo
    let paint: MatePaint
    let decide: (Decision) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(approval.heading(pending: "\(mate.name) wants to"))
                .font(.footnote.weight(.semibold))
                .opacity(0.85)
            if !approval.title.isEmpty {
                Text(approval.title)
                    .font(.callout.weight(.semibold))
                    .textSelection(.enabled)
            }
            if !approval.detail.isEmpty {
                Text(approval.detail).font(.footnote).opacity(0.85)
            }
            if approval.decision == nil, !approval.unanswered {
                HStack(spacing: 8) {
                    Button {
                        decide(.allow)
                    } label: {
                        Text("Allow")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(.white, in: .capsule)
                            .foregroundStyle(paint.fill)
                    }
                    .buttonStyle(.plain)
                    Button {
                        decide(.allowAlways)
                    } label: {
                        Text("Always")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(.white.opacity(0.18), in: .capsule)
                    }
                    .buttonStyle(.plain)
                    Button {
                        decide(.deny)
                    } label: {
                        Text("Not now")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(.white.opacity(0.18), in: .capsule)
                    }
                    .buttonStyle(.plain)
                }
                .disabled(approval.sending)
            }
        }
        .foregroundStyle(.white)
        .padding(14)
        .frame(maxWidth: 520, alignment: .leading)
        .background(paint.fill, in: .rect(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .contain)
    }
}

/// A single live summary in each turn. Details stay attached to the same
/// row while streamed events update its thought, command or result.
struct ActivityCard: View {
    let mate: AgentInfo?
    let entries: [ThreadActivity]
    let live: Bool
    @State private var open = false

    private var failed: Bool { entries.contains(where: \.failed) }
    private var title: String {
        if live { return entries.last?.title ?? "Working" }
        return mate == nil ? "Activity" : "What I did"
    }
    private var accent: Color { mate.map { MatePaint($0.color).accent } ?? .yardInfo }

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 10) {
                if live, let mate {
                    MateFace(color: mate.color, face: mate.face, mood: title == "Thinking" ? .thinking : .working, size: 30)
                } else {
                    Image(systemName: failed ? "exclamationmark.triangle.fill" : live ? (entries.last?.symbol ?? "sparkles") : "list.bullet")
                        .foregroundStyle(failed ? Color.yardBad : accent)
                        .symbolEffect(.pulse, isActive: live)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.subheadline.weight(.semibold)).lineLimit(2)
                    if live, case .thought(_, let text, true)? = entries.last {
                        Text(String(text.suffix(160))).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                    }
                    if failed { Text("A step failed").font(.caption).foregroundStyle(Color.yardBad) }
                }
                Spacer(minLength: 4)
                Text(entries.count == 1 ? "1 step" : "\(entries.count) steps")
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                Image(systemName: "chevron.right").font(.caption2.bold()).foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(.fill.quinary, in: .rect(cornerRadius: 18))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(failed ? "\(title), a step failed" : title)
        .accessibilityValue("\(entries.count) steps")
        .sheet(isPresented: $open) {
            NavigationStack {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        ForEach(entries) { entry in
                            ActivityStep(entry: entry, accent: accent)
                        }
                    }
                    .padding(16)
                }
                .navigationTitle(mate.map { "What I did · \($0.name)" } ?? "Activity")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { open = false } }
                }
            }
            .presentationDetents([.large])
        }
    }
}

private struct ActivityStep: View {
    let entry: ThreadActivity
    let accent: Color
    @State private var expanded = false

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: entry.symbol)
                .font(.callout)
                .foregroundStyle(entry.failed ? Color.yardBad : accent)
                .frame(width: 24, height: 24)
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(entry.title).font(.callout.weight(.semibold))
                    Spacer(minLength: 0)
                    if case .tool(let node) = entry {
                        if node.tool.state == .running { ProgressView().controlSize(.small) }
                        else if let ms = node.tool.ms { Text(duration(ms)).font(.caption).foregroundStyle(.secondary) }
                    }
                }
                switch entry {
                case .thought(_, let text, let streaming):
                    Text(text)
                        .font(.footnote).foregroundStyle(.secondary)
                        .lineLimit(expanded ? nil : 3).textSelection(.enabled)
                    if streaming { StreamingCaret() }
                    disclosure
                case .diff(_, let files):
                    DiffCard(files: files)
                case .tool(let node):
                    if !node.tool.detail.isEmpty {
                        Text(node.tool.detail).font(.caption.monospaced()).foregroundStyle(.secondary)
                            .lineLimit(expanded ? nil : 2).textSelection(.enabled)
                    }
                    if expanded {
                        if let output = node.tool.output, !output.isEmpty {
                            Text(output).font(.caption.monospaced()).textSelection(.enabled)
                                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                                .background(.fill.tertiary, in: .rect(cornerRadius: 10))
                        }
                        ForEach(node.children) { child in ToolRowView(node: child, depth: 1) }
                    }
                    if !node.tool.detail.isEmpty || !(node.tool.output ?? "").isEmpty || !node.children.isEmpty {
                        disclosure
                    }
                }
            }
        }
        .padding(12)
        .background(.fill.quinary, in: .rect(cornerRadius: 16))
    }

    private var disclosure: some View {
        Button(expanded ? "Hide details" : entry.failed ? "Show failure" : "Show details") { expanded.toggle() }
            .font(.footnote.weight(.medium)).padding(.vertical, 4)
    }
}

struct MateWorkingLine: View {
    let mate: AgentInfo
    let line: String

    var body: some View {
        HStack(spacing: 10) {
            MateFace(color: mate.color, face: mate.face, mood: .working, size: 30)
            Text(line)
                .font(.callout)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(mate.name): \(line)")
    }
}

enum MateWorking {
    /// The line under the face, from the step the mate is on, in plain words.
    static func line(_ items: [Item]) -> String {
        for item in items.reversed() {
            switch item {
            case .tool(let tool):
                switch tool.toolKind {
                case "read": return "Reading the files…"
                case "search": return "Searching the code…"
                case "command": return "Running the checks…"
                case "edit", "write": return "Writing the fix…"
                case "fetch": return "Looking it up…"
                default: return "Working…"
                }
            case .assistant: return "Working…"
            case .reasoning: return "Thinking it through…"
            default: continue
            }
        }
        return "Working…"
    }
}
