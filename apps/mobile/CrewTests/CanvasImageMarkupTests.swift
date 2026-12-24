import XCTest
import UIKit
@testable import Crew

@MainActor
final class CanvasImageMarkupTests: XCTestCase {
    func testPNGFlattensComparisonAndMarksAtImageCoordinates() throws {
        let base = solid(.black)
        let comparison = solid(.white)
        let marks = [
            ImageMark(tool: .pen, color: .red, points: [CGPoint(x: 0.5, y: 0.5)]),
            ImageMark(tool: .arrow, color: .yellow, points: [CGPoint(x: 0.2, y: 0.2), CGPoint(x: 0.7, y: 0.2)]),
            ImageMark(tool: .box, color: .blue, points: [CGPoint(x: 0.8, y: 0.6), CGPoint(x: 0.6, y: 0.8)]),
            ImageMark(tool: .text, color: .red, points: [CGPoint(x: 0.2, y: 0.8)], text: "Review"),
        ]
        let png = try XCTUnwrap(CanvasImageMarkup.flattenedPNG(image: base, comparison: comparison, fraction: 0.25, marks: marks))
        XCTAssertEqual(Array(png.prefix(8)), [137, 80, 78, 71, 13, 10, 26, 10])
        let result = try XCTUnwrap(UIImage(data: png)?.cgImage)
        XCTAssertEqual(result.width, 240)
        XCTAssertEqual(result.height, 240)
        let left = try pixel(result, x: 12, y: 12)
        let right = try pixel(result, x: 220, y: 12)
        XCTAssertGreaterThan(left[0], 240)
        XCTAssertLessThan(right[0], 10)
        let ink = try pixel(result, x: 120, y: 120)
        XCTAssertGreaterThan(ink[0], ink[1])
        XCTAssertGreaterThan(ink[0], ink[2])
    }

    func testUploadThenSendUsesTheSameSessionAndReturnedAttachment() async throws {
        let transport = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: transport)
        yard.start()
        transport.say(["op": "snapshot", "sessions": [["id": "hub~s", "engine": "codex", "host": "hub"]]])

        let png = Data([137, 80, 78, 71])
        async let sent = yard.sendImageMarkup(png, imageName: "before.jpg", sessionId: "hub~s")
        try await Task.sleep(for: .milliseconds(20))
        let upload = try XCTUnwrap(transport.sent.last)
        XCTAssertEqual(upload["op"], "attach.put")
        XCTAssertEqual(upload["sessionId"], "hub~s")
        XCTAssertEqual(upload["name"], "before-markup.png")
        XCTAssertEqual(upload["mime"], "image/png")
        XCTAssertEqual(upload["data"].string, png.base64EncodedString())
        XCTAssertFalse(transport.sent.contains { $0["op"] == "session.send" })
        transport.say(["op": "attach.stored", "ref": upload["ref"], "attachment": ["id": "marked"]])

        let reply = await sent
        try reply.get()
        let message = try XCTUnwrap(transport.sent.last)
        XCTAssertEqual(message["op"], "session.send")
        XCTAssertEqual(message["sessionId"], "hub~s")
        XCTAssertEqual(message["attachments"], ["marked"])
        XCTAssertEqual(message["text"], "Review my markup on before.jpg.")
    }

    private func solid(_ color: UIColor) -> UIImage {
        let size = CGSize(width: 240, height: 240)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            context.cgContext.setFillColor(color.cgColor)
            context.cgContext.fill(CGRect(origin: .zero, size: size))
        }
    }

    private func pixel(_ image: CGImage, x: Int, y: Int) throws -> [UInt8] {
        let crop = try XCTUnwrap(image.cropping(to: CGRect(x: x, y: y, width: 1, height: 1)))
        var bytes = [UInt8](repeating: 0, count: 4)
        try bytes.withUnsafeMutableBytes { buffer in
            let info = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
            let context = try XCTUnwrap(CGContext(data: buffer.baseAddress, width: 1, height: 1, bitsPerComponent: 8,
                                                  bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: info))
            context.draw(crop, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        }
        return bytes
    }
}
