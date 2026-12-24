import Foundation

struct SlackConversation: Identifiable, Equatable, Sendable {
    var team: String
    var channel: String
    var kind: String
    var peer: String
    var name: String
    var lastTs: String
    var lastRead: String
    var unread: Int
    var mentions: Int
    var preview: String
    var previewFrom: String
    var favorite: Bool
    var muted: Bool?
    var face: String

    var id: String { "\(team)/\(channel)" }
    var isDirect: Bool { kind == "im" || kind == "mpim" }
    var bareName: String { name.hasPrefix("#") ? String(name.dropFirst()) : name }
    var kindLabel: String {
        switch kind {
        case "im": "Direct message"
        case "mpim": "Group direct message"
        case "group": "Private channel"
        default: "Channel"
        }
    }

    init?(_ j: JSON) {
        guard let team = j["team"].string, let id = j["id"].string else { return nil }
        self.team = team
        channel = id
        kind = j["kind"].string ?? "im"
        peer = j["peer"].text
        name = j["name"].text
        lastTs = j["lastTs"].text
        lastRead = j["lastRead"].text
        unread = j["unread"].int ?? 0
        mentions = j["mentions"].int ?? 0
        preview = j["preview"].text
        previewFrom = j["previewFrom"].text
        favorite = j["favorite"].bool ?? false
        muted = j.object?["muted"].map { $0.bool ?? false }
        face = j["face"].text
    }
}

struct SlackSync: Equatable, Sendable {
    var running: Bool
    var first: Bool
    var done: Int
    var total: Int
    var error: String?
    init?(_ j: JSON) {
        guard j.object != nil else { return nil }
        running = j["running"].bool ?? false
        first = j["first"].bool ?? false
        done = j["done"].int ?? 0
        total = j["total"].int ?? 0
        error = j["error"].string
    }
}

struct SlackPerson: Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var face: String
    init?(_ j: JSON) {
        guard let id = j["id"].string else { return nil }
        self.id = id
        name = j["name"].text
        face = j["face"].text
    }
}

struct SlackAttachment: Equatable, Sendable {
    struct Field: Equatable, Sendable { var title: String; var value: String; var short: Bool }
    var color: String
    var pretext: String
    var author: String
    var title: String
    var titleLink: String
    var text: String
    var fields: [Field]
    var footer: String
    init(_ j: JSON) {
        color = j["color"].text
        pretext = j["pretext"].text
        author = j["author"].text
        title = j["title"].text
        titleLink = j["titleLink"].text
        text = j["text"].text
        fields = j["fields"].list.map { Field(title: $0["title"].text, value: $0["value"].text, short: $0["short"].bool ?? false) }
        footer = j["footer"].text
    }
}

struct SlackMessage: Identifiable, Equatable, Sendable {
    struct Reaction: Equatable, Sendable { var name: String; var users: [String] }
    struct File: Equatable, Sendable { var name: String; var url: String; var kind: String }
    var ts: String
    var threadTs: String?
    var user: String
    var username: String
    var text: String
    var edited: Bool
    var deleted: Bool
    var replyCount: Int
    var reactions: [Reaction]
    var files: [File]
    var subtype: String
    var icon: String
    var attachments: [SlackAttachment]

    var id: String { ts }
    var date: Date { Date(timeIntervalSince1970: Double(ts) ?? 0) }
    var topLevel: Bool { threadTs == nil || subtype == "thread_broadcast" }
    var isApp: Bool { !icon.isEmpty || subtype == "bot_message" }

    init?(_ j: JSON) {
        guard let ts = j["ts"].string else { return nil }
        self.ts = ts
        threadTs = j["threadTs"].string.flatMap { $0.isEmpty || $0 == ts ? nil : $0 }
        user = j["user"].text
        username = j["username"].text
        text = j["text"].text
        edited = j["edited"].bool ?? false
        deleted = j["deleted"].bool ?? false
        replyCount = j["replyCount"].int ?? 0
        reactions = j["reactions"].list.map { Reaction(name: $0["name"].text, users: $0["users"].list.compactMap(\.string)) }
        files = j["files"].list.map { File(name: $0["name"].text, url: $0["url"].text, kind: $0["kind"].text) }
        subtype = j["subtype"].text
        icon = j["icon"].text
        attachments = j["attachments"].list.map(SlackAttachment.init)
    }
}

