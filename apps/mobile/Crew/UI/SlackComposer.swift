import SwiftUI

struct SlackComposer: View {
    let yard: Yard
    let team: String
    let channel: String
    let thread: String?
    let placeholder: String
    var onSent: (() -> Void)? = nil

    @State private var text = ""
    @State private var selection: TextSelection?
    @State private var sending = false
    @State private var error: String?
    @State private var picked: [String] = []
    @State private var dismissed: String?
    @State private var formatting = false
    @State private var linking = false
    @State private var linkURL = ""
    @State private var linkLabel = ""
    @State private var linkRange = 0..<0
    @FocusState private var focused: Bool
    @Environment(AppModel.self) private var app

    private var connected: Bool { yard.slack.connected }
    private var agents: [SlackMentionable] { yard.slack.callableAgents(yard.agents, team: team) }
    private var people: [SlackMentionable] { yard.slack.mentionablePeople }
    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var range: Range<Int> {
        let end = text.count
        guard let selection, case .selection(let r) = selection.indices,
              r.lowerBound >= text.startIndex, r.upperBound <= text.endIndex else { return end..<end }
        return text.distance(from: text.startIndex, to: r.lowerBound)..<text.distance(from: text.startIndex, to: r.upperBound)
    }

    private var suggestions: [SlackMentionable] {
        guard dismissed != text, !agents.isEmpty || !people.isEmpty,
              let query = SlackCompose.mentionQuery(text, caret: range.upperBound) else { return [] }
        return Array(SlackCompose.suggestions(agents: agents, people: people, query: query).prefix(6))
    }

