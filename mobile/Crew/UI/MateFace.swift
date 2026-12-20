import SwiftUI

/// A mate's face: the glossy sphere in its own colour, with the eyes and mouth
/// of faces-board.html and the six states the home and the chat show — idle
/// blinks, thinking gets a dots bubble, working a turning arc, waiting a pulsing
/// ring, blocked a "!" badge and closed eyes, done happy eyes.
struct MateFace: View {
    /// The mate's avatar colour (`MatePaint.accent`): the exact colour, never the
    /// deepened bubble shade.
    let color: String
    var face: String = "smile"
    var mood: MateMood = .idle
    var size: CGFloat = 56

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var blinking = false
    @State private var spinning = false
    @State private var pulsing = false
    @State private var dot = 0
    @State private var lifted = false
    @Environment(\.scenePhase) private var phase

    private var moving: Bool { !reduceMotion && phase == .active }
    private var dance: (height: CGFloat, tilt: Double, seconds: Double) {
        switch mood {
        case .idle: (0.035, 3, 1.6)
        case .thinking: (0.055, -8, 0.95)
        case .working: (0.07, 6, 0.55)
        case .waiting: (0.065, -4, 0.8)
        case .blocked: (0.015, -5, 1.6)
        case .done: (0.085, 7, 1.15)
        }
    }

    private var accent: Color { MatePaint(color).accent }

    var body: some View {
        ZStack {
            if mood == .working { arc }
            if mood == .waiting { ring }
            sphere
            Canvas { context, box in paint(&context, box) }
                .frame(width: size, height: size)
                .offset(x: moving && lifted ? size * 0.025 : 0)
            if mood == .thinking { thinkingBubble }
            if mood == .blocked { blockedBadge }
        }
        .frame(width: size, height: size)
        .rotationEffect(.degrees(lifted && moving ? dance.tilt : 0))
        .scaleEffect(x: lifted && moving ? 0.985 : 1, y: lifted && moving ? 1.025 : 1, anchor: .bottom)
        .offset(y: lifted && moving ? -size * dance.height : 0)
        .task(id: mood.rawValue + (moving ? "-live" : "-still")) {
            lifted = false
            spinning = false
            pulsing = false
            blinking = false
            guard moving else { return }
            // Stagger neighbouring faces. Motion pauses off screen and when
            // Reduce Motion is enabled. Tiny reply signatures stay quiet.
            let beat = (face + color).utf8.reduce(0) { $0 + Int($1) } % 9
            try? await Task.sleep(for: .milliseconds(beat * 45 + 20))
            guard !Task.isCancelled else { return }
            spinning = mood == .working
            pulsing = mood == .waiting
            if size >= 30 {
                withAnimation(.easeInOut(duration: dance.seconds).repeatForever(autoreverses: true)) {
                    lifted = true
                }
            }
            await settle()
        }
        .accessibilityHidden(true)
    }

    // MARK: The sphere

    private var sphere: some View {
        Circle()
            .fill(accent)
            .overlay {
                Circle().fill(RadialGradient(
                    colors: [.white.opacity(0.62), .white.opacity(0)],
                    center: UnitPoint(x: 0.34, y: 0.27), startRadius: 0, endRadius: size * 0.4))
            }
            .overlay {
                Circle().fill(RadialGradient(
                    colors: [.black.opacity(0.24), .black.opacity(0)],
                    center: UnitPoint(x: 0.66, y: 0.84), startRadius: 0, endRadius: size * 0.6))
            }
            .overlay { Circle().strokeBorder(.black.opacity(0.08), lineWidth: size * 0.02) }
            .frame(width: size, height: size)
            .shadow(color: .black.opacity(0.14), radius: size * 0.06, y: size * 0.035)
    }

    // MARK: The state around it

    /// Working: a 70° arc turning once every 1.4 s, 120% of the face across.
    private var arc: some View {
        Circle()
            .trim(from: 0, to: 0.184)
            .stroke(accent, style: StrokeStyle(lineWidth: size * 0.04, lineCap: .round))
            .frame(width: size * 1.2, height: size * 1.2)
            .rotationEffect(.degrees(spinning ? 360 : 0))
            .animation(!moving ? nil : .linear(duration: 1.4).repeatForever(autoreverses: false), value: spinning)
    }

