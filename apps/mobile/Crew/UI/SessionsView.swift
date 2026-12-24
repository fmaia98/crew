import SwiftUI

struct SessionRow: View {
    let session: SessionMeta
    let hostLabel: String?

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack(alignment: .bottomTrailing) {
                EngineBadge(engine: session.engine)
                if session.pinned {
                    Image(systemName: "pin.fill")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(3)
                        .background(Color.yardWarn, in: .circle)
                        .offset(x: 4, y: 4)
                }
            }
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(session.displayTitle)
                        .font(.body.weight(.semibold))
                        .lineLimit(2)
                    Spacer(minLength: 6)
                    Text(shortAge(session.updated))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }
                HStack(spacing: 6) {
                    if let hostLabel {
                        Label(hostLabel, systemImage: "cloud").labelStyle(.iconOnly)
                    }
                    Text(session.projectName)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer(minLength: 0)
                    StatusMark(session: session)
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
                if !session.pending.isEmpty {
                    Label("\(session.pending.count) queued", systemImage: "tray.full")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }


}

struct OfflineRow: View {
    let reason: String
    let retry: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "wifi.exclamationmark")
                .font(.title3)
                .foregroundStyle(Color.yardWarn)
            VStack(alignment: .leading, spacing: 2) {
                Text("Offline").font(.subheadline.weight(.semibold))
                Text(reason).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Button("Retry", action: retry)
                .buttonStyle(.glass)
        }
        .padding(12)
        .glassEffect(.regular.tint(Color.yardWarn.opacity(0.12)), in: .rect(cornerRadius: 18))
    }
}

struct HostMenu: View {
    let yard: Yard
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL

    private var webPage: URL {
        var c = URLComponents(url: yard.host, resolvingAgainstBaseURL: false)!
        c.path = "/"
        if let id = app.selected { c.fragment = "/s/\(id)" }
        return c.url ?? yard.host
    }

    var body: some View {
        Menu {
            Section(yard.host.host ?? "") {
                Button("Switch host", systemImage: "server.rack") { app.showConnect = true }
                if !yard.demo {
                    Button("Open on the web", systemImage: "safari") { openURL(webPage) }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Circle()
                    .fill(dot)
                    .frame(width: 8, height: 8)
                Text(yard.demo ? "Demo" : yard.hostLabel("local"))
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
            }
            .padding(.horizontal, 4)
        }
        .accessibilityLabel("Host \(yard.hostLabel("local")), \(linkText)")
    }

    private var dot: Color {
        switch yard.link {
        case .online: .yardOk
        case .connecting: .yardWarn
        case .offline: .yardBad
        }
    }

    private var linkText: String {
        switch yard.link {
        case .online: "connected"
        case .connecting: "connecting"
        case .offline: "offline"
        }
    }
}

struct HostStatsPill: View {
    let yard: Yard

    var body: some View {
        if let s = yard.stats {
            HStack(spacing: 10) {
                meter("cpu", s.cpu / 100)
                meter("memorychip", s.memTotal > 0 ? s.memUsed / s.memTotal : 0)
            }
            .font(.caption.monospacedDigit())
            .fixedSize()
            .padding(.horizontal, 6)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("CPU \(Int(s.cpu)) percent, memory \(Int(s.memTotal > 0 ? s.memUsed / s.memTotal * 100 : 0)) percent")
        }
    }

    private func meter(_ symbol: String, _ fraction: Double) -> some View {
        let f = min(1, max(0, fraction))
        return HStack(spacing: 4) {
            Image(systemName: symbol).foregroundStyle(.secondary)
            Text("\(Int(f * 100))%")
                .foregroundStyle(f > 0.85 ? Color.yardBad : f > 0.65 ? Color.yardWarn : .primary)
        }
    }
}
