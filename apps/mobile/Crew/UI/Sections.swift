import SwiftUI

struct FormRoute: Identifiable, Equatable {
    var host: String
    var id: String
}

struct HostGroup<Item>: Identifiable {
    var host: String
    var list: [Item]
    var id: String { host }
}
