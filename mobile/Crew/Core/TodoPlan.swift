import Foundation

extension Array where Element == Item {
    var latestTodo: ArtifactReference? {
        compactMap { item -> ArtifactReference? in
            guard case .artifact(_, let reference, _) = item, reference.kind == "todo" else { return nil }
            return reference
        }.max { $0.updatedAt < $1.updatedAt }
    }
}

enum TodoStatus: String, CaseIterable {
    case pending, inProgress = "in_progress", done, blocked

    var label: String {
        switch self {
        case .pending: "Pending"
        case .inProgress: "In progress"
        case .done: "Done"
        case .blocked: "Blocked"
        }
    }
}

struct TodoStep: Identifiable {
    let id: String
    let text: String
    let detail: String?
    let status: TodoStatus

    init?(_ json: JSON) {
        guard let id = json["id"].string, !id.isEmpty,
              let text = json["text"].string,
              let status = TodoStatus(rawValue: json["status"].text) else { return nil }
        self.id = id
        self.text = text
        self.status = status
        detail = json["detail"].string
    }
}

struct TodoPlan {
    let steps: [TodoStep]
    private let items: [JSON]

    init?(_ artifact: CanvasArtifact) {
        guard artifact.reference.kind == "todo", let items = artifact.data["items"]?.array else { return nil }
        let steps = items.compactMap(TodoStep.init)
        guard steps.count == items.count, Set(steps.map(\.id)).count == steps.count else { return nil }
        self.steps = steps
        self.items = items
    }

    var completed: Int { steps.count(where: { $0.status == .done }) }
    var unchangedPatch: [String: JSON] { ["data": ["items": .array(items)]] }

    func statusPatch(for id: String, status: TodoStatus) -> [String: JSON]? {
        guard let index = steps.firstIndex(where: { $0.id == id }), steps[index].status != status,
              var item = items[index].object else { return nil }
        item["status"] = .string(status.rawValue)
        item["user"] = true
        var next = items
        next[index] = .object(item)
        return patch(next)
    }

    func addPatch(_ text: String) -> [String: JSON] {
        patch(items + [["id": .string("user-\(UUID().uuidString)"), "text": .string(text), "status": "pending", "user": true]])
    }

    // A merge patch replaces the items array. Preserve every field of each existing item.
    private func patch(_ items: [JSON]) -> [String: JSON] {
        let done = items.count(where: { $0["status"].text == TodoStatus.done.rawValue })
        return ["data": ["items": .array(items)], "summary": .string("\(done) of \(items.count)")]
    }
}
