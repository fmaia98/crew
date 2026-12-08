import CoreGraphics

/// Stable layered placement of the semantic graph. Explicit pins are reserved
/// first, and automatic boxes from the previous live revision keep their room.
struct BoardLayout {
    struct Box: Identifiable {
        let node: BoardDocument.Node
        let frame: CGRect
        let prominent: Bool
        let isolated: Bool
        var id: String { node.id }
    }
    struct Group: Identifiable {
        let id: String
        let title: String
        let frame: CGRect
    }
    struct Connection {
        let edge: BoardDocument.Edge
        let points: [CGPoint]
        let labelFrame: CGRect?
    }

    let boxes: [Box]
    let groups: [Group]
    let connections: [Connection]
    let bounds: CGRect

    static func make(_ board: BoardDocument, previous: BoardLayout? = nil) -> BoardLayout {
        Builder(board: board, previous: previous).build()
    }

    private final class Builder {
        let board: BoardDocument
        let incident: [String: [BoardDocument.Edge]]
        let previous: [String: Box]
        var frames: [String: CGRect] = [:]
        let gap: CGFloat = 24
        let side: CGFloat = 76

        init(board: BoardDocument, previous: BoardLayout?) {
            self.board = board
            var incident: [String: [BoardDocument.Edge]] = [:]
            for edge in board.edges {
                incident[edge.from, default: []].append(edge)
                if edge.from != edge.to { incident[edge.to, default: []].append(edge) }
            }
            self.incident = incident
            self.previous = Dictionary(uniqueKeysWithValues: (previous?.boxes ?? []).map { ($0.id, $0) })
        }

        func prominent(_ node: BoardDocument.Node) -> Bool {
            node.kind == "service" && (incident[node.id]?.count ?? 0) >= 5
        }

        func size(_ node: BoardDocument.Node) -> CGSize {
            if node.kind == "note" { return CGSize(width: 156, height: 104) }
            if prominent(node) { return CGSize(width: 174, height: 126) }
            let long = node.label.count > 20
            return CGSize(width: long ? 156 : 128, height: node.note != nil ? 92 : long ? 70 : 52)
        }

        func place(_ node: BoardDocument.Node, at point: CGPoint, vertical: Bool = false, direction: CGFloat = 1) {
            guard frames[node.id] == nil else { return }
            var box = CGRect(origin: point, size: size(node))
            func axis(_ rect: CGRect) -> CGFloat { vertical ? rect.minY : rect.minX }
            for other in frames.values.sorted(by: { direction * axis($0) < direction * axis($1) }) {
                guard box.insetBy(dx: -gap, dy: -gap).intersects(other) else { continue }
                if vertical {
                    box.origin.y = direction > 0 ? other.maxY + gap : other.minY - box.height - gap
                } else {
                    box.origin.x = direction > 0 ? other.maxX + gap : other.minX - box.width - gap
                }
            }
            frames[node.id] = box
        }

        struct Satellite {
            let node: BoardDocument.Node
            let parent: String?
            let left: Bool
        }

        func satellites() -> [Satellite] {
            let anchors = Set(board.nodes.filter { $0.kind != "external" && $0.kind != "note" }.map(\.id))
            let candidates: [Satellite] = board.nodes.compactMap { node in
                let edges = incident[node.id] ?? []
                let neighbors = Set(edges.map { $0.from == node.id ? $0.to : $0.from })
                let parent = neighbors.first
                guard !anchors.isEmpty, node.group == nil, neighbors.count <= 1,
                      parent.map(anchors.contains) ?? true else { return nil }
                if node.kind == "external" { return Satellite(node: node, parent: parent, left: true) }
                if (node.kind == "note" && parent == nil) || (!edges.isEmpty && edges.allSatisfy({ $0.to == node.id && $0.resource })) {
                    return Satellite(node: node, parent: parent, left: false)
                }
                return nil
            }
            let detached = Set(candidates.map { $0.node.id })
            return candidates.filter { !($0.parent.map(detached.contains) ?? false) }
        }