struct SlackPage: Equatable, Sendable {
    var messages: [SlackMessage] = []
    var users: [String: String] = [:]
    var faces: [String: String] = [:]
    var more = false
    var loading = false

    func name(_ m: SlackMessage) -> String {
        if let n = users[m.user], !n.isEmpty { return n }
        if !m.username.isEmpty { return m.username }
        return m.user.isEmpty ? "Someone" : m.user
    }

    func face(_ m: SlackMessage) -> String { m.icon.isEmpty ? (faces[m.user] ?? "") : m.icon }
}

struct SlackMentionable: Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var handle: String
    var person: Bool
    var face: String
}

enum SlackListShow: String, CaseIterable, Identifiable {
    case all, unread, favorites
    var id: String { rawValue }
    var label: String {
        switch self {
        case .all: "All conversations"
        case .unread: "Unread only"
        case .favorites: "Favorites only"
        }
    }
}

enum SlackListSort: String, CaseIterable, Identifiable {
    case recent, name
    var id: String { rawValue }
    var label: String { self == .recent ? "Most recent" : "A to Z" }
}

struct SlackState: Equatable {
    struct Side: Equatable {
        var inbox: [SlackConversation] = []
        var sync: SlackSync?
    }

    var view: JSON = .null
    var sides: [String: Side] = [:]
    var pages: [String: SlackPage] = [:]
    var from: String?
    var people: [SlackPerson] = []
    var epoch = 0

    var inbox: [SlackConversation] { sides[from ?? "local"]?.inbox ?? [] }
    var sync: SlackSync? { sides[from ?? "local"]?.sync }
    var me: JSON { from.map { view["hosts"][$0]["me"] } ?? view["me"] }
    var connected: Bool { me["step"].string == "ready" }
    var meUser: String { me["userId"].text }
    var unread: Int { inbox.reduce(0) { $0 + $1.unread } }
    var shown: Bool { connected || !inbox.isEmpty || (sync?.running ?? false) }

    func conversation(_ team: String, _ channel: String) -> SlackConversation? {
        inbox.first { $0.team == team && $0.channel == channel }
    }

    static func pageKey(_ team: String, _ channel: String, thread: String? = nil) -> String {
        if let thread, !thread.isEmpty { return "\(team)/\(channel)/\(thread)" }
        return "\(team)/\(channel)"
    }

    mutating func snapshot(_ msg: JSON, hosts: [String]) {
        epoch &+= 1
        view = msg["slack"]
        pages = [:]
        people = []
        sides = sides.filter { hosts.contains($0.key) }
        sides["local"] = Side(inbox: msg["slackInbox"].list.compactMap(SlackConversation.init), sync: SlackSync(msg["slackSync"]))
        settle(hosts: hosts)
    }

    mutating func hostSnapshot(_ hostId: String, _ msg: JSON, hosts: [String]) {
        if from == hostId {
            epoch &+= 1
            pages = [:]
            people = []
        }
        sides[hostId] = Side(inbox: msg["slackInbox"].list.compactMap(SlackConversation.init), sync: SlackSync(msg["slackSync"]))
        settle(hosts: hosts)
    }

    mutating func receive(_ msg: JSON, hosts: [String]) {
        let side = msg["hostId"].string ?? "local"
        switch msg["op"].text {
        case "slack":
            if msg["hostId"].isNull { view = msg["slack"] }
        case "slack.inbox":
            sides[side, default: Side()].inbox = msg["conversations"].list.compactMap(SlackConversation.init)
        case "slack.inbox.sync":
            sides[side, default: Side()].sync = SlackSync(msg["sync"])
        case "slack.inbox.messages":
            guard msg["hostId"].string == from else { return }
            let key = Self.pageKey(msg["team"].text, msg["channel"].text, thread: msg["thread"].string)
            pages[key] = Self.merge(pages[key], msg["messages"].list.compactMap(SlackMessage.init), users: Self.strings(msg["users"]),
                                    faces: Self.strings(msg["faces"]), more: msg["more"].bool ?? false, older: !msg["before"].isNull)
        case "slack.inbox.message":
            guard msg["hostId"].string == from, let m = SlackMessage(msg["message"]) else { return }
            apply(msg["team"].text, msg["channel"].text, m, users: Self.strings(msg["users"]), faces: Self.strings(msg["faces"]))
        default:
            return
        }
        settle(hosts: hosts)
    }