    /// Waiting on you: a ring that grows from the edge and fades, every 1.6 s.
    private var ring: some View {
        Circle()
            .stroke(accent, lineWidth: size * 0.03)
            .frame(width: size * 1.02, height: size * 1.02)
            .scaleEffect(pulsing ? 1.29 : 1)
            .opacity(pulsing ? 0 : 0.8)
            .animation(!moving ? nil : .easeOut(duration: 1.6).repeatForever(autoreverses: false), value: pulsing)
    }

    /// Thinking: a white bubble of three dots over the shoulder.
    private var thinkingBubble: some View {
        Capsule()
            .fill(.white)
            .shadow(color: .black.opacity(0.22), radius: size * 0.02, y: size * 0.01)
            .frame(width: size * 0.46, height: size * 0.24)
            .overlay {
                HStack(spacing: size * 0.06) {
                    ForEach(0..<3, id: \.self) { index in
                        Circle()
                            .fill(Color(red: 0.227, green: 0.227, blue: 0.235))
                            .frame(width: size * 0.06, height: size * 0.06)
                            .opacity(dot == index ? 1 : 0.25)
                    }
                }
                .animation(!moving ? nil : .easeInOut(duration: 0.2), value: dot)
            }
            .offset(x: size * 0.41, y: -size * 0.48)
    }

    /// Blocked: the "!" badge at the top right.
    private var blockedBadge: some View {
        Circle()
            .fill(Color(red: 0.173, green: 0.173, blue: 0.184))
            .overlay { Circle().strokeBorder(.white, lineWidth: size * 0.025) }
            .overlay {
                Image(systemName: "exclamationmark")
                    .font(.system(size: size * 0.17, weight: .bold))
                    .foregroundStyle(.white)
            }
            .frame(width: size * 0.32, height: size * 0.32)
            .offset(x: size * 0.4, y: -size * 0.4)
    }

    // MARK: The eyes, mouth and expression

    /// #15151A: the ink the face is drawn with on every colour.
    private static let ink = Color(red: 21.0 / 255, green: 21.0 / 255, blue: 26.0 / 255)

    private var bot: Bool { face == "bot" }

