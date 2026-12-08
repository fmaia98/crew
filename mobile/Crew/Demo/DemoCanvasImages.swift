import Foundation

enum DemoCanvasImages {
    static let files = ["light-work-processes.jpg", "dark-work-processes.jpg", "light-work-terminal.jpg", "dark-work-terminal.jpg"]

    static func file(_ path: String) -> [String: JSON] {
        let name = (path as NSString).lastPathComponent
        guard path == "demo/\(name)", files.contains(name),
              let url = Bundle.main.url(forResource: name, withExtension: nil),
              let data = try? Data(contentsOf: url) else {
            return ["op": "error", "message": "This file is unavailable in the demo."]
        }
        return ["op": "file.data", "name": .string(name), "path": .string(path), "data": .string(data.base64EncodedString())]
    }
}
