import XCTest
@testable import Crew

@MainActor
final class WorkspaceTests: XCTestCase {
    private let diff = """
    diff --git a/src/a.ts b/src/a.ts
    index 1..2 100644
    --- a/src/a.ts
    +++ b/src/a.ts
    @@ -1,3 +1,3 @@
     keep
    -old
    +new
    diff --git a/gone.txt b/gone.txt
    deleted file mode 100644
    --- a/gone.txt
    +++ /dev/null
    @@ -1 +0,0 @@
    -bye
    diff --git a/logo.png b/logo.png
    Binary files a/logo.png and b/logo.png differ
    diff --git a/new name.md b/new name.md
    new file mode 100644
    --- /dev/null
    +++ b/new name.md
    @@ -0,0 +1 @@
    +hello

    """

    func testDiffSplitsPerFile() {
        let sections = DiffParser.sections(diff)
        XCTAssertEqual(Set(sections.keys), ["src/a.ts", "gone.txt", "logo.png", "new name.md"])
        let lines = DiffParser.lines(sections["src/a.ts"]!)
        XCTAssertEqual(lines.map(\.kind), [.hunk, .context, .del, .add])
        XCTAssertEqual(lines.last?.text, "+new")
        XCTAssertEqual(DiffParser.lines(sections["gone.txt"]!).map(\.kind), [.note, .hunk, .del])
        XCTAssertEqual(DiffParser.lines(sections["logo.png"]!).map(\.text), ["Binary file, no text diff."])
        XCTAssertEqual(DiffParser.lines(sections["new name.md"]!).first?.text, "New file")
    }

    func testChangesReadFilesAndTheirDiffs() {
        let changes = Changes([
            "files": [
                ["path": "src/a.ts", "added": 1, "removed": 1],
                ["path": "logo.png", "added": nil, "removed": nil],
                ["path": "new name.md", "added": nil, "removed": nil, "untracked": true],
            ],
            "diff": .string(diff), "truncated": false, "branch": "yard/x",
        ])
        XCTAssertEqual(changes.files.count, 3)
        XCTAssertEqual(changes.added, 1)
        XCTAssertNil(changes.files[1].added)
        XCTAssertTrue(changes.files[2].untracked)
        XCTAssertEqual(changes.files[0].name, "a.ts")
        XCTAssertEqual(changes.files[0].folder, "src/")
        XCTAssertNotNil(changes.diff(for: changes.files[2]))
        XCTAssertEqual(Changes(["error": "not a git repository"]).error, "not a git repository")
    }

    func testPullRequestResults() {
        XCTAssertEqual(PrResult(["repo": false]), .notRepo)
        XCTAssertEqual(PrResult(["none": true, "branch": "main"]), .noPr(branch: "main"))
        XCTAssertEqual(PrResult(["error": "gh: not logged in", "repo": true]), .failed("gh: not logged in"))
        let result = PrResult([
            "number": 7, "title": "Fix", "url": "https://github.com/o/r/pull/7", "state": "OPEN", "isDraft": true,
            "base": "main", "head": "fix", "reviewDecision": "APPROVED",
            "checks": [
                ["name": "a", "result": "passed", "url": "https://github.com/o/r/actions/1"],
                ["name": "b", "result": "failed", "url": "javascript:alert(1)"],
                ["name": "c", "result": "running"],
            ],
            "threads": [["path": "x.ts", "line": 3, "resolved": false, "outdated": false, "comments": [["author": "z", "body": "hm"]]]],
        ])
        guard case .pr(let pr) = result else { return XCTFail("\(result)") }
        XCTAssertEqual(pr.stateLabel, "Draft")
        XCTAssertEqual(pr.review, "Approved")
        XCTAssertEqual(pr.checksSummary, "1 passed · 1 failed · 1 running")
        XCTAssertNil(pr.checks[1].url, "only https links open")
        XCTAssertEqual(pr.openThreads.count, 1)
    }

    func testProcessTree() {
        let raw: [JSON] = [
            ["pid": 10, "ppid": 1, "cmd": "bun main.ts", "origin": "agent", "engine": true],
            ["pid": 12, "ppid": 10, "cmd": "sh -c x", "origin": "agent"],
            ["pid": 11, "ppid": 10, "cmd": "node", "origin": "agent", "cpu": 12.4, "memBytes": 1_600_000_000.0],
            ["pid": 20, "ppid": 1, "cmd": "zsh", "origin": "terminal"],
        ]
        let rows = raw.compactMap(ProcRow.init)
        let tree = Procs.tree(rows)
        XCTAssertEqual(tree.map(\.row.pid), [10, 11, 12, 20])
        XCTAssertEqual(tree.map(\.depth), [0, 1, 1, 0])
        XCTAssertTrue(rows[0].engine)
        XCTAssertEqual(Procs.summary(rows), "4 processes · 12% CPU · 1.5 GB")
        XCTAssertEqual(Procs.shortCommand("/home/you/.local/share/claude/versions/2/claude --print"), "claude --print")
        XCTAssertEqual(Procs.mem(340 * 1024 * 1024), "340 MB")
    }

