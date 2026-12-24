import Foundation
import Observation

struct WorkFile: Identifiable, Equatable, Sendable {
    var path: String
    var from: String?
    var added: Int?
    var removed: Int?
    var untracked: Bool
    var id: String { path }

    init?(_ j: JSON) {
        guard let path = j["path"].string else { return nil }
        self.path = path
        from = j["from"].string
        added = j["added"].int
        removed = j["removed"].int
        untracked = j["untracked"].bool ?? false
    }

    var name: String { (path as NSString).lastPathComponent }
    var folder: String {
        let dir = (path as NSString).deletingLastPathComponent
        return dir.isEmpty ? "" : dir + "/"
    }
}

struct Changes: Equatable, Sendable {
    var files: [WorkFile]
    var diff: String
    var truncated: Bool
    var branch: String
    var error: String?
    var sections: [String: String]

    init(_ j: JSON) {
        files = j["files"].list.compactMap(WorkFile.init)
        diff = j["diff"].text
        truncated = j["truncated"].bool ?? false
        branch = j["branch"].text
        error = j["error"].string
        sections = DiffParser.sections(diff)
    }

    var added: Int { files.reduce(0) { $0 + ($1.added ?? 0) } }
    var removed: Int { files.reduce(0) { $0 + ($1.removed ?? 0) } }

    func diff(for file: WorkFile) -> String? {
        sections[file.path] ?? file.from.flatMap { sections[$0] }
    }
}

struct DiffLine: Identifiable, Equatable, Sendable {
    enum Kind: Sendable { case hunk, add, del, context, note }
    var id: Int
    var kind: Kind
    var text: String
}

enum DiffParser {
    static func sections(_ diff: String) -> [String: String] {
        var out: [String: String] = [:]
        var current: [Substring] = []
        func flush() {
            guard !current.isEmpty, let path = path(of: current) else { current = []; return }
            out[path] = current.joined(separator: "\n")
            current = []
        }
        for line in diff.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("diff --git ") { flush() }
            current.append(line)
        }
        flush()
        return out
    }

    static func path(of section: [Substring]) -> String? {
        var minus: String?
        for line in section.prefix(12) {
            if line.hasPrefix("@@") { break }
            if line.hasPrefix("+++ ") {
                let p = String(line.dropFirst(4))
                if p != "/dev/null" { return strip(p, "b/") }
            } else if line.hasPrefix("--- ") {
                let p = String(line.dropFirst(4))
                if p != "/dev/null" { minus = strip(p, "a/") }
            } else if line.hasPrefix("rename to ") {
                return String(line.dropFirst(10))
            }
        }
        if let minus { return minus }
        guard let head = section.first, head.hasPrefix("diff --git a/") else { return nil }
        let rest = head.dropFirst("diff --git a/".count)
        guard let cut = rest.range(of: " b/", options: .backwards) else { return nil }
        return String(rest[cut.upperBound...])
    }

    private static func strip(_ p: String, _ prefix: String) -> String {
        var p = p
        if p.hasPrefix("\""), p.hasSuffix("\""), p.count >= 2 { p = String(p.dropFirst().dropLast()) }
        return p.hasPrefix(prefix) ? String(p.dropFirst(prefix.count)) : p
    }

    static func lines(_ section: String) -> [DiffLine] {
        var out: [DiffLine] = []
        var inHunks = false
        for raw in section.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = String(raw)
            if line.hasPrefix("diff --git ") { inHunks = false; continue }
            if line.hasPrefix("@@") {
                inHunks = true
                out.append(DiffLine(id: out.count, kind: .hunk, text: line))
                continue
            }
            if !inHunks {
                if line.hasPrefix("Binary files") { out.append(DiffLine(id: out.count, kind: .note, text: "Binary file, no text diff.")) }
                else if line.hasPrefix("new file") { out.append(DiffLine(id: out.count, kind: .note, text: "New file")) }
                else if line.hasPrefix("deleted file") { out.append(DiffLine(id: out.count, kind: .note, text: "Deleted file")) }
                else if line.hasPrefix("rename from ") { out.append(DiffLine(id: out.count, kind: .note, text: "Renamed from \(line.dropFirst(12))")) }
                continue
            }
            if line.hasPrefix("\\") { out.append(DiffLine(id: out.count, kind: .note, text: line)); continue }
            let kind: DiffLine.Kind = line.hasPrefix("+") ? .add : line.hasPrefix("-") ? .del : .context
            out.append(DiffLine(id: out.count, kind: kind, text: line))
        }
        if let last = out.last, last.kind == .context, last.text.isEmpty { out.removeLast() }
        return out
    }
}