        func placeLayers(_ core: [BoardDocument.Node]) {
            let ids = Set(core.map(\.id))
            var parents: [String: Set<String>] = [:]
            var children: [String: Set<String>] = [:]
            for edge in board.edges where edge.from != edge.to && ids.contains(edge.from) && ids.contains(edge.to) {
                parents[edge.to, default: []].insert(edge.from)
                children[edge.from, default: []].insert(edge.to)
            }
            var remaining = Dictionary(uniqueKeysWithValues: core.map { ($0.id, parents[$0.id]?.count ?? 0) })
            var rank: [String: Int] = [:]
            while let id = remaining.keys.min(by: { a, b in
                if remaining[a] != remaining[b] { return remaining[a, default: 0] < remaining[b, default: 0] }
                if (children[a]?.count ?? 0) != (children[b]?.count ?? 0) {
                    return (children[a]?.count ?? 0) > (children[b]?.count ?? 0)
                }
                return a < b
            }) {
                let level = rank[id, default: 0]
                rank[id] = level
                remaining.removeValue(forKey: id)
                for child in (children[id] ?? []) where remaining[child] != nil {
                    remaining[child, default: 0] -= 1
                    rank[child] = max(rank[child, default: 0], level + 1)
                }
            }

            func center(_ values: [CGFloat]) -> CGFloat {
                values.isEmpty ? 0 : values.reduce(0, +) / CGFloat(values.count)
            }
            func anchor(_ node: BoardDocument.Node) -> CGFloat? {
                let parentFrames = (parents[node.id] ?? []).sorted().compactMap { frames[$0]?.midX }
                return parentFrames.isEmpty ? nil : center(parentFrames)
            }

            let layers = Dictionary(grouping: core, by: { rank[$0.id, default: 0] })
            var y: CGFloat = 0
            for level in layers.keys.sorted() {
                let row = (layers[level] ?? []).sorted { a, b in
                    if a.group != b.group { return (a.group ?? "") < (b.group ?? "") }
                    if (anchor(a) ?? 0) != (anchor(b) ?? 0) { return (anchor(a) ?? 0) < (anchor(b) ?? 0) }
                    return a.id < b.id
                }
                let spacing = row.count <= 3 && row.allSatisfy { $0.kind == "client" } ? side * 2 : gap
                let rowWidth = row.map { size($0).width }.reduce(0, +) + CGFloat(max(0, row.count - 1)) * spacing
                let height = row.map { size($0).height }.max() ?? 0
                var x = center(row.compactMap(anchor)) - rowWidth / 2
                for node in row {
                    place(node, at: CGPoint(x: x, y: y + (height - size(node).height) / 2))
                    x += size(node).width + spacing
                }
                y += height + 60
            }
        }

        func placeSatellites(_ satellites: [Satellite]) {
            var lanes: [String: CGFloat] = [:]
            let core = frames.values.reduce(CGRect.null) { $0.union($1) }
            for entry in satellites where entry.parent != nil {
                guard let parent = entry.parent, let anchor = frames[parent] else { continue }
                let key = "\(parent):\(entry.left)"
                let nodeSize = size(entry.node)
                let y = lanes[key] ?? anchor.minY + max(0, (anchor.height - 2 * nodeSize.height - gap) / 2)
                let x = entry.left ? anchor.minX - side - nodeSize.width : anchor.maxX + side
                place(entry.node, at: CGPoint(x: x, y: y), vertical: true)
                if let box = frames[entry.node.id] { lanes[key] = box.maxY + gap }
            }
            for entry in satellites where entry.parent == nil {
                let companion = satellites.first { $0.left == entry.left && $0.parent != nil }
                let anchor = companion.flatMap { frames[$0.node.id] }
                let nodeSize = size(entry.node)
                let x = entry.left
                    ? (anchor?.maxX ?? (core.minX - side)) - nodeSize.width
                    : (anchor?.minX ?? (core.maxX + side))
                let y = (anchor?.minY ?? (core.minY + 60)) - gap - nodeSize.height
                place(entry.node, at: CGPoint(x: x, y: y), vertical: true, direction: -1)
            }
        }

