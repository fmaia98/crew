import Foundation

enum Schedule: Equatable, Sendable {
    case interval(every: Int, hours: Bool)
    case daily(time: String)
    case weekly(day: Int, time: String)
    case manual

    enum Kind: String, CaseIterable, Identifiable, Sendable {
        case interval, daily, weekly, manual
        var id: String { rawValue }
        var label: String {
            switch self {
            case .interval: "Every few minutes or hours"
            case .daily: "Daily"
            case .weekly: "Weekly"
            case .manual: "Manual: only when started"
            }
        }
    }

    init(_ j: JSON) {
        switch j["kind"].text {
        case "interval": self = .interval(every: j["every"].int ?? 1, hours: j["unit"].string != "minutes")
        case "weekly": self = .weekly(day: j["day"].int ?? 1, time: j["time"].string ?? "09:00")
        case "manual": self = .manual
        default: self = .daily(time: j["time"].string ?? "09:00")
        }
    }

    var kind: Kind {
        switch self {
        case .interval: .interval
        case .daily: .daily
        case .weekly: .weekly
        case .manual: .manual
        }
    }

    var json: JSON {
        switch self {
        case .interval(let every, let hours): ["kind": "interval", "every": .number(Double(every)), "unit": hours ? "hours" : "minutes"]
        case .daily(let time): ["kind": "daily", "time": .string(time)]
        case .weekly(let day, let time): ["kind": "weekly", "day": .number(Double(day)), "time": .string(time)]
        case .manual: ["kind": "manual"]
        }
    }
}

struct AutomationWindow: Equatable, Sendable {
    var start: String
    var end: String
    var days: [Int]?

    init?(_ j: JSON) {
        guard j.object != nil else { return nil }
        start = j["start"].text
        end = j["end"].text
        days = j["days"].array?.compactMap(\.int)
    }

    init(start: String, end: String, days: [Int]?) {
        self.start = start
        self.end = end
        self.days = days
    }

    var json: JSON {
        var o: [String: JSON] = ["start": .string(start), "end": .string(end)]
        if let days, !days.isEmpty { o["days"] = .array(days.map { .number(Double($0)) }) }
        return .object(o)
    }
}

struct LastRun: Equatable, Sendable {
    var at: Double
    var outcome: String
    var sessionId: String?
    var reason: String?

    init?(_ j: JSON) {
        guard let at = j["at"].double else { return nil }
        self.at = at
        outcome = j["outcome"].text
        sessionId = j["sessionId"].string
        reason = j["reason"].string
    }
}

struct Automation: Identifiable, Equatable, Sendable {
    var id: String
    var name: String
    var prompt: String
    var cwd: String
    var engine: Engine
    var model: String
    var effort: String
    var permission: Permission
    var base: String
    var schedule: Schedule
    var window: AutomationWindow?
    var skipWhileRunning: Bool
    var maxFiveHour: Double?
    var maxWeek: Double?
    var enabled: Bool
    var createdAt: Double
    var nextRun: Double?
    var lastRun: LastRun?

    init?(_ j: JSON) {
        guard let id = j["id"].string else { return nil }
        self.id = id
        name = j["name"].text
        prompt = j["prompt"].text
        cwd = j["cwd"].text
        engine = Engine(rawValue: j["engine"].text) ?? .claude
        model = j["model"].text
        effort = j["effort"].text
        permission = Permission(rawValue: j["permission"].text) ?? .ask
        base = j["base"].text
        schedule = Schedule(j["schedule"])
        window = AutomationWindow(j["window"])
        skipWhileRunning = j["skipWhileRunning"].bool ?? true
        maxFiveHour = j["maxFiveHour"].double
        maxWeek = j["maxWeek"].double
        enabled = j["enabled"].bool ?? true
        createdAt = j["createdAt"].double ?? 0
        nextRun = j["nextRun"].double
        lastRun = LastRun(j["lastRun"])
    }
}

enum AutomationText {
    static let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    private static let minute = 60_000.0
    private static let hour = 60 * minute

    static func describe(_ s: Schedule, window: AutomationWindow? = nil) -> String {
        let base: String
        switch s {
        case .interval(let every, let hours):
            let unit = hours ? "hour" : "minute"
            base = every == 1 ? "Every \(unit)" : "Every \(every) \(unit)s"
        case .daily(let time): base = "Daily at \(time)"
        case .weekly(let day, let time): base = "\(days.indices.contains(day) ? days[day] : "?")s at \(time)"
        case .manual: base = "Manual"
        }
        guard let window, s.kind == .interval else { return base }
        let d = window.days.flatMap { $0.count < 7 ? windowDays($0) : nil } ?? ""
        return "\(base) · \(window.start)–\(window.end)\(d.isEmpty ? "" : ", \(d)")"
    }

