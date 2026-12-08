import SwiftUI

enum BoardTool: String, CaseIterable, Identifiable {
    case select, pan, draw, note

    var id: Self { self }
    var label: String { self == .note ? "Sticky note" : rawValue.capitalized }
    var symbol: String {
        switch self {
        case .select: "cursorarrow"
        case .pan: "hand.raised"
        case .draw: "pencil"
        case .note: "note"
        }
    }
}

struct BoardCanvas: View {
    let board: BoardDocument
    let layout: BoardLayout
    let sketch: Bool
    let tool: BoardTool
    let changes: [String: BoardDocument.Change]
    let editable: Bool
    let fit: Int
    @Binding var selection: String?
    let move: (String, CGPoint) -> Void
    let note: (CGPoint) -> Void
    let draw: ([CGPoint]) -> Void

    @State private var zoom: CGFloat = 1
    @State private var pan: CGSize = .zero
    @State private var drag: Drag?
    @GestureState private var magnification: CGFloat = 1

    private enum Drag {
        case pan(CGSize)
        case node(BoardLayout.Box, CGSize)
        case stroke([CGPoint])
    }

    private struct Projection {
        let scale: CGFloat
        let origin: CGPoint

        func screen(_ point: CGPoint) -> CGPoint {
            CGPoint(x: origin.x + point.x * scale, y: origin.y + point.y * scale)
        }

        func world(_ point: CGPoint) -> CGPoint {
            CGPoint(x: (point.x - origin.x) / scale, y: (point.y - origin.y) / scale)
        }
    }

    private func projection(_ size: CGSize) -> Projection {
        let fitted = min(1, min(size.width / layout.bounds.width, size.height / layout.bounds.height))
        let scale = max(0.000_001, fitted) * min(12, max(0.5, zoom * magnification))
        let shift: CGSize
        if case .pan(let value) = drag { shift = value } else { shift = .zero }
        return Projection(scale: scale, origin: CGPoint(
            x: size.width / 2 - layout.bounds.midX * scale + pan.width + shift.width,
            y: size.height / 2 - layout.bounds.midY * scale + pan.height + shift.height
        ))
    }