    mutating func settle(hosts: [String]) {
        let next: String?
        if view["me"]["step"].string == "ready" {
            next = nil
        } else {
            let ready = (view["hosts"].object ?? [:]).filter { $0.value["me"]["step"].string == "ready" }.map(\.key)
            next = ready.sorted { (hosts.firstIndex(of: $0) ?? .max) < (hosts.firstIndex(of: $1) ?? .max) }.first
        }
        if next != from {
            from = next
            epoch &+= 1
            pages = [:]
            people = []
        } else if inbox.isEmpty {
            pages = [:]
        }
    }

    mutating func markLoading(_ key: String) {
        pages[key, default: SlackPage()].loading = true
    }

    private static func strings(_ j: JSON) -> [String: String] {
        (j.object ?? [:]).compactMapValues(\.string)
    }

    private static func upsert(_ list: [SlackMessage], _ m: SlackMessage) -> [SlackMessage] {
        var list = list
        if let i = list.firstIndex(where: { $0.ts == m.ts }) {
            list[i] = m
            return list
        }
        list.append(m)
        return list.sorted { $0.ts < $1.ts }
    }

    static func merge(_ old: SlackPage?, _ messages: [SlackMessage], users: [String: String], faces: [String: String], more: Bool, older: Bool) -> SlackPage {
        var list = old?.messages ?? []
        for m in messages { list = upsert(list, m) }
        let known = !(old?.messages.isEmpty ?? true)
        return SlackPage(
            messages: list, users: (old?.users ?? [:]).merging(users) { $1 }, faces: (old?.faces ?? [:]).merging(faces) { $1 },
            more: older || !known ? more : old?.more ?? false, loading: false
        )
    }

    mutating func apply(_ team: String, _ channel: String, _ m: SlackMessage, users: [String: String], faces: [String: String]) {
        var keys = [Self.pageKey(team, channel, thread: m.ts)]
        if m.topLevel { keys.append(Self.pageKey(team, channel)) }
        if let t = m.threadTs { keys.append(Self.pageKey(team, channel, thread: t)) }
        for key in keys {
            guard var page = pages[key] else { continue }
            page.messages = Self.upsert(page.messages, m)
            page.users.merge(users) { $1 }
            page.faces.merge(faces) { $1 }
            pages[key] = page
        }
    }

    static func listed(_ list: [SlackConversation], show: SlackListShow, sort: SlackListSort, query: String = "") -> [SlackConversation] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let ordered = sort == .name ? list.sorted { $0.bareName.localizedCaseInsensitiveCompare($1.bareName) == .orderedAscending } : list
        let kept = ordered.filter { c in
            (q.isEmpty || c.name.lowercased().contains(q))
                && (show == .unread ? c.unread > 0 : show == .favorites ? c.favorite : true)
        }
        return kept.filter(\.favorite) + kept.filter { !$0.favorite }
    }

    func callableAgents(_ agents: [AgentInfo], team: String) -> [SlackMentionable] {
        let apps = view["agentApps"]
        return agents.compactMap { a in
            if let from, !a.id.hasPrefix("\(from)~") { return nil }
            let app = apps[a.id]
            guard app["step"].string == "ready", app["teamId"].string == team,
                  let handle = app["handle"].string, !handle.isEmpty, !app["botUser"].text.isEmpty else { return nil }
            return SlackMentionable(id: a.id, name: a.name, handle: handle, person: false, face: "")
        }
    }

    var mentionablePeople: [SlackMentionable] {
        people.map { SlackMentionable(id: $0.id, name: $0.name, handle: $0.name, person: true, face: $0.face) }
    }
}

enum SlackCompose {
    static let peopleOffered = 8

    static func mentionQuery(_ text: String, caret: Int) -> String? {
        let before = Array(text.prefix(caret))
        guard let at = before.lastIndex(of: "@") else { return nil }
        if at > 0, !before[at - 1].isWhitespace { return nil }
        let typed = before[(at + 1)...]
        guard typed.allSatisfy(isHandleChar) else { return nil }
        return String(typed).lowercased()
    }

