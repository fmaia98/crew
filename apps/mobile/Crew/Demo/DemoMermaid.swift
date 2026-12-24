import Foundation

struct DemoMermaid {
    private var diagrams: [JSON] = []
    private var boards: [String: JSON] = [:]
    static let sequence = """
    sequenceDiagram
      participant UI as iPhone app
      participant Y as yardd
      participant C as Codex CLI
      UI->>Y: Open session
      Y->>C: Start scripted turn
      C-->>Y: Stream events
      Note over Y: Append to event log
      Y-->>UI: WebSocket push
      UI->>Y: Reconnect and replay
      Y-->>UI: Restore the conversation
    """

    mutating func handle(_ message: JSON, reference: JSON, now: JSON) -> (reply: JSON, event: JSON?)? {
        let id = message["id"].text
        let op = message["op"].text
        guard message["sessionId"].text == "d-canvas" else { return nil }
        let ref = message["ref"]
        if let board = boards[id], op == "artifact.get" {
            return (["op": "artifact.data", "ref": ref, "artifact": board], nil)
        }
        guard id == "reconnect", ["artifact.get", "artifact.edit", "mermaid.toBoard"].contains(op),
              var initial = reference.object else { return nil }
        if diagrams.isEmpty {
            initial["data"] = ["source": .string(Self.sequence)]
            diagrams = [.object(initial)]
        }
        let latest = diagrams[diagrams.count - 1]
        let revision = message["revision"].double ?? latest["revision"].double
        let stale: JSON = ["op": "error", "ref": ref, "message": "The diagram changed. Reopen the latest revision and try again."]
        switch op {
        case "artifact.get":
            guard let diagram = diagrams.first(where: { $0["revision"].double == revision }) else { return (stale, nil) }
            return (["op": "artifact.data", "ref": ref, "artifact": diagram], nil)
        case "artifact.edit":
            guard revision == latest["revision"].double, let source = message["patch"]["data"]["source"].string,
                  var next = latest.object else { return (stale, nil) }
            if latest["data"]["source"].string == source { return (["op": "artifact.edited", "ref": ref], nil) }
            next["revision"] = .number(Double(diagrams.count + 1))
            next["data"] = ["source": .string(source)]
            next["updatedAt"] = now
            let diagram = JSON.object(next)
            diagrams.append(diagram)
            return (["op": "artifact.edited", "ref": ref], Self.event(diagram, edit: message["change"]))
        case "mermaid.toBoard":
            let id = "demo-mermaid-board-\(boards.count + 1)"
            let graph = message["graph"]
            let board: JSON = [
                "id": .string(id), "sessionId": "d-canvas", "kind": "board", "title": latest["title"],
                "updatedAt": now, "revision": 1, "turn": latest["turn"], "source": "Mermaid",
                "summary": .string("\(graph["nodes"].list.count) nodes"), "data": graph,
            ]
            boards[id] = board
            return (["op": "mermaid.board", "ref": ref, "id": .string(id)], Self.event(board))
        default:
            return nil
        }
    }

    private static func event(_ artifact: JSON, edit: JSON = .null) -> JSON {
        var reference = artifact.object ?? [:]
        reference.removeValue(forKey: "data")
        var event: [String: JSON] = ["type": "artifact", "artifact": .object(reference)]
        if !edit.isNull { event["userEdit"] = edit }
        return .object(event)
    }
}
