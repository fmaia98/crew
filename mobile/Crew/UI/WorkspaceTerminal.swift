import SwiftUI
import SwiftTerm

/// One terminal of a session: a SwiftTerm view fed by yardd's PTY
/// (`term.opened` scrollback, then `term.data`), typing sent as `term.input`.
/// It outlives the screen that shows it, so switching tabs keeps it as it is.
@MainActor
final class TermTab: NSObject, @preconcurrency TerminalViewDelegate {
    let view: SwiftTerm.TerminalView
    private(set) var termId: String?
    /// `term.open` or `term.new` while no PTY exists yet: the first fit sends it at that size.
    private(set) var pendingOp: String?
    private(set) var sized = false
    private(set) var exited = false
    private var stream = TermStream()
    private let post: (JSON) -> Void
    /// The pane, told when a placeholder has its size.
    var onFitted: ((TermTab, Int, Int) -> Void)?
    private var dark: Bool?

    init(termId: String?, pendingOp: String?, post: @escaping (JSON) -> Void) {
        self.termId = termId
        self.pendingOp = pendingOp
        self.post = post
        view = SwiftTerm.TerminalView(frame: CGRect(x: 0, y: 0, width: 320, height: 480), font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular))
        super.init()
        view.terminalDelegate = self
        view.optionAsMetaKey = true
    }

    var cols: Int { view.getTerminal().cols }
    var rows: Int { view.getTerminal().rows }

    /// Laid out at its real size: nothing attaches before that, or the shell
    /// draws its prompt for the wrong width (the web's TermView waits too).
    func fitted() {
        guard !sized, view.bounds.width > 60, view.bounds.height > 60 else { return }
        sized = true
        if pendingOp != nil {
            onFitted?(self, cols, rows)
        } else {
            attach()
        }
    }

    func attach() {
        guard let termId, sized else { return }
        post(["op": "term.attach", "termId": .string(termId), "cols": .number(Double(cols)), "rows": .number(Double(rows))])
    }

    /// The PTY the placeholder asked for exists now.
    func adopt(_ id: String) {
        termId = id
        pendingOp = nil
    }

    func receive(_ msg: JSON) {
        switch msg["op"].text {
        case "term.opened":
            let bytes = stream.opened(offset: msg["offset"].int ?? 0, bytes: Self.decode(msg["data"].text))
            if !bytes.isEmpty { view.feed(byteArray: bytes[...]) }
            if msg["exited"].bool == true {
                markExited()
            } else if let termId {
                post(["op": "term.resize", "termId": .string(termId), "cols": .number(Double(cols)), "rows": .number(Double(rows))])
            }
        case "term.data":
            let bytes = stream.data(offset: msg["offset"].int ?? 0, bytes: Self.decode(msg["data"].text))
            if !bytes.isEmpty { view.feed(byteArray: bytes[...]) }
        case "term.exit":
            markExited()
        default:
            break
        }
    }

    private func markExited() {
        guard !exited else { return }
        exited = true
        view.feed(text: "\r\n\u{1b}[2m[shell exited, close this terminal to remove it]\u{1b}[0m\r\n")
    }

    static func decode(_ b64: String) -> [UInt8] {
        Data(base64Encoded: b64).map { [UInt8]($0) } ?? []
    }

    /// Light: the web terminal's palette, readable on white. Dark: xterm's.
    func apply(dark: Bool) {
        guard self.dark != dark else { return }
        self.dark = dark
        view.nativeBackgroundColor = dark ? UIColor(white: 0.08, alpha: 1) : .white
        view.nativeForegroundColor = dark ? UIColor(white: 0.9, alpha: 1) : UIColor(white: 0.1, alpha: 1)
        view.caretColor = dark ? UIColor(white: 0.9, alpha: 1) : UIColor(white: 0.1, alpha: 1)
        view.keyboardAppearance = dark ? .dark : .light
        view.installColors((dark ? Self.darkPalette : Self.lightPalette).map(Self.color))
    }

    private static func color(_ hex: UInt32) -> SwiftTerm.Color {
        func c(_ shift: UInt32) -> UInt16 { UInt16((hex >> shift) & 0xff) * 257 }
        return SwiftTerm.Color(red: c(16), green: c(8), blue: c(0))
    }

    private static let lightPalette: [UInt32] = [
        0x1a1a1a, 0xb42318, 0x17803d, 0x8a5a00, 0x1d4ed8, 0x7e22ce, 0x0e7490, 0x666666,
        0x8a8a8a, 0xd92d20, 0x1f9d55, 0xa86a00, 0x2563eb, 0x9333ea, 0x0891b2, 0x3a3a3a,
    ]
    private static let darkPalette: [UInt32] = [
        0x2e2e2e, 0xf47067, 0x57ab5a, 0xc69026, 0x539bf5, 0xb083f0, 0x39c5cf, 0xc8c8c8,
        0x6e6e6e, 0xff938a, 0x6bc46d, 0xdaaa3f, 0x6cb6ff, 0xdcbdfb, 0x56d4dd, 0xf0f0f0,
    ]

    // MARK: TerminalViewDelegate

    func send(source: SwiftTerm.TerminalView, data: ArraySlice<UInt8>) {
        guard let termId, !exited else { return }
        post(["op": "term.input", "termId": .string(termId), "data": .string(String(decoding: data, as: UTF8.self))])
    }

    func sizeChanged(source: SwiftTerm.TerminalView, newCols: Int, newRows: Int) {
        guard let termId, sized, !exited else { return }
        post(["op": "term.resize", "termId": .string(termId), "cols": .number(Double(newCols)), "rows": .number(Double(newRows))])
    }

    func requestOpenLink(source: SwiftTerm.TerminalView, link: String, params: [String: String]) {
        if let url = webURL(link) { UIApplication.shared.open(url) }
    }

    func clipboardCopy(source: SwiftTerm.TerminalView, content: Data) {
        if let text = String(data: content, encoding: .utf8) { UIPasteboard.general.string = text }
    }

    func setTerminalTitle(source: SwiftTerm.TerminalView, title: String) {}
    func hostCurrentDirectoryUpdate(source: SwiftTerm.TerminalView, directory: String?) {}
    func scrolled(source: SwiftTerm.TerminalView, position: Double) {}
    func rangeChanged(source: SwiftTerm.TerminalView, startY: Int, endY: Int) {}
}