    private static func isHandleChar(_ c: Character) -> Bool {
        c.isASCII && (c.isLetter || c.isNumber || c == "." || c == "_" || c == "-")
    }

    static func suggest(_ list: [SlackMentionable], _ query: String) -> [SlackMentionable] {
        let fields = { (a: SlackMentionable) in [a.handle.lowercased(), a.name.lowercased()] }
        let rank = { (a: SlackMentionable) in a.handle == query ? 0 : fields(a).contains { $0.hasPrefix(query) } ? 1 : 2 }
        return list.enumerated().filter { fields($0.element).contains { query.isEmpty || $0.contains(query) } }
            .sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    }

    static func suggestions(agents: [SlackMentionable], people: [SlackMentionable], query: String) -> [SlackMentionable] {
        suggest(agents, query) + suggest(people, query).prefix(peopleOffered)
    }

    static func calledAgents(_ text: String, _ agents: [SlackMentionable]) -> [String] {
        let lower = Array(text.lowercased())
        let word: (Character) -> Bool = { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }
        return agents.filter { a in
            guard !a.person else { return false }
            let at = Array("@" + a.handle.lowercased())
            guard lower.count >= at.count else { return false }
            for i in 0...(lower.count - at.count) where Array(lower[i..<(i + at.count)]) == at {
                if i > 0, word(lower[i - 1]) || lower[i - 1] == "." { continue }
                let end = i + at.count
                if end < lower.count, word(lower[end]) { continue }
                if end + 1 < lower.count, lower[end] == ".", word(lower[end + 1]) { continue }
                return true
            }
            return false
        }.map(\.id)
    }

    static func mentionedPeople(_ text: String, _ people: [SlackMentionable], picked: [String] = []) -> [SlackMentionable] {
        var byName: [String: SlackMentionable] = [:]
        var order: [String] = []
        for p in people {
            if let had = byName[p.name] {
                if picked.contains(p.id), !picked.contains(had.id) { byName[p.name] = p }
            } else {
                byName[p.name] = p
                order.append(p.name)
            }
        }
        var rest = Array(text)
        var out: [SlackMentionable] = []
        let alnum: (Character) -> Bool = { $0.isLetter || $0.isNumber }
        for name in order.sorted(by: { $0.count > $1.count }) {
            let at = Array("@" + name)
            var found = false
            var i = 0
            while i + at.count <= rest.count {
                if Array(rest[i..<(i + at.count)]) == at {
                    let end = i + at.count
                    let alone = (i == 0 || !alnum(rest[i - 1])) && (end >= rest.count || !alnum(rest[end]))
                    if alone {
                        found = true
                        for k in i..<end { rest[k] = " " }
                    }
                    i = end
                } else {
                    i += 1
                }
            }
            if found, let p = byName[name] { out.append(p) }
        }
        return out
    }

    static func pick(_ a: SlackMentionable, in text: String, caret: Int) -> (text: String, caret: Int) {
        let chars = Array(text)
        let start = chars[..<min(caret, chars.count)].lastIndex(of: "@") ?? caret
        let inserted = Array("@\(a.handle) ")
        let next = Array(chars[..<start]) + inserted + Array(chars[min(caret, chars.count)...])
        return (String(next), start + inserted.count)
    }

    enum Format: String, CaseIterable, Identifiable {
        case bold, italic, strike, code, block, quote, bullets, numbers
        var id: String { rawValue }
        var label: String {
            switch self {
            case .bold: "Bold"
            case .italic: "Italic"
            case .strike: "Strikethrough"
            case .code: "Code"
            case .block: "Code block"
            case .quote: "Quote"
            case .bullets: "Bulleted list"
            case .numbers: "Numbered list"
            }
        }
        var symbol: String {
            switch self {
            case .bold: "bold"
            case .italic: "italic"
            case .strike: "strikethrough"
            case .code: "chevron.left.forwardslash.chevron.right"
            case .block: "curlybraces"
            case .quote: "text.quote"
            case .bullets: "list.bullet"
            case .numbers: "list.number"
            }
        }
    }

