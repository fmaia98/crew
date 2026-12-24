import Foundation

indirect enum SlackNode: Equatable, Sendable {
    case text(String)
    case bold([SlackNode])
    case italic([SlackNode])
    case strike([SlackNode])
    case code(String)
    case pre(String)
    case quote([SlackNode])
    case link(href: String, [SlackNode])
    case mention(kind: String, id: String, label: String)
    case emoji(name: String, char: String?)
}

enum SlackText {
    static let emoji: [String: String] = [
        "+1": "👍", "thumbsup": "👍", "-1": "👎", "thumbsdown": "👎", "tada": "🎉", "heart": "❤️", "smile": "😄", "smiley": "😃", "grinning": "😀",
        "joy": "😂", "laughing": "😆", "wink": "😉", "blush": "😊", "slightly_smiling_face": "🙂", "upside_down_face": "🙃", "thinking_face": "🤔",
        "eyes": "👀", "white_check_mark": "✅", "heavy_check_mark": "✔️", "x": "❌", "warning": "⚠️", "pray": "🙏", "fire": "🔥", "rocket": "🚀",
        "raised_hands": "🙌", "clap": "👏", "ok_hand": "👌", "wave": "👋", "100": "💯", "sob": "😭", "cry": "😢", "sweat_smile": "😅",
        "muscle": "💪", "star": "⭐", "sparkles": "✨", "bulb": "💡", "memo": "📝", "point_up": "☝️", "point_right": "👉", "sunglasses": "😎",
        "partying_face": "🥳", "heart_eyes": "😍", "see_no_evil": "🙈", "facepalm": "🤦", "shrug": "🤷", "coffee": "☕", "bug": "🐛", "zap": "⚡",
    ]

    static let quickReactions = ["thumbsup", "white_check_mark", "eyes"]
    static let moreReactions = ["joy", "pray", "tada", "heart", "fire", "raised_hands"]

    static func emojiChar(_ name: String) -> String? {
        var base = name
        if let r = base.range(of: "::skin-tone-") { base = String(base[..<r.lowerBound]) }
        return emoji[base]
    }

    static func decode(_ s: String) -> String {
        s.replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&amp;", with: "&")
    }

    static func parse(_ text: String) -> [SlackNode] {
        var out: [SlackNode] = []
        let parts = text.components(separatedBy: "```")
        for (i, part) in parts.enumerated() {
            if i % 2 == 1 && i < parts.count - 1 {
                out.append(.pre(decode(part.hasPrefix("\n") ? String(part.dropFirst()) : part)))
            } else {
                out += blocks(i % 2 == 1 ? "```" + part : part)
            }
        }
        return merge(out)
    }

    private static func blocks(_ text: String) -> [SlackNode] {
        var out: [SlackNode] = []
        var quote: [String] = []
        var plain: [String] = []
        func flushPlain() {
            if !plain.isEmpty { out += inline(plain.joined(separator: "\n")) }
            plain = []
        }
        func flushQuote() {
            if !quote.isEmpty { out.append(.quote(inline(quote.joined(separator: "\n")))) }
            quote = []
        }
        for line in text.components(separatedBy: "\n") {
            var rest: Substring?
            if line.hasPrefix("&gt;") { rest = line.dropFirst(4) } else if line.hasPrefix(">") { rest = line.dropFirst() }
            if var rest {
                if rest.first == " " { rest = rest.dropFirst() }
                flushPlain()
                quote.append(String(rest))
            } else {
                flushQuote()
                plain.append(line)
            }
        }
        flushPlain()
        flushQuote()
        return out
    }

    private static func isBoundary(_ c: Character) -> Bool { c.isWhitespace || ".,;:!?()[]{}'\"/-".contains(c) }

    private static func isShortcodeChar(_ c: Character) -> Bool {
        c.isASCII && ((c.isLetter && c.isLowercase) || c.isNumber || "_+'-".contains(c))
    }

