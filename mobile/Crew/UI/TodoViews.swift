import SwiftUI

struct TodoProgressLine: View {
    let reference: ArtifactReference
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "checklist")
                    .foregroundStyle(Color.accentColor)
                    .accessibilityHidden(true)
                Text(reference.title)
                    .fontWeight(.medium)
                    .lineLimit(1)
                Spacer(minLength: 0)
                if let summary = reference.summary {
                    Text(summary)
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                }
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
            }
            .font(.subheadline)
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the plan")
        .accessibilityIdentifier("todo-progress")
    }
}

struct TodoScreen: View {
    let yard: Yard
    let reference: ArtifactReference
    @State private var artifact: CanvasArtifact?
    @State private var loadError: String?
    @State private var editError: String?
    @State private var loading = true
    @State private var saving = false
    @State private var entry = ""

    private var current: (reference: ArtifactReference, pending: Bool) {
        for item in yard.items(reference.sessionId) {
            if case .artifact(_, let latest, let pending) = item, latest.id == reference.id {
                return (latest, pending != nil)
            }
        }
        return (reference, false)
    }

    var body: some View {
        let current = current
        Group {
            if let artifact, let plan = TodoPlan(artifact) {
                checklist(plan, revision: artifact.reference, pending: current.pending)
                    .disabled(saving || artifact.reference != current.reference)
            } else if loading {
                ProgressView("Loading plan")
            } else {
                ContentUnavailableView {
                    Label("Couldn’t load plan", systemImage: "checklist")
                } description: {
                    Text(loadError ?? "The plan data couldn’t be read.")
                } actions: {
                    Button("Retry") { Task { await load(current.reference) } }
                }
            }
        }
        .task(id: current.reference) { await load(current.reference) }
        .alert("Couldn’t update plan", isPresented: Binding(
            get: { editError != nil },
            set: { if !$0 { editError = nil } }
        )) {
            Button("OK") { editError = nil }
        } message: {
            Text(editError ?? "")
        }
    }

    private func checklist(_ plan: TodoPlan, revision: ArtifactReference, pending: Bool) -> some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text("\(plan.completed) of \(plan.steps.count) complete")
                        .font(.subheadline.weight(.semibold))
                    if !plan.steps.isEmpty {
                        ProgressView(value: Double(plan.completed), total: Double(plan.steps.count))
                            .accessibilityHidden(true)
                    }
                }
                .padding(.vertical, 4)
                if plan.steps.isEmpty {
                    Text("No plan items yet").foregroundStyle(.secondary)
                }
                ForEach(plan.steps) { step in
                    row(step) { status in
                        guard let patch = plan.statusPatch(for: step.id, status: status) else { return }
                        Task { await save(revision, patch: patch, change: "marked “\(step.text)” \(status.label.lowercased())") }
                    }
                }
                HStack {
                    TextField("Add a step", text: $entry)
                        .submitLabel(.done)
                        .onSubmit { addStep(to: plan, revision: revision) }
                    Button("Add step", systemImage: "plus.circle.fill") { addStep(to: plan, revision: revision) }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.borderless)
                        .disabled(entry.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            if pending {
                Section {
                    Text("Your edits are queued for the next turn.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Button("Send now") { Task { await save(revision, patch: plan.unchangedPatch, sendNow: true) } }
                }
            }
        }
        .listStyle(.insetGrouped)
    }

    private func row(_ step: TodoStep, setStatus: @escaping (TodoStatus) -> Void) -> some View {
        let next: TodoStatus = step.status == .done ? .pending : .done
        return HStack(alignment: .center, spacing: 10) {
            Button {
                setStatus(next)
            } label: {
                Image(systemName: step.status.symbol)
                    .font(.title3)
                    .foregroundStyle(step.status.tint)
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Mark \(step.text) \(next.label.lowercased())")
            VStack(alignment: .leading, spacing: 3) {
                Text(step.text)
                    .foregroundStyle(step.status == .done ? Color.secondary : Color.primary)
                    .strikethrough(step.status == .done)
                if let detail = step.detail, !detail.isEmpty {
                    Text(detail)
                        .font(.footnote)
                        .foregroundStyle(step.status == .blocked ? Color.orange : Color.secondary)
                }
            }
            Spacer(minLength: 0)
            Menu {
                ForEach(TodoStatus.allCases, id: \.self) { status in
                    Button {
                        setStatus(status)
                    } label: {
                        if step.status == status {
                            Label(status.label, systemImage: "checkmark")
                        } else {
                            Text(status.label)
                        }
                    }
                }
            } label: {
                HStack(spacing: 4) {
                    Text(step.status.label)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption2)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(minHeight: 44)
            }
            .accessibilityLabel("Status for \(step.text)")
            .accessibilityValue(step.status.label)
        }
    }

    private func load(_ revision: ArtifactReference) async {
        loading = true
        loadError = nil
        let result = await yard.loadArtifact(revision)
        guard !Task.isCancelled, revision == current.reference else { return }
        loading = false
        switch result {
        case .success(let loaded):
            artifact = loaded
        case .failure(let error):
            artifact = nil
            loadError = error.message
        }
    }

    private func addStep(to plan: TodoPlan, revision: ArtifactReference) {
        let text = String(entry.trimmingCharacters(in: .whitespacesAndNewlines).prefix(500))
        guard !text.isEmpty else { return }
        let submitted = entry
        Task {
            if await save(revision, patch: plan.addPatch(text), change: "added “\(text)”"), entry == submitted {
                entry = ""
            }
        }
    }

    @discardableResult
    private func save(_ revision: ArtifactReference, patch: [String: JSON], change: String? = nil, sendNow: Bool = false) async -> Bool {
        guard !saving, revision == current.reference else { return false }
        saving = true
        defer { saving = false }
        switch await yard.editArtifact(revision, patch: patch, change: change, sendNow: sendNow) {
        case .success: return true
        case .failure(let error):
            editError = error.message
            return false
        }
    }
}

private extension TodoStatus {
    var symbol: String {
        switch self {
        case .pending: "circle"
        case .inProgress: "circle.lefthalf.filled"
        case .done: "checkmark.circle.fill"
        case .blocked: "exclamationmark.circle.fill"
        }
    }

    var tint: Color {
        switch self {
        case .pending: .secondary
        case .inProgress: .accentColor
        case .done: .green
        case .blocked: .orange
        }
    }
}
