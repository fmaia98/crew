import SwiftUI
import UIKit

func agentRunsOn(_ agent: AgentInfo, models list: [ModelInfo]) -> String {
    let fallback = list.first(where: \.isDefault) ?? list.first
    let model = agent.model.isEmpty ? (fallback?.name ?? "\(agent.engine.name) default") : (list.first { $0.id == agent.model }?.name ?? agent.model)
    return [model, agent.effort.capitalized, agent.permission.label].filter { !$0.isEmpty }.joined(separator: " · ")
}

/// The same face and colour the desktop shows, using its artwork atlas.
struct AgentAvatar: View {
    let id: String
    let color: String
    let face: String
    var size: CGFloat = 40

    init(agent: AgentInfo, size: CGFloat = 40) {
        self.init(id: agent.id, color: agent.color, face: agent.face, size: size)
    }

    init(id: String, color: String, face: String, size: CGFloat = 40) {
        self.id = id
        self.color = color
        self.face = face
        self.size = size
    }

    private static let faces: [UIImage] = {
        guard let image = UIImage(named: "AgentFaces") else { return [] }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let raster = image.cgImage ?? UIGraphicsImageRenderer(size: image.size, format: format).image { _ in
            image.draw(at: .zero)
        }.cgImage
        guard let atlas = raster else { return [] }
        let columns = AgentRules.faces.count
        let width = atlas.width / columns
        let rows = AgentRules.colors.count
        let height = atlas.height / rows
        return (0..<(columns * rows)).compactMap { index in
            atlas.cropping(to: CGRect(x: index % columns * width, y: index / columns * height, width: width, height: height))
                .map { UIImage(cgImage: $0) }
        }
    }()

    var body: some View {
        let hash = id.utf16.reduce(UInt32(0)) { $0 &* 31 &+ UInt32($1) }
        let faceIndex = AgentRules.faces.firstIndex(of: face) ?? Int(hash % UInt32(AgentRules.faces.count))
        // Use the neutral row of the existing artwork as a shaded base.
        let index = (AgentRules.colors.count - 1) * AgentRules.faces.count + faceIndex
        let paint = MatePaint(color)
        Group {
            if Self.faces.indices.contains(index) {
                Image(uiImage: Self.faces[index]).resizable().scaledToFit()
                    .saturation(0)
                    .brightness(0.39)
                    .colorMultiply(paint.avatarTint)
            } else {
                Image(systemName: "face.smiling.fill").resizable().scaledToFit()
                    .foregroundStyle(paint.accent)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct AgentRow: View {
    let agent: AgentInfo
    let status: AgentStatus
    let chat: SessionMeta?
    var showKind = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            AgentAvatar(agent: agent, size: 38)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(agent.name).font(.body.weight(.semibold)).lineLimit(1)
                    if chat?.pinned == true {
                        Image(systemName: "pin.fill")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .accessibilityLabel("Pinned")
                    }
                    if agent.host != "local" {
                        Image(systemName: "cloud").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                    if let chat {
                        Text(shortAge(chat.updated)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
                HStack(spacing: 6) {
                    if showKind { FeedKindLabel("Agent") }
                    AgentStatusLine(status: status)
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

struct AgentStatusLine: View {
    let status: AgentStatus

    var body: some View {
        HStack(spacing: 6) {
            mark
            Text(status.text).lineLimit(1)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
    }

    @ViewBuilder private var mark: some View {
        switch status.tone {
        case .live: PulsingDot(color: .yardInfo)
        case .approval, .needsYou: Image(systemName: "hand.raised.fill").foregroundStyle(Color.yardWarn)
        case .bad: Image(systemName: "exclamationmark.circle").foregroundStyle(Color.yardBad)
        case .offline: Image(systemName: "wifi.slash")
        case .ok: Image(systemName: "checkmark.circle")
        case .quiet: Image(systemName: "circle.dashed")
        }
    }
}

/// An agent with no conversation yet: its first message starts one.
struct AgentStartView: View {
    let yard: Yard
    let agent: AgentInfo
    @Environment(AppModel.self) private var app
    @State private var uploads: [UploadDraft] = []
    @State private var sending = false
    @State private var problem: String?

    private var key: String { "agent:\(agent.id)" }
    private var draft: Binding<String> { Binding(get: { yard.drafts[key] ?? "" }, set: { yard.drafts[key] = $0 }) }
    private var online: Bool { yard.isOnline(agent.host) }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                AgentAvatar(agent: agent, size: 84)
                    .padding(.top, 32)
                Text(agent.setup ? "Hi! What should I do?" : "Message \(agent.name)")
                    .font(.title.weight(.bold))
                    .multilineTextAlignment(.center)
                Text(agent.setup
                     ? "Tell it in your own words. It picks a name, writes its own instructions and sets itself up."
                     : (agent.about.isEmpty ? "@\(agent.handle)" : agent.about))
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                VStack(alignment: .leading, spacing: 6) {
                    Label(agentRunsOn(agent, models: yard.modelsOn(agent.host)[agent.engine] ?? []), systemImage: "cpu")
                    Label(where_, systemImage: agent.host == "local" ? "folder" : "cloud")
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.fill.quinary, in: .rect(cornerRadius: 16, style: .continuous))
                if !online, agent.host != "local" {
                    NoteLine(text: "\(yard.hostLabel(agent.host)) is offline", symbol: "wifi.slash")
                }
                if let problem { ErrorCard(message: problem) }
            }
            .padding(.horizontal, 18)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            Composer(
                text: draft, uploads: $uploads,
                placeholder: agent.setup ? "What it is for, where it works" : "Message \(agent.name)",
                allowVoiceMode: false,
                skillScope: PromptSkillScope(yard: yard, host: agent.host, cwd: agent.cwd),
                onSend: send,
                upload: { name, mime, data in await yard.upload(name: name, mime: mime, data: data, sessionId: nil, host: agent.host) }
            )
            .disabled(sending || !online)
            .frame(maxWidth: 760)
        }
        .navigationTitle(agent.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { BugReportButton(yard: yard, page: "#/agents/\(agent.id)") }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Edit", systemImage: "slider.horizontal.3") { app.agentForm = FormRoute(host: agent.host, id: agent.id) }
            }
        }
    }

    private var where_: String {
        let folder = agent.cwd.isEmpty ? "Its own folder" : tildePath(agent.cwd, home: yard.home[agent.host])
        return agent.host == "local" ? folder : "\(folder) on \(yard.hostLabel(agent.host))"
    }

    private func send() {
        let text = draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let attachments = uploads.compactMap(\.attachment)
        guard !text.isEmpty || !attachments.isEmpty, !sending else { return }
        sending = true
        problem = nil
        Task {
            let result = await yard.askAgent(agent.id, text: text, attachments: attachments)
            sending = false
            switch result {
            case .success(let sid):
                yard.drafts[key] = nil
                uploads = []
                app.selected = sid
            case .failure(let e):
                problem = e.message
            }
        }
    }
}
