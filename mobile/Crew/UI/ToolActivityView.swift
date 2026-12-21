import SwiftUI

// Reusable hybrid tool-calling and turn-activity components, shared across both
// coding sessions and named mate conversations on iOS:
// - Live thinking/working activity: Cloudflare-style calm header + animated
//   actor glyph + warm-shimmering italic status ticker.
// - Expanded steps & coding session tool groups: TanStack AI-style rounded card
//   deck with monospace `$ command` chips, capsule lifecycle pills, and nested
//   subagent cards.

/// Who is doing the work: a named Mate (animated 3D face + its colour) or a
/// coding session's Engine (engine badge + brand tint).
enum ActivityActor {
    case mate(AgentInfo)
    case engine(Engine)

    var accent: Color {
        switch self {
        case .mate(let m): MatePaint(m.color).accent
        case .engine(let e): e.tint
        }
    }
}

/// Soft italic shimmer sweep across live status text, matching Cloudflare chat.
struct ShimmerLabel: View {
    let text: String
    let accent: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var phase: CGFloat = -0.35

    var body: some View {
        let base = Text(text)
            .font(.subheadline)
            .italic()
            .lineLimit(1)
        if reduceMotion {
            base.foregroundStyle(.secondary)
        } else {
            base
                .foregroundStyle(.secondary)
                .overlay {
                    LinearGradient(
                        colors: [.clear, accent.opacity(0.9), .clear],
                        startPoint: UnitPoint(x: phase - 0.35, y: 0.5),
                        endPoint: UnitPoint(x: phase + 0.35, y: 0.5)
                    )
                    .mask(base)
                }
                .onAppear {
                    phase = -0.35
                    withAnimation(.easeInOut(duration: 1.9).repeatForever(autoreverses: false)) {
                        phase = 1.35
                    }
                }
        }
    }
}

/// Animated actor glyph beside the live shimmer ticker.
struct ActivityActorGlyph: View {
    let actor: ActivityActor
    let thinking: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var floating = false

    var body: some View {
        Group {
            switch actor {
            case .mate(let mate):
                MateFace(color: mate.color, face: mate.face, mood: thinking ? .thinking : .working, size: 22)
            case .engine(let engine):
                EngineBadge(engine: engine, size: 20)
                    .offset(y: (!reduceMotion && floating) ? -1.5 : 0)
                    .opacity((!reduceMotion && floating) ? 1.0 : 0.8)
                    .onAppear {
                        guard !reduceMotion else { return }
                        withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) {
                            floating = true
                        }
                    }
            }
        }
    }
}

/// Smooth spring-rotating downward chevron for inline activity disclosures.
struct ActivityChevron: View {
    let open: Bool

    var body: some View {
        Image(systemName: "chevron.down")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.tertiary)
            .rotationEffect(.degrees(open ? 180 : 0))
            .animation(.snappy(duration: 0.22), value: open)
    }
}

/// Crisp circular category icon badge inside each tool card.
struct StepNodeIcon: View {
    let symbol: String
    let tint: Color
    var fill: Color = Color(uiColor: .systemBackground)
    var border: Color = Color.secondary.opacity(0.25)

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: 22, height: 22)
            .background(fill, in: Circle())
            .overlay(Circle().strokeBorder(border, lineWidth: 0.75))
    }
}

/// Capsule status pill matching the web TanStack AI card deck.
struct StepLifecyclePill: View {
    enum State {
        case running, ok, failed, waiting, skipped
    }

    let state: State
    let label: String
    let accent: Color

    private var foreground: Color {
        switch state {
        case .running: accent
        case .ok: .yardOk
        case .failed: .yardBad
        case .waiting: .yardWarn
        case .skipped: .secondary
        }
    }

    private var background: Color {
        switch state {
        case .running: Color.secondary.opacity(0.12)
        case .ok: Color.yardOk.opacity(0.12)
        case .failed: Color.yardBad.opacity(0.12)
        case .waiting: Color.yardWarn.opacity(0.14)
        case .skipped: Color.secondary.opacity(0.10)
        }
    }

    var body: some View {
        HStack(spacing: 4) {
            switch state {
            case .running:
                Circle()
                    .fill(foreground)
                    .frame(width: 6, height: 6)
            case .ok:
                Image(systemName: "checkmark")
                    .font(.system(size: 9, weight: .bold))
            case .failed:
                Image(systemName: "xmark")
                    .font(.system(size: 9, weight: .bold))
            case .waiting, .skipped:
                EmptyView()
            }
            Text(label)
                .font(.caption2.weight(.medium))
                .lineLimit(1)
        }
        .foregroundStyle(foreground)
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(background, in: Capsule())
    }
}

