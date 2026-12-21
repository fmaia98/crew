import XCTest
@testable import Switchyard

@MainActor
final class NotificationsTests: XCTestCase {
    func testParsesNotifyStatusAndHandlesLiveAndDismissOps() {
        let t = FakeTransport()
        let yard = Yard(host: URL(string: "https://yard.test")!, transport: t)
        var got: [YardNotification] = []
        var dismissed: [[String]] = []
        yard.onNotify = { got.append($0) }
        yard.onDismissNotify = { dismissed.append($0) }
        yard.start()
        t.say([
            "op": "snapshot",
            "sessions": [],
            "hosts": [],
            "agents": [],
            "automations": [],
            "models": [:],
            "mobile": ["configured": true],
            "notify": [
                "version": 2,
                "settings": ["desktopIdleSecs": 600, "approvals": true, "finished": false],
                "apns": ["configured": true, "deviceCount": 1],
            ],
        ])

        XCTAssertEqual(yard.notify?.version, 2)
        XCTAssertEqual(yard.notify?.settings.desktopIdleSecs, 600)
        XCTAssertEqual(yard.notify?.settings.finished, false)
        XCTAssertEqual(yard.notify?.apns.configured, true)

        yard.sendPresence(focused: true, sessionId: "s1")
        XCTAssertEqual(t.sent.last?["op"].string, "client.presence")
        XCTAssertEqual(t.sent.last?["kind"].string, "mobile")
        XCTAssertEqual(t.sent.last?["sessionId"].string, "s1")

        yard.registerPushToken("deadbeef", env: "production")
        XCTAssertEqual(t.sent.last?["op"].string, "mobile.push.register")
        XCTAssertEqual(t.sent.last?["token"].string, "deadbeef")

        t.say([
            "op": "notify",
            "id": "n1",
            "collapseId": "approval:req1",
            "kind": "approval",
            "title": "Fix push",
            "subtitle": "Needs approval · switchyard",
            "body": "git push origin main",
            "sessionId": "s1",
            "category": "YARD_APPROVAL",
            "actionToken": "tok123",
        ])
        XCTAssertEqual(got.count, 1)
        XCTAssertEqual(got[0].collapseId, "approval:req1")
        XCTAssertEqual(got[0].category, "YARD_APPROVAL")
        XCTAssertEqual(got[0].actionToken, "tok123")
        XCTAssertTrue(got[0].isTimeSensitive)

        t.say(["op": "notify.dismiss", "ids": ["n1"], "collapseIds": ["approval:req1"]])
        XCTAssertEqual(dismissed.count, 1)
        XCTAssertEqual(dismissed[0], ["n1", "approval:req1"])
    }

    func testExtractsApnsPayloadAndDismissIds() {
        let remoteInfo: [AnyHashable: Any] = [
            "aps": ["badge": 2],
            "yard": [
                "sessionId": "s9",
                "actionToken": "abc",
                "collapseId": "approval:r9",
            ],
        ]
        let fields = NotificationPayload.extractFields(remoteInfo)
        XCTAssertEqual(fields.sessionId, "s9")
        XCTAssertEqual(fields.actionToken, "abc")
        XCTAssertEqual(fields.collapseId, "approval:r9")
        XCTAssertEqual(NotificationPayload.badge(remoteInfo), 2)

        let silentDismiss: [AnyHashable: Any] = [
            "aps": ["content-available": 1, "badge": 0],
            "yard": ["op": "dismiss", "collapseIds": ["approval:r9", "session:s9"]],
        ]
        XCTAssertEqual(NotificationPayload.dismissIds(silentDismiss), ["approval:r9", "session:s9"])
        XCTAssertEqual(NotificationPayload.badge(silentDismiss), 0)
    }

    func testCategoriesExposeInlineActions() {
        let categories = NotificationCategories.all()
        let ids = Set(categories.map(\.identifier))
        XCTAssertTrue(ids.contains("YARD_APPROVAL"))
        XCTAssertTrue(ids.contains("YARD_QUESTION"))
        XCTAssertTrue(ids.contains("YARD_REPLY"))
        XCTAssertTrue(ids.contains("YARD_FAILED"))
        XCTAssertTrue(ids.contains("YARD_SLACK_ACCESS"))
        XCTAssertTrue(ids.contains("YARD_CONNECTOR"))
        let approval = categories.first { $0.identifier == "YARD_APPROVAL" }
        XCTAssertEqual(approval?.actions.map(\.identifier), ["allow", "allow_always", "deny"])
    }
}
