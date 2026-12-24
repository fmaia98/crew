import ImageIO
import SwiftUI
import UIKit

struct CanvasImageScreen: View {
    let yard: Yard
    let reference: ArtifactReference
    @Environment(\.dismiss) private var dismiss
    @State private var result: Result<[CanvasImage], YardError>?
    @State private var attempt = 0

    var body: some View {
        Group {
            switch result {
            case .success(let images) where !images.isEmpty:
                CanvasImageGallery(yard: yard, sessionId: reference.sessionId, images: images, close: { dismiss() })
            case .success:
                message("No images yet", detail: "Images in this session will appear here.", symbol: "photo")
            case .failure(let error):
                message("Couldn’t open images", detail: error.message, symbol: "photo.badge.exclamationmark", retry: true)
            case nil:
                message("Loading images", detail: nil, symbol: "photo")
            }
        }
        .background(Color.black.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .task(id: attempt) {
            result = nil
            let reply = await yard.loadArtifact(reference)
            guard !Task.isCancelled else { return }
            result = reply.map { CanvasImage.gallery(artifact: $0, thread: yard.items(reference.sessionId)) }
        }
    }

    private func message(_ title: String, detail: String?, symbol: String, retry: Bool = false) -> some View {
        VStack {
            HStack {
                Button("Close", systemImage: "xmark") { dismiss() }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.glass)
                Spacer()
            }
            .padding()
            if let detail {
                ContentUnavailableView {
                    Label(title, systemImage: symbol)
                } description: {
                    Text(detail)
                } actions: {
                    if retry { Button("Retry") { attempt += 1 } }
                }
            } else {
                ProgressView(title).frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }
}

private struct CanvasImageGallery: View {
    let yard: Yard
    let sessionId: String
    let images: [CanvasImage]
    let close: () -> Void
    @State private var pictures: ImagePictures
    @State private var selected = 0
    @State private var comparison: Int?
    @State private var fraction = 0.5
    @State private var zoom = ImageZoomCommand()
    @State private var editing = false
    @State private var tool = ImageMarkupTool.pen
    @State private var color = ImageMarkupColor.red
    @State private var layers: [String: [ImageMark]] = [:]
    @State private var placingText = false
    @State private var textPoint = CGPoint.zero
    @State private var text = ""
    @State private var sending = false
    @State private var sent = false
    @State private var sendError: String?

    init(yard: Yard, sessionId: String, images: [CanvasImage], close: @escaping () -> Void) {
        self.yard = yard
        self.sessionId = sessionId
        self.images = images
        self.close = close
        _pictures = State(initialValue: ImagePictures(yard: yard, sessionId: sessionId))
    }

    var body: some View {
        let image = images[selected]
        let other = comparison.map { images[$0] }
        let marks = layers[image.id, default: []]
        let markup = ImageMarkupInput(
            tool: editing ? tool : .pan, color: color, marks: marks,
            add: { layers[image.id, default: []].append($0); sent = false },
            placeText: { point in
                textPoint = point
                text = ""
                placingText = true
            }
        )
        VStack(spacing: 0) {
            header(image, comparing: other != nil)
            ImageStage(pictures: pictures, image: image, comparison: other, fraction: fraction, zoom: zoom, markup: markup) { primary, alternate in
                if let other { comparisonSlider(image, other: other) }
                zoomControls
                filmstrip
                if editing {
                    ImageMarkupToolbar(tool: $tool, color: $color, canUndo: !marks.isEmpty) {
                        layers[image.id]?.removeLast()
                        sent = false
                    }
                    sendButton(image, primary: primary, comparison: alternate, marks: marks)
                }
            }
        }
        .disabled(sending)
        .alert("Add text", isPresented: $placingText) {
            TextField("Label", text: $text)
            Button("Place") {
                let label = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
                if !label.isEmpty {
                    markup.add(ImageMark(tool: .text, color: color, points: [textPoint], text: label))
                }
            }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Couldn’t send markup", isPresented: Binding(
            get: { sendError != nil },
            set: { if !$0 { sendError = nil } }
        )) {
            Button("OK") { sendError = nil }
        } message: {
            Text(sendError ?? "")
        }
    }

    private func header(_ image: CanvasImage, comparing: Bool) -> some View {
        HStack(spacing: 12) {
            Button("Close", systemImage: "xmark", action: close)
                .labelStyle(.iconOnly)
                .buttonStyle(.glass)
            VStack(spacing: 3) {
                Text(image.name)
                    .font(.headline)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .accessibilityIdentifier("canvas-image-name")
                Text("\(selected + 1) of \(images.count)")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            if images.count > 1 {
                Button(comparing ? "Close comparison" : "Compare images", systemImage: "rectangle.split.2x1") {
                    fraction = 0.5
                    comparison = comparing ? nil : (selected == 0 ? 1 : selected - 1)
                    sent = false
                }
                .labelStyle(.iconOnly)
                .buttonStyle(.glass)
                .accessibilityIdentifier("canvas-image-compare")
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private var zoomControls: some View {
        HStack(spacing: 8) {
            Button("Fit") { zoom = ImageZoomCommand(preset: .fit, sequence: zoom.sequence + 1) }
            Button("1:1") { zoom = ImageZoomCommand(preset: .actualSize, sequence: zoom.sequence + 1) }
                .accessibilityLabel("Actual size")
            Spacer()
            Button(editing ? "Done" : "Markup", systemImage: editing ? "checkmark" : "pencil.tip") {
                editing.toggle()
            }
        }
        .font(.subheadline)
        .buttonStyle(.glass)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
    }

    private func comparisonSlider(_ image: CanvasImage, other: CanvasImage) -> some View {
        VStack(spacing: 2) {
            HStack {
                Text(other.name).lineLimit(1)
                Spacer(minLength: 12)
                Text(image.name).lineLimit(1)
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            Slider(value: $fraction, in: 0...1)
                .tint(.white)
                .accessibilityLabel("Comparison")
                .accessibilityValue(Text("\(Int(fraction * 100)) percent"))
                .accessibilityIdentifier("canvas-image-slider")
                .onChange(of: fraction) { sent = false }
        }
        .padding(.horizontal, 16)
    }

    private var filmstrip: some View {
        ScrollView(.horizontal) {
            LazyHStack(spacing: 8) {
                ForEach(images.indices, id: \.self) { index in
                    let item = images[index]
                    Button {
                        if comparison == nil {
                            selected = index
                            zoom = ImageZoomCommand()
                        } else if index != selected {
                            comparison = index
                            fraction = 0.5
                        }
                        sent = false
                    } label: {
                        ImageThumbnail(pictures: pictures, image: item)
                            .overlay {
                                RoundedRectangle(cornerRadius: 9)
                                    .strokeBorder(index == selected ? .white : index == comparison ? Color.accentColor : .clear, lineWidth: 2)
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(item.name)
                    .accessibilityAddTraits(index == selected ? .isSelected : [])
                    .accessibilityValue(index == comparison ? "Comparison image" : "")
                }
            }
            .padding(.horizontal, 16)
        }
        .scrollIndicators(.hidden)
        .frame(height: 88)
    }

    private var recipient: String {
        guard let session = yard.sessions[sessionId] else { return "agent" }
        return yard.agentOf(session)?.name ?? session.engine.name
    }

    private func sendButton(_ image: CanvasImage, primary: CanvasBitmap?, comparison other: CanvasBitmap?, marks: [ImageMark]) -> some View {
        VStack(spacing: 3) {
            Button {
                guard let primary else { return }
                Task { await send(image.name, primary: primary.image, comparison: other?.image, marks: marks) }
            } label: {
                Label(sending ? "Sending…" : "Send to \(recipient) with markup", systemImage: "paperplane")
                    .fontWeight(.semibold)
                    .frame(maxWidth: .infinity, minHeight: 32)
            }
            .buttonStyle(.glassProminent)
            .tint(.white)
            .foregroundStyle(.black)
            .disabled(marks.isEmpty || primary == nil || (comparison != nil && other == nil) || yard.link != .online)
            .accessibilityIdentifier("canvas-image-send-markup")
            if sent {
                Text("Marked image sent").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
    }

    private func send(_ name: String, primary: UIImage, comparison: UIImage?, marks: [ImageMark]) async {
        guard !sending else { return }
        sending = true
        sent = false
        defer { sending = false }
        guard let png = CanvasImageMarkup.flattenedPNG(image: primary, comparison: comparison, fraction: fraction, marks: marks) else {
            sendError = "The marked image couldn’t be encoded."
            return
        }
        switch await yard.sendImageMarkup(png, imageName: name, sessionId: sessionId) {
        case .success:
            sent = true
        case .failure(let error):
            sendError = error.message
        }
    }
}

private struct ImageStage<Controls: View>: View {
    let pictures: ImagePictures
    let image: CanvasImage
    let comparison: CanvasImage?
    let fraction: Double
    let zoom: ImageZoomCommand
    let markup: ImageMarkupInput
    @ViewBuilder let controls: (CanvasBitmap?, CanvasBitmap?) -> Controls
    @State private var primary: Result<CanvasBitmap, YardError>?
    @State private var alternate: Result<CanvasBitmap, YardError>?
    @State private var primaryID: String?
    @State private var comparedID: String?
    @State private var retry = 0

    var body: some View {
        VStack(spacing: 0) {
            stage
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            controls(bitmap(primary, for: primaryID, current: image.id), alternateBitmap)
        }
        .task(id: PictureRequest(id: image.id, retry: retry)) {
            primary = nil
            let result = await pictures.load(image, maxDimension: 2800)
            guard !Task.isCancelled else { return }
            primaryID = image.id
            primary = result
        }
        .task(id: PictureRequest(id: comparison?.id, retry: retry)) {
            alternate = nil
            guard let comparison else { return }
            let result = await pictures.load(comparison, maxDimension: 2800)
            guard !Task.isCancelled else { return }
            comparedID = comparison.id
            alternate = result
        }
    }

    @ViewBuilder private var stage: some View {
        switch primaryID == image.id ? primary : nil {
        case .success(let bitmap):
            ImageZoomView(image: bitmap, label: image.name, comparison: alternateBitmap?.image,
                          fraction: fraction, zoom: zoom, markup: markup)
                .id(image.id)
                .overlay(alignment: .bottom) {
                    if comparison != nil {
                        if comparedID != comparison?.id || alternate == nil {
                            ProgressView().padding(10).background(.regularMaterial, in: Capsule())
                        } else if case .failure(let error) = alternate {
                            failure(error.message)
                        }
                    }
                }
        case .failure(let error):
            failure(error.message)
        case nil:
            ProgressView("Loading image")
        }
    }

    private var alternateBitmap: CanvasBitmap? {
        bitmap(alternate, for: comparedID, current: comparison?.id)
    }

    private func bitmap(_ result: Result<CanvasBitmap, YardError>?, for id: String?, current: String?) -> CanvasBitmap? {
        guard id == current, case .success(let bitmap) = result else { return nil }
        return bitmap
    }

    private func failure(_ detail: String) -> some View {
        VStack(spacing: 8) {
            Text(detail).font(.footnote).multilineTextAlignment(.center)
            Button("Retry") { retry += 1 }
                .buttonStyle(.bordered)
        }
        .padding(12)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
        .padding(8)
    }

    private struct PictureRequest: Equatable {
        let id: String?
        let retry: Int
    }
}

private struct ImageThumbnail: View {
    let pictures: ImagePictures
    let image: CanvasImage
    @State private var thumbnail: UIImage?

    var body: some View {
        VStack(spacing: 0) {
            Group {
                if let thumbnail {
                    Image(uiImage: thumbnail)
                        .resizable()
                        .scaledToFill()
                } else {
                    Image(systemName: "photo")
                        .font(.title3)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .frame(width: 88, height: 52)
            .clipped()
            Text(image.name)
                .font(.caption2)
                .lineLimit(1)
                .truncationMode(.middle)
                .padding(.horizontal, 5)
                .frame(width: 88, height: 20)
        }
        .background(.white.opacity(0.13), in: RoundedRectangle(cornerRadius: 9))
        .clipShape(RoundedRectangle(cornerRadius: 9))
        .task(id: image.id) {
            let result = await pictures.load(image, maxDimension: 180)
            if !Task.isCancelled, case .success(let bitmap) = result { thumbnail = bitmap.image }
        }
    }
}

@MainActor
private final class ImagePictures {
    private let yard: Yard
    private let sessionId: String
    private let bytes = NSCache<NSString, NSData>()
    private let bitmaps = NSCache<NSString, CanvasBitmap>()
    private var loading: [String: Task<Result<Data, YardError>, Never>] = [:]

    init(yard: Yard, sessionId: String) {
        self.yard = yard
        self.sessionId = sessionId
        bytes.totalCostLimit = 20 * 1024 * 1024
        bitmaps.totalCostLimit = 48 * 1024 * 1024
    }

    func load(_ image: CanvasImage, maxDimension: Int) async -> Result<CanvasBitmap, YardError> {
        let key = "\(maxDimension):\(image.id)" as NSString
        if let bitmap = bitmaps.object(forKey: key) { return .success(bitmap) }
        let result = await imageData(image)
        return result.flatMap { data in
            let options = [kCGImageSourceShouldCache: false] as CFDictionary
            let size: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: maxDimension,
            ]
            guard let source = CGImageSourceCreateWithData(data as CFData, options),
                  let rendered = CGImageSourceCreateThumbnailAtIndex(source, 0, size as CFDictionary) else {
                return .failure(YardError("This image format couldn’t be displayed on iPhone."))
            }
            let pixelSize = Self.pixelSize(source, fallback: CGSize(width: rendered.width, height: rendered.height))
            let bitmap = CanvasBitmap(image: UIImage(cgImage: rendered), pixelSize: pixelSize)
            bitmaps.setObject(bitmap, forKey: key, cost: rendered.bytesPerRow * rendered.height)
            return .success(bitmap)
        }
    }

    private static func pixelSize(_ source: CGImageSource, fallback: CGSize) -> CGSize {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any],
              let width = properties[kCGImagePropertyPixelWidth as String] as? NSNumber, width.doubleValue > 0,
              let height = properties[kCGImagePropertyPixelHeight as String] as? NSNumber, height.doubleValue > 0 else { return fallback }
        let orientation = properties[kCGImagePropertyOrientation as String] as? NSNumber
        if let orientation, (5...8).contains(orientation.intValue) {
            return CGSize(width: height.doubleValue, height: width.doubleValue)
        }
        return CGSize(width: width.doubleValue, height: height.doubleValue)
    }

    private func imageData(_ image: CanvasImage) async -> Result<Data, YardError> {
        let key = image.id as NSString
        if let data = bytes.object(forKey: key) { return .success(data as Data) }
        if let pending = loading[image.id] { return await pending.value }
        let job = Task { await yard.canvasImageData(image, sessionId: sessionId) }
        loading[image.id] = job
        let result = await job.value
        if case .success(let data) = result { bytes.setObject(data as NSData, forKey: key, cost: data.count) }
        loading[image.id] = nil
        return result
    }
}