    private static func windowDays(_ list: [Int]) -> String {
        let sorted = [1, 2, 3, 4, 5, 6, 0].filter(list.contains)
        var groups: [String] = []
        var i = 0
        while i < sorted.count {
            let first = i
            while i + 1 < sorted.count, (sorted[i] + 1) % 7 == sorted[i + 1] { i += 1 }
            let name = { (d: Int) in String(days[d].prefix(3)) }
            groups.append(i == first ? name(sorted[i]) : "\(name(sorted[first]))–\(name(sorted[i]))")
            i += 1
        }
        return groups.joined(separator: ", ")
    }

    static func badTime(_ t: String) -> Bool {
        t.wholeMatch(of: #/([01]\d|2[0-3]):[0-5]\d/#) == nil
    }

    static func problem(_ s: Schedule, window: AutomationWindow?) -> String? {
        switch s {
        case .interval(let every, _): if every < 1 { return "The interval must be at least 1." }
        case .daily(let time): if badTime(time) { return "Enter a time as HH:MM." }
        case .weekly(let day, let time):
            if !(0...6).contains(day) { return "Pick a day of the week." }
            if badTime(time) { return "Enter a time as HH:MM." }
        case .manual: break
        }
        guard let window else { return nil }
        if s.kind != .interval { return "An active window requires an interval schedule." }
        if badTime(window.start) || badTime(window.end) { return "Enter window times as HH:MM." }
        if window.start == window.end { return "The window start and end must differ." }
        if let d = window.days, d.isEmpty || Set(d).count != d.count || d.contains(where: { !(0...6).contains($0) }) {
            return "Pick unique window days from Sunday to Saturday."
        }
        return nil
    }

    private static func clock(_ d: Date, _ cal: Calendar) -> String {
        let c = cal.dateComponents([.hour, .minute], from: d)
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }

    private static func dayGap(_ from: Date, _ to: Date, _ cal: Calendar) -> Int {
        cal.dateComponents([.day], from: cal.startOfDay(for: from), to: cal.startOfDay(for: to)).day ?? 0
    }

    static func next(_ next: Double?, enabled: Bool, now: Double, calendar cal: Calendar = .current) -> String {
        guard enabled, let next else { return "off" }
        let diff = next - now
        if diff < 0 { return "due now" }
        if diff < minute { return "in under a minute" }
        if diff < 6 * hour {
            let mins = Int(diff / minute)
            let h = mins / 60, m = mins % 60
            if h == 0 { return "in \(m) min" }
            return m == 0 ? "in \(h) h" : "in \(h) h \(m) min"
        }
        let when = Date(timeIntervalSince1970: next / 1000)
        let days = dayGap(Date(timeIntervalSince1970: now / 1000), when, cal)
        if days == 0 { return "today \(clock(when, cal))" }
        if days == 1 { return "tomorrow \(clock(when, cal))" }
        let c = cal.dateComponents([.weekday, .day, .month], from: when)
        if days < 7 { return "\(self.days[(c.weekday ?? 1) - 1].prefix(3)) \(clock(when, cal))" }
        return "\(c.day ?? 1) \(months[(c.month ?? 1) - 1]) \(clock(when, cal))"
    }

    static func ago(_ at: Double, now: Double) -> String {
        let diff = max(0, now - at)
        if diff < minute { return "just now" }
        if diff < hour { return "\(Int(diff / minute)) min ago" }
        if diff < 24 * hour { return "\(Int(diff / hour)) h ago" }
        return "\(Int(diff / (24 * hour))) d ago"
    }

    static func runTime(_ at: Double, now: Double, calendar cal: Calendar = .current) -> String {
        let when = Date(timeIntervalSince1970: at / 1000)
        let days = dayGap(when, Date(timeIntervalSince1970: now / 1000), cal)
        if days == 0 { return clock(when, cal) }
        let c = cal.dateComponents([.weekday, .day, .month], from: when)
        if days > 0, days < 7 { return "\(self.days[(c.weekday ?? 1) - 1].prefix(3)) \(clock(when, cal))" }
        return "\(c.day ?? 1) \(months[(c.month ?? 1) - 1]) \(clock(when, cal))"
    }

    static func parts(_ a: Automation, now: Double, calendar: Calendar = .current) -> (String, String) {
        if a.schedule == .manual { return ("Manual", a.enabled ? "runs when started" : "off") }
        let n = a.enabled && a.nextRun != nil ? "next \(next(a.nextRun, enabled: true, now: now, calendar: calendar))" : "off"
        return (describe(a.schedule, window: a.window), n)
    }

    static func shortReason(_ reason: String) -> String {
        if reason.hasPrefix("the previous run is still going") { return "previous run busy" }
        if let m = reason.firstMatch(of: #/^\S+ (5-hour|weekly|monthly|billing-period) usage (\d+%) is above/#) {
            return "\(m.1) usage \(m.2)"
        }
        return reason
    }
}

enum RunOutcome: String, Sendable {
    case working, approval, queued, failed, stopped, done

