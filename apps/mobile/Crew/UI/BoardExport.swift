import SwiftUI
import UniformTypeIdentifiers

extension UTType {
    static let excalidraw = UTType(exportedAs: "sh.giovani.switchyard.excalidraw", conformingTo: .json)
}

struct BoardExport: FileDocument {
    static var readableContentTypes: [UTType] { [.excalidraw] }
    private let data: Data

    init(configuration: ReadConfiguration) throws {
        guard let contents = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        data = contents
    }

    init(board: BoardDocument, layout: BoardLayout, sketch: Bool) {
        data = Data(Self.scene(board: board, layout: layout, sketch: sketch).encoded().utf8)
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }

    static func scene(board: BoardDocument, layout: BoardLayout, sketch: Bool) -> JSON {
        let ink: JSON = "#1a1a1a", paper: JSON = "#ffffff"
        var elements: [JSON] = []
        func add(_ id: String, type: String, frame: CGRect, fields: [String: JSON] = [:]) {
            var element: [String: JSON] = [
                "id": .string(id), "type": .string(type),
                "x": .number(Double(frame.minX)), "y": .number(Double(frame.minY)),
                "width": .number(Double(frame.width)), "height": .number(Double(frame.height)),
                "strokeColor": ink, "backgroundColor": "transparent", "strokeWidth": 1,
                "fillStyle": "solid", "strokeStyle": "solid", "roughness": sketch ? 1 : 0,
                "opacity": 100, "angle": 0, "groupIds": [], "seed": .number(Double(elements.count + 1)),
                "version": 1, "versionNonce": 0, "updated": 0, "isDeleted": false,
                "locked": false, "roundness": nil, "boundElements": nil, "frameId": nil,
                "index": nil, "link": nil,
            ]
            element.merge(fields) { _, replacement in replacement }
            elements.append(.object(element))
        }
        func label(_ id: String, text: String, frame: CGRect, groups: [String] = []) {
            add(id, type: "text", frame: frame, fields: [
                "text": .string(text), "originalText": .string(text), "fontSize": 14,
                "fontFamily": sketch ? 1 : 2, "textAlign": "center", "verticalAlign": "top",
                "containerId": nil, "autoResize": false, "lineHeight": 1.25, "groupIds": JSON(groups),
            ])
        }
        func path(_ id: String, type: String, points: [CGPoint], fields: [String: JSON]) {
            guard let origin = points.first, let minX = points.map(\.x).min(), let maxX = points.map(\.x).max(),
                  let minY = points.map(\.y).min(), let maxY = points.map(\.y).max() else { return }
            var fields = fields
            fields["points"] = .array(points.map { [.number(Double($0.x - origin.x)), .number(Double($0.y - origin.y))] })
            add(id, type: type, frame: CGRect(origin: origin, size: CGSize(width: maxX - minX, height: maxY - minY)), fields: fields)
        }

        for group in layout.groups {
            add("group:\(group.id)", type: "rectangle", frame: group.frame, fields: ["strokeStyle": "dashed"])
            label("group-label:\(group.id)", text: group.title, frame: CGRect(
                x: group.frame.minX, y: group.frame.maxY - 21, width: group.frame.width, height: 18))
        }
        for (index, connection) in layout.connections.enumerated() {
            let edge = connection.edge
            path("edge:\(index)", type: "arrow", points: connection.points, fields: [
                "strokeStyle": edge.dashed ? "dashed" : "solid", "startBinding": nil, "endBinding": nil,
                "startArrowhead": edge.both ? "arrow" : nil, "endArrowhead": "arrow", "elbowed": false,
            ])
        }
        for box in layout.boxes {
            let group = ["package:\(box.id)"]
            let color: JSON = box.node.kind == "note" ? "#fff1bc" : paper
            add("node:\(box.id)", type: "rectangle", frame: box.frame,
                fields: ["backgroundColor": color, "groupIds": JSON(group)])
            let title = [box.node.label, box.node.note].compactMap { $0 }.joined(separator: "\n")
            let width = box.frame.width - 16
            let lines = title.split(separator: "\n").reduce(0) { count, line in
                count + max(1, Int(ceil(CGFloat(line.count) * 7 / width)))
            }
            let height = CGFloat(lines) * 17.5
            label("node-label:\(box.id)", text: title, frame: CGRect(
                x: box.frame.minX + 8, y: box.frame.midY - height / 2, width: width, height: height), groups: group)
        }
        for (index, connection) in layout.connections.enumerated() {
            if let text = connection.edge.label, let frame = connection.labelFrame {
                label("edge-label:\(index)", text: text, frame: frame)
            }
        }
        for (index, points) in board.strokes.enumerated() where points.count >= 2 {
            path("stroke:\(index)", type: "freedraw", points: points, fields: ["pressures": [], "simulatePressure": true])
        }
        return ["type": "excalidraw", "version": 2, "source": "Crew", "elements": .array(elements),
                "appState": ["viewBackgroundColor": paper], "files": [:]]
    }
}
