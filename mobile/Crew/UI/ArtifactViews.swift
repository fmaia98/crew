import SwiftUI

private extension ArtifactReference {
    var presentation: (name: String, symbol: String) {
        switch kind {
        case "board": ("Board", "point.3.connected.trianglepath.dotted")
        case "mermaid": ("Mermaid", "arrow.triangle.branch")
        case "images": ("Images", "photo.on.rectangle")
        case "todo": ("Todo", "checklist")
        case "markdown": ("Markdown", "doc.text")
        case "design": ("Design", "rectangle.on.rectangle")
        default: ("Artifact", "square.stack")
        }
    }
}

struct ArtifactCard: View {
    let reference: ArtifactReference
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: reference.presentation.symbol)
                    .font(.body.weight(.medium))
                    .frame(width: 34, height: 34)
                    .background(.quaternary, in: RoundedRectangle(cornerRadius: 9))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(reference.title)
                        .font(.headline)
                        .lineLimit(2)
                    Text([reference.presentation.name, reference.preview].compactMap { $0 }.joined(separator: " · "))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Text("Open")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.accentColor)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(.primary)
            .padding(12)
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
            .contentShape(RoundedRectangle(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the artifact")
    }
}

struct ArtifactScreen: View {
    let reference: ArtifactReference
    let yard: Yard
    let openArtifact: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        if reference.kind == "images" {
            CanvasImageScreen(yard: yard, reference: reference)
        } else {
            detail
        }
    }

    private var detail: some View {
        NavigationStack {
            Group {
                if reference.kind == "todo" {
                    TodoScreen(yard: yard, reference: reference)
                } else if reference.kind == "mermaid" {
                    MermaidArtifactView(reference: reference, yard: yard, openArtifact: openArtifact)
                } else {
                    ContentUnavailableView(
                        "Open on desktop",
                        systemImage: reference.presentation.symbol,
                        description: Text("Open this \(reference.presentation.name.lowercased()) artifact from the same conversation in Crew on your desktop.")
                    )
                }
            }
            .navigationTitle(reference.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
            }
        }
    }
}
