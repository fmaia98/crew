import Foundation

extension Yard {
    func openMarkdown(_ sessionId: String, path: String) async -> Result<Void, YardError> {
        let reply = await ask(["op": "markdown.open", "sessionId": .string(sessionId), "path": .string(path)])
        if reply["op"].text == "markdown.opened" { return .success(()) }
        return .failure(YardError(reply["message"].string ?? "The Markdown file could not be opened."))
    }

    func readMarkdown(_ sessionId: String, path: String) async -> Result<String, YardError> {
        let reply = await ask(["op": "markdown.get", "sessionId": .string(sessionId), "path": .string(path)])
        if reply["op"].text == "markdown.data", let text = reply["text"].string { return .success(text) }
        return .failure(YardError(reply["message"].string ?? "The Markdown file could not be opened."))
    }

    func saveMarkdown(_ sessionId: String, path: String, base: String, text: String) async -> Result<Void, YardError> {
        let reply = await ask([
            "op": "markdown.save", "sessionId": .string(sessionId), "path": .string(path),
            "base": .string(base), "text": .string(text),
        ])
        if reply["op"].text == "markdown.saved" { return .success(()) }
        return .failure(YardError(reply["message"].string ?? "The Markdown file could not be saved."))
    }
}

struct MarkdownChange: Equatable {
    let before: String
    let after: String

    // Like markdownChanges.ts, keep the separators in the blocks and anchor
    // unchanged paragraphs so an insertion doesn't mark the rest as rewritten.
    static func blocks(from before: String, to after: String) -> [Self] {
        let old = paragraphs(before)
        let new = paragraphs(after)
        guard old.count <= 256, new.count <= 256 else { return [Self(before: before, after: after)] }
        let difference = new.difference(from: old)
        let removals = Set(difference.removals.compactMap { change -> Int? in
            if case .remove(let offset, _, _) = change { return offset }
            return nil
        })
        let insertions = Set(difference.insertions.compactMap { change -> Int? in
            if case .insert(let offset, _, _) = change { return offset }
            return nil
        })
        let oldAnchors = old.indices.filter { !removals.contains($0) }
        let newAnchors = new.indices.filter { !insertions.contains($0) }
        var result: [Self] = []
        var from = 0
        var to = 0
        for (oldAnchor, newAnchor) in zip(oldAnchors + [old.count], newAnchors + [new.count]) {
            for index in 0..<max(oldAnchor - from, newAnchor - to) {
                result.append(Self(
                    before: from + index < oldAnchor ? old[from + index] : "",
                    after: to + index < newAnchor ? new[to + index] : ""
                ))
            }
            if oldAnchor < old.count {
                result.append(Self(before: old[oldAnchor], after: new[newAnchor]))
            }
            from = oldAnchor + 1
            to = newAnchor + 1
        }
        return result
    }

    private static func paragraphs(_ text: String) -> [String] {
        let source = text as NSString
        let pattern = #"\r?\n[ \t]*\r?\n"#
        guard let separator = try? NSRegularExpression(pattern: pattern) else { return [text] }
        var start = 0
        var result: [String] = []
        separator.enumerateMatches(in: text, range: NSRange(location: 0, length: source.length)) { match, _, stop in
            guard let match else { return }
            let end = NSMaxRange(match.range)
            result.append(source.substring(with: NSRange(location: start, length: end - start)))
            start = end
            if result.count > 256 { stop.pointee = true }
        }
        if result.count <= 256, start < source.length { result.append(source.substring(from: start)) }
        return result
    }
}

struct MarkdownRewrite: Identifiable {
    let marker = "[Rewrite \(UUID().uuidString)]"
    let range: NSRange
    let selection: String
    var id: String { marker }

    enum Reply: Equatable {
        case replacement(String)
        case missing
    }

    func prompt(path: String, instruction: String) -> String {
        [
            "\(marker) Rewrite only this Markdown selection from \(path).",
            instruction,
            "Return the replacement in a fenced crew-rewrite code block using a fence longer than any fence inside it. Leave the file on disk unchanged.",
            selection,
        ].joined(separator: "\n\n")
    }

    func reply(in items: [Item]) -> Reply? {
        guard let request = items.lastIndex(where: {
            if case .user(_, let text, _, _) = $0 { return text.hasPrefix(marker) }
            return false
        }) else { return nil }
        var replacement: String?
        var ended = false
        for item in items.dropFirst(request + 1) {
            if item.startsTurn { break }
            switch item {
            case .assistant(_, _, let text, false):
                replacement = Self.replacement(in: text) ?? replacement
            case .turn(_, _, .some, _):
                ended = true
            default: break
            }
        }
        return ended ? (replacement.map(Reply.replacement) ?? .missing) : nil
    }

    static func replacement(in text: String) -> String? {
        let pattern = #"(?:^|\n)[ \t]*(`{3,}|~{3,})crew-rewrite[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?[ \t]*\1[ \t]*(?:\r?\n|$)"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return Range(match.range(at: 2), in: text).map { String(text[$0]) } ?? ""
    }
}
