import Foundation

/// The native demo follows the same revision and patch contract as yardd.
struct DemoBoard {
    static let session = "d-canvas"
    static let id = "architecture"
    private var revisions: [JSON] = []

    mutating func seed(_ events: [JSON]) -> [JSON] {
        guard let url = Bundle.main.url(forResource: "crew-board", withExtension: "json"),
              let bytes = try? Data(contentsOf: url), let data = JSON.parse(bytes),
              let eventIndex = events.firstIndex(where: { $0["artifact"]["id"].text == Self.id }),
              var reference = events[eventIndex]["artifact"].object else { return events }

        let added = Set(["hub", "slack"])
        var first = data.object ?? [:]
        first["nodes"] = .array(data["nodes"].list.filter { !added.contains($0["id"].text) })
        first["edges"] = .array(data["edges"].list.filter { !added.contains($0["from"].text) && !added.contains($0["to"].text) })
        reference["summary"] = Self.summary(.object(first))
        let prior = Self.version(reference, data: .object(first))
        reference["revision"] = 2
        reference["turn"] = 2
        reference["summary"] = Self.summary(data)
        let latest = Self.version(reference, data: data)
        revisions = [prior, latest]
        var history = events
        history[eventIndex] = Self.event(prior)
        history.append(Self.event(latest))
        return history
    }

    mutating func handle(_ message: JSON, now: JSON) -> (reply: JSON, event: JSON?)? {
        let op = message["op"].text
        guard message["sessionId"].text == Self.session, message["id"].text == Self.id,
              op == "artifact.get" || op == "artifact.edit" else { return nil }
        let ref = message["ref"]
        let error: JSON = ["op": "error", "ref": ref, "message": "The board changed. Reopen the latest revision and try again."]
        guard let latest = revisions.last else { return (error, nil) }
        let revision = message["revision"].double ?? latest["revision"].double
        if op == "artifact.get" {
            guard let artifact = revisions.first(where: { $0["revision"].double == revision }) else { return (error, nil) }
            return (["op": "artifact.data", "ref": ref, "artifact": artifact], nil)
        }
        guard revision == latest["revision"].double, var reference = latest.object, var data = latest["data"].object,
              let patch = message["patch"]["data"].object else { return (error, nil) }
        data.merge(patch) { _, replacement in replacement }
        reference["revision"] = .number(Double(revisions.count + 1))
        reference["updatedAt"] = now
        reference["summary"] = Self.summary(.object(data))
        let updated = Self.version(reference, data: .object(data))
        revisions.append(updated)
        return (["op": "artifact.edited", "ref": ref], Self.event(updated, edit: message["change"]))
    }

    private static func summary(_ data: JSON) -> JSON {
        let count = data["nodes"].list.count
        return .string("\(count) \(count == 1 ? "node" : "nodes")")
    }

    private static func version(_ reference: [String: JSON], data: JSON) -> JSON {
        var artifact = reference
        artifact["data"] = data
        return .object(artifact)
    }

    private static func event(_ artifact: JSON, edit: JSON = .null) -> JSON {
        var reference = artifact.object ?? [:]
        reference.removeValue(forKey: "data")
        var event: [String: JSON] = ["type": "artifact", "artifact": .object(reference)]
        if !edit.isNull { event["userEdit"] = edit }
        return .object(event)
    }
}