    var body: some View {
        GeometryReader { geometry in
            let projection = projection(geometry.size)
            ZStack {
                Canvas { context, size in
                    render(context, size: size, projection: projection)
                }
                .accessibilityHidden(true)
                ForEach(layout.boxes) { box in
                    if visible(box, projection: projection, size: geometry.size) {
                        node(box, projection: projection)
                            .allowsHitTesting(tool == .select)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(uiColor: .systemBackground))
            .contentShape(Rectangle())
            .clipped()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("board-canvas")
            .gesture(dragGesture(projection))
            .simultaneousGesture(SpatialTapGesture().onEnded { tap in
                if editable && tool == .note { note(projection.world(tap.location)) }
            })
            .simultaneousGesture(MagnifyGesture()
                .updating($magnification) { value, state, _ in state = value.magnification }
                .onEnded { value in zoom = min(12, max(0.5, zoom * value.magnification)) })
        }
        .onChange(of: fit) { _, _ in zoom = 1; pan = .zero; drag = nil }
        .onChange(of: tool) { _, _ in drag = nil }
    }

    private func visible(_ box: BoardLayout.Box, projection: Projection, size: CGSize) -> Bool {
        let point = projection.screen(frame(box).origin)
        let rect = CGRect(origin: point, size: CGSize(width: box.frame.width * projection.scale, height: box.frame.height * projection.scale))
        return rect.intersects(CGRect(origin: .zero, size: size))
    }

    private func frame(_ box: BoardLayout.Box) -> CGRect {
        guard case .node(let moving, let shift) = drag, moving.id == box.id else { return box.frame }
        return box.frame.offsetBy(dx: shift.width, dy: shift.height)
    }

    private func node(_ box: BoardLayout.Box, projection: Projection) -> some View {
        let rect = frame(box)
        let center = projection.screen(CGPoint(x: rect.midX, y: rect.midY))
        let scale = projection.scale
        return Button {
            selection = box.id
        } label: {
            VStack(spacing: 2 * scale) {
                Text(box.node.label)
                    .font(labelFont(box.prominent ? 22 * scale : 15 * scale, bold: box.prominent))
                    .lineLimit(box.node.kind == "note" ? 5 : 3)
                if let note = box.node.note {
                    Text(note)
                        .font(labelFont(13 * scale))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
            .multilineTextAlignment(.center)
            .padding(6 * scale)
            .frame(width: rect.width * scale, height: rect.height * scale)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(box.node.label)
        .accessibilityValue(selection == box.id ? "Selected" : "")
        .accessibilityIdentifier("board-node-\(box.id)")
        .position(center)
    }

    private func labelFont(_ size: CGFloat, bold: Bool = false) -> Font {
        let size = max(1, size)
        if sketch { return .custom(bold ? "Noteworthy-Bold" : "Noteworthy-Light", fixedSize: size) }
        return .system(size: size, weight: bold ? .semibold : .regular)
    }

    private func dragGesture(_ projection: Projection) -> some Gesture {
        DragGesture(minimumDistance: 5)
            .onChanged { value in
                guard magnification == 1 else { drag = nil; return }
                let start = projection.world(value.startLocation)
                let shift = CGSize(width: value.translation.width / projection.scale,
                                   height: value.translation.height / projection.scale)
                if drag == nil {
                    if editable && tool == .draw {
                        drag = .stroke([start])
                    } else if editable && tool == .select,
                              let hit = layout.boxes.last(where: { $0.frame.contains(start) }) {
                        selection = hit.id
                        drag = .node(hit, .zero)
                    } else if tool != .note {
                        drag = .pan(.zero)
                    }
                }
                switch drag {
                case .pan: drag = .pan(value.translation)
                case .node(let box, _): drag = .node(box, shift)
                case .stroke(var points):
                    if points.count == 200 { points = points.enumerated().compactMap { $0.offset.isMultiple(of: 2) ? $0.element : nil } }
                    points.append(projection.world(value.location))
                    drag = .stroke(points)
                case nil: break
                }
            }
            .onEnded { _ in
                defer { drag = nil }
                guard magnification == 1 else { return }
                switch drag {
                case .pan(let shift):
                    pan.width += shift.width
                    pan.height += shift.height
                case .node(let box, let shift) where editable:
                    move(box.id, CGPoint(x: box.frame.minX + shift.width, y: box.frame.minY + shift.height))
                case .stroke(let points) where editable && points.count >= 2: draw(points)
                default: break
                }
            }
    }

    private func render(_ screen: GraphicsContext, size: CGSize, projection: Projection) {
        var dots = Path()
        for x in stride(from: 10 + projection.origin.x.truncatingRemainder(dividingBy: 20), through: size.width, by: 20) {
            for y in stride(from: 10 + projection.origin.y.truncatingRemainder(dividingBy: 20), through: size.height, by: 20) {
                dots.addEllipse(in: CGRect(x: x, y: y, width: 2, height: 2))
            }
        }
        screen.fill(dots, with: .color(.secondary.opacity(0.22)))
        var context = screen
        context.translateBy(x: projection.origin.x, y: projection.origin.y)
        context.scaleBy(x: projection.scale, y: projection.scale)
        for group in layout.groups {
            let border = outline(group.frame, key: group.id)
            context.fill(border, with: .color(.secondary.opacity(0.05)))
            context.stroke(border, with: .color(.secondary), style: StrokeStyle(lineWidth: 1.5, dash: [6, 5]))
            let label = Text(group.title).font(labelFont(13)).foregroundStyle(Color.secondary)
            context.draw(label, at: CGPoint(x: group.frame.maxX - 8, y: group.frame.maxY - 9), anchor: .bottomTrailing)
        }
        for connection in layout.connections { edge(connection, context: context) }
        for box in layout.boxes {
            let rect = frame(box)
            let shape = outline(rect, key: box.id)
            let color: Color
            switch changes[box.id] {
            case .added: color = .green
            case .changed: color = .orange
            case nil: color = .secondary
            }
            let base = Color(uiColor: .systemBackground)
            context.fill(shape, with: .color(base))
            if box.node.kind == "note" { context.fill(shape, with: .color(.yellow.opacity(0.23))) }
            if changes[box.id] != nil { context.fill(shape, with: .color(color.opacity(0.12))) }
            let selected = selection == box.id
            context.stroke(shape, with: .color(selected ? .accentColor : color),
                           style: StrokeStyle(lineWidth: selected || changes[box.id] != nil ? 2.5 : 1.5,
                                              dash: box.isolated && box.node.kind == "external" ? [5, 4] : []))
        }
        for points in board.strokes { stroke(points, context: context) }
        if case .stroke(let points) = drag { stroke(points, context: context) }
    }

    private func outline(_ rect: CGRect, key: String) -> Path {
        guard sketch else { return Path(roundedRect: rect, cornerRadius: 6) }
        let wiggle = CGFloat(key.utf8.reduce(0) { ($0 + Int($1)) % 5 }) / 2 + 1
        let a = CGPoint(x: rect.minX, y: rect.minY)
        let b = CGPoint(x: rect.maxX, y: rect.minY + wiggle)
        let c = CGPoint(x: rect.maxX - wiggle, y: rect.maxY)
        let d = CGPoint(x: rect.minX + wiggle, y: rect.maxY - wiggle)
        var path = Path()
        path.move(to: a)
        path.addQuadCurve(to: b, control: CGPoint(x: rect.midX, y: rect.minY - wiggle))
        path.addQuadCurve(to: c, control: CGPoint(x: rect.maxX + wiggle, y: rect.midY))
        path.addQuadCurve(to: d, control: CGPoint(x: rect.midX, y: rect.maxY + wiggle))
        path.addQuadCurve(to: a, control: CGPoint(x: rect.minX - wiggle, y: rect.midY))
        path.closeSubpath()
        return path
    }

    private func edge(_ connection: BoardLayout.Connection, context: GraphicsContext) {
        let points = connection.points
        let color: Color = sketch ? .primary : .secondary
        var line = Path()
        line.addLines(points)
        context.stroke(line, with: .color(color),
                       style: StrokeStyle(lineWidth: 1.8, lineJoin: .round, dash: connection.edge.dashed ? [6, 5] : []))
        if let point = points.last, let from = points.reversed().first(where: { $0 != point }) {
            arrow(at: point, from: from, color: color, context: context)
        }
        if connection.edge.both, let point = points.first, let from = points.first(where: { $0 != point }) {
            arrow(at: point, from: from, color: color, context: context)
        }
        if let label = connection.edge.label, let frame = connection.labelFrame {
            context.fill(Path(roundedRect: frame, cornerRadius: 2), with: .color(Color(uiColor: .systemBackground)))
            let text = Text(String(label.prefix(28))).font(labelFont(13)).foregroundStyle(Color.secondary)
            context.draw(text, at: CGPoint(x: frame.minX + 3, y: frame.midY), anchor: .leading)
        }
    }

    private func arrow(at tip: CGPoint, from: CGPoint, color: Color, context: GraphicsContext) {
        let angle = atan2(tip.y - from.y, tip.x - from.x)
        let length: CGFloat = 9
        var shape = Path()
        shape.move(to: tip)
        for side in [CGFloat(-0.48), 0.48] {
            shape.addLine(to: CGPoint(x: tip.x - length * cos(angle + side), y: tip.y - length * sin(angle + side)))
        }
        shape.closeSubpath()
        context.fill(shape, with: .color(color))
    }

    private func stroke(_ points: [CGPoint], context: GraphicsContext) {
        guard points.count > 1 else { return }
        var line = Path()
        line.addLines(points)
        context.stroke(line, with: .foreground, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
    }
}
