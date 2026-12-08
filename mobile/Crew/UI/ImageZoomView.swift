import SwiftUI
import UIKit

final class CanvasBitmap {
    let image: UIImage
    let pixelSize: CGSize

    init(image: UIImage, pixelSize: CGSize) {
        self.image = image
        self.pixelSize = pixelSize
    }
}

struct ImageZoomCommand: Equatable {
    enum Preset: Equatable { case fit, actualSize }

    var preset: Preset = .fit
    var sequence = 0
}

struct ImageMarkupInput {
    let tool: ImageMarkupTool
    let color: ImageMarkupColor
    let marks: [ImageMark]
    let add: (ImageMark) -> Void
    let placeText: (CGPoint) -> Void
}

/// Both pictures and the markup share a zooming view so they stay registered while panning.
struct ImageZoomView: UIViewRepresentable {
    let image: CanvasBitmap
    let label: String
    let comparison: UIImage?
    let fraction: Double
    let zoom: ImageZoomCommand
    let markup: ImageMarkupInput

    func makeUIView(context: Context) -> ImageViewport {
        ImageViewport(frame: .zero)
    }

    func updateUIView(_ view: ImageViewport, context: Context) {
        view.show(image, comparison: comparison, fraction: fraction)
        view.applyZoom(zoom)
        view.showMarkup(markup)
        view.accessibilityLabel = label
    }
}