struct PrCheck: Identifiable, Equatable, Sendable {
    enum Result: String, Sendable { case passed, failed, running, skipped, neutral }
    var id: Int
    var name: String
    var workflow: String?
    var result: Result
    var url: URL?
}

struct PrComment: Equatable, Sendable {
    var author: String
    var body: String
    var url: URL?
}

struct PrThread: Identifiable, Equatable, Sendable {
    var id: Int
    var path: String
    var line: Int?
    var resolved: Bool
    var outdated: Bool
    var comments: [PrComment]
}

struct PullRequest: Equatable, Sendable {
    enum State: String, Sendable { case open = "OPEN", closed = "CLOSED", merged = "MERGED" }
    var number: Int
    var title: String
    var url: URL?
    var state: State
    var isDraft: Bool
    var base: String
    var head: String
    var reviewDecision: String?
    var mergeable: String?
    var mergeState: String?
    var checks: [PrCheck]
    var checksTruncated: Bool
    var threads: [PrThread]
    var threadsError: String?

    var review: String? {
        switch reviewDecision {
        case "APPROVED": "Approved"
        case "CHANGES_REQUESTED": "Changes requested"
        case "REVIEW_REQUIRED": "Review required"
        default: nil
        }
    }

    var stateLabel: String {
        switch state {
        case .open: isDraft ? "Draft" : "Open"
        case .merged: "Merged"
        case .closed: "Closed"
        }
    }

    var checksSummary: String {
        let counts: [(PrCheck.Result, String)] = [(.passed, "passed"), (.failed, "failed"), (.running, "running"), (.skipped, "skipped")]
        let parts = counts.compactMap { result, word -> String? in
            let n = checks.filter { $0.result == result }.count
            return n > 0 ? "\(n) \(word)" : nil
        }
        return parts.isEmpty ? "No checks" : parts.joined(separator: " · ")
    }

    var openThreads: [PrThread] { threads.filter { !$0.resolved } }
}

enum PrResult: Equatable, Sendable {
    case pr(PullRequest)
    case noPr(branch: String)
    case notRepo
    case failed(String)

    init(_ j: JSON) {
        if j["repo"].bool == false { self = .notRepo; return }
        if j["none"].bool == true { self = .noPr(branch: j["branch"].text); return }
        if let error = j["error"].string { self = .failed(error); return }
        guard let number = j["number"].int else { self = .failed("The host sent no pull request."); return }
        let checks = j["checks"].list.enumerated().map { i, c in
            PrCheck(id: i, name: c["name"].string ?? "check", workflow: c["workflow"].string,
                    result: PrCheck.Result(rawValue: c["result"].text) ?? .neutral, url: c["url"].string.flatMap(webURL))
        }
        let threads = j["threads"].list.enumerated().map { i, t in
            PrThread(id: i, path: t["path"].text, line: t["line"].int, resolved: t["resolved"].bool ?? false, outdated: t["outdated"].bool ?? false,
                     comments: t["comments"].list.map { PrComment(author: $0["author"].string ?? "ghost", body: $0["body"].text, url: $0["url"].string.flatMap(webURL)) })
        }
        self = .pr(PullRequest(
            number: number, title: j["title"].text, url: j["url"].string.flatMap(webURL),
            state: PullRequest.State(rawValue: j["state"].text) ?? .open, isDraft: j["isDraft"].bool ?? false,
            base: j["base"].text, head: j["head"].text, reviewDecision: j["reviewDecision"].string,
            mergeable: j["mergeable"].string, mergeState: j["mergeState"].string,
            checks: checks, checksTruncated: j["checksTruncated"].bool ?? false,
            threads: threads, threadsError: j["threadsError"].string))
    }
}

