import Foundation

/// The event announces a revision. Its payload is read separately with artifact.get.
struct ArtifactReference: Identifiable, Equatable, Sendable {
    let id: String
    let sessionId: String
    let kind: String
    let title: String
    let updatedAt: Double
    let revision: Int
    let turn: Int?
    let source: String?
    let summary: String?

    init?(_ json: JSON) {
        guard let id = json["id"].string, !id.isEmpty,
              let sessionId = json["sessionId"].string, !sessionId.isEmpty,
              let kind = json["kind"].string, !kind.isEmpty,
              let title = json["title"].string,
              let updatedAt = json["updatedAt"].double,
              let number = json["revision"].double, let revision = Int(exactly: number), revision > 0 else { return nil }
        self.id = id
        self.sessionId = sessionId
        self.kind = kind
        self.title = title
        self.updatedAt = updatedAt
        self.revision = revision
        turn = json["turn"].double.flatMap { Int(exactly: $0) }
        source = json["source"].string
        summary = json["summary"].string
    }

    var preview: String? {
        [summary, source].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
    }
}

struct CanvasArtifact: Equatable, Sendable {
    let reference: ArtifactReference
    let data: [String: JSON]

    init?(_ json: JSON) {
        guard let reference = ArtifactReference(json), let data = json["data"].object else { return nil }
        self.reference = reference
        self.data = data
    }
}

extension Yard {
    func loadArtifact(_ reference: ArtifactReference) async -> Result<CanvasArtifact, YardError> {
        let reply = await ask([
            "op": "artifact.get", "sessionId": .string(reference.sessionId),
            "id": .string(reference.id), "revision": .number(Double(reference.revision)),
        ])
        if reply["op"].text == "artifact.data", let artifact = CanvasArtifact(reply["artifact"]),
           artifact.reference.id == reference.id, artifact.reference.sessionId == reference.sessionId,
           artifact.reference.revision == reference.revision { return .success(artifact) }
        return .failure(YardError(reply["message"].string ?? reply["error"].string ?? "The artifact could not be opened."))
    }

    func editArtifact(_ reference: ArtifactReference, patch: [String: JSON], change: String? = nil, sendNow: Bool = false) async -> Result<Void, YardError> {
        var message: [String: JSON] = [
            "op": "artifact.edit", "sessionId": .string(reference.sessionId),
            "id": .string(reference.id), "revision": .number(Double(reference.revision)),
            "patch": .object(patch), "sendNow": .bool(sendNow),
        ]
        if let change { message["change"] = .string(change) }
        let reply = await ask(.object(message))
        if reply["op"].text == "artifact.edited" { return .success(()) }
        return .failure(YardError(reply["message"].string ?? reply["error"].string ?? "The artifact could not be edited."))
    }
}