final class ImageViewport: UIScrollView, UIScrollViewDelegate {
    private let canvas = UIView()
    private let primary = UIImageView()
    private let overlay = UIImageView()
    private let reveal = CALayer()
    private let divider = UIView()
    private let marks = MarkupOverlay()
    private lazy var drawing = UIPanGestureRecognizer(target: self, action: #selector(drawMark))
    private lazy var placement = UITapGestureRecognizer(target: self, action: #selector(placeMark))
    private var pixels: CGSize = .zero
    private var lastSize = CGSize.zero
    private var fraction = 0.5
    private var actualScale: CGFloat = 1
    private var command = ImageZoomCommand()
    private var markup: ImageMarkupInput?

    override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        contentInsetAdjustmentBehavior = .never
        showsVerticalScrollIndicator = false
        showsHorizontalScrollIndicator = false
        minimumZoomScale = 1
        maximumZoomScale = 8
        isAccessibilityElement = true
        accessibilityIdentifier = "canvas-image-stage"
        accessibilityValue = "100%"
        backgroundColor = .black
        canvas.clipsToBounds = true
        addSubview(canvas)
        for view in [primary, overlay] {
            view.contentMode = .scaleAspectFit
            canvas.addSubview(view)
        }
        overlay.backgroundColor = .black
        overlay.layer.mask = reveal
        reveal.backgroundColor = UIColor.black.cgColor
        divider.backgroundColor = .white
        divider.isUserInteractionEnabled = false
        canvas.addSubview(divider)
        canvas.addSubview(marks)
        marks.backgroundColor = .clear
        marks.contentMode = .redraw
        marks.isUserInteractionEnabled = false
        drawing.maximumNumberOfTouches = 1
        drawing.isEnabled = false
        placement.isEnabled = false
        canvas.addGestureRecognizer(drawing)
        canvas.addGestureRecognizer(placement)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    func show(_ bitmap: CanvasBitmap, comparison: UIImage?, fraction: Double) {
        let changed = primary.image !== bitmap.image
        pixels = bitmap.pixelSize
        primary.image = bitmap.image
        overlay.image = comparison
        overlay.isHidden = comparison == nil
        divider.isHidden = comparison == nil
        self.fraction = fraction
        if changed { fitImage() }
        layoutComparison()
    }

    func showMarkup(_ input: ImageMarkupInput) {
        markup = input
        drawing.isEnabled = input.tool != .pan && input.tool != .text
        placement.isEnabled = input.tool == .text || input.tool == .pen
        panGestureRecognizer.minimumNumberOfTouches = input.tool == .pan ? 1 : 2
        marks.strokes = input.marks
    }

    func applyZoom(_ command: ImageZoomCommand) {
        guard self.command != command else { return }
        self.command = command
        resetZoom()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if bounds.size != lastSize {
            lastSize = bounds.size
            fitImage()
        }
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { canvas }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        accessibilityValue = "\(Int((zoomScale * 100).rounded()))%"
        centerImage()
        layoutComparison()
    }

    private func fitImage() {
        guard pixels.width > 0, pixels.height > 0,
              bounds.width > 0, bounds.height > 0 else { return }
        setZoomScale(1, animated: false)
        let displayScale = max(1, traitCollection.displayScale)
        let native = CGSize(width: pixels.width / displayScale, height: pixels.height / displayScale)
        let fit = min(bounds.width / native.width, bounds.height / native.height, 1)
        actualScale = 1 / fit
        maximumZoomScale = max(8, actualScale)
        canvas.frame = CGRect(origin: .zero, size: CGSize(width: native.width * fit, height: native.height * fit))
        primary.frame = canvas.bounds
        overlay.frame = canvas.bounds
        marks.frame = canvas.bounds
        contentSize = canvas.bounds.size
        resetZoom()
        layoutComparison()
    }

    private func resetZoom() {
        setZoomScale(command.preset == .fit ? 1 : actualScale, animated: false)
        centerImage()
        setContentOffset(CGPoint(
            x: (contentSize.width - bounds.width) / 2,
            y: (contentSize.height - bounds.height) / 2
        ), animated: false)
    }

    private func centerImage() {
        let x = max(0, (bounds.width - contentSize.width) / 2)
        let y = max(0, (bounds.height - contentSize.height) / 2)
        contentInset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
    }

    private func layoutComparison() {
        let edge = canvas.bounds.width * CGFloat(fraction)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        reveal.frame = CGRect(x: 0, y: 0, width: edge, height: canvas.bounds.height)
        divider.frame = CGRect(x: edge, y: 0, width: 2 / zoomScale, height: canvas.bounds.height)
        CATransaction.commit()
    }

    @objc private func drawMark(_ gesture: UIPanGestureRecognizer) {
        guard let markup, canvas.bounds.width > 0, canvas.bounds.height > 0 else { return }
        let point = gesture.location(in: canvas)
        switch gesture.state {
        case .began:
            let translation = gesture.translation(in: canvas)
            let start = CGPoint(x: point.x - translation.x, y: point.y - translation.y)
            marks.active = ImageMark(tool: markup.tool, color: markup.color, points: [normalized(start), normalized(point)])
        case .changed, .ended:
            guard var mark = marks.active else { return }
            let end = normalized(point)
            if mark.tool == .pen { mark.points.append(end) }
            else { mark.points = [mark.points[0], end] }
            if gesture.state == .ended {
                marks.active = nil
                markup.add(mark)
            } else {
                marks.active = mark
            }
        case .cancelled, .failed:
            marks.active = nil
        default:
            break
        }
    }

    @objc private func placeMark(_ gesture: UITapGestureRecognizer) {
        guard let markup, canvas.bounds.width > 0, canvas.bounds.height > 0 else { return }
        let point = normalized(gesture.location(in: canvas))
        if markup.tool == .text {
            markup.placeText(point)
        } else if markup.tool == .pen {
            markup.add(ImageMark(tool: .pen, color: markup.color, points: [point]))
        }
    }

    private func normalized(_ point: CGPoint) -> CGPoint {
        CGPoint(x: max(0, min(1, point.x / canvas.bounds.width)), y: max(0, min(1, point.y / canvas.bounds.height)))
    }
}

private final class MarkupOverlay: UIView {
    var strokes: [ImageMark] = [] {
        didSet { if strokes != oldValue { setNeedsDisplay() } }
    }
    var active: ImageMark? {
        didSet { setNeedsDisplay() }
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        for mark in strokes { mark.draw(in: context, size: bounds.size) }
        active?.draw(in: context, size: bounds.size)
    }
}
