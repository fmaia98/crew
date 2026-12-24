import SwiftUI

struct ImageMarkupToolbar: View {
    @Binding var tool: ImageMarkupTool
    @Binding var color: ImageMarkupColor
    let canUndo: Bool
    let undo: () -> Void

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 2) {
                ForEach(ImageMarkupTool.allCases) { item in
                    Button {
                        tool = item
                    } label: {
                        Image(systemName: item.symbol)
                            .frame(width: 40, height: 44)
                            .foregroundStyle(tool == item ? Color.black : Color.white)
                            .background(tool == item ? Color.white : .clear, in: Circle())
                    }
                    .accessibilityLabel(item.label)
                    .accessibilityAddTraits(tool == item ? .isSelected : [])
                }
                Divider().frame(height: 24)
                ForEach(ImageMarkupColor.allCases) { item in
                    Button {
                        color = item
                    } label: {
                        Circle()
                            .fill(Color(uiColor: item.color))
                            .frame(width: 23, height: 23)
                            .overlay {
                                Circle().strokeBorder(.white, lineWidth: color == item ? 2 : 0)
                            }
                            .frame(width: 28, height: 44)
                    }
                    .accessibilityLabel(item.rawValue.capitalized)
                    .accessibilityAddTraits(color == item ? .isSelected : [])
                }
                Button("Undo", systemImage: "arrow.uturn.backward", action: undo)
                    .labelStyle(.iconOnly)
                    .frame(width: 38, height: 44)
                    .foregroundStyle(canUndo ? Color.white : Color.secondary)
                    .disabled(!canUndo)
            }
            .padding(.horizontal, 4)
        }
        .scrollIndicators(.hidden)
        .frame(height: 48)
        .buttonStyle(.plain)
        .background(.white.opacity(0.13), in: Capsule())
        .padding(.horizontal, 16)
    }
}