func webURL(_ s: String) -> URL? {
    guard let url = URL(string: s), url.scheme?.lowercased() == "https", url.host != nil else { return nil }
    return url
}

struct ProcRow: Identifiable, Equatable, Sendable {
    var pid: Int
    var ppid: Int
    var name: String
    var cmd: String
    var cpu: Double
    var memBytes: Double
    var ageSecs: Double
    var origin: String
    var start: Int?
    var engine: Bool
    var id: Int { pid }

    init?(_ j: JSON) {
        guard let pid = j["pid"].int else { return nil }
        self.pid = pid
        ppid = j["ppid"].int ?? 0
        name = j["name"].text
        cmd = j["cmd"].string ?? j["name"].text
        cpu = j["cpu"].double ?? 0
        memBytes = j["memBytes"].double ?? 0
        ageSecs = j["ageSecs"].double ?? 0
        origin = j["origin"].text
        start = j["start"].int
        engine = j["engine"].bool ?? false
    }
}

struct ProcNode: Identifiable, Equatable {
    var row: ProcRow
    var depth: Int
    var id: Int { row.pid }
}

enum Procs {
    static func tree(_ rows: [ProcRow]) -> [ProcNode] {
        let byPid = Dictionary(rows.map { ($0.pid, $0) }, uniquingKeysWith: { a, _ in a })
        var kids: [Int: [ProcRow]] = [:]
        var roots: [ProcRow] = []
        for r in rows {
            if r.ppid != r.pid, byPid[r.ppid] != nil { kids[r.ppid, default: []].append(r) } else { roots.append(r) }
        }
        var out: [ProcNode] = []
        var seen = Set<Int>()
        func walk(_ r: ProcRow, _ depth: Int) {
            guard seen.insert(r.pid).inserted else { return }
            out.append(ProcNode(row: r, depth: depth))
            for k in (kids[r.pid] ?? []).sorted(by: { $0.pid < $1.pid }) { walk(k, depth + 1) }
        }
        for r in roots.sorted(by: { $0.pid < $1.pid }) { walk(r, 0) }
        for r in rows { walk(r, 0) }
        return out
    }

    static func shortCommand(_ cmd: String, max: Int = 80) -> String {
        let text = cmd.split(whereSeparator: \.isWhitespace).map { word -> String in
            let w = String(word)
            let segments = w.split(separator: "/", omittingEmptySubsequences: false)
            return w.hasPrefix("/") && segments.count > 3 && w.count > 24 ? (segments.last.map(String.init).flatMap { $0.isEmpty ? nil : $0 } ?? w) : w
        }.joined(separator: " ")
        return text.count > max ? String(text.prefix(max - 1)) + "…" : text
    }

    static func mem(_ bytes: Double) -> String {
        let mb = 1024.0 * 1024
        if bytes >= 1024 * mb { return String(format: "%.1f GB", bytes / (1024 * mb)) }
        return "\(Int((bytes / mb).rounded())) MB"
    }

    static func summary(_ rows: [ProcRow]) -> String {
        if rows.isEmpty { return "No processes" }
        let cpu = rows.reduce(0) { $0 + $1.cpu }
        let mem = rows.reduce(0) { $0 + $1.memBytes }
        return "\(rows.count) \(rows.count == 1 ? "process" : "processes") · \(Int(cpu.rounded()))% CPU · \(Self.mem(mem))"
    }
}

struct TermInfo: Identifiable, Equatable, Sendable {
    var termId: String
    var title: String
    var exited: Bool
    var id: String { termId }

    init?(_ j: JSON) {
        guard let id = j["termId"].string else { return nil }
        termId = id
        title = j["title"].text
        exited = j["exited"].bool ?? false
    }
}

struct TermStream {
    private(set) var written: Int = -1
    private var early: [(offset: Int, bytes: [UInt8])] = []