    var body: some View {
        let offered = suggestions
        VStack(spacing: 8) {
            if !offered.isEmpty { mentionList(offered) }
            if let hint { Text(hint).font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6) }
            if let error {
                Label(error, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(Color.yardBad)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 6)
            }
            if formatting { formatBar }
            HStack(alignment: .bottom, spacing: 10) {
                Button {
                    withAnimation(.smooth(duration: 0.25)) { formatting.toggle() }
                } label: {
                    Image(systemName: "textformat")
                        .font(.body.weight(.medium))
                        .frame(width: 46, height: 46)
                        .contentShape(.circle)
                }
                .buttonStyle(.plain)
                .glassEffect(.regular.tint(formatting ? Color.primary.opacity(0.12) : .clear).interactive(), in: .circle)
                .disabled(!connected)
                .accessibilityLabel(formatting ? "Hide formatting" : "Formatting")

                TextField(connected ? placeholder : "Your Slack is not connected", text: $text, selection: $selection, axis: .vertical)
                    .lineLimit(1...7)
                    .focused($focused)
                    .disabled(!connected)
                    .padding(.vertical, 12)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 46)
                    .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 23))
                    .accessibilityLabel(placeholder)
                    .onChange(of: text) { _, now in if dismissed != now { dismissed = nil } }

                Button {
                    Task { await send() }
                } label: {
                    Group {
                        if sending {
                            ProgressView().tint(Color(uiColor: .systemBackground))
                        } else {
                            Image(systemName: "arrow.up").font(.system(size: 18, weight: .bold))
                        }
                    }
                    .foregroundStyle(Color(uiColor: .systemBackground))
                    .frame(width: 46, height: 46)
                    .contentShape(.circle)
                }
                .buttonStyle(.plain)
                .glassEffect(.regular.tint(canSend ? Color.primary : Color.secondary.opacity(0.4)).interactive(), in: .circle)
                .disabled(!canSend)
                .accessibilityLabel("Send")
            }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .padding(.top, 6)
        .frame(maxWidth: 760)
        .onAppear {
            guard let draft = app.slackDraft else { return }
            app.slackDraft = nil
            text = draft
            selection = TextSelection(insertionPoint: text.endIndex)
        }
        .alert("Add a link", isPresented: $linking) {
            TextField("Text", text: $linkLabel)
            TextField("https://", text: $linkURL)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Add link") { addLink() }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var canSend: Bool { connected && !sending && !trimmed.isEmpty }

    private var hint: String? {
        let called = SlackCompose.calledAgents(text, agents)
        let mentioned = SlackCompose.mentionedPeople(text, people, picked: picked)
        let parts = [
            called.isEmpty ? nil : "Calls \(agents.filter { called.contains($0.id) }.map(\.name).joined(separator: ", ")): it answers here if its app is in this conversation",
            mentioned.isEmpty ? nil : "Mentions \(mentioned.map(\.name).joined(separator: ", "))",
        ].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private func mentionList(_ offered: [SlackMentionable]) -> some View {
        VStack(spacing: 0) {
            ForEach(offered) { a in
                Button {
                    pick(a)
                } label: {
                    HStack(spacing: 10) {
                        if a.person {
                            SlackFace(name: a.name, src: a.face, size: 26)
                        } else {
                            Image(systemName: "sparkles")
                                .font(.footnote.weight(.semibold))
                                .frame(width: 26, height: 26)
                                .background(Color.secondary.opacity(0.18), in: .rect(cornerRadius: 6, style: .continuous))
                        }
                        Text(a.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                        if !a.person { Text("@\(a.handle)").font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(a.person ? "Mention \(a.name)" : "Call \(a.name)")
            }
        }
        .padding(.vertical, 4)
        .glassEffect(.regular, in: .rect(cornerRadius: 18))
        .overlay(alignment: .topTrailing) {
            Button {
                dismissed = text
            } label: {
                Image(systemName: "xmark").font(.caption.weight(.semibold)).foregroundStyle(.secondary).padding(10)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close suggestions")
        }
    }

    private var formatBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 2) {
                ForEach(SlackCompose.Format.allCases) { f in
                    Button {
                        format(f)
                    } label: {
                        Image(systemName: f.symbol).frame(width: 38, height: 34)
                    }
                    .accessibilityLabel(f.label)
                }
                Button {
                    let r = range
                    let chars = Array(text)
                    linkLabel = String(chars[min(r.lowerBound, chars.count)..<min(r.upperBound, chars.count)])
                    linkURL = ""
                    linkRange = r
                    linking = true
                } label: {
                    Image(systemName: "link").frame(width: 38, height: 34)
                }
                .accessibilityLabel("Link")
            }
            .buttonStyle(.plain)
            .font(.body.weight(.medium))
            .padding(.horizontal, 6)
        }
        .glassEffect(.regular, in: .capsule)
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }

    private func place(_ next: String, _ start: Int, _ end: Int) {
        text = next
        let s = text.index(text.startIndex, offsetBy: min(start, text.count))
        let e = text.index(text.startIndex, offsetBy: min(end, text.count))
        selection = TextSelection(range: s..<e)
        focused = true
    }

    private func pick(_ a: SlackMentionable) {
        let next = SlackCompose.pick(a, in: text, caret: range.upperBound)
        if a.person { picked = picked.filter { $0 != a.id } + [a.id] }
        place(next.text, next.caret, next.caret)
    }

    private func format(_ f: SlackCompose.Format) {
        let r = range
        let next = SlackCompose.apply(f, to: text, start: r.lowerBound, end: r.upperBound)
        place(next.text, next.start, next.end)
    }

    private func addLink() {
        guard let url = SlackCompose.linkURL(linkURL) else {
            error = "That is not a web address."
            return
        }
        let next = SlackCompose.link(url, label: linkLabel, in: text, start: linkRange.lowerBound, end: linkRange.upperBound)
        place(next.text, next.caret, next.caret)
    }

    private func send() async {
        let t = trimmed
        guard !t.isEmpty, !sending else { return }
        sending = true
        error = nil
        let problem = await yard.slackSend(
            team: team, channel: channel, text: t, thread: thread,
            mentions: SlackCompose.calledAgents(t, agents), people: SlackCompose.mentionedPeople(t, people, picked: picked).map(\.id)
        )
        sending = false
        if let problem {
            error = problem
        } else {
            text = ""
            selection = nil
            picked = []
            onSent?()
        }
    }
}