    init(_ s: SessionMeta) {
        switch s.status {
        case .running: self = .working
        case .needsApproval: self = .approval
        case .queued: self = .queued
        case .error: self = .failed
        case .idle:
            self = s.lastTurn == "failed" ? .failed : s.lastTurn == "interrupted" ? .stopped : .done
        }
    }

    var label: String {
        switch self {
        case .working: "Running"
        case .approval: "Needs approval"
        case .queued: "Queued"
        case .failed: "Failed"
        case .stopped: "Stopped"
        case .done: "Done"
        }
    }
}

struct RunStatus: Equatable {
    enum Tone: Equatable { case live, approval, ok, warn, bad, quiet }
    var tone: Tone
    var text: String
    var runId: String?

    static func took(_ s: SessionMeta, now: Double) -> Double {
        max(0, (s.isBusy ? now : s.finishedAt ?? s.updatedAt) - s.createdAt)
    }

    init(_ a: Automation, runs: [SessionMeta], now: Double) {
        if let live = runs.first(where: \.isBusy) {
            let took = duration(Self.took(live, now: now))
            switch live.status {
            case .needsApproval: self.init(tone: .approval, text: "Needs approval · \(took)", runId: live.id)
            case .queued: self.init(tone: .live, text: "Queued", runId: live.id)
            default: self.init(tone: .live, text: "Running · \(took)", runId: live.id)
            }
            return
        }
        if let last = a.lastRun, last.outcome != "started" {
            let when = AutomationText.ago(last.at, now: now)
            if last.outcome == "skipped" {
                self.init(tone: .warn, text: last.reason.map { "Skipped \(when) · \(AutomationText.shortReason($0))" } ?? "Skipped \(when)", runId: nil)
            } else {
                self.init(tone: .bad, text: "Failed · \(last.reason ?? "could not start")", runId: nil)
            }
            return
        }
        let sid = a.lastRun?.sessionId
        let run: SessionMeta?
        if let sid { run = runs.first { $0.id == sid || $0.id.hasSuffix("~\(sid)") } } else { run = runs.first }
        guard let run else {
            if let last = a.lastRun {
                self.init(tone: .ok, text: "Last: \(AutomationText.ago(last.at, now: now))", runId: nil)
            } else {
                self.init(tone: .quiet, text: "No runs yet", runId: nil)
            }
            return
        }
        let facts = "\(duration(Self.took(run, now: now))) · \(AutomationText.ago(run.createdAt, now: now))"
        switch RunOutcome(run) {
        case .failed: self.init(tone: .bad, text: "Failed · \(facts)", runId: run.id)
        case .stopped: self.init(tone: .quiet, text: "Stopped · \(facts)", runId: run.id)
        default: self.init(tone: .ok, text: "Last: \(facts)", runId: run.id)
        }
    }

    init(tone: Tone, text: String, runId: String?) {
        self.tone = tone
        self.text = text
        self.runId = runId
    }
}

struct UsageCaps: Equatable {
    var fiveHour: Bool
    var week: Bool
    var weekLabel: String
    var note: String

    init(_ engine: Engine) {
        switch engine {
        case .claude, .codex:
            self.init(fiveHour: true, week: true, weekLabel: "Weekly usage above", note: "Applies to scheduled runs; Run now always starts one.")
        case .grok:
            self.init(fiveHour: false, week: true, weekLabel: "Credit usage above", note: "Applies to scheduled runs. Grok reports only its credit allowance for the billing period.")
        default:
            self.init(fiveHour: false, week: false, weekLabel: "Weekly usage above", note: "\(engine.name) doesn't report usage limits, so these can't skip its runs.")
        }
    }

    init(fiveHour: Bool, week: Bool, weekLabel: String, note: String) {
        self.fiveHour = fiveHour
        self.week = week
        self.weekLabel = weekLabel
        self.note = note
    }
}