        func build() -> BoardLayout {
            for node in board.nodes {
                if let pin = board.pins[node.id] { frames[node.id] = CGRect(origin: pin, size: size(node)) }
            }
            for node in board.nodes where frames[node.id] == nil {
                guard let box = previous[node.id], box.node.group == node.group, box.frame.size == size(node),
                      !frames.values.contains(where: { $0.intersects(box.frame.insetBy(dx: -gap + 0.01, dy: -gap + 0.01)) })
                else { continue }
                frames[node.id] = box.frame
            }
            let satellites = satellites()
            let peripheral = Set(satellites.map { $0.node.id })
            placeLayers(board.nodes.filter { !peripheral.contains($0.id) })
            placeSatellites(satellites)
            let boxes = board.nodes.compactMap { node in
                frames[node.id].map { Box(node: node, frame: $0, prominent: prominent(node), isolated: incident[node.id] == nil) }
            }
            let groups = board.groups.compactMap { group -> Group? in
                let frame = boxes.filter { $0.node.group == group.id }.reduce(CGRect.null) { $0.union($1.frame) }
                guard !frame.isNull else { return nil }
                var border = frame.insetBy(dx: -16, dy: -16)
                border.size.height += 20
                return Group(id: group.id, title: group.label, frame: border)
            }
            let connections = board.edges.compactMap(connection)
            let extent = boxes.map(\.frame) + groups.map(\.frame) + connections.compactMap(\.labelFrame)
            let points = connections.flatMap(\.points) + board.strokes.flatMap { $0 }
            let bounds = (extent + points.map { CGRect(origin: $0, size: .zero) }).reduce(CGRect.null) { $0.union($1) }
            return BoardLayout(boxes: boxes, groups: groups, connections: connections,
                               bounds: bounds.isNull ? CGRect(x: 0, y: 0, width: 1, height: 1) : bounds.insetBy(dx: -24, dy: -24))
        }

        func connection(_ edge: BoardDocument.Edge) -> Connection? {
            guard let from = frames[edge.from], let to = frames[edge.to] else { return nil }
            let points: [CGPoint]
            if edge.from == edge.to {
                points = [CGPoint(x: from.maxX, y: from.midY), CGPoint(x: from.maxX + gap, y: from.midY),
                          CGPoint(x: from.maxX + gap, y: from.minY - gap), CGPoint(x: from.midX, y: from.minY - gap),
                          CGPoint(x: from.midX, y: from.minY)]
            } else if to.minY >= from.maxY + gap || from.minY >= to.maxY + gap {
                let down = to.midY > from.midY
                let a = CGPoint(x: from.midX, y: down ? from.maxY : from.minY)
                let b = CGPoint(x: to.midX, y: down ? to.minY : to.maxY)
                let middle = (a.y + b.y) / 2
                points = [a, CGPoint(x: a.x, y: middle), CGPoint(x: b.x, y: middle), b]
            } else {
                let right = to.midX >= from.midX
                let a = CGPoint(x: right ? from.maxX : from.minX, y: from.minY + from.height / 2)
                let b = CGPoint(x: right ? to.minX : to.maxX, y: to.midY)
                let middle = (a.x + b.x) / 2
                points = [a, CGPoint(x: middle, y: a.y), CGPoint(x: middle, y: b.y), b]
            }
            let labelFrame = edge.label.map { label in
                let a = points[points.count / 2 - 1], b = points[points.count / 2]
                return CGRect(x: (a.x + b.x) / 2 + 5, y: (a.y + b.y) / 2 - 11,
                              width: min(150, CGFloat(label.count) * 8 + 8), height: 22)
            }
            return Connection(edge: edge, points: points, labelFrame: labelFrame)
        }
    }
}
