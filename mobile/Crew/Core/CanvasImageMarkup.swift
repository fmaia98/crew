import UIKit

enum ImageMarkupTool: String, CaseIterable, Identifiable {
    case pan, pen, arrow, box, text

    var id: Self { self }

    var label: String {
        switch self {
        case .pan: "Pan"
        case .pen: "Pen"
        case .arrow: "Arrow"
        case .box: "Box"
        case .text: "Text"
        }
    }

    var symbol: String {
        switch self {
        case .pan: "hand.draw"
        case .pen: "pencil.tip"
        case .arrow: "arrow.up.right"
        case .box: "rectangle"
        case .text: "textformat"
        }
    }
}

enum ImageMarkupColor: String, CaseIterable, Identifiable {
    case red, yellow, blue

    var id: Self { self }
    var color: UIColor {
        switch self {
        case .red: .systemRed
        case .yellow: .systemYellow
        case .blue: .systemBlue
        }
    }
}

/// Points are fractions of the primary image, independent of the viewport and zoom.
struct ImageMark: Equatable {
    let tool: ImageMarkupTool
    let color: ImageMarkupColor
    var points: [CGPoint]
    var text: String? = nil

    @MainActor
    func draw(in context: CGContext, size: CGSize) {
        guard let start = points.first, let end = points.last else { return }
        let first = CGPoint(x: start.x * size.width, y: start.y * size.height)
        let last = CGPoint(x: end.x * size.width, y: end.y * size.height)
        let stroke = max(1, min(size.width, size.height) * 0.007)
        let ink = color.color

        context.saveGState()
        defer { context.restoreGState() }
        context.setStrokeColor(ink.cgColor)
        context.setFillColor(ink.cgColor)
        context.setLineWidth(stroke)
        context.setLineCap(.round)
        context.setLineJoin(.round)
        switch tool {
        case .pan:
            break
        case .box:
            context.stroke(CGRect(
                x: min(first.x, last.x), y: min(first.y, last.y),
                width: abs(last.x - first.x), height: abs(last.y - first.y)
            ))
        case .text:
            guard let text else { return }
            let font = UIFont.systemFont(ofSize: min(size.width, size.height) * 0.043, weight: .semibold)
            let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: ink]
            let string = text as NSString
            let width = min(size.width, string.size(withAttributes: attributes).width + stroke)
            let height = min(size.height, font.lineHeight * 3)
            let x = min(first.x, size.width - width)
            let y = min(first.y, size.height - height)
            string.draw(with: CGRect(x: x, y: y, width: width, height: height),
                        options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: attributes, context: nil)
        case .pen, .arrow:
            if points.count == 1 {
                context.fillEllipse(in: CGRect(x: first.x - stroke / 2, y: first.y - stroke / 2, width: stroke, height: stroke))
                return
            }
            context.move(to: first)
            for p in points.dropFirst() {
                context.addLine(to: CGPoint(x: p.x * size.width, y: p.y * size.height))
            }
            if tool == .arrow {
                let angle = atan2(last.y - first.y, last.x - first.x)
                let length = min(stroke * 5, hypot(last.x - first.x, last.y - first.y) / 2)
                for wing in [angle - .pi / 6, angle + .pi / 6] {
                    context.move(to: last)
                    context.addLine(to: CGPoint(x: last.x - cos(wing) * length, y: last.y - sin(wing) * length))
                }
            }
            context.strokePath()
        }
    }
}

@MainActor
enum CanvasImageMarkup {
    // Keep the flattened image within the same limit the session composer uses.
    static let uploadLimit = 10 * 1024 * 1024

    static func flattenedPNG(
        image: UIImage, comparison: UIImage?, fraction: Double, marks: [ImageMark]
    ) -> Data? {
        var size = image.size
        while size.width >= 1, size.height >= 1 {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            format.preferredRange = .standard
            let data = autoreleasepool {
                UIGraphicsImageRenderer(size: size, format: format).pngData { renderer in
                    let bounds = CGRect(origin: .zero, size: size)
                    let context = renderer.cgContext
                    image.draw(in: bounds)
                    if let comparison, fraction > 0 {
                        context.saveGState()
                        context.clip(to: CGRect(x: 0, y: 0, width: size.width * CGFloat(fraction), height: size.height))
                        context.setFillColor(UIColor.black.cgColor)
                        context.fill(bounds)
                        let fit = min(size.width / comparison.size.width, size.height / comparison.size.height)
                        let scaled = CGSize(width: comparison.size.width * fit, height: comparison.size.height * fit)
                        comparison.draw(in: CGRect(x: (size.width - scaled.width) / 2, y: (size.height - scaled.height) / 2,
                                                   width: scaled.width, height: scaled.height))
                        context.restoreGState()
                    }
                    for mark in marks { mark.draw(in: context, size: size) }
                }
            }
            if data.count <= uploadLimit { return data }
            let smaller = CGSize(width: max(1, floor(size.width * 0.75)), height: max(1, floor(size.height * 0.75)))
            guard smaller != size else { return nil }
            size = smaller
        }
        return nil
    }
}

extension Yard {
    func sendImageMarkup(_ data: Data, imageName: String, sessionId: String) async -> Result<Void, YardError> {
        guard let session = sessions[sessionId], link == .online else {
            return .failure(YardError("Reconnect to the session and try again."))
        }
        let base = (imageName as NSString).deletingPathExtension
        let uploaded = await upload(name: "\(base)-markup.png", mime: "image/png", data: data,
                                    sessionId: sessionId, host: session.host)
        switch uploaded {
        case .success(let attachment):
            guard link == .online, sessions[sessionId] != nil else {
                return .failure(YardError("The connection dropped before the marked image could be sent."))
            }
            sendMessage(sessionId, text: "Review my markup on \(imageName).", attachments: [attachment])
            return .success(())
        case .failure(let error):
            return .failure(error)
        }
    }
}
