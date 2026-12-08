import Foundation

/// A pretend yardd for the demo and screenshots: the bundled snapshot and
/// histories, and a scripted echo for anything sent. Times are moved so the
/// sessions look recent.
@MainActor
final class DemoTransport: YardTransport {
    var onMessage: ((JSON) -> Void)?
    var onClosed: ((String?) -> Void)?
    var onOpen: (() -> Void)?

    private var data: JSON = .null
    private var sessions: [String: JSON] = [:]
    private var histories: [String: [JSON]] = [:]
    private var artifactData: [String: [String: JSON]] = [:]
    private var automations: [JSON] = []
    private var agents: [JSON] = []
    private var shift: Double = 0
    private var next = 0
    private var canvasMarkdown = """
    # How a session runs

    yardd is the only process that talks to the harness CLIs. Every app connects to it over one WebSocket.

    ## Reconnecting

    Every event is saved before it reaches a client. A client that reconnects can replay from its last seen event.

    ## Claude sessions

    `yard-claude` is a Bun sidecar around the Claude Agent SDK.
    """
    private let workspace = DemoWorkspace()
    private var board = DemoBoard()
    private var mermaid = DemoMermaid()

    init() {
        if let url = Bundle.main.url(forResource: "demo", withExtension: "json"),
           let raw = try? Data(contentsOf: url), let json = JSON.parse(raw) {
            data = json
        }
        shift = Date().timeIntervalSince1970 * 1000 - (data["now"].double ?? 0)
        for s in data["snapshot"]["sessions"].list {
            if let id = s["id"].string { sessions[id] = rebase(s, keys: ["createdAt", "updatedAt", "turnEndedAt", "finishedAt"]) }
        }
        automations = data["snapshot"]["automations"].list.map { a in
            var o = rebase(a, keys: ["nextRun", "createdAt"]).object ?? [:]
            if a["lastRun"].object != nil { o["lastRun"] = rebase(a["lastRun"], keys: ["at"]) }
            // A clock schedule's next run is at its time, whenever the demo opens.
            let s = Schedule(a["schedule"])
            var match: DateComponents?
            switch s {
            case .daily(let t): match = Self.clock(t)
            case .weekly(let day, let t): match = Self.clock(t); match?.weekday = day + 1
            default: break
            }
            if let match, !(o["nextRun"]?.isNull ?? true),
               let next = Calendar.current.nextDate(after: .now, matching: match, matchingPolicy: .nextTime) {
                o["nextRun"] = .number(next.timeIntervalSince1970 * 1000)
            }
            return .object(o)
        }
        agents = data["snapshot"]["agents"].list
        for (id, events) in data["histories"].object ?? [:] {
            histories[id] = events.list.map { rebase($0, keys: ["at"]) }
        }
        artifactData = (data["artifacts"].object ?? [:]).mapValues { $0.object ?? [:] }
        if let history = histories[DemoBoard.session] {
            histories[DemoBoard.session] = board.seed(history)
        }
        slack = DemoSlack(shiftMs: shift)
        slack.deliver = { [weak self] after, make in self?.deliver(after: after, make) }
    }

    /// His Slack, in slack-demo.json.
    private(set) var slack: DemoSlack!
    private static func clock(_ t: String) -> DateComponents {
        let p = t.split(separator: ":").compactMap { Int($0) }
        return DateComponents(hour: p.first ?? 9, minute: p.count > 1 ? p[1] : 0)
    }

    private func rebase(_ j: JSON, keys: [String]) -> JSON {
        guard var o = j.object else { return j }
        for k in keys { if let v = o[k]?.double { o[k] = .number(v + shift) } }
        return .object(o)
    }

    private var now: JSON { .number(Date().timeIntervalSince1970 * 1000) }

    func start() {
        onOpen?()
        deliver(after: 0.15) { [self] in
            var snap = data["snapshot"].object ?? [:]
            snap["sessions"] = .array(Array(sessions.values))
            snap.merge(slack.snapshot) { $1 }
            snap["automations"] = .array(automations)
            snap["agents"] = .array(agents)
            return .object(snap)
        }
    }

    func stop() {}

