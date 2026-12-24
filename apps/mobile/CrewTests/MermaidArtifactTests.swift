import XCTest
@testable import Crew

@MainActor
final class MermaidArtifactTests: XCTestCase {
    func testSourceDecodesAsLiteralTextIncludingAnEmptyDraft() throws {
        func artifact(source: JSON, kind: String = "mermaid") throws -> CanvasArtifact {
            try XCTUnwrap(CanvasArtifact([
                "id": "m", "sessionId": "s", "title": "Flow", "kind": .string(kind),
                "updatedAt": 3, "revision": 1, "data": ["source": source],
            ]))
        }

        let source = "flowchart TD\n  A[\"<script>alert(1)</script>\"] --> B"
        XCTAssertEqual(MermaidDocument(try artifact(source: .string(source)))?.source, source)
        XCTAssertEqual(MermaidDocument(try artifact(source: " \n "))?.source, " \n ")
        XCTAssertNil(MermaidDocument(try artifact(source: 9)))
        XCTAssertNil(MermaidDocument(try artifact(source: .string(source), kind: "board")))
    }

    func testRendererReportsParserLineAndWhetherAPreviousDiagramIsVisible() {
        XCTAssertEqual(MermaidRenderState(["ok": true, "canConvert": true]), .ready(canConvert: true))
        XCTAssertEqual(MermaidRenderState(["ok": true]), .ready(canConvert: false))
        XCTAssertEqual(MermaidRenderState(["detail": "Unexpected token", "line": 7, "hasPreview": true]),
                       .failed(detail: "Unexpected token", line: 7, hasPreview: true))
        XCTAssertEqual(MermaidRenderState(["detail": "Unexpected error", "line": -1]),
                       .failed(detail: "Unexpected error", line: nil, hasPreview: false))
        XCTAssertEqual(MermaidRenderState(["detail": "Unexpected error", "line": 1.5]),
                       .failed(detail: "Unexpected error", line: nil, hasPreview: false))
        XCTAssertEqual(MermaidRenderState(.null), .unavailable)
    }
    func testConversionSendsTheSemanticGraphWithItsSessionAndArtifact() async throws {
        let transport = FakeTransport()
        let yard = Yard(host: try XCTUnwrap(URL(string: "https://yard.test")), transport: transport)
        yard.start()
        transport.say(["op": "snapshot", "sessions": []])
        let reference = try XCTUnwrap(ArtifactReference([
            "id": "m", "sessionId": "s", "title": "Flow", "kind": "mermaid", "updatedAt": 3, "revision": 1,
        ]))
        let graph: JSON = ["nodes": [["id": "node-1", "label": "Client"]], "edges": []]
        async let conversion = yard.convertMermaid(reference, graph: graph)
        try await Task.sleep(for: .milliseconds(20))
        let request = try XCTUnwrap(transport.sent.last)
        XCTAssertEqual(request["op"], "mermaid.toBoard")
        XCTAssertEqual(request["sessionId"], "s")
        XCTAssertEqual(request["id"], "m")
        XCTAssertEqual(request["graph"], graph)
        transport.say(["op": "mermaid.board", "ref": request["ref"], "id": "board-new"])
        let answer = await conversion
        XCTAssertEqual(try answer.get(), "board-new")
    }

}
