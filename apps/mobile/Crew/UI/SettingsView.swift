import SwiftUI

struct SettingsView: View {
    let yard: Yard
    @Environment(AppModel.self) private var app
    @Environment(VoiceController.self) private var voice
    @Environment(\.dismiss) private var dismiss
    @State private var rate: Double = 1

    var body: some View {
        NavigationStack {
            List {
                Section("Servers") {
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
                    Text("Pause to send a voice message. Only text reaches your host. Answer approvals on screen.")
                }
                Section {
                    Toggle("Notify me", isOn: Binding(get: { app.notify }, set: { on in Task { await app.setNotify(on) } }))
                    if yard.pushAvailable && app.notify && !app.notificationsDenied {
                        Toggle("Background alerts", isOn: Binding(get: { app.backgroundAlerts }, set: { on in
                            Task { await app.setBackgroundAlerts(on) }
                        }))
                    }
                    if app.notify && !app.notificationsDenied {
                        Toggle("Show mate or session name", isOn: Binding(
                            get: { app.showAlertNames }, set: { app.showAlertNames = $0 }
                        ))
                        .disabled(app.backgroundAlerts && yard.link != .online)
                    }
                    if app.notificationsDenied, let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                        Link("Allow notifications in iPhone Settings", destination: url)
                    }
                } header: {
                    Text("Notifications")
                } footer: {
                    if yard.pushRegistered && app.notify && app.backgroundAlerts && !app.notificationsDenied {
                        Text(app.showAlertNames
                            ? "Apple push is on. Alerts include the mate’s name or session title, which may contain your first message. Replies and approval details stay in Crew."
                            : "Apple push is on. Alerts show the event and any action needed. Names and replies stay in Crew.")
                    } else if yard.pushAvailable {
                        Text("Background alerts share this device’s push token with this host. Without them, Crew checks for updates while connected and on reconnect.")
                    } else {
                        Text("This host has local alerts only. Crew checks for approvals, errors and finished turns while connected and when you reconnect.")
                    }
                }
                Section("About") {
                    LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
                    LabeledContent("Build", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "")
                }
            }
            .crewList()
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
            .task { await app.refreshNotificationPermission() }
            .onAppear { rate = Double(voice.rate) }
        }
    }
}