/// Single-line Cloudflare-style animated live status ticker.
struct LiveActivityTicker: View {
    let actor: ActivityActor
    let label: String
    var detail: String? = nil
    var thinking: Bool = false
    var fillsWidth: Bool = true

    var body: some View {
        let key = "\(label)-\(detail ?? "")"
        HStack(spacing: 8) {
            ActivityActorGlyph(actor: actor, thinking: thinking)
            HStack(spacing: 6) {
                ShimmerLabel(text: label, accent: actor.accent)
                    .layoutPriority(1)
                if let detail, !detail.isEmpty {
                    Text(detail)
                        .font(.caption.monospaced())
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            .id(key)
            .transition(.opacity.combined(with: .move(edge: .bottom)))
            if fillsWidth {
                Spacer(minLength: 0)
            }
        }
        .animation(.snappy(duration: 0.22), value: key)
    }
}

/// Reusable spring-animated inline collapsible container for tool activity.
struct ActivityDisclosure<Header: View, Content: View>: View {
    @Binding var open: Bool
    let expandable: Bool
    let accessibilityLabel: String
    let accessibilityValue: String?
    @ViewBuilder let header: () -> Header
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if expandable {
                Button {
                    withAnimation(.snappy(duration: 0.24, extraBounce: 0)) {
                        open.toggle()
                    }
                } label: {
                    HStack(spacing: 6) {
                        header()
                        ActivityChevron(open: open)
                    }
                    .padding(.vertical, 3)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(accessibilityLabel)
                .accessibilityValue(accessibilityValue ?? "")
            } else {
                HStack(spacing: 6) {
                    header()
                }
                .padding(.vertical, 3)
            }

            if open && expandable {
                content()
                    .transition(.opacity.combined(with: .scale(scale: 0.98, anchor: .top)))
            }
        }
    }
}

/// TanStack AI-style card deck of activity steps (tools, thoughts, subagents, diffs).
struct StepTimelineView: View {
    let entries: [ThreadActivity]
    let accent: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(entries) { entry in
                ActivityTimelineStep(entry: entry, accent: accent)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One rounded TanStack AI-style step card inside `StepTimelineView` or `ToolGroupView`.
struct ActivityTimelineStep: View {
    let entry: ThreadActivity
    let accent: Color
    @State private var expanded = false

    private var toolNode: ToolNode? {
        if case .tool(let node) = entry { return node }
        return nil
    }

    private var isSubagent: Bool {
        guard let node = toolNode else { return false }
        return node.tool.agent != nil || !node.children.isEmpty
    }

    private var pillState: StepLifecyclePill.State {
        switch entry {
        case .thought(_, _, let streaming):
            return streaming ? .running : .ok
        case .diff:
            return .ok
        case .tool(let node):
            if node.tool.asked == .waiting { return .waiting }
            if node.tool.asked == .denied || node.tool.asked == .unanswered { return .skipped }
            if node.tool.state == .running { return .running }
            if node.failed { return .failed }
            return .ok
        }
    }

    private var pillLabel: String {
        switch entry {
        case .thought(_, _, let streaming):
            return streaming ? "Streaming" : "Done"
        case .diff:
            return "Done"
        case .tool(let node):
            if isSubagent {
                var parts: [String] = []
                switch pillState {
                case .running: parts.append("Running")
                case .failed: parts.append("Failed")
                case .waiting: parts.append("Waiting")
                case .skipped: parts.append(node.tool.asked == .denied ? "Denied" : "Skipped")
                case .ok: parts.append("Done")
                }
                if pillState != .running, let ms = node.tool.ms {
                    parts.append(duration(ms))
                }
                if !node.children.isEmpty {
                    parts.append(node.children.count == 1 ? "1 step" : "\(node.children.count) steps")
                }
                return parts.joined(separator: " · ")
            }
            switch pillState {
            case .running: return "Running"
            case .waiting: return "Waiting"
            case .skipped: return node.tool.asked == .denied ? "Denied" : "Not answered"
            case .failed: return "Failed"
            case .ok:
                if let ms = node.tool.ms { return duration(ms) }
                return "Done"
            }
        }
    }

    private var iconSymbol: String {
        if isSubagent { return "person.2" }
        return entry.symbol
    }

    private var iconTint: Color {
        switch pillState {
        case .failed: .yardBad
        case .waiting: .yardWarn
        case .running: accent
        case .ok, .skipped: .secondary
        }
    }

    private var iconFill: Color {
        switch pillState {
        case .failed: Color.yardBad.opacity(0.08)
        case .waiting: Color.yardWarn.opacity(0.10)
        default: Color(uiColor: .systemBackground)
        }
    }

    private var iconBorder: Color {
        switch pillState {
        case .failed: Color.yardBad.opacity(0.35)
        case .waiting: Color.yardWarn.opacity(0.35)
        default: Color.secondary.opacity(0.25)
        }
    }

    private var cardBackground: Color {
        switch pillState {
        case .failed: return Color.yardBad.opacity(0.06)
        case .waiting: return Color.yardWarn.opacity(0.08)
        case .running: return Color(uiColor: .secondarySystemBackground)
        case .ok, .skipped:
            if case .thought = entry { return Color(uiColor: .secondarySystemBackground) }
            return Color(uiColor: .systemBackground)
        }
    }

    private var cardBorder: Color {
        switch pillState {
        case .failed: Color.yardBad.opacity(0.35)
        case .waiting: Color.yardWarn.opacity(0.35)
        case .running: Color.secondary.opacity(0.32)
        case .ok, .skipped: Color.secondary.opacity(0.2)
        }
    }

    private var expandable: Bool {
        switch entry {
        case .thought: true
        case .diff: false
        case .tool(let node): !(node.tool.output ?? "").isEmpty || !node.children.isEmpty
        }
    }

    private var headerRow: some View {
        HStack(spacing: 8) {
            StepNodeIcon(symbol: iconSymbol, tint: iconTint, fill: iconFill, border: iconBorder)
            if isSubagent, let node = toolNode {
                Text("Mate")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(pillState == .failed ? Color.yardBad : .primary)
                    .lineLimit(1)
                if !node.tool.detail.isEmpty {
                    Text(node.tool.detail)
                        .font(.subheadline)
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                if let agent = node.tool.agent, !agent.isEmpty {
                    Text(agent)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .background(Color(uiColor: .systemBackground), in: Capsule())
                        .overlay(Capsule().strokeBorder(Color.secondary.opacity(0.2), lineWidth: 0.5))
                }
            } else {
                Text(entry.title)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(pillState == .failed ? Color.yardBad : .primary)
                    .lineLimit(1)
                if let node = toolNode, !node.tool.detail.isEmpty {
                    let isCmd = node.tool.toolKind == "command"
                    Text(isCmd ? "$ \(node.tool.detail)" : node.tool.detail)
                        .font(.caption.monospaced())
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(
                            isCmd ? Color.secondary.opacity(0.12) : Color(uiColor: .secondarySystemBackground),
                            in: .rect(cornerRadius: 6)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 6)
                                .strokeBorder(isCmd ? Color.clear : Color.secondary.opacity(0.2), lineWidth: 0.5)
                        )
                }
            }
            Spacer(minLength: 4)
            StepLifecyclePill(state: pillState, label: pillLabel, accent: accent)
            if expandable {
                Image(systemName: "chevron.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(.tertiary)
                    .rotationEffect(.degrees(expanded ? 90 : 0))
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .contentShape(.rect)
    }

    var body: some View {
        switch entry {
        case .diff(_, let files):
            DiffCard(files: files)
        default:
            VStack(alignment: .leading, spacing: 0) {
                if expandable {
                    Button {
                        withAnimation(.snappy(duration: 0.2)) { expanded.toggle() }
                    } label: {
                        headerRow
                    }
                    .buttonStyle(.plain)
                } else {
                    headerRow
                }

                if expanded {
                    Divider().overlay(Color.secondary.opacity(0.15))
                    VStack(alignment: .leading, spacing: 8) {
                        switch entry {
                        case .thought(_, let text, let streaming):
                            Text(text)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .textSelection(.enabled)
                            if streaming { StreamingCaret() }
                        case .tool(let node):
                            if !node.children.isEmpty {
                                VStack(alignment: .leading, spacing: 6) {
                                    ForEach(node.children) { child in
                                        ActivityTimelineStep(entry: .tool(child), accent: accent)
                                    }
                                }
                            }
                            if let output = node.tool.output, !output.isEmpty {
                                VStack(alignment: .leading, spacing: 4) {
                                    if !isSubagent {
                                        Text("OUTPUT")
                                            .font(.caption2.weight(.semibold))
                                            .foregroundStyle(.secondary)
                                    }
                                    Text(String(output.prefix(4000)))
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                        .textSelection(.enabled)
                                        .padding(10)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .background(Color(uiColor: .systemBackground), in: .rect(cornerRadius: 8))
                                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(.quaternary, lineWidth: 0.5))
                                }
                            }
                        case .diff:
                            EmptyView()
                        }
                    }
                    .padding(10)
                    .background(isSubagent ? Color(uiColor: .secondarySystemBackground) : Color.clear)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(cardBackground, in: .rect(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(cardBorder, lineWidth: 0.75))
        }
    }
}
