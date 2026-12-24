import Foundation

@MainActor
final class DemoWorkspace {
    private var terms: [String: [JSON]] = [:]
    private var line: [String: String] = [:]
    private var next = 1
    private var killed = Set<Int>()

    func handle(_ msg: JSON, reply: (Double, JSON) -> Void) -> Bool {
        let sid = msg["sessionId"].text
        switch msg["op"].text {
        case "changes.get":
            reply(0.2, ["op": "changes", "sessionId": .string(sid), "changes": changes(sid)])
        case "pr.get":
            reply(0.3, ["op": "pr", "sessionId": .string(sid), "pr": pr(sid)])
        case "session.procs":
            reply(0.1, ["op": "session.procs", "sessionId": .string(sid), "procs": .array(procs.filter { !killed.contains($0["pid"].int ?? 0) })])
        case "session.kill":
            let pid = msg["pid"].int ?? 0
            killed.insert(pid)
            reply(0.6, ["op": "session.killed", "ref": msg["ref"], "sessionId": .string(sid), "pid": .number(Double(pid)), "signal": msg["signal"],
                        "tree": msg["tree"], "result": "killed", "running": []])
        case "term.list":
            reply(0.1, list(sid))
        case "term.open", "term.new":
            let id = msg["op"].text == "term.open" && !(terms[sid] ?? []).isEmpty ? (terms[sid]?.first?["termId"].text ?? "") : start(sid, banner: false)
            reply(0.2, opened(sid, id))
            reply(0.25, ["op": "term.listChanged", "sessionId": .string(sid)])
        case "term.attach":
            let id = msg["termId"].text
            if let sid = owner(id) { reply(0.1, opened(sid, id)) }
        case "term.input":
            let id = msg["termId"].text
            for chunk in typed(id, msg["data"].text) { reply(0.02, chunk) }
        case "term.close":
            let id = msg["termId"].text
            if let sid = owner(id) {
                terms[sid]?.removeAll { $0["termId"].text == id }
                reply(0.05, ["op": "term.listChanged", "sessionId": .string(sid)])
            }
        case "term.resize":
            break
        default:
            return false
        }
        return true
    }

    private var scroll: [String: [UInt8]] = [:]

    private func list(_ sid: String) -> JSON {
        if sid == "d1", terms[sid] == nil { _ = start(sid, banner: true) }
        return ["op": "term.list", "sessionId": .string(sid), "terms": .array(terms[sid] ?? [])]
    }

    private func start(_ sid: String, banner: Bool) -> String {
        let id = "t\(next)"
        next += 1
        let title = String((terms[sid]?.count ?? 0) + 1)
        terms[sid, default: []].append(["termId": .string(id), "title": .string(title), "exited": false])
        scroll[id] = Array((banner ? Self.banner : "").utf8) + Array(Self.prompt.utf8)
        return id
    }

    private func title(_ sid: String, _ id: String) -> JSON {
        (terms[sid] ?? []).first(where: { $0["termId"].text == id })?["title"] ?? "1"
    }

    private func owner(_ termId: String) -> String? {
        terms.first { $0.value.contains { $0["termId"].text == termId } }?.key
    }

    private func opened(_ sid: String, _ id: String) -> JSON {
        let bytes = scroll[id] ?? []
        return ["op": "term.opened", "sessionId": .string(sid), "termId": .string(id), "title": title(sid, id),
                "exited": false, "offset": 0, "data": .string(Data(bytes).base64EncodedString())]
    }

    private func typed(_ id: String, _ data: String) -> [JSON] {
        var out = ""
        for ch in data {
            switch ch {
            case "\r", "\n":
                let cmd = line[id, default: ""].trimmingCharacters(in: .whitespaces)
                line[id] = ""
                out += "\r\n"
                if !cmd.isEmpty { out += "demo: nothing runs here. Connect your host for a real shell.\r\n" }
                out += Self.prompt
            case "\u{7f}":
                if !(line[id] ?? "").isEmpty {
                    line[id]?.removeLast()
                    out += "\u{8} \u{8}"
                }
            default:
                if ch.asciiValue.map({ $0 >= 32 }) ?? true {
                    line[id, default: ""].append(ch)
                    out.append(ch)
                }
            }
        }
        guard !out.isEmpty else { return [] }
        let bytes = Array(out.utf8)
        let offset = scroll[id]?.count ?? 0
        scroll[id, default: []] += bytes
        return [["op": "term.data", "termId": .string(id), "offset": .number(Double(offset)), "data": .string(Data(bytes).base64EncodedString())]]
    }

    private static let prompt = "\u{1b}[1;34m~/www/crew\u{1b}[0m \u{1b}[2m(yard/ios-native)\u{1b}[0m $ "
    private static let banner = [
        "\u{1b}[1;34m~/www/crew\u{1b}[0m \u{1b}[2m(yard/ios-native)\u{1b}[0m $ bun test",
        "bun test v1.3.4",
        "",
        "ui/src/protocol.test.ts:",
        "\u{1b}[32m✓\u{1b}[0m applyEvent folds deltas into one message \u{1b}[2m[0.42ms]\u{1b}[0m",
        "\u{1b}[32m✓\u{1b}[0m tool steps nest under their subagent \u{1b}[2m[0.18ms]\u{1b}[0m",
        "\u{1b}[32m✓\u{1b}[0m approvals resolve once \u{1b}[2m[0.09ms]\u{1b}[0m",
        "",
        "ui/src/procs.test.ts:",
        "\u{1b}[32m✓\u{1b}[0m procTree puts parents first \u{1b}[2m[0.11ms]\u{1b}[0m",
        "\u{1b}[32m✓\u{1b}[0m shortCommand cuts long paths \u{1b}[2m[0.05ms]\u{1b}[0m",
        "",
        " \u{1b}[32m412 pass\u{1b}[0m",
        " 0 fail",
        " 1298 expect() calls",
        "Ran 412 tests across 58 files. \u{1b}[2m[3.81s]\u{1b}[0m",
        "",
    ].joined(separator: "\r\n")

    private let data: JSON = {
        guard let url = Bundle.main.url(forResource: "demo-workspace", withExtension: "json"),
              let raw = try? Data(contentsOf: url) else { return .null }
        return JSON.parse(raw) ?? .null
    }()

    private func changes(_ sid: String) -> JSON {
        guard sid == "d1" || sid == "d5" else { return ["files": [], "diff": "", "truncated": false, "branch": "main"] }
        return data["changes"]
    }

    private func pr(_ sid: String) -> JSON {
        if !data["prs"][sid].isNull { return data["prs"][sid] }
        if ["d4", "d7", "d8"].contains(sid) { return ["repo": false] }
        return ["none": true, "branch": "main"]
    }

    private var procs: [JSON] { data["procs"].list }
}
