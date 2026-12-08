import XCTest
@testable import Crew

final class MarkdownDocumentTests: XCTestCase {
    func testParagraphInsertionsAndRewritesPreserveBothVersions() {
        let before = "Intro\r\n\r\nOld wording\r\n \r\nTail"
        let after = "Intro\r\n\r\nNew wording\r\n \r\nExtra paragraph\r\n\r\nTail"
        let blocks = MarkdownChange.blocks(from: before, to: after)
        XCTAssertEqual(blocks.map(\.before).joined(), before)
        XCTAssertEqual(blocks.map(\.after).joined(), after)
        XCTAssertEqual(blocks.filter { $0.before != $0.after }.count, 2)
        XCTAssertTrue(blocks.contains(MarkdownChange(before: "Tail", after: "Tail")))
    }

    func testRewriteOnlyReadsTheCompletedMatchingTurn() {
        let request = MarkdownRewrite(range: NSRange(location: 0, length: 3), selection: "Old")
        let text = request.prompt(path: "notes.md", instruction: "Shorten this")
        let answer = "Here you go:\n\n````crew-rewrite\n```swift\nlet a = 1\n```\n````"
        let user = Item.user(key: "1", text: text, attachments: [], steered: false)
        let running = Item.turn(key: "2", start: 1, end: nil, status: "running")
        let completed = Item.turn(key: "2", start: 1, end: 2, status: "completed")
        let response = Item.assistant(key: "3", itemId: "a", text: answer, streaming: false)

        XCTAssertNil(request.reply(in: [user, running, response]))
        XCTAssertEqual(request.reply(in: [user, completed, response]), .replacement("```swift\nlet a = 1\n```"))
        XCTAssertEqual(request.reply(in: [user, completed]), .missing)
        XCTAssertEqual(MarkdownRewrite.replacement(in: "```crew-rewrite\n```"), "")
    }

    @MainActor
    func testMarkdownSaveChecksTheBaseOnTheHost() async throws {
        let transport = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: transport)
        yard.start()
        transport.say(["op": "snapshot", "sessions": []])

        async let save = yard.saveMarkdown("remote~s1", path: "docs/notes.md", base: "Original", text: "Edited")
        try await Task.sleep(for: .milliseconds(20))
        let op = try XCTUnwrap(transport.sent.last)
        XCTAssertEqual(op["op"], "markdown.save")
        XCTAssertEqual(op["sessionId"], "remote~s1")
        XCTAssertEqual(op["path"], "docs/notes.md")
        XCTAssertEqual(op["base"], "Original")
        XCTAssertEqual(op["text"], "Edited")

        let conflict = "The file changed on disk. Reload it before saving."
        transport.say(["op": "error", "ref": op["ref"], "message": .string(conflict)])
        let result = await save
        XCTAssertThrowsError(try result.get()) { error in
            XCTAssertEqual((error as? YardError)?.message, conflict)
        }
    }
}