    func send(_ msg: JSON) {
        let op = msg["op"].text
        let ref = msg["ref"]
        let sid = msg["sessionId"].text
        let timestamp = now
        if let result = board.handle(msg, now: timestamp) {
            if let event = result.event { emit(sid, event) }
            deliver(after: 0.1) { result.reply }
            return
        }
        if ["artifact.get", "artifact.edit", "mermaid.toBoard"].contains(op) {
            let reference = histories[sid]?.first(where: { $0["artifact"]["id"].text == "reconnect" })?["artifact"] ?? .null
            let timestamp = now
            if let result = mermaid.handle(msg, reference: reference, now: timestamp) {
                if let event = result.event { emit(sid, event) }
                deliver(after: 0.1) { result.reply }
                return
            }
        }
        switch op {
        case "artifact.get" where sid == "d-canvas" && msg["id"].text == "notes":
            guard var artifact = histories[sid]?.first(where: { $0["artifact"]["id"].text == "notes" })?["artifact"].object else { return }
            artifact["data"] = ["path": "docs/ARCHITECTURE.md", "preview": .string(canvasMarkdown)]
            deliver(after: 0.1) { ["op": "artifact.data", "ref": ref, "artifact": .object(artifact)] }
        case "artifact.get" where sid == "d-canvas" && msg["id"].text == "screens":
            if var artifact = histories[sid]?.first(where: { $0["artifact"]["id"].text == "screens" })?["artifact"].object {
                artifact["data"] = ["paths": .array(DemoCanvasImages.files.map { .string("demo/\($0)") })]
                deliver(after: 0.1) { ["op": "artifact.data", "ref": ref, "artifact": .object(artifact)] }
            }
        case "skills.list":
            deliver(after: 0.1) { [
                "op": "skills.list", "ref": ref,
                "skills": [["name": "review", "description": "Review the proposed changes."]],
            ] }
        case "session.open":
            deliver(after: 0.1) { [self] in ["op": "history", "sessionId": .string(sid), "events": .array(histories[sid] ?? [])] }
        case "artifact.get", "artifact.edit":
            handleArtifact(msg)
        case "session.send":
            let text = msg["text"].text
            emit(sid, ["type": "user_message", "text": .string(text)])
            setStatus(sid, "running")
            emit(sid, ["type": "turn_started", "at": now], after: 0.3)
            let answer = "Got it: \(text)\n\nThis is the demo, so nothing ran. Connect your host to talk to real agents."
            emit(sid, ["type": "assistant_delta", "itemId": .string("demo-\(next)"), "text": .string(String(answer.prefix(24)))], after: 1.0)
            emit(sid, ["type": "assistant_message", "itemId": .string("demo-\(next)"), "text": .string(answer)], after: 1.8)
            emit(sid, ["type": "turn_completed", "status": "completed", "at": now], after: 1.9)
            setStatus(sid, "idle", after: 1.9)
            next += 1
        case "session.approve":
            let decision = msg["decision"].text
            emit(sid, ["type": "approval_resolved", "requestId": msg["requestId"], "decision": .string(decision), "at": now], after: 0.3)
            let ok = decision != "deny"
            emit(sid, ["type": "tool_completed", "itemId": "c2", "ok": .bool(ok), "output": ok ? .string("Applied 2 migrations") : .null], after: 0.8)
            emit(sid, ["type": "assistant_message", "itemId": "m9", "text": .string(ok ? "Both migrations ran. Row counts match: **18,204** invoices before and after." : "Okay, I didn't run it.")], after: 1.6)
            emit(sid, ["type": "turn_completed", "status": "completed", "at": now], after: 1.7)
            setStatus(sid, "idle", after: 1.7)
        case "session.interrupt":
            emit(sid, ["type": "turn_completed", "status": "interrupted", "at": now], after: 0.2)
            setStatus(sid, "idle", after: 0.2)
        case "session.create":
            next += 1
            let id = "demo-new-\(next)"
            let text = msg["text"].text
            sessions[id] = [
                "id": .string(id), "title": .string(String(text.prefix(60))), "engine": msg["engine"], "model": msg["model"],
                "effort": msg["effort"], "status": "running", "cwd": msg["cwd"], "host": "local", "permission": msg["permission"],
                "pending": [], "createdAt": now, "updatedAt": now,
            ]
            histories[id] = []
            deliver(after: 0.4) { [self] in ["op": "session", "session": sessions[id] ?? .null] }
            deliver(after: 0.5) { ["op": "created", "sessionId": .string(id), "ref": ref] }
            send(["op": "session.send", "sessionId": .string(id), "text": .string(text)])
        case "session.update":
            guard var s = sessions[sid]?.object else { return }
            for k in ["pinned", "archived"] where !msg[k].isNull { s[k] = msg[k] }
            sessions[sid] = .object(s)
            deliver(after: 0.05) { ["op": "session", "session": .object(s)] }
        case "session.setModel", "session.setPermission":
            guard var s = sessions[sid]?.object else { return }
            for k in ["model", "effort", "permission"] where !msg[k].isNull { s[k] = msg[k] }
            sessions[sid] = .object(s)
            deliver(after: 0.05) { ["op": "session", "session": .object(s)] }
        case "file.get" where sid == "d-canvas":
            let reply = DemoCanvasImages.file(msg["path"].text)
            deliver(after: 0.1) { .object(reply.merging(["ref": ref]) { _, new in new }) }
        case "fs.dirs":
            let path = msg["path"].text
            deliver(after: 0.1) { [self] in ["op": "fs.dirs", "path": .string(path), "dirs": data["dirs"][path].isNull ? [] : data["dirs"][path]] }
        case "attach.put":
            next += 1
            deliver(after: 0.6) { [self] in
                ["op": "attach.stored", "ref": ref, "attachment": [
                    "id": .string("a\(next)"), "name": msg["name"], "mime": msg["mime"], "size": 1, "path": "/tmp/demo",
                ]]
            }
        case "session.rename":
            guard var s = sessions[sid]?.object else { return }
            s["title"] = msg["title"]
            sessions[sid] = .object(s)
            deliver(after: 0.05) { ["op": "session.renamed", "ref": ref] }
            deliver(after: 0.06) { ["op": "session", "session": .object(s)] }
        case "automation.save":
            var a = msg["automation"].object ?? [:]
            if let id = a["id"]?.string, let i = automations.firstIndex(where: { $0["id"].string == id }) {
                var old = automations[i].object ?? [:]
                for (k, v) in a { old[k] = v }
                if old["enabled"]?.bool == false { old["nextRun"] = .null }
                automations[i] = .object(old)
                a = old
            } else {
                next += 1
                a["id"] = .string("demo-auto-\(next)")
                a["enabled"] = true
                a["createdAt"] = now
                automations.append(.object(a))
            }
            let saved = JSON.object(a)
            deliver(after: 0.2) { ["op": "automation.saved", "automation": saved, "ref": ref] }
            deliver(after: 0.25) { [self] in ["op": "automations", "automations": .array(automations)] }
        case "automation.delete":
            automations.removeAll { $0["id"] == msg["id"] }
            deliver(after: 0.1) { [self] in ["op": "automations", "automations": .array(automations)] }
        case "automation.run":
            guard let a = automations.first(where: { $0["id"] == msg["id"] }) else { return }
            next += 1
            let id = "demo-run-\(next)"
            sessions[id] = [
                "id": .string(id), "title": .string("\(a["name"].text) · now"), "engine": a["engine"], "model": a["model"],
                "effort": a["effort"], "status": "running", "cwd": a["cwd"], "host": "local", "permission": a["permission"],
                "automation": a["id"], "archived": true, "pending": [], "createdAt": now, "updatedAt": now,
            ]
            histories[id] = []
            deliver(after: 0.4) { [self] in ["op": "session", "session": sessions[id] ?? .null] }
            deliver(after: 0.5) { ["op": "automation.ran", "id": a["id"], "outcome": "started", "sessionId": .string(id), "ref": ref] }
            send(["op": "session.send", "sessionId": .string(id), "text": a["prompt"]])
        case "agent.save":
            var a = msg["agent"].object ?? [:]
            if let id = a["id"]?.string, let i = agents.firstIndex(where: { $0["id"].string == id }) {
                var old = agents[i].object ?? [:]
                for (k, v) in a { old[k] = v }
                old["handle"] = old["name"]
                agents[i] = .object(old)
                a = old
            } else {
                next += 1
                a["id"] = .string("demo-agent-\(next)")
                a["handle"] = a["name"]
                agents.append(.object(a))
            }
            let saved = JSON.object(a)
            deliver(after: 0.2) { ["op": "agent.saved", "agent": saved, "ref": ref] }
            deliver(after: 0.25) { [self] in ["op": "agents", "agents": .array(agents)] }
        case "agent.delete":
            agents.removeAll { $0["id"] == msg["id"] }
            deliver(after: 0.1) { ["op": "agent.deleted", "id": msg["id"], "ref": ref] }
            deliver(after: 0.15) { [self] in ["op": "agents", "agents": .array(agents)] }
        case "agent.ask":
            guard let i = agents.firstIndex(where: { $0["id"] == msg["agentId"] }), var agent = agents[i].object else { return }
            next += 1
            let id = "demo-agent-chat-\(next)"
            sessions[id] = [
                "id": .string(id), "title": agent["name"] ?? "", "engine": agent["engine"] ?? "claude", "model": agent["model"] ?? "",
                "effort": agent["effort"] ?? "", "status": "running", "cwd": "/home/you/.yard/agents", "host": "local",
                "permission": agent["permission"] ?? "ask", "agent": msg["agentId"], "pending": [], "createdAt": now, "updatedAt": now,
            ]
            histories[id] = []
            agent["chat"] = .string(id)
            agents[i] = .object(agent)
            deliver(after: 0.3) { [self] in ["op": "session", "session": sessions[id] ?? .null] }
            deliver(after: 0.35) { [self] in ["op": "agents", "agents": .array(agents)] }
            deliver(after: 0.4) { ["op": "created", "sessionId": .string(id), "ref": ref] }
            send(["op": "session.send", "sessionId": .string(id), "text": msg["text"]])
        case "markdown.open", "markdown.get", "markdown.save":
            let reply: JSON
            if sid != "d-canvas" || msg["path"].text != "docs/ARCHITECTURE.md" {
                reply = ["op": "error", "ref": ref, "message": "This file is unavailable in the demo."]
            } else if op == "markdown.open" {
                reply = ["op": "markdown.opened", "ref": ref, "id": "notes"]
            } else if op == "markdown.get" {
                reply = ["op": "markdown.data", "ref": ref, "text": .string(canvasMarkdown)]
            } else if msg["base"].text != canvasMarkdown {
                reply = ["op": "error", "ref": ref, "message": "The file changed on disk. Reload it before saving."]
            } else {
                canvasMarkdown = msg["text"].text
                reply = ["op": "markdown.saved", "ref": ref]
            }
            deliver(after: 0.1) { reply }
        default:
            if !slack.handle(msg) {
                _ = workspace.handle(msg) { after, reply in deliver(after: after) { reply } }
            }
        }
    }