    private static func inline(_ string: String) -> [SlackNode] {
        let s = Array(string)
        var out: [SlackNode] = []
        var text = ""
        func flush() {
            if !text.isEmpty { out.append(.text(decode(text))) }
            text = ""
        }
        func find(_ c: Character, from: Int) -> Int? {
            guard from < s.count else { return nil }
            return s[from...].firstIndex(of: c)
        }
        func oneLine(_ a: Int, _ b: Int) -> Bool { !s[a..<b].contains("\n") }
        var i = 0
        while i < s.count {
            let c = s[i]
            if c == "<", let end = find(">", from: i + 1), end > i + 1, oneLine(i + 1, end) {
                flush()
                out.append(angle(String(s[(i + 1)..<end])))
                i = end + 1
                continue
            }
            if c == "`", let end = find("`", from: i + 1), end > i + 1, oneLine(i + 1, end) {
                flush()
                out.append(.code(decode(String(s[(i + 1)..<end]))))
                i = end + 1
                continue
            }
            if "*_~".contains(c), i == 0 || isBoundary(s[i - 1]), i + 1 < s.count, !s[i + 1].isWhitespace {
                var end = find(c, from: i + 1)
                while let e = end, s[e - 1].isWhitespace || (e + 1 < s.count && !isBoundary(s[e + 1])) { end = find(c, from: e + 1) }
                if let e = end, e > i + 1, oneLine(i + 1, e) {
                    flush()
                    let children = inline(String(s[(i + 1)..<e]))
                    out.append(c == "*" ? .bold(children) : c == "_" ? .italic(children) : .strike(children))
                    i = e + 1
                    continue
                }
            }
            if c == ":" {
                var j = i + 1
                while j < s.count, isShortcodeChar(s[j]) { j += 1 }
                if j > i + 1 {
                    var name = String(s[(i + 1)..<j])
                    let skin = Array("::skin-tone-")
                    if j + skin.count + 1 < s.count, Array(s[j..<(j + skin.count)]) == skin, s[j + skin.count].isNumber, s[j + skin.count + 1] == ":" {
                        name += String(s[j..<(j + skin.count + 1)])
                        j += skin.count + 1
                    }
                    if j < s.count, s[j] == ":" {
                        flush()
                        out.append(.emoji(name: name, char: emojiChar(name)))
                        i = j + 1
                        continue
                    }
                }
            }
            text.append(c)
            i += 1
        }
        flush()
        return out
    }

    private static func angle(_ inner: String) -> SlackNode {
        let bar = inner.firstIndex(of: "|")
        let target = bar.map { String(inner[..<$0]) } ?? inner
        let label = bar.map { decode(String(inner[inner.index(after: $0)...])) } ?? ""
        if target.hasPrefix("@") { return .mention(kind: "user", id: String(target.dropFirst()), label: label) }
        if target.hasPrefix("#") { return .mention(kind: "channel", id: String(target.dropFirst()), label: "#" + (label.isEmpty ? String(target.dropFirst()) : label)) }
        if target.hasPrefix("!subteam^") { return .mention(kind: "group", id: String(target.dropFirst(9)), label: label.isEmpty ? "@group" : label) }
        if target.hasPrefix("!date^") { return .text(label.isEmpty ? "a date" : label) }
        if target.hasPrefix("!") { return .mention(kind: "special", id: String(target.dropFirst()), label: "@" + target.dropFirst()) }
        let href = decode(target)
        let lower = href.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") || lower.hasPrefix("mailto:") {
            let shown = label.isEmpty ? (lower.hasPrefix("mailto:") ? String(href.dropFirst(7)) : href) : label
            return .link(href: href, [.text(shown)])
        }
        return .text(label.isEmpty ? href : label)
    }

    private static func merge(_ nodes: [SlackNode]) -> [SlackNode] {
        var out: [SlackNode] = []
        for n in nodes {
            if case .text(let b) = n, case .text(let a)? = out.last {
                out[out.count - 1] = .text(a + b)
            } else {
                out.append(n)
            }
        }
        return out
    }

    static func plain(_ text: String, names: [String: String] = [:]) -> String {
        func walk(_ nodes: [SlackNode]) -> String {
            nodes.map { n -> String in
                switch n {
                case .text(let t), .code(let t), .pre(let t): t
                case .emoji(let name, let char): char ?? ":\(name):"
                case .mention(let kind, let id, let label): kind == "user" ? "@" + (names[id] ?? (label.isEmpty ? id : label)) : label
                case .bold(let c), .italic(let c), .strike(let c), .quote(let c), .link(_, let c): walk(c)
                }
            }.joined()
        }
        return walk(parse(text)).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}
