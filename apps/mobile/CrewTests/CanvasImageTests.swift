import XCTest
@testable import Crew

@MainActor
final class CanvasImageTests: XCTestCase {
    func testGalleryStartsWithArtifactPathsAndCollectsThreadImages() throws {
        let artifact = try XCTUnwrap(CanvasArtifact([
            "id": "images", "sessionId": "s1", "kind": "images", "title": "Screens",
            "updatedAt": 3, "revision": 2,
            "data": ["paths": ["new.png", "https://example.test/remote.png", "new.png#L12", "notes.md"]],
        ]))
        let attachment = try XCTUnwrap(Attachment(["id": "a1", "name": "capture.JPG", "mime": "image/jpeg", "size": 12, "path": "capture.JPG"]))
        let change = try XCTUnwrap(ChangedFile(["path": "./updated.webp", "kind": "modify"]))
        let deleted = try XCTUnwrap(ChangedFile(["path": "gone.png", "kind": "delete"]))
        let tool = ToolItem(key: "t", itemId: "tool", toolKind: "read", title: "Read", detail: "before.png", state: .ok)
        let thread: [Item] = [
            .user(key: "u", text: "Compare these", attachments: [attachment, attachment], steered: false),
            .diff(key: "d", files: [change, deleted]),
            .tool(tool),
            .assistant(key: "a", itemId: "reply", text: "[Render](<renders/with%20spaces.png>) and `new.png`", streaming: false),
            .assistant(key: "s", itemId: "live", text: "`draft.png`", streaming: true),
        ]
        let gallery = CanvasImage.gallery(artifact: artifact, thread: thread)
        XCTAssertEqual(gallery.map(\.id), [
            "file:new.png", "attachment:a1", "file:./updated.webp", "file:before.png", "file:renders/with%20spaces.png",
        ])
        XCTAssertEqual(gallery.last?.name, "with spaces.png")
        XCTAssertEqual(CanvasImage.file(" file://localhost/var/example.HEIC:1:2 ")?.name, "example.HEIC")
        XCTAssertEqual(CanvasImage.file("sandbox:/mnt/data/out.gif")?.name, "out.gif")
        XCTAssertNil(CanvasImage.file("file://elsewhere/image.png"))
        XCTAssertNil(CanvasImage.file("data:image/png;test.png"))
    }

    func testImageFileReadsGoThroughTheSessionHost() async throws {
        let transport = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: transport)
        yard.start()
        transport.say(["op": "snapshot", "sessions": []])
        let asset = try XCTUnwrap(CanvasImage.file("screens/before.png"))
        async let loaded = yard.canvasImageData(asset, sessionId: "h1~s1")
        try await Task.sleep(for: .milliseconds(20))
        let request = try XCTUnwrap(transport.sent.last)
        XCTAssertEqual(request["op"], "file.get")
        XCTAssertEqual(request["path"], "screens/before.png")
        XCTAssertEqual(request["sessionId"], "h1~s1")
        transport.say(["op": "file.data", "ref": request["ref"], "data": "AQID"])
        let reply = await loaded
        XCTAssertEqual(try reply.get(), Data([1, 2, 3]))
    }
}