    func testTerminalStreamDropsOverlap() {
        var s = TermStream()
        XCTAssertEqual(s.data(offset: 5, bytes: Array("fgh".utf8)), [])
        XCTAssertEqual(s.opened(offset: 0, bytes: Array("abcdef".utf8)), Array("abcdefgh".utf8))
        XCTAssertEqual(s.data(offset: 6, bytes: Array("gh".utf8)), [])
        XCTAssertEqual(s.data(offset: 8, bytes: Array("ij".utf8)), Array("ij".utf8))
        XCTAssertEqual(s.opened(offset: 2, bytes: Array("cdefghijkl".utf8)), Array("kl".utf8))
    }

    func testStoreTakesWorkspaceReplies() {
        let t = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: t)
        yard.start()
        t.say(["op": "snapshot", "sessions": [], "hosts": []])
        yard.loadChanges("s1")
        XCTAssertEqual(t.sent.last?["op"].string, "changes.get")
        t.say(["op": "changes", "sessionId": "s1", "changes": ["files": [["path": "a", "added": 1, "removed": 0]], "diff": ""]])
        XCTAssertEqual(yard.work.changes["s1"]?.files.count, 1)
        t.say(["op": "session.procs", "sessionId": "s1", "procs": [["pid": 3, "ppid": 1, "cmd": "x"]]])
        XCTAssertEqual(yard.work.procs["s1"]?.first?.pid, 3)
        yard.loadPr("s1")
        t.say(["op": "error", "for": "pr.get", "message": "no such session"])
        XCTAssertEqual(yard.work.pr["s1"], .failed("no such session"))
        XCTAssertNil(yard.problem)
        var heard: [String] = []
        let key = yard.work.onTerm { heard.append($0["op"].text) }
        t.say(["op": "term.data", "termId": "t1", "offset": 0, "data": ""])
        t.say(["op": "error", "for": "term.open", "sessionId": "s1", "message": "no shell"])
        XCTAssertEqual(heard, ["term.data", "term.error"])
        XCTAssertNil(yard.problem)
        yard.work.offTerm(key)
    }

    func testDemoTerminalOpensAtItsSize() async throws {
        let yard = Yard(host: URL(string: "https://demo.crew.local")!, transport: DemoTransport(), demo: true)
        yard.start()
        try await Task.sleep(for: .milliseconds(400))
        let pane = TerminalPaneModel(yard: yard, sessionId: "d2")
        pane.start()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(pane.tabs, [])
        let placeholder = try XCTUnwrap(pane.placeholder)
        placeholder.fitted()
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(pane.placeholder)
        XCTAssertEqual(pane.tabs?.count, 1)
        XCTAssertEqual(pane.active, pane.tabs?.first?.termId)
        XCTAssertTrue(pane.current === placeholder)
        pane.stop()

        let d1 = TerminalPaneModel(yard: yard, sessionId: "d1")
        d1.start()
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(d1.tabs?.count, 1)
        XCTAssertNotNil(d1.current)
        d1.stop()
    }

    func testDemoAnswersWorkspaceOps() async throws {
        let yard = Yard(host: URL(string: "https://demo.crew.local")!, transport: DemoTransport(), demo: true)
        yard.start()
        try await Task.sleep(for: .milliseconds(400))
        yard.loadChanges("d1")
        yard.loadPr("d1")
        yard.loadProcs("d1")
        try await Task.sleep(for: .milliseconds(500))
        let changes = try XCTUnwrap(yard.work.changes["d1"])
        XCTAssertEqual(changes.files.count, 5)
        for file in changes.files where !file.untracked {
            XCTAssertNotNil(changes.diff(for: file), file.path)
        }
        guard case .pr(let pr)? = yard.work.pr["d1"] else { return XCTFail("no PR") }
        XCTAssertEqual(pr.number, 553)
        let rows = try XCTUnwrap(yard.work.procs["d1"])
        let node = try XCTUnwrap(rows.first { $0.name == "node" })
        let result = await yard.kill("d1", row: node, signal: "term", tree: true)
        XCTAssertEqual(result, .killed)
    }
}
