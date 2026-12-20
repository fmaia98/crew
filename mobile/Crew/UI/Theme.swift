import SwiftUI
import UIKit

extension Color {
    /// The web UI's tokens (ui/src/styles.css), so both feel like one product.
    static let yardInfo = Color(red: 0.184, green: 0.435, blue: 0.929)
    static let yardOk = Color(red: 0.122, green: 0.616, blue: 0.333)
    static let yardWarn = Color(red: 0.851, green: 0.604, blue: 0.0)
    static let yardBad = Color(red: 0.706, green: 0.137, blue: 0.094)
    static let yardMerged = Color(red: 0.478, green: 0.247, blue: 0.82)
    /// The conversation's highlight: ink in light mode, near white in dark, so
    /// bubbles, links and the send button stay neutral like the web page.
    static let yardAccent = Color.primary
    /// What sits on `yardAccent` (the send button's arrow).
    static let yardOnAccent = Color(uiColor: .systemBackground)
    /// The user's bubble: the web page's grey fill.
    static let yardBubble = Color(uiColor: .secondarySystemBackground)
}

/// The owner's side of a mate's chat: graphite, with white text, in both modes
/// (Mate chat · iPhone, the owner's third design round).
enum MateGraphite {
    static let bubble = Color(uiColor: UIColor { style in
        style.userInterfaceStyle == .dark
            ? UIColor(red: 58 / 255, green: 58 / 255, blue: 60 / 255, alpha: 1)
            : UIColor(red: 44 / 255, green: 44 / 255, blue: 46 / 255, alpha: 1)
    })
    static let ink = Color.white
}

/// A 20 pt bubble; the top corner on the sender's side is 6 pt when it continues
/// a run of messages (the design's "corner shrinks between consecutive bubbles").
func bubbleShape(leading: Bool, topFlush: Bool) -> UnevenRoundedRectangle {
    UnevenRoundedRectangle(
        topLeadingRadius: leading && topFlush ? 6 : 20,
        bottomLeadingRadius: 20,
        bottomTrailingRadius: 20,
        topTrailingRadius: !leading && topFlush ? 6 : 20,
        style: .continuous)
}

extension Engine {
    /// Each engine's colour, as its maker uses it.
    var tint: Color {
        switch self {
        case .claude: Color(red: 0.85, green: 0.47, blue: 0.34)
        case .codex: Color(red: 0.2, green: 0.2, blue: 0.22)
        case .opencode: Color(red: 0.36, green: 0.4, blue: 0.47)
        case .grok: Color(red: 0.1, green: 0.1, blue: 0.1)
        case .gemini: Color(red: 0.26, green: 0.52, blue: 0.96)
        case .antigravity: Color(red: 0.26, green: 0.52, blue: 0.96)
        }
    }

    var symbol: String {
        switch self {
        case .claude: "asterisk"
        case .codex: "chevron.left.forwardslash.chevron.right"
        case .opencode: "curlybraces"
        case .grok: "xmark"
        case .gemini: "sparkle"
        case .antigravity: "triangle"
        }
    }
}

struct MatePaint {
    // The eight named base colours in ui/src/faces.ts.
    private static let palette: [String: UInt32] = [
        "blue": 0x1084fe, "green": 0x00c972, "amber": 0xff9800, "rose": 0xff309b,
        "violet": 0x9159fe, "teal": 0x00bca6, "orange": 0xff6700, "slate": 0xa3a3a3
    ]
    let accent: Color
    let fill: Color
    let ink: Color
    let avatarTint: Color

    /// The bubble shades that carry white text, from the owner's swatches
    /// (swatches-board.html): blue, rose and violet stay as they are; green, amber,
    /// teal, orange and slate are deepened. Avatars keep the exact colour.
    private static let bubbles: [String: UInt32] = [
        "blue": 0x1084fe, "rose": 0xff309b, "violet": 0x9159fe, "green": 0x009b58,
        "amber": 0xc27400, "teal": 0x009684, "orange": 0xe35c00, "slate": 0x868686
    ]

    init(_ name: String) {
        let raw = name.dropFirst()
        let custom = name.hasPrefix("#") && raw.count == 6 ? UInt32(raw, radix: 16) : nil
        let rgb = custom ?? Self.palette[name] ?? 0xa3a3a3
        let baseRed = Double((rgb >> 16) & 255)
        let baseGreen = Double((rgb >> 8) & 255)
        let baseBlue = Double(rgb & 255)
        let accent = Color(red: baseRed / 255, green: baseGreen / 255, blue: baseBlue / 255)
        self.accent = accent
        // On very dark custom colours, leave some light in the face's shading.
        avatarTint = custom == nil ? accent : Color(
            red: max(baseRed / 255, 0.16), green: max(baseGreen / 255, 0.16), blue: max(baseBlue / 255, 0.16)
        )
        // A preset has its own bubble shade; a custom colour is deepened until
        // white text reads on it.
        if custom == nil, let bubble = Self.bubbles[name] {
            fill = Color(red: Double((bubble >> 16) & 255) / 255, green: Double((bubble >> 8) & 255) / 255, blue: Double(bubble & 255) / 255)
            ink = .white
            return
        }
        func linear(_ value: Double) -> Double {
            value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        var strength = 1.0
        var red = baseRed / 255
        var green = baseGreen / 255
        var blue = baseBlue / 255
        // Match the outgoing bubble shades in ui/src/faces.ts.
        while 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue) > 0.16 {
            strength *= 0.9
            red = (baseRed * strength).rounded() / 255
            green = (baseGreen * strength).rounded() / 255
            blue = (baseBlue * strength).rounded() / 255
        }
        fill = Color(red: red, green: green, blue: blue)
        ink = .white
    }