/// The session's terminals, one tab each, like the web's TerminalPane: yardd
/// owns the PTYs and their scrollback; a reconnect re-attaches for what was missed.
@MainActor
@Observable
final class TerminalPaneModel {
    let yard: Yard
    let sessionId: String
    private(set) var tabs: [TermInfo]?
    /// The shown terminal; nil shows the placeholder while one opens.
    private(set) var active: String?
    private(set) var placeholder: TermTab?
    private(set) var error: String?
    @ObservationIgnored private var objects: [String: TermTab] = [:]
    @ObservationIgnored private var awaiting: Set<String>?
    @ObservationIgnored private var started = false
    @ObservationIgnored private var listener: UUID?

    init(yard: Yard, sessionId: String) {
        self.yard = yard
        self.sessionId = sessionId
    }

    var current: TermTab? {
        if let active { return objects[active] }
        return placeholder
    }

    func start() {
        guard listener == nil else { return }
        listener = yard.work.onTerm { [weak self] in self?.receive($0) }
        yard.send(["op": "term.list", "sessionId": .string(sessionId)])
    }

    func stop() {
        if let listener { yard.work.offTerm(listener) }
        listener = nil
    }

    /// The socket came back: ask again, and re-attach what is on screen for what was missed.
    func reconnected() {
        guard listener != nil else { return }
        yard.send(["op": "term.list", "sessionId": .string(sessionId)])
        for tab in objects.values { tab.attach() }
    }

    func select(_ termId: String) {
        _ = tab(termId)
        active = termId
        // A placeholder that was never shown would never open.
        if awaiting == nil { placeholder = nil }
    }

    private func tab(_ termId: String) -> TermTab {
        if let t = objects[termId] { return t }
        let t = TermTab(termId: termId, pendingOp: nil) { [weak self] in self?.yard.send($0) }
        objects[termId] = t
        return t
    }

    func newTerminal(_ op: String = "term.new") {
        error = nil
        let t = TermTab(termId: nil, pendingOp: op) { [weak self] in self?.yard.send($0) }
        t.onFitted = { [weak self] tab, cols, rows in self?.openFitted(tab, cols, rows) }
        placeholder = t
        active = nil
    }

    private func openFitted(_ tab: TermTab, _ cols: Int, _ rows: Int) {
        guard let op = tab.pendingOp, tab === placeholder else { return }
        awaiting = Set((tabs ?? []).map(\.termId))
        yard.send(["op": .string(op), "sessionId": .string(sessionId), "cols": .number(Double(cols)), "rows": .number(Double(rows))])
    }

    func close(_ termId: String) {
        let list = tabs ?? []
        let i = list.firstIndex { $0.termId == termId } ?? 0
        let rest = list.filter { $0.termId != termId }
        tabs = rest
        objects.removeValue(forKey: termId)
        if rest.isEmpty { active = nil; placeholder = nil } else { select(rest[min(i, rest.count - 1)].termId) }
        yard.send(["op": "term.close", "termId": .string(termId)])
    }

