import Foundation

enum CanvasImage: Identifiable, Equatable {
    case file(path: String, name: String)
    case attachment(Attachment)

    var id: String {
        switch self {
        case .file(let path, _): "file:\(path)"
        case .attachment(let attachment): "attachment:\(attachment.id)"
        }
    }

    var name: String {
        switch self {
        case .file(_, let name): name
        case .attachment(let attachment): attachment.name
        }
    }

    private static let extensions: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "heif", "tif", "tiff", "bmp"]
    private static let scheme = #/^[a-zA-Z][a-zA-Z0-9+.-]*:(?![0-9])/#
    private static let position = #/#L[0-9].*$|(?::[0-9]+(?:-[0-9]+)?){1,2}$/#
    private static let links = #/\]\((<[^>]+>|[^)]+)\)|`([^`\n]+)`/#

    static func file(_ destination: String) -> CanvasImage? {
        var path = destination.trimmingCharacters(in: .whitespacesAndNewlines)
        if path.hasPrefix("<"), path.hasSuffix(">") {
            path = path.dropFirst().dropLast().trimmingCharacters(in: .whitespacesAndNewlines)
        }
        guard !path.isEmpty, path.utf8.count <= 4096,
              !path.hasPrefix("//"), !path.hasPrefix("#"), !path.hasPrefix("?"),
              !path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }

        let lower = path.lowercased()
        if path.firstMatch(of: scheme) != nil,
           !lower.hasPrefix("file:///"), !lower.hasPrefix("file://localhost/"), !lower.hasPrefix("sandbox:/") {
            return nil
        }
        if let match = path.firstMatch(of: position) { path.removeSubrange(match.range) }
        let name = ((path.removingPercentEncoding ?? path) as NSString).lastPathComponent
        guard extensions.contains((name as NSString).pathExtension.lowercased()) else { return nil }
        return .file(path: path, name: name)
    }

    static func gallery(artifact: CanvasArtifact, thread: [Item]) -> [CanvasImage] {
        var images = artifact.data["paths"]?.list.compactMap { $0.string.flatMap(file) } ?? []
        for item in thread {
            switch item {
            case .user(_, _, let attachments, _):
                images += attachments.filter { $0.isImage || extensions.contains(($0.name as NSString).pathExtension.lowercased()) }.map(Self.attachment)
            case .diff(_, let files):
                images += files.filter { $0.kind != "delete" }.compactMap { file($0.path) }
            case .tool(let tool) where tool.state == .ok && (tool.toolKind == "read" || tool.toolKind == "edit"):
                if let image = file(tool.detail) { images.append(image) }
            case .assistant(_, _, let text, false):
                images += text.matches(of: links).compactMap { match in
                    [match.1, match.2].compactMap { $0 }.first.flatMap { file(String($0)) }
                }
            default:
                break
            }
        }

        var seen: Set<String> = []
        return images.filter { seen.insert($0.id).inserted }
    }
}

extension Yard {
    func canvasImageData(_ image: CanvasImage, sessionId: String) async -> Result<Data, YardError> {
        switch image {
        case .attachment(let attachment):
            return await attachmentData(sessionId: sessionId, attachment: attachment)
        case .file(let path, _):
            let reply = await ask(["op": "file.get", "sessionId": .string(sessionId), "path": .string(path)], timeout: 120)
            if reply["op"].text == "file.data", let encoded = reply["data"].string,
               let data = Data(base64Encoded: encoded) { return .success(data) }
            return .failure(YardError(reply["message"].string ?? reply["error"].string ?? "The image could not be opened."))
        }
    }
}
