import Foundation

struct MermaidDocument: Equatable {
    let reference: ArtifactReference
    let source: String

    init?(_ artifact: CanvasArtifact) {
        guard artifact.reference.kind == "mermaid", let source = artifact.data["source"]?.string else { return nil }
        reference = artifact.reference
        self.source = source
    }
}

enum MermaidRenderState: Equatable {
    case drawing
    case ready(canConvert: Bool)
    case failed(detail: String, line: Int?, hasPreview: Bool)

    static let unavailable = Self.failed(detail: "The Mermaid renderer couldn’t open.", line: nil, hasPreview: false)

    init(_ reply: JSON) {
        if reply["ok"].bool == true {
            self = .ready(canConvert: reply["canConvert"].bool == true)
        } else if let detail = reply["detail"].string, !detail.isEmpty {
            let line = reply["line"].double.flatMap { Int(exactly: $0) }.flatMap { $0 > 0 ? $0 : nil }
            self = .failed(detail: detail, line: line, hasPreview: reply["hasPreview"].bool == true)
        } else {
            self = .unavailable
        }
    }
}

extension Yard {
    func convertMermaid(_ reference: ArtifactReference, graph: JSON) async -> Result<String, YardError> {
        let reply = await ask([
            "op": "mermaid.toBoard", "sessionId": .string(reference.sessionId),
            "id": .string(reference.id), "graph": graph,
        ], timeout: 15)
        if reply["op"].text == "mermaid.board", let id = reply["id"].string, !id.isEmpty { return .success(id) }
        return .failure(YardError(reply["message"].string ?? reply["error"].string ?? "The board could not be created."))
    }
}
