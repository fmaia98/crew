import Foundation
import CoreGraphics

struct BoardDocument {
    struct Node: Equatable, Identifiable {
        let id: String
        let label: String
        let kind: String
        let group: String?
        let note: String?

        init?(_ value: JSON) {
            guard let id = value["id"].string, let label = value["label"].string else { return nil }
            self.id = id
            self.label = label
            kind = value["kind"].string ?? "service"
            group = value["group"].string
            note = value["note"].string
        }
    }

    struct Edge {
        let from: String
        let to: String
        let label: String?
        let dashed: Bool
        let both: Bool
        let resource: Bool

        init(_ value: JSON) {
            from = value["from"].text
            to = value["to"].text
            label = value["label"].string
            dashed = value["style"].text == "dashed"
            both = value["direction"].text == "both"
            resource = value["relation"].text == "resource"
        }
    }

    let nodes: [Node]
    let edges: [Edge]
    let groups: [Node]
    let pins: [String: CGPoint]
    let strokes: [[CGPoint]]
    private let data: [String: JSON]

    init?(_ data: [String: JSON]) {
        guard let records = data["nodes"]?.array, let links = data["edges"]?.array else { return nil }
        self.data = data
        var seen: Set<String> = []
        nodes = records.compactMap(Node.init).filter { seen.insert($0.id).inserted }.sorted { $0.id < $1.id }
        let ids = seen
        edges = links.map(Edge.init).filter { ids.contains($0.from) && ids.contains($0.to) }
        groups = (data["groups"]?.list ?? []).compactMap(Node.init)
        pins = Dictionary((data["positions"]?.list ?? []).compactMap { value -> (String, CGPoint)? in
            guard let id = value["id"].string, let point = Self.point(value) else { return nil }
            return (id, point)
        }, uniquingKeysWith: { _, latest in latest })
        strokes = (data["strokes"]?.list ?? []).map { $0["points"].list.compactMap(Self.point) }
    }

    enum Change: Equatable { case added, changed }

    func changes(from before: BoardDocument?) -> [String: Change] {
        guard let before else { return [:] }
        let old = Dictionary(uniqueKeysWithValues: before.nodes.map { ($0.id, $0) })
        var changes: [String: Change] = [:]
        for node in nodes {
            if let prior = old[node.id] {
                if prior != node || before.pins[node.id] != pins[node.id] { changes[node.id] = .changed }
            } else {
                changes[node.id] = .added
            }
        }
        return changes
    }

    private static func point(_ value: JSON) -> CGPoint? {
        guard let x = value["x"].double, let y = value["y"].double,
              abs(x) <= 1_000_000, abs(y) <= 1_000_000 else { return nil }
        return CGPoint(x: x, y: y)
    }

    private static func pointJSON(_ point: CGPoint) -> [String: JSON] {
        ["x": .number(Double(min(1_000_000, max(-1_000_000, point.x.rounded())))),
         "y": .number(Double(min(1_000_000, max(-1_000_000, point.y.rounded()))))]
    }

    func move(_ id: String, to point: CGPoint) -> [String: JSON] {
        var pins = (data["positions"]?.list ?? []).filter { $0["id"].text != id }
        var pin = Self.pointJSON(point)
        pin["id"] = .string(id)
        pins.append(.object(pin))
        return ["data": ["positions": .array(pins)]]
    }

    func addNote(_ label: String, at point: CGPoint) -> [String: JSON] {
        let id = "note-\(UUID().uuidString.lowercased())"
        var patch = move(id, to: point)["data"]?.object ?? [:]
        let note: JSON = ["id": .string(id), "label": .string(label), "kind": "note"]
        patch["nodes"] = .array((data["nodes"]?.list ?? []) + [note])
        return ["data": .object(patch)]
    }

    func addStroke(_ points: [CGPoint]) -> [String: JSON] {
        let stroke: JSON = ["points": .array(points.map { .object(Self.pointJSON($0)) })]
        return ["data": ["strokes": .array((data["strokes"]?.list ?? []) + [stroke])]]
    }
}

/// One navigable reference per turn, including edits made on the latest turn.
struct BoardHistory: Equatable, Sendable {
    private var boards: [String: [ArtifactReference]] = [:]

    subscript(id: String) -> [ArtifactReference] { boards[id] ?? [] }

    mutating func record(_ event: JSON) {
        guard event["type"].text == "artifact",
              let ref = ArtifactReference(event["artifact"]), ref.kind == "board" else { return }
        var versions = self[ref.id]
        if let latest = versions.last {
            guard ref.revision > latest.revision else { return }
            if let turn = ref.turn, latest.turn == turn { versions.removeLast() }
        }
        versions.append(ref)
        boards[ref.id] = versions
    }
}