    private func handleArtifact(_ msg: JSON) {
        let ref = msg["ref"]
        let sid = msg["sessionId"].text
        let id = msg["id"].text
        guard let payload = artifactData[sid]?[id],
              var artifact = histories[sid]?.last(where: { $0["type"].text == "artifact" && $0["artifact"]["id"].text == id })?["artifact"].object,
              let revision = artifact["revision"]?.double, msg["revision"].double == revision else {
            deliver(after: 0.1) { ["op": "error", "ref": ref, "error": "The demo artifact is unavailable at this revision."] }
            return
        }
        if msg["op"].text == "artifact.get" {
            artifact["data"] = payload
            deliver(after: 0.1) { ["op": "artifact.data", "ref": ref, "artifact": .object(artifact)] }
            return
        }

        if let items = msg["patch"]["data"]["items"].array, items != payload["items"].array {
            artifactData[sid]?[id] = ["items": .array(items)]
            artifact["summary"] = msg["patch"]["summary"]
            artifact["revision"] = .number(revision + 1)
            artifact["updatedAt"] = now
            emit(sid, ["type": "artifact", "artifact": .object(artifact), "userEdit": msg["change"]])
        }
        if msg["sendNow"].bool == true {
            let through = (histories[sid]?.count ?? 1) - 1
            emit(sid, ["type": "artifact_edits_sent", "through": .number(Double(through))], after: 0.08)
        }
        deliver(after: 0.1) { ["op": "artifact.edited", "ref": ref] }
    }

    private func emit(_ sid: String, _ event: JSON, after: Double = 0.05) {
        var list = histories[sid] ?? []
        let seq = list.count
        list.append(event)
        histories[sid] = list
        deliver(after: after) { ["op": "event", "sessionId": .string(sid), "seq": .number(Double(seq)), "event": event] }
    }

    private func setStatus(_ sid: String, _ status: String, after: Double = 0.05) {
        guard var s = sessions[sid]?.object else { return }
        s["status"] = .string(status)
        s["updatedAt"] = now
        if status == "idle" { s["lastTurn"] = "completed" }
        sessions[sid] = .object(s)
        deliver(after: after) { ["op": "session", "session": .object(s)] }
    }

    private func deliver(after: Double, _ make: @escaping () -> JSON) {
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(after))
            self?.onMessage?(make())
        }
    }
}
