import SwiftUI

func slackConnectorsURL(_ host: URL) -> URL? {
    var address = URLComponents(url: host, resolvingAgainstBaseURL: false)
    address?.fragment = "/connectors"
    return address?.url
}

struct ConnectSlackView: View {
    let host: URL

    var body: some View {
        ContentUnavailableView {
            Label("Connect Slack", systemImage: "number")
        } description: {
            Text("Connect your Slack account on \(host.host ?? "this Crew host") to share its inbox across devices.")
        } actions: {
            if let url = slackConnectorsURL(host) {
                Link("Open Connectors", destination: url).buttonStyle(.borderless)
            }
        }
    }
}

enum SlackRoute: Hashable {
    case thread(team: String, channel: String, ts: String)
}

struct SlackFace: View {
    let name: String
    let src: String
    var size: CGFloat = 36

    var body: some View {
        Group {
            if let url = SlackLayout.pictureURL(src) {
                AsyncImage(url: url) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFill()
                    } else {
                        initials
                    }
                }
            } else {
                initials
            }
        }
        .frame(width: size, height: size)
        .clipShape(.rect(cornerRadius: size * 0.24, style: .continuous))
        .accessibilityHidden(true)
    }

    private var initials: some View {
        Text(SlackLayout.initials(name))
            .font(.system(size: size * 0.38, weight: .semibold))
            .foregroundStyle(.primary)
            .frame(width: size, height: size)
            .background(Color.secondary.opacity(0.18))
    }
}

struct SlackConversationFace: View {
    let c: SlackConversation
    var size: CGFloat = 36

    var body: some View {
        if c.kind == "im" {
            SlackFace(name: c.name, src: c.face, size: size)
        } else {
            Group {
                if c.kind == "mpim" {
                    Text("\(c.name.split(separator: ",").count + 1)").font(.system(size: size * 0.4, weight: .semibold))
                } else {
                    Image(systemName: c.kind == "group" ? "lock" : "number").font(.system(size: size * 0.4, weight: .semibold))
                }
            }
            .foregroundStyle(.primary)
            .frame(width: size, height: size)
            .background(Color.secondary.opacity(0.18), in: .rect(cornerRadius: size * 0.24, style: .continuous))
            .accessibilityHidden(true)
        }
    }
}