    mutating func opened(offset: Int, bytes: [UInt8]) -> [UInt8] {
        if written < 0 { written = offset }
        var out = take(offset, bytes)
        for chunk in early { out += take(chunk.offset, chunk.bytes) }
        early = []
        return out
    }

    mutating func data(offset: Int, bytes: [UInt8]) -> [UInt8] {
        if written < 0 {
            early.append((offset, bytes))
            return []
        }
        return take(offset, bytes)
    }

    private mutating func take(_ offset: Int, _ bytes: [UInt8]) -> [UInt8] {
        let end = offset + bytes.count
        if end <= written { return [] }
        let unread = offset < written ? Array(bytes[(written - offset)...]) : bytes
        written = end
        return unread
    }
}

@MainActor
@Observable
final class WorkspaceStore {
    private(set) var changes: [String: Changes] = [:]
    private(set) var pr: [String: PrResult] = [:]
    private(set) var procs: [String: [ProcRow]] = [:]
    @ObservationIgnored private var termListeners: [UUID: (JSON) -> Void] = [:]

    func take(_ msg: JSON) -> Bool {
        let op = msg["op"].text
        switch op {
        case "changes":
            guard let id = msg["sessionId"].string else { return true }
            changes[id] = Changes(msg["changes"])
            return true
        case "pr":
            guard let id = msg["sessionId"].string else { return true }
            pr[id] = PrResult(msg["pr"])
            return true
        case "session.procs":
            guard let id = msg["sessionId"].string else { return true }
            procs[id] = msg["procs"].list.compactMap(ProcRow.init)
            return true
        case "error":
            let what = msg["for"].text
            if msg["sessionId"].string != nil, what == "term.open" || what == "term.new" {
                var e = msg.object ?? [:]
                e["op"] = "term.error"
                for listener in termListeners.values { listener(.object(e)) }
                return true
            }
            if what == "changes.get", let id = msg["sessionId"].string ?? lastAsked["changes"] {
                changes[id] = Changes(["error": .string(msg["message"].string ?? "The host could not read the changes.")])
                return true
            }
            if what == "pr.get", let id = msg["sessionId"].string ?? lastAsked["pr"] {
                pr[id] = .failed(msg["message"].string ?? "The host could not read the pull request.")
                return true
            }
            return false
        default:
            guard op.hasPrefix("term.") else { return false }
            for listener in termListeners.values { listener(msg) }
            return true
        }
    }

    @ObservationIgnored var lastAsked: [String: String] = [:]

    func onTerm(_ listener: @escaping (JSON) -> Void) -> UUID {
        let key = UUID()
        termListeners[key] = listener
        return key
    }

    func offTerm(_ key: UUID) { termListeners.removeValue(forKey: key) }

    func forget(_ id: String) {
        changes.removeValue(forKey: id)
        pr.removeValue(forKey: id)
        procs.removeValue(forKey: id)
    }
}

enum KillResult: Equatable, Sendable {
    case killed, running, refused(String), failed(String)
}

extension Yard {
    func loadChanges(_ id: String) {
        work.lastAsked["changes"] = id
        send(["op": "changes.get", "sessionId": .string(id)])
    }

    func loadPr(_ id: String) {
        work.lastAsked["pr"] = id
        send(["op": "pr.get", "sessionId": .string(id)])
    }

    func loadProcs(_ id: String) { send(["op": "session.procs", "sessionId": .string(id)]) }

    func kill(_ id: String, row: ProcRow, signal: String, tree: Bool) async -> KillResult {
        var msg: [String: JSON] = ["op": "session.kill", "sessionId": .string(id), "pid": .number(Double(row.pid)), "signal": .string(signal), "tree": .bool(tree)]
        if let start = row.start { msg["start"] = .number(Double(start)) }
        let reply = await ask(.object(msg))
        switch reply["result"].string {
        case "killed": return .killed
        case "running": return .running
        case "refused": return .refused(reply["reason"].string ?? "refused")
        default: return .failed(reply["message"].string ?? "Not stopped.")
        }
    }

}