    static func hex(_ color: Color) -> String? {
        var red: CGFloat = 0
        var green: CGFloat = 0
        var blue: CGFloat = 0
        var alpha: CGFloat = 0
        guard UIColor(color).getRed(&red, green: &green, blue: &blue, alpha: &alpha) else { return nil }
        func byte(_ channel: CGFloat) -> Int { Int((min(1, max(0, channel)) * 255).rounded()) }
        return String(format: "#%02x%02x%02x", byte(red), byte(green), byte(blue))
    }
}

/// A rounded square with the engine's mark.
struct EngineBadge: View {
    let engine: Engine
    var size: CGFloat = 36

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.3, style: .continuous)
            .fill(engine.tint.gradient)
            .frame(width: size, height: size)
            .overlay {
                Image(systemName: engine.symbol)
                    .font(.system(size: size * 0.42, weight: .bold))
                    .foregroundStyle(.white)
            }
            .accessibilityHidden(true)
    }
}

/// Where a session is: a breathing dot while it works, a hand when it waits for you.
struct StatusMark: View {
    let session: SessionMeta

    var body: some View {
        let status = session.rowStatus
        Group {
            switch status {
            case .running:
                HStack(spacing: 6) {
                    PulsingDot(color: .yardInfo)
                    Text(status.label)
                }
                .fixedSize(horizontal: true, vertical: false)
            case .queued:
                Image(systemName: "hourglass").foregroundStyle(.secondary)
            case .needsApproval:
                Image(systemName: "hand.raised.fill").foregroundStyle(Color.yardWarn)
                    .symbolEffect(.pulse)
            case .error:
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.yardBad)
            case .idle:
                if session.lastTurn == "failed" {
                    Image(systemName: "exclamationmark.circle").foregroundStyle(Color.yardBad)
                } else {
                    EmptyView()
                }
            }
        }
        .font(.footnote.weight(.semibold))
        .accessibilityLabel(status.label)
    }
}

struct PulsingDot: View {
    var color: Color
    @State private var on = false

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: 8, height: 8)
            .background {
                Circle().fill(color.opacity(0.35))
                    .scaleEffect(on ? 2.4 : 1)
                    .opacity(on ? 0 : 1)
            }
            .onAppear {
                withAnimation(.easeOut(duration: 1.3).repeatForever(autoreverses: false)) { on = true }
            }
    }
}

/// "3 m", "2 h", "Yesterday": short, for list rows.
func shortAge(_ date: Date, now: Date = .now) -> String {
    let s = now.timeIntervalSince(date)
    if s < 60 { return "now" }
    if s < 3600 { return "\(Int(s / 60))m" }
    if s < 86_400 { return "\(Int(s / 3600))h" }
    if s < 7 * 86_400 { return "\(Int(s / 86_400))d" }
    return date.formatted(.dateTime.month(.abbreviated).day())
}

/// "Worked for 1m 12s".
func duration(_ ms: Double) -> String {
    let s = Int((ms / 1000).rounded())
    if s < 60 { return "\(max(1, s))s" }
    let m = s / 60
    if m < 60 { return s % 60 == 0 ? "\(m)m" : "\(m)m \(s % 60)s" }
    return "\(m / 60)h \(m % 60)m"
}

/// A path with the home folder as ~.
func tildePath(_ path: String, home: String?) -> String {
    guard let home, !home.isEmpty, path.hasPrefix(home) else { return path }
    return "~" + path.dropFirst(home.count)
}

/// A soft, slowly drifting backdrop that gives the glass something to refract.
struct AuroraBackground: View {
    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 20)) { context in
            MeshGradient(width: 3, height: 3, points: Self.points(context.date), colors: Self.colors)
        }
        .ignoresSafeArea()
    }

    private static let colors: [Color] = [
        .yardInfo.opacity(0.55), .teal.opacity(0.35), .indigo.opacity(0.5),
        .mint.opacity(0.3), .white.opacity(0.1), .yardMerged.opacity(0.35),
        .orange.opacity(0.35), .pink.opacity(0.3), .yardInfo.opacity(0.45),
    ]

    private static func points(_ date: Date) -> [SIMD2<Float>] {
        let t = Float(date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 600))
        let a: Float = 0.5 + 0.12 * sin(t * 0.21)
        let b: Float = 0.5 + 0.1 * cos(t * 0.17)
        let cx: Float = 0.5 + 0.15 * cos(t * 0.13)
        let cy: Float = 0.5 + 0.12 * sin(t * 0.19)
        let d: Float = 0.5 + 0.1 * sin(t * 0.23)
        let e: Float = 0.5 + 0.12 * cos(t * 0.11)
        return [
            SIMD2(0, 0), SIMD2(a, 0), SIMD2(1, 0),
            SIMD2(0, b), SIMD2(cx, cy), SIMD2(1, d),
            SIMD2(0, 1), SIMD2(e, 1), SIMD2(1, 1),
        ]
    }
}

extension View {
    /// Keep controls native, with the same quiet rows and ink as the conversation.
    func crewList() -> some View {
        listStyle(.plain)
            .listSectionSpacing(.compact)
            .environment(\.defaultMinListRowHeight, 48)
            .headerProminence(.increased)
            .textCase(nil)
            .tint(Color.yardAccent)
            .scrollDismissesKeyboard(.interactively)
    }
}