    private func receive(_ msg: JSON) {
        let op = msg["op"].text
        let mine = msg["sessionId"].string == sessionId
        switch op {
        case "term.error" where mine:
            awaiting = nil
            placeholder = nil
            error = msg["message"].string ?? "Unable to open a terminal."
            return
        case "term.list" where mine:
            let list = msg["terms"].list.compactMap(TermInfo.init)
            tabs = list
            if list.isEmpty, !started {
                started = true
                newTerminal("term.open")
            }
            if !list.isEmpty { started = true }
            let known = Set(list.map(\.termId))
            for id in objects.keys where !known.contains(id) { objects.removeValue(forKey: id) }
            if let active, known.contains(active) { return }
            if placeholder != nil, awaiting != nil || placeholder?.pendingOp != nil { return }
            if let first = list.first { select(first.termId) } else { active = nil }
            return
        case "term.listChanged" where mine:
            yard.send(["op": "term.list", "sessionId": .string(sessionId)])
            return
        case "term.opened" where mine:
            if let id = msg["termId"].string, let waiting = awaiting, !waiting.contains(id), let p = placeholder {
                awaiting = nil
                p.adopt(id)
                objects[id] = p
                placeholder = nil
                active = id
                // The list may not have caught up yet; show the tab right away.
                if !(tabs ?? []).contains(where: { $0.termId == id }), let info = TermInfo(msg) { tabs = (tabs ?? []) + [info] }
            }
        default:
            break
        }
        if let id = msg["termId"].string, let t = objects[id] { t.receive(msg) }
    }
}

/// Hosts whichever terminal is shown, at the pane's size.
final class TermHost: UIView {
    var tab: TermTab? {
        didSet {
            guard oldValue !== tab else { return }
            if let old = oldValue?.view, old.superview === self { old.removeFromSuperview() }
            if let view = tab?.view {
                view.removeFromSuperview()
                addSubview(view)
                view.frame = bounds
            }
            setNeedsLayout()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        tab?.view.frame = bounds
        tab?.fitted()
    }
}

struct TermHostView: UIViewRepresentable {
    let tab: TermTab?
    var focus = false
    @Environment(\.colorScheme) private var scheme

    func makeUIView(context: Context) -> TermHost { TermHost() }

    func updateUIView(_ host: TermHost, context: Context) {
        tab?.apply(dark: scheme == .dark)
        host.backgroundColor = scheme == .dark ? UIColor(white: 0.08, alpha: 1) : .white
        host.tab = tab
        if focus, let view = tab?.view, !view.isFirstResponder {
            DispatchQueue.main.async { _ = view.becomeFirstResponder() }
        }
    }
}

/// The Terminal tab: a strip of terminals above the one shown.
struct TerminalPane: View {
    let model: TerminalPaneModel
    var focus = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 0) {
            strip
            Divider()
            if let error = model.error {
                ContentUnavailableView {
                    Label("Terminal unavailable", systemImage: "terminal")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try again") { model.newTerminal() }.buttonStyle(.glass)
                }
            } else if model.current == nil {
                if model.tabs == nil {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ContentUnavailableView {
                        Label("No terminal is open", systemImage: "terminal")
                    } actions: {
                        Button("Open a terminal") { model.newTerminal() }.buttonStyle(.glass)
                    }
                }
            } else {
                TermHostView(tab: model.current, focus: focus)
                    .padding(.horizontal, 12)
                    .padding(.top, 10)
                    .background(scheme == .dark ? SwiftUI.Color(white: 0.08) : SwiftUI.Color.white)
            }
        }
    }

    private var strip: some View {
        HStack(spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(model.tabs ?? []) { t in
                        let on = t.termId == model.active
                        Button {
                            model.select(t.termId)
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "terminal")
                                Text(t.title.isEmpty ? "Terminal" : t.title)
                            }
                            .font(.footnote.weight(on ? .semibold : .regular))
                            .foregroundStyle(t.exited ? .secondary : .primary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(on ? Color.yardBubble : Color.clear, in: .rect(cornerRadius: 10))
                            .frame(minHeight: 44)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Terminal \(t.title)\(t.exited ? ", exited" : "")")
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                    if model.placeholder != nil {
                        ProgressView().controlSize(.small).padding(.horizontal, 6)
                    }
                }
            }
            Button("New terminal", systemImage: "plus") { model.newTerminal() }
                .labelStyle(.iconOnly)
            if let active = model.active {
                Button("Close terminal", systemImage: "xmark") { model.close(active) }
                    .labelStyle(.iconOnly)
                Button("Keyboard", systemImage: "keyboard") {
                    if let view = model.current?.view { _ = view.isFirstResponder ? view.resignFirstResponder() : view.becomeFirstResponder() }
                }
                .labelStyle(.iconOnly)
            }
        }
        .font(.body.weight(.medium))
        .tint(.primary)
        .padding(.horizontal, 14)
        .padding(.vertical, 2)
    }
}