    static func apply(_ format: Format, to text: String, start: Int, end: Int) -> (text: String, start: Int, end: Int) {
        let chars = Array(text)
        let start = max(0, min(start, chars.count))
        let end = max(start, min(end, chars.count))
        let wrap: (String, String, String)? = switch format {
        case .bold: ("*", "*", "bold")
        case .italic: ("_", "_", "italic")
        case .strike: ("~", "~", "strikethrough")
        case .code: ("`", "`", "code")
        case .block: ("```\n", "\n```", "code")
        default: nil
        }
        if let wrap {
            let (open, close, placeholder) = wrap
            let selected = String(chars[start..<end])
            let inner = selected.isEmpty ? placeholder : selected
            let out = String(chars[..<start]) + open + inner + close + String(chars[end...])
            return (out, start + open.count, start + open.count + inner.count)
        }
        let from = chars[..<start].lastIndex(of: "\n").map { $0 + 1 } ?? 0
        let to = chars[end...].firstIndex(of: "\n") ?? chars.count
        let lines = String(chars[from..<to]).components(separatedBy: "\n")
        let out = lines.enumerated().map { i, line in
            format == .quote ? "> \(line)" : format == .bullets ? "• \(line)" : "\(i + 1). \(line)"
        }.joined(separator: "\n")
        let caret = from + out.count
        return (String(chars[..<from]) + out + String(chars[to...]), caret, caret)
    }

    static func link(_ url: String, label: String, in text: String, start: Int, end: Int) -> (text: String, caret: Int) {
        let chars = Array(text)
        let start = max(0, min(start, chars.count))
        let end = max(start, min(end, chars.count))
        let clean = label.map { "[]|\n".contains($0) ? " " : $0 }.reduce(into: "") { $0.append($1) }.trimmingCharacters(in: .whitespaces)
        let link = !clean.isEmpty && clean != url ? "[\(clean)](\(url))" : url
        return (String(chars[..<start]) + link + String(chars[end...]), start + link.count)
    }

    static func linkURL(_ typed: String) -> String? {
        let t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        let url: String
        if t.lowercased().hasPrefix("http://") || t.lowercased().hasPrefix("https://") {
            url = t
        } else {
            let chars = Array(t)
            let host = chars.prefix { $0 != "/" }
            guard !chars.contains(where: \.isWhitespace), let dot = host.firstIndex(of: "."), dot > 0, dot + 1 < chars.count else { return nil }
            url = "https://\(t)"
        }
        return url.contains(where: { $0.isWhitespace || "|<>".contains($0) }) ? nil : url
    }
}

enum SlackLayout {
    static func startsGroup(_ prev: SlackMessage?, _ m: SlackMessage) -> Bool {
        guard let prev else { return true }
        let author = { (x: SlackMessage) in x.user.isEmpty ? x.username : x.user }
        if author(prev) != author(m) { return true }
        return m.date.timeIntervalSince(prev.date) > 5 * 60 || !Calendar.current.isDate(prev.date, inSameDayAs: m.date)
    }

    static func newDay(_ prev: SlackMessage?, _ m: SlackMessage) -> Bool {
        guard let prev else { return true }
        return !Calendar.current.isDate(prev.date, inSameDayAs: m.date)
    }

    static func dayLabel(_ date: Date, now: Date = .now) -> String {
        let cal = Calendar.current
        if cal.isDate(date, inSameDayAs: now) { return "Today" }
        if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(date, inSameDayAs: y) { return "Yesterday" }
        if cal.component(.year, from: date) == cal.component(.year, from: now) {
            return date.formatted(.dateTime.weekday(.wide).month(.wide).day())
        }
        return date.formatted(.dateTime.weekday(.wide).month(.wide).day().year())
    }

    static func initials(_ name: String) -> String {
        var n = Substring(name)
        if n.first == "@" || n.first == "#" { n = n.dropFirst() }
        let words = n.split(whereSeparator: { $0.isWhitespace || $0 == "." || $0 == "_" || $0 == "-" })
        let letters = words.count > 1 ? String(words[0].prefix(1) + words[1].prefix(1)) : String((words.first ?? "?").prefix(2))
        return letters.uppercased()
    }

    static func pictureURL(_ src: String) -> URL? {
        guard src.lowercased().hasPrefix("https://") else { return nil }
        return URL(string: src)
    }
}