    private func paint(_ context: inout GraphicsContext, _ box: CGSize) {
        // A local copy keeps the drawing helpers below from having to take it inout.
        let context = context
        let u = min(box.width, box.height) / 100
        let ink = Self.ink
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * u, y: y * u) }
        func eye(_ cx: CGFloat, _ cy: CGFloat, _ rx: CGFloat, _ ry: CGFloat) {
            let rect = CGRect(x: (cx - rx) * u, y: (cy - ry) * u, width: rx * 2 * u, height: ry * 2 * u)
            context.fill(Path(ellipseIn: rect), with: .color(ink))
        }
        func line(_ points: [(CGFloat, CGFloat)], _ color: Color, _ width: CGFloat, _ opacity: Double = 1) {
            var path = Path()
            path.move(to: at(points[0].0, points[0].1))
            for point in points.dropFirst() { path.addLine(to: at(point.0, point.1)) }
            context.stroke(path, with: .color(color.opacity(opacity)), style: StrokeStyle(lineWidth: width * u, lineCap: .round, lineJoin: .round))
        }
        func curve(_ from: (CGFloat, CGFloat), _ control: (CGFloat, CGFloat), _ to: (CGFloat, CGFloat), _ color: Color, _ width: CGFloat, _ opacity: Double = 1) {
            var path = Path()
            path.move(to: at(from.0, from.1))
            path.addQuadCurve(to: at(to.0, to.1), control: at(control.0, control.1))
            context.stroke(path, with: .color(color.opacity(opacity)), style: StrokeStyle(lineWidth: width * u, lineCap: .round, lineJoin: .round))
        }

        // The bot's screen and its side dots stay through every state.
        if bot {
            let screen = CGRect(x: 20 * u, y: 31 * u, width: 60 * u, height: 28 * u)
            context.fill(Path(roundedRect: screen, cornerRadius: 14 * u), with: .color(ink.opacity(0.86)))
            for x in [14.0, 86.0] {
                let ear = CGRect(x: (x - 3.5) * u, y: (50 - 3.5) * u, width: 7 * u, height: 7 * u)
                context.fill(Path(ellipseIn: ear), with: .color(.white.opacity(0.5)))
            }
        }

        // Eyes: open and blinking, looking up while it thinks, shut when blocked,
        // happy arcs when done.
        let glint = !bot && mood != .blocked && mood != .done
        switch mood {
        case .blocked:
            line([(30, 46), (42, 46), (58, 46), (70, 46)], .white, 4.5)
        case .done:
            curve((30, 48), (36, 40), (42, 48), .white, 4.5)
            curve((58, 48), (64, 40), (70, 48), .white, 4.5)
        case .thinking:
            eye(40, 42, 5.5, 6.5)
            eye(68, 42, 5.5, 6.5)
        case .waiting:
            eye(36, 44, 6.33, 7.48)
            eye(64, 44, 6.33, 7.48)
        case .idle, .working:
            let close = blinking && mood != .thinking
            let ry: CGFloat = close ? 0.6 : (face == "calm" ? 4.2 : 7.5)
            eye(36, 44, 5.6, ry)
            if face != "wink" { eye(64, 44, 5.6, ry) }
        }
        if glint {
            let eyes = face == "wink" ? [(38.0, 41.0)] : [(38.0, 41.0), (66.0, 41.0)]
            for (x, y) in eyes {
                let dot = CGRect(x: (x - 1.8) * u, y: (y - 1.8) * u, width: 3.6 * u, height: 3.6 * u)
                context.fill(Path(ellipseIn: dot), with: .color(.white.opacity(0.9)))
            }
        }
        if face == "glasses", mood != .blocked, mood != .done, mood != .thinking {
            for cx in [36.0, 64.0] {
                let lens = CGRect(x: (cx - 12) * u, y: (44 - 12) * u, width: 24 * u, height: 24 * u)
                context.stroke(Path(ellipseIn: lens), with: .color(ink.opacity(0.88)), lineWidth: 3.6 * u)
            }
            curve((48, 42), (50, 40), (52, 42), ink, 3.6, 0.88)
        }
        if face == "curious", mood == .idle || mood == .working || mood == .waiting {
            curve((57, 30), (65, 23), (72, 28), ink, 3.5, 0.85)
        }

        // Mouth: one line by state, a bigger one for the expressions that smile.
        switch mood {
        case .blocked:
            var path = Path()
            path.move(to: at(38, 69))
            path.addQuadCurve(to: at(50, 69), control: at(44, 64))
            path.addQuadCurve(to: at(62, 69), control: at(56, 74))
            context.stroke(path, with: .color(ink.opacity(0.9)), style: StrokeStyle(lineWidth: 4 * u, lineCap: .round, lineJoin: .round))
        case .done:
            curve((36, 63), (50, 77), (64, 63), ink, 4, 0.9)
        case .thinking:
            line([(48, 68), (60, 66)], ink, 4, 0.9)
        case .idle, .working, .waiting:
            if face == "grin" || face == "happy" {
                curve((36, 63), (50, 77), (64, 63), ink, 4, 0.9)
            } else if face == "calm" {
                curve((38, 64), (50, 73), (62, 64), ink, 4, 0.9)
            } else if face == "curious" {
                let mouth = CGRect(x: (50 - 4.6) * u, y: (67 - 5.2) * u, width: 9.2 * u, height: 10.4 * u)
                context.fill(Path(ellipseIn: mouth), with: .color(ink.opacity(0.9)))
            } else {
                line([(42, 70), (58, 70)], ink, 4, 0.9)
            }
        }
    }

    // MARK: Animation

    private func settle() async {
        guard !reduceMotion else { return }
        switch mood {
        case .thinking:
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(400))
                guard !Task.isCancelled else { return }
                dot = (dot + 1) % 3
            }
        case .idle, .working, .waiting, .done:
            blinkLoop: while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2.7))
                guard !Task.isCancelled else { break blinkLoop }
                blinking = true
                try? await Task.sleep(for: .milliseconds(180))
                blinking = false
            }
        case .blocked:
            break
        }
    }
}
