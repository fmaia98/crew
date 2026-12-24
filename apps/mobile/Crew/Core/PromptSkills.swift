import Foundation

struct PromptSkill: Identifiable {
    let name: String
    let description: String
    var id: String { name }

    init?(_ json: JSON) {
        guard let name = json["name"].string, !name.isEmpty else { return nil }
        self.name = name
        description = json["description"].text
    }

    static func query(_ text: String) -> String? {
        let leading = text.drop(while: \.isWhitespace)
        guard leading.first == "/" else { return nil }
        let value = leading.dropFirst()
        guard value.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }) else { return nil }
        return value.lowercased()
    }
}

struct PromptSkillScope {
    let yard: Yard
    let host: String
    let cwd: String
    var key: String { "\(host)\n\(cwd)" }

    @MainActor func load() async -> [PromptSkill] {
        var request: [String: JSON] = ["op": "skills.list", "cwd": .string(cwd)]
        if host != "local" { request["host"] = .string(host) }
        let reply = await yard.ask(.object(request), timeout: 10)
        return reply["skills"].list.compactMap(PromptSkill.init)
    }
}
