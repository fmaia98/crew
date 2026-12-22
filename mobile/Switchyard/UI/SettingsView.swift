import SwiftUI

struct SettingsView: View {
    let yard: Yard
    @Environment(AppModel.self) private var app
    @Environment(VoiceController.self) private var voice
    @Environment(\.dismiss) private var dismiss
    @State private var rate: Double = 1
    @State private var testStatus: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Host") {
                    LabeledContent("Name", value: yard.demo ? "Demo" : yard.hostLabel("local"))
                    LabeledContent("Address", value: yard.host.host ?? "")
                    LabeledContent("Status") {
                        switch yard.link {
                        case .online: Text("Connected").foregroundStyle(Color.yardOk)
                        case .connecting: Text("Connecting…")
                        case .offline(let why): Text(why).foregroundStyle(Color.yardBad)
                        }
                    }
                    if !yard.hosts.isEmpty {
                        ForEach(yard.hosts) { h in
                            LabeledContent(h.name) {
                                Text(h.connected ? "Connected" : h.status.capitalized)
                                    .foregroundStyle(h.connected ? Color.yardOk : .secondary)
                            }
                        }
                    }
                    Button("Switch host", systemImage: "server.rack") {
                        dismiss()
                        app.showConnect = true
                    }
                    Button("Disconnect", systemImage: "eject", role: .destructive) {
                        dismiss()
                        app.disconnect()
                    }
                }
                Section {
                    VStack(alignment: .leading) {
                        LabeledContent("Speaking rate", value: rate.formatted(.number.precision(.fractionLength(1))) + "×")
                        Slider(value: $rate, in: 0.6...1.6, step: 0.1) { Text("Speaking rate") }
                            .onChange(of: rate) { _, r in voice.rate = Float(r) }
                    }
                } header: {
                    Text("Voice")
                } footer: {
                    Text("Voice mode listens, sends when you pause, reads the answer aloud and listens again. Speech is recognized on this iPhone when it can be; only the text reaches your host. Approvals are always answered on screen.")
                }
                Section {
                    Toggle("Push notifications", isOn: Binding(get: { app.notify }, set: { on in Task { await app.setNotify(on) } }))
                    if let notify = yard.notify {
                        LabeledContent("Push delivery") {
                            if notify.apns.configured && app.pushToken != nil {
                                let label = notify.apns.mode == "relay" ? "Relay · E2E encrypted" : (notify.apns.e2e ? "Direct · E2E encrypted" : "APNs ready")
                                Text(label).foregroundStyle(Color.yardOk)
                            } else if notify.apns.configured {
                                Text(app.pushError == nil ? "Registering…" : "Device not registered").foregroundStyle(.secondary)
                            } else {
                                Text("Push relay / APNs not set up").foregroundStyle(.secondary)
                            }
                        }
                        Picker("Switch to iPhone after desktop idle", selection: Binding(
                            get: { notify.settings.desktopIdleSecs },
                            set: { yard.setNotifySettings(["desktopIdleSecs": .number(Double($0))]) }
                        )) {
                            Text("2 min").tag(120)
                            Text("5 min").tag(300)
                            Text("10 min").tag(600)
                            Text("15 min").tag(900)
                        }
                        Toggle("Approvals & questions", isOn: Binding(
                            get: { notify.settings.approvals },
                            set: { yard.setNotifySettings(["approvals": .bool($0), "questions": .bool($0)]) }
                        ))
                        Toggle("Agent needs you", isOn: Binding(
                            get: { notify.settings.agentNeedsYou },
                            set: { yard.setNotifySettings(["agentNeedsYou": .bool($0)]) }
                        ))
                        Toggle("Long turns", isOn: Binding(
                            get: { notify.settings.finished },
                            set: { yard.setNotifySettings(["finished": .bool($0)]) }
                        ))
                        Toggle("Failures", isOn: Binding(
                            get: { notify.settings.failed },
                            set: { yard.setNotifySettings(["failed": .bool($0)]) }
                        ))
                        Toggle("Slack approvals", isOn: Binding(
                            get: { notify.settings.slackAccess },
                            set: { yard.setNotifySettings(["slackAccess": .bool($0)]) }
                        ))
                        Toggle("Connector requests", isOn: Binding(
                            get: { notify.settings.connectors },
                            set: { yard.setNotifySettings(["connectors": .bool($0)]) }
                        ))
                        Button("Send test notification") {
                            testStatus = "Sending…"
                            Task { testStatus = await yard.testNotify() }
                        }
                        if let testStatus {
                            Text(testStatus).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                } header: {
                    Text("Notifications")
                } footer: {
                    Text("Notifies on this iPhone for sessions you're working on here, or once desktop goes idle. Long-press any notification to Allow, Deny, Retry, or Reply inline.")
                }
                Section("About") {
                    LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
                    LabeledContent("Build", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "")
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
            .onAppear { rate = Double(voice.rate) }
        }
    }
}
