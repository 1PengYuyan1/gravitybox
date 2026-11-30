import Cocoa
import QuartzCore

/// 一体式轻玻璃胶囊日期控件（含内嵌右侧微调箭头），点击主区通过原生 `NSPopover` 弹出 Apple 风格小日历。
final class DesignDatePicker: NSControl, NSPopoverDelegate {
    enum PickerRole {
        case single
        case rangeStart
        case rangeEnd
    }

    private enum HitZone: Equatable {
        case none
        case main
        case stepUp
        case stepDown
    }

    override var allowsVibrancy: Bool { false }
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { isEnabled }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    var calendar: Calendar = {
        var cal = Calendar(identifier: .gregorian)
        cal.locale = Locale(identifier: "en_US_POSIX")
        return cal
    }() {
        didSet {
            calendar.timeZone = timeZone
            updateDisplayStrings()
            calendarController?.reloadCalendar()
        }
    }

    var timeZone: TimeZone = .current {
        didSet {
            calendar.timeZone = timeZone
            isoFormatter.timeZone = timeZone
            updateDisplayStrings()
            calendarController?.reloadCalendar()
        }
    }

    var locale: Locale = Locale(identifier: "en_US_POSIX") {
        didSet {
            isoFormatter.locale = locale
            updateDisplayStrings()
        }
    }

    var dateValue: Date = Date() {
        didSet {
            if !calendar.isDate(oldValue, inSameDayAs: dateValue) {
                updateDisplayStrings()
                calendarController?.syncSelection(selectedDate: dateValue, moveMonthToSelection: true)
                needsDisplay = true
            }
        }
    }

    var minDate: Date? {
        didSet { calendarController?.reloadCalendar() }
    }

    var maxDate: Date? {
        didSet { calendarController?.reloadCalendar() }
    }

    var rangeStartDate: Date? {
        didSet {
            calendarController?.syncRange(start: rangeStartDate, end: rangeEndDate, role: pickerRole, isInvalid: isInvalid)
        }
    }

    var rangeEndDate: Date? {
        didSet {
            calendarController?.syncRange(start: rangeStartDate, end: rangeEndDate, role: pickerRole, isInvalid: isInvalid)
        }
    }

    var pickerRole: PickerRole = .single {
        didSet {
            calendarController?.syncRange(start: rangeStartDate, end: rangeEndDate, role: pickerRole, isInvalid: isInvalid)
        }
    }

    var isInvalid: Bool = false {
        didSet {
            if oldValue != isInvalid {
                needsDisplay = true
            }
            calendarController?.syncRange(start: rangeStartDate, end: rangeEndDate, role: pickerRole, isInvalid: isInvalid)
        }
    }

    override var isEnabled: Bool {
        didSet {
            if !isEnabled {
                stopRepeatTimer()
                dismissPopover()
                hoveredZone = .none
                pressedZone = .none
            }
            needsDisplay = true
        }
    }

    var onWillOpenPopover: (() -> Void)?

    private(set) var activePopover: NSPopover?
    private(set) var calendarController: DesignCalendarPopoverViewController?

    private static let stepperWidth: CGFloat = 22
    private var hoveredZone: HitZone = .none {
        didSet {
            if oldValue != hoveredZone {
                animateHover(hoveredZone != .none)
                needsDisplay = true
            }
        }
    }
    private var pressedZone: HitZone = .none {
        didSet {
            if oldValue != pressedZone {
                needsDisplay = true
            }
        }
    }

    private var trackingArea: NSTrackingArea?
    private let hoverMotion = DesignMotion()
    private var hoverProgress: CGFloat = 0
    private var repeatDelayTimer: Timer?
    private var repeatStepTimer: Timer?
    private var activeRepeatZone: HitZone = .none
    private var activeRepeatFlags: NSEvent.ModifierFlags = []
    private var lastRepeatModifiers: NSEvent.ModifierFlags = []

    private let isoFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        commonInit()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        commonInit()
    }

    private func commonInit() {
        focusRingType = .none
        translatesAutoresizingMaskIntoConstraints = false
        setContentHuggingPriority(.required, for: .horizontal)
        setContentCompressionResistancePriority(.required, for: .horizontal)
        setAccessibilityElement(true)
        setAccessibilityRole(.popUpButton)
        updateDisplayStrings()
    }

    deinit {
        hoverMotion.cancel()
        stopRepeatTimer()
        if let pop = activePopover, pop.isShown {
            pop.performClose(nil)
        }
    }

    override var intrinsicContentSize: NSSize {
        NSSize(width: 142, height: 26)
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window == nil {
            hoverMotion.cancel()
            stopRepeatTimer()
            dismissPopover()
            hoverProgress = 0
            hoveredZone = .none
            pressedZone = .none
        } else {
            updateTrackingAreas()
        }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsDisplay = true
    }

    override func becomeFirstResponder() -> Bool {
        let ok = super.becomeFirstResponder()
        needsDisplay = true
        return ok
    }

    override func resignFirstResponder() -> Bool {
        let ok = super.resignFirstResponder()
        needsDisplay = true
        return ok
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let area = trackingArea {
            removeTrackingArea(area)
        }
        let area = NSTrackingArea(
            rect: .zero,
            options: [.mouseEnteredAndExited, .mouseMoved, .activeInKeyWindow, .inVisibleRect],
            owner: self
        )
        trackingArea = area
        addTrackingArea(area)
    }

    private func animateHover(_ active: Bool) {
        let target: CGFloat = (active && isEnabled) ? 1.0 : 0.0
        hoverMotion.animate(in: self, from: hoverProgress, to: target, curve: .hover, threshold: 0.01) { [weak self] val in
            self?.hoverProgress = val
            self?.needsDisplay = true
        }
    }

    private func hitZone(for point: NSPoint) -> HitZone {
        guard bounds.contains(point) else { return .none }
        let dividerX = bounds.maxX - Self.stepperWidth
        if point.x < dividerX {
            return .main
        }
        return point.y < bounds.midY ? .stepUp : .stepDown
    }

    override func mouseEntered(with event: NSEvent) {
        guard isEnabled else { return }
        let pt = convert(event.locationInWindow, from: nil)
        hoveredZone = hitZone(for: pt)
    }

    override func mouseMoved(with event: NSEvent) {
        guard isEnabled else { return }
        let pt = convert(event.locationInWindow, from: nil)
        hoveredZone = hitZone(for: pt)
    }

    override func mouseExited(with event: NSEvent) {
        hoveredZone = .none
    }

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        window?.makeFirstResponder(self)
        let pt = convert(event.locationInWindow, from: nil)
        let zone = hitZone(for: pt)
        guard zone != .none else { return }

        if zone == .main {
            pressedZone = .main
            togglePopover()
            pressedZone = .none
            return
        }

        // 右侧一体化微调箭头：点击立即步进 + 支持长按连发
        pressedZone = zone
        activeRepeatZone = zone
        activeRepeatFlags = event.modifierFlags
        lastRepeatModifiers = event.modifierFlags
        performStep(for: zone, modifierFlags: event.modifierFlags)
        startRepeatTimer(for: zone)

        while let next = window?.nextEvent(matching: [.leftMouseDragged, .leftMouseUp, .flagsChanged]) {
            if next.type == .leftMouseUp {
                break
            }
            if next.type == .flagsChanged {
                activeRepeatFlags = next.modifierFlags
                lastRepeatModifiers = next.modifierFlags
                continue
            }
            let dragPt = convert(next.locationInWindow, from: nil)
            let insideZone = hitZone(for: dragPt) == zone
            pressedZone = insideZone ? zone : .none
            if !insideZone {
                stopRepeatTimer()
            } else if repeatDelayTimer == nil && repeatStepTimer == nil {
                startRepeatTimer(for: zone)
            }
        }
        stopRepeatTimer()
        pressedZone = .none
        let finalPt = window.map { convert($0.mouseLocationOutsideOfEventStream, from: nil) } ?? .zero
        hoveredZone = hitZone(for: finalPt)
    }

    override func keyDown(with event: NSEvent) {
        guard isEnabled else {
            super.keyDown(with: event)
            return
        }
        switch event.keyCode {
        case 49, 36, 76: // Space / Return / Enter
            togglePopover()
        case 53: // Esc
            if activePopover != nil {
                dismissPopover()
            } else {
                super.keyDown(with: event)
            }
        case 126: // Up
            performStep(for: .stepUp, modifierFlags: event.modifierFlags)
        case 125: // Down
            performStep(for: .stepDown, modifierFlags: event.modifierFlags)
        default:
            super.keyDown(with: event)
        }
    }

    private func startRepeatTimer(for zone: HitZone) {
        stopRepeatTimer()
        activeRepeatZone = zone
        let delay = Timer(timeInterval: 0.38, repeats: false) { [weak self] _ in
            guard let self, self.isEnabled, self.pressedZone == zone else { return }
            let step = Timer(timeInterval: 0.095, repeats: true) { [weak self] _ in
                guard let self, self.isEnabled, self.pressedZone == zone else {
                    self?.stopRepeatTimer()
                    return
                }
                self.performStep(for: zone, modifierFlags: self.lastRepeatModifiers)
            }
            self.repeatStepTimer = step
            RunLoop.main.add(step, forMode: .common)
        }
        repeatDelayTimer = delay
        RunLoop.main.add(delay, forMode: .common)
    }

    private func stopRepeatTimer() {
        repeatDelayTimer?.invalidate()
        repeatDelayTimer = nil
        repeatStepTimer?.invalidate()
        repeatStepTimer = nil
        activeRepeatZone = .none
    }

    private func performStep(for zone: HitZone, modifierFlags: NSEvent.ModifierFlags) {
        let dir = (zone == .stepUp) ? 1 : -1
        if modifierFlags.contains(.option) {
            stepMonth(by: dir, sendAction: true)
        } else if modifierFlags.contains(.shift) {
            stepDay(by: dir * 7, sendAction: true)
        } else {
            stepDay(by: dir, sendAction: true)
        }
    }

    func stepDay(by delta: Int, sendAction shouldSend: Bool = true) {
        let normalized = normalizedDay(dateValue)
        guard let next = calendar.date(byAdding: .day, value: delta, to: normalized) else { return }
        applySelectedDate(next, sendAction: shouldSend)
    }

    func stepMonth(by delta: Int, sendAction shouldSend: Bool = true) {
        let normalized = normalizedDay(dateValue)
        guard let next = calendar.date(byAdding: .month, value: delta, to: normalized) else { return }
        applySelectedDate(next, sendAction: shouldSend)
    }

    func applySelectedDate(_ rawDate: Date, sendAction shouldSend: Bool = true) {
        let clamped = clampDate(normalizedDay(rawDate))
        let changed = !calendar.isDate(dateValue, inSameDayAs: clamped)
        dateValue = clamped
        if shouldSend && changed, let action {
            NSApp.sendAction(action, to: target, from: self)
        }
    }

    func formattedDateString() -> String {
        isoFormatter.calendar = calendar
        isoFormatter.timeZone = timeZone
        isoFormatter.locale = locale
        return isoFormatter.string(from: dateValue)
    }

    private func updateDisplayStrings() {
        let dateText = formattedDateString()
        setAccessibilityValue(dateText)
        setAccessibilityHelp(L10n.t("usage.custom.open_calendar", fallback: "打开日历选择日期"))
        needsDisplay = true
    }

    fileprivate func normalizedDay(_ raw: Date) -> Date {
        let comps = calendar.dateComponents([.year, .month, .day], from: raw)
        var noon = DateComponents()
        noon.year = comps.year
        noon.month = comps.month
        noon.day = comps.day
        noon.hour = 12
        noon.minute = 0
        noon.second = 0
        return calendar.date(from: noon) ?? raw
    }

    fileprivate func clampDate(_ candidate: Date) -> Date {
        var result = candidate
        if let minDate {
            let minDay = normalizedDay(minDate)
            if result < minDay { result = minDay }
        }
        if let maxDate {
            let maxDay = normalizedDay(maxDate)
            if result > maxDay { result = maxDay }
        }
        return result
    }

    // MARK: - Popover Lifecycle
    func togglePopover() {
        if activePopover != nil {
            dismissPopover()
        } else {
            openPopover()
        }
    }

    func openPopover() {
        guard isEnabled else { return }
        onWillOpenPopover?()
        dismissPopover()

        let vc = DesignCalendarPopoverViewController(
            calendar: calendar,
            selectedDate: dateValue,
            minDate: minDate,
            maxDate: maxDate,
            rangeStartDate: rangeStartDate,
            rangeEndDate: rangeEndDate,
            pickerRole: pickerRole,
            isInvalid: isInvalid
        )
        vc.onSelectDate = { [weak self] picked in
            guard let self else { return }
            self.applySelectedDate(picked, sendAction: true)
            self.dismissPopover()
        }
        vc.onDismissRequested = { [weak self] in
            self?.dismissPopover()
        }
        vc.loadViewIfNeeded()

        let pop = NSPopover()
        pop.contentViewController = vc
        pop.behavior = .transient
        pop.animates = Design.shouldAnimate(in: self)
        pop.delegate = self
        if let explicitAppearance = window?.appearance {
            pop.appearance = explicitAppearance
        }

        calendarController = vc
        activePopover = pop
        needsDisplay = true

        #if NATIVE_UI_TEST
        let allowPopoverDisplay = !Assistant.headlessOffscreenUI
        #else
        let allowPopoverDisplay = true
        #endif
        if allowPopoverDisplay,
           let hostWindow = window,
           hostWindow.isVisible,
           bounds.width > 0,
           bounds.height > 0 {
            pop.show(relativeTo: bounds, of: self, preferredEdge: .maxY)
        }
    }

    func dismissPopover() {
        let existing = activePopover
        activePopover = nil
        calendarController = nil
        if let existing, existing.isShown {
            existing.performClose(nil)
        }
        needsDisplay = true
    }

    func popoverDidClose(_ notification: Notification) {
        guard let closed = notification.object as? NSPopover, closed === activePopover else { return }
        activePopover = nil
        calendarController = nil
        needsDisplay = true
    }

    // MARK: - Accessibility Actions
    override func accessibilityPerformPress() -> Bool {
        guard isEnabled else { return false }
        togglePopover()
        return true
    }

    override func accessibilityPerformIncrement() -> Bool {
        guard isEnabled else { return false }
        stepDay(by: 1, sendAction: true)
        return true
    }

    override func accessibilityPerformDecrement() -> Bool {
        guard isEnabled else { return false }
        stepDay(by: -1, sendAction: true)
        return true
    }

    // MARK: - Drawing (Apple HIG + GravityBox Frosted Capsule)
    override func draw(_ dirtyRect: NSRect) {
        let isDark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let focused = (window?.firstResponder === self) || (activePopover != nil)
        let cornerR: CGFloat = Design.Radius.control
        let pillRect = bounds.insetBy(dx: 0.75, dy: 0.75)
        guard pillRect.width > 16, pillRect.height > 8 else { return }
        let path = NSBezierPath(roundedRect: pillRect, xRadius: cornerR, yRadius: cornerR)

        let hp = isEnabled ? hoverProgress : 0
        let enableScale: CGFloat = isEnabled ? 1.0 : 0.48
        let mainPressed: CGFloat = (pressedZone == .main) ? 1.0 : 0.0

        // 1. 轻投影 + 轻玻璃双色垂直渐变（完全对齐 DesignPopUpCell.form / DesignButton）
        NSGraphicsContext.saveGraphicsState()
        if isEnabled {
            let shadow = NSShadow()
            shadow.shadowColor = isDark
                ? NSColor.black.withAlphaComponent(0.30 * (1.0 - 0.5 * mainPressed))
                : NSColor(srgbRed: 0.05, green: 0.08, blue: 0.16, alpha: (0.072 + 0.028 * hp) * (1.0 - 0.5 * mainPressed))
            shadow.shadowOffset = NSSize(width: 0, height: -1.0)
            shadow.shadowBlurRadius = 2.0
            shadow.set()
        }
        let baseFill = isDark
            ? NSColor.white.withAlphaComponent((0.095 + 0.04 * hp - 0.02 * mainPressed) * enableScale)
            : NSColor(srgbRed: 0.968, green: 0.974, blue: 0.990, alpha: (0.95 + 0.04 * hp - 0.05 * mainPressed) * enableScale)
        baseFill.setFill()
        path.fill()
        NSGraphicsContext.restoreGraphicsState()

        let topGlass = isDark
            ? NSColor.white.withAlphaComponent((0.128 + 0.042 * hp - 0.025 * mainPressed) * enableScale)
            : NSColor.white.withAlphaComponent((0.98 + 0.02 * hp - 0.06 * mainPressed) * enableScale)
        let botGlass = isDark
            ? NSColor.white.withAlphaComponent((0.075 + 0.03 * hp - 0.015 * mainPressed) * enableScale)
            : NSColor(srgbRed: 0.938, green: 0.948, blue: 0.974, alpha: (0.90 + 0.05 * hp) * enableScale)
        if let grad = NSGradient(starting: topGlass, ending: botGlass) {
            grad.draw(in: path, angle: -90)
        }

        // 2. 分区交互反馈（左主区柔和蓝雾 / 右上下微调半区独立亮面）
        let dividerX = pillRect.maxX - Self.stepperWidth
        let stepperRect = NSRect(x: dividerX, y: pillRect.minY, width: Self.stepperWidth, height: pillRect.height)

        if isEnabled {
            NSGraphicsContext.saveGraphicsState()
            path.addClip()

            if isInvalid {
                accessibleWarningColor().withAlphaComponent(isDark ? 0.075 : 0.045).setFill()
                pillRect.fill()
            } else if activePopover != nil {
                Design.blue.withAlphaComponent(isDark ? 0.14 : 0.065).setFill()
                NSRect(x: pillRect.minX, y: pillRect.minY, width: dividerX - pillRect.minX, height: pillRect.height).fill()
            } else if hoveredZone == .main || pressedZone == .main {
                let mainAlpha: CGFloat = pressedZone == .main ? (isDark ? 0.12 : 0.065) : (isDark ? 0.05 : 0.032)
                (pressedZone == .main ? Design.blue : (isDark ? NSColor.white : Design.blue)).withAlphaComponent(mainAlpha).setFill()
                NSRect(x: pillRect.minX, y: pillRect.minY, width: dividerX - pillRect.minX, height: pillRect.height).fill()
            }

            let upRect = NSRect(x: stepperRect.minX, y: stepperRect.minY, width: stepperRect.width, height: stepperRect.height / 2.0)
            if pressedZone == .stepUp {
                Design.blue.withAlphaComponent(isDark ? 0.24 : 0.13).setFill()
                upRect.fill()
            } else if hoveredZone == .stepUp {
                (isDark ? NSColor.white.withAlphaComponent(0.095) : NSColor.black.withAlphaComponent(0.048)).setFill()
                upRect.fill()
            }

            let downRect = NSRect(x: stepperRect.minX, y: stepperRect.midY, width: stepperRect.width, height: stepperRect.height / 2.0)
            if pressedZone == .stepDown {
                Design.blue.withAlphaComponent(isDark ? 0.24 : 0.13).setFill()
                downRect.fill()
            } else if hoveredZone == .stepDown {
                (isDark ? NSColor.white.withAlphaComponent(0.095) : NSColor.black.withAlphaComponent(0.048)).setFill()
                downRect.fill()
            }

            NSGraphicsContext.restoreGraphicsState()
        }

        // 3. 顶部高光倒角与焦点/警示描边
        if isEnabled {
            Design.drawSpecularBevel(in: pillRect, cornerRadius: cornerR, isDark: isDark)
        }

        if isInvalid && isEnabled {
            let warn = accessibleWarningColor()
            warn.withAlphaComponent(isDark ? 0.58 : 0.54).setStroke()
            path.lineWidth = focused ? 1.4 : 0.95
            path.stroke()
        } else if focused && isEnabled {
            let auraPath = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.4, dy: 0.4), xRadius: cornerR + 0.4, yRadius: cornerR + 0.4)
            Design.blue.withAlphaComponent(isDark ? 0.30 : 0.22).setStroke()
            auraPath.lineWidth = 2.0
            auraPath.stroke()
            Design.blue.withAlphaComponent(isDark ? 0.95 : 0.88).setStroke()
            path.lineWidth = 1.15
            path.stroke()
        } else {
            let strokeColor: NSColor
            if isEnabled && hp > 0.04 {
                strokeColor = isDark
                    ? NSColor.white.withAlphaComponent(0.14 + 0.07 * hp)
                    : Design.blue.withAlphaComponent(0.20 * hp + 0.085 * (1.0 - hp))
            } else {
                strokeColor = isDark
                    ? NSColor.white.withAlphaComponent(0.12 * enableScale)
                    : NSColor.black.withAlphaComponent(0.09 * enableScale)
            }
            strokeColor.setStroke()
            path.lineWidth = 0.75
            path.stroke()
        }

        // 4. 左侧日历图标与 yyyy-MM-dd 等宽数字
        let iconTint: NSColor
        if !isEnabled {
            iconTint = Design.secondary.withAlphaComponent(0.45)
        } else if isInvalid {
            iconTint = accessibleWarningColor()
        } else if activePopover != nil || window?.firstResponder === self {
            iconTint = Design.blue
        } else if hoveredZone == .main {
            iconTint = Design.primary
        } else {
            iconTint = Design.secondary
        }

        let iconBox: CGFloat = 12.5
        let iconX = pillRect.minX + 9.5
        var iconAdvance: CGFloat = 12.5 + 5.5
        if let calImg = NSImage(systemSymbolName: "calendar", accessibilityDescription: nil)?
            .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 11.5, weight: .regular)) {
            let rawSz = calImg.size
            let scale = (rawSz.width > 0 && rawSz.height > 0) ? min(iconBox / rawSz.width, iconBox / rawSz.height) : 1.0
            let iconW = max(4, round(rawSz.width * scale * 2.0) / 2.0)
            let iconH = max(4, round(rawSz.height * scale * 2.0) / 2.0)
            let iconY = round((pillRect.midY - iconH / 2.0) * 2.0) / 2.0
            let iconRect = NSRect(x: iconX, y: iconY, width: iconW, height: iconH)
            iconAdvance = iconW + 5.5
            if let cg = NSGraphicsContext.current?.cgContext {
                cg.saveGState()
                cg.beginTransparencyLayer(in: iconRect.insetBy(dx: -1, dy: -1), auxiliaryInfo: nil)
                calImg.draw(in: iconRect, from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: [.interpolation: NSNumber(value: NSImageInterpolation.high.rawValue)])
                cg.setBlendMode(.sourceAtop)
                iconTint.setFill()
                cg.fill(iconRect.insetBy(dx: -1, dy: -1))
                cg.endTransparencyLayer()
                cg.restoreGState()
            }
        }

        let dateString = formattedDateString()
        let dateFont = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let textColor = isEnabled
            ? (isInvalid ? accessibleWarningColor() : Design.primary)
            : Design.secondary.withAlphaComponent(0.5)
        let style = NSMutableParagraphStyle()
        style.alignment = .left
        style.lineBreakMode = .byClipping
        let attrs: [NSAttributedString.Key: Any] = [
            .font: dateFont,
            .foregroundColor: textColor,
            .paragraphStyle: style
        ]
        let textSize = (dateString as NSString).size(withAttributes: attrs)
        let textX = iconX + iconAdvance
        let textY = round((pillRect.midY - textSize.height / 2.0) * 2.0) / 2.0
        let textW = max(0, dividerX - textX - 5.0)
        (dateString as NSString).draw(
            in: NSRect(x: textX, y: textY, width: textW, height: ceil(textSize.height) + 1),
            withAttributes: attrs
        )

        // 5. 右侧一体化微调区分隔发丝线与精细矢量上下箭头
        let vLineColor = (isDark ? NSColor.white : NSColor.black).withAlphaComponent((isDark ? 0.11 : 0.08) * enableScale)
        vLineColor.setFill()
        NSRect(x: round(dividerX * 2.0) / 2.0, y: pillRect.minY + 4.5, width: 0.5, height: max(0, pillRect.height - 9.0)).fill()

        let hLineColor = (isDark ? NSColor.white : NSColor.black).withAlphaComponent((isDark ? 0.09 : 0.065) * enableScale)
        hLineColor.setFill()
        NSRect(x: dividerX + 4.5, y: round(pillRect.midY * 2.0) / 2.0 - 0.25, width: max(0, Self.stepperWidth - 9.0), height: 0.5).fill()

        func chevronColor(for zone: HitZone) -> NSColor {
            guard isEnabled else { return Design.secondary.withAlphaComponent(0.35) }
            if pressedZone == zone { return Design.blue }
            if hoveredZone == zone { return Design.primary }
            return Design.secondary.withAlphaComponent(0.88)
        }

        let cx = dividerX + Self.stepperWidth / 2.0
        let upCenterY = (pillRect.minY + pillRect.midY) / 2.0 + 0.25
        let downCenterY = (pillRect.midY + pillRect.maxY) / 2.0 - 0.25

        let upPath = NSBezierPath()
        upPath.lineCapStyle = .round
        upPath.lineJoinStyle = .round
        upPath.lineWidth = 1.25
        upPath.move(to: NSPoint(x: cx - 2.7, y: upCenterY + 1.35))
        upPath.line(to: NSPoint(x: cx, y: upCenterY - 1.35))
        upPath.line(to: NSPoint(x: cx + 2.7, y: upCenterY + 1.35))
        chevronColor(for: .stepUp).setStroke()
        upPath.stroke()

        let downPath = NSBezierPath()
        downPath.lineCapStyle = .round
        downPath.lineJoinStyle = .round
        downPath.lineWidth = 1.25
        downPath.move(to: NSPoint(x: cx - 2.7, y: downCenterY - 1.35))
        downPath.line(to: NSPoint(x: cx, y: downCenterY + 1.35))
        downPath.line(to: NSPoint(x: cx + 2.7, y: downCenterY - 1.35))
        chevronColor(for: .stepDown).setStroke()
        downPath.stroke()
    }
}

// MARK: - Apple HIG 毛玻璃小日历弹层

final class DesignCalendarPopoverViewController: NSViewController {
    private let calendar: Calendar
    private var displayedMonthStart: Date
    private var selectedDate: Date
    private var minDate: Date?
    private var maxDate: Date?
    private var rangeStartDate: Date?
    private var rangeEndDate: Date?
    private var pickerRole: DesignDatePicker.PickerRole
    private var isInvalid: Bool

    var onSelectDate: ((Date) -> Void)?
    var onDismissRequested: (() -> Void)?

    let monthTitleLabel = text("", size: 13, weight: .semibold)
    let prevMonthButton = DesignButton(title: "", target: nil, action: #selector(prevMonthPressed))
    let todayButton = DesignButton(title: "", target: nil, action: #selector(todayPressed))
    let nextMonthButton = DesignButton(title: "", target: nil, action: #selector(nextMonthPressed))
    let weekdayRow = NSStackView()
    let gridView: DesignCalendarGridView

    private var weekdayLabels: [NSTextField] = []
    private var languageObserver: NSObjectProtocol?

    private static let zhMonthFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_Hans_CN")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy年M月"
        return f
    }()

    private static let enMonthFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "MMMM yyyy"
        return f
    }()

    init(
        calendar: Calendar,
        selectedDate: Date,
        minDate: Date?,
        maxDate: Date?,
        rangeStartDate: Date?,
        rangeEndDate: Date?,
        pickerRole: DesignDatePicker.PickerRole,
        isInvalid: Bool
    ) {
        var cal = calendar
        cal.firstWeekday = L10n.shared.isEnglish ? 1 : 2
        self.calendar = cal
        self.selectedDate = selectedDate
        self.minDate = minDate
        self.maxDate = maxDate
        self.rangeStartDate = rangeStartDate
        self.rangeEndDate = rangeEndDate
        self.pickerRole = pickerRole
        self.isInvalid = isInvalid
        self.displayedMonthStart = Self.startOfMonth(for: selectedDate, calendar: cal)
        self.gridView = DesignCalendarGridView(calendar: cal)
        super.init(nibName: nil, bundle: nil)
        self.gridView.onSelectDate = { [weak self] picked in
            self?.handlePickedDate(picked)
        }
        self.gridView.onRequestMonthStep = { [weak self] delta in
            self?.stepDisplayedMonth(by: delta, preserveFocusedDate: true)
        }
        self.gridView.onDismissRequested = { [weak self] in
            self?.onDismissRequested?()
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    deinit {
        if let languageObserver {
            NotificationCenter.default.removeObserver(languageObserver)
        }
    }

    private static func startOfMonth(for date: Date, calendar: Calendar) -> Date {
        let comps = calendar.dateComponents([.year, .month], from: date)
        var target = DateComponents()
        target.year = comps.year
        target.month = comps.month
        target.day = 1
        target.hour = 12
        return calendar.date(from: target) ?? date
    }

    override func loadView() {
        monthTitleLabel.font = .monospacedDigitSystemFont(ofSize: 13, weight: .semibold)
        monthTitleLabel.lineBreakMode = .byTruncatingTail
        monthTitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        for (btn, sym, fallbackKey) in [
            (prevMonthButton, "chevron.left", "usage.custom.prev_month"),
            (nextMonthButton, "chevron.right", "usage.custom.next_month")
        ] {
            let img = NSImage(systemSymbolName: sym, accessibilityDescription: nil)?
                .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold))
            img?.isTemplate = true
            btn.image = img
            btn.imagePosition = .imageOnly
            btn.isQuietAccessory = true
            btn.preferredIconButtonSize = 24
            btn.controlSize = .small
            btn.target = self
            btn.setAccessibilityLabel(L10n.t(fallbackKey))
            btn.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                btn.widthAnchor.constraint(equalToConstant: 24),
                btn.heightAnchor.constraint(equalToConstant: 24)
            ])
        }

        todayButton.isQuietAccessory = true
        todayButton.controlSize = .small
        todayButton.font = .systemFont(ofSize: 11.5, weight: .medium)
        todayButton.target = self
        todayButton.translatesAutoresizingMaskIntoConstraints = false
        todayButton.heightAnchor.constraint(equalToConstant: 22).isActive = true

        let navControls = horizontal([prevMonthButton, todayButton, nextMonthButton], spacing: 2)
        navControls.alignment = .centerY
        navControls.setContentHuggingPriority(.required, for: .horizontal)
        navControls.setContentCompressionResistancePriority(.required, for: .horizontal)

        let headerRow = horizontal([monthTitleLabel, flexibleSpace(), navControls], spacing: 6)
        headerRow.alignment = .centerY
        headerRow.translatesAutoresizingMaskIntoConstraints = false
        headerRow.heightAnchor.constraint(equalToConstant: 26).isActive = true

        weekdayRow.orientation = .horizontal
        weekdayRow.distribution = .fillEqually
        weekdayRow.alignment = .centerY
        weekdayRow.spacing = 0
        weekdayRow.translatesAutoresizingMaskIntoConstraints = false
        weekdayRow.heightAnchor.constraint(equalToConstant: 20).isActive = true
        for _ in 0..<7 {
            let lbl = text("", size: 10.5, weight: .medium, color: Design.secondary)
            lbl.alignment = .center
            weekdayLabels.append(lbl)
            weekdayRow.addArrangedSubview(lbl)
        }

        gridView.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            gridView.widthAnchor.constraint(equalToConstant: DesignCalendarGridView.gridWidth),
            gridView.heightAnchor.constraint(equalToConstant: DesignCalendarGridView.gridHeight)
        ])

        let contentStack = vertical([headerRow, weekdayRow, gridView], spacing: 6)
        contentStack.alignment = .leading
        fillWidth(headerRow, in: contentStack)
        fillWidth(weekdayRow, in: contentStack)
        fillWidth(gridView, in: contentStack)

        let container = NSView()
        container.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(contentStack)
        pin(contentStack, to: container, inset: 12)
        container.widthAnchor.constraint(equalToConstant: 248).isActive = true

        view = container
        syncLocalizedTexts()
        reloadCalendar()

        languageObserver = NotificationCenter.default.addObserver(
            forName: L10n.didChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.syncLocalizedTexts()
            self?.reloadCalendar()
        }
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        view.window?.makeFirstResponder(gridView)
    }

    private func syncLocalizedTexts() {
        let isEn = L10n.shared.isEnglish
        todayButton.title = L10n.t("usage.custom.today", fallback: isEn ? "Today" : "今天")
        todayButton.setAccessibilityLabel(todayButton.title)
        prevMonthButton.setAccessibilityLabel(L10n.t("usage.custom.prev_month", fallback: isEn ? "Previous Month" : "上个月"))
        nextMonthButton.setAccessibilityLabel(L10n.t("usage.custom.next_month", fallback: isEn ? "Next Month" : "下个月"))

        let symbols = isEn
            ? ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]
            : ["一", "二", "三", "四", "五", "六", "日"]
        for (idx, lbl) in weekdayLabels.enumerated() where idx < symbols.count {
            lbl.stringValue = symbols[idx]
        }
        gridView.updateFirstWeekday(isEn ? 1 : 2)
    }

    func reloadCalendar(preserveFocusedDate: Bool = false) {
        let isEn = L10n.shared.isEnglish
        let formatter = isEn ? Self.enMonthFormatter : Self.zhMonthFormatter
        formatter.timeZone = calendar.timeZone
        monthTitleLabel.stringValue = formatter.string(from: displayedMonthStart)
        gridView.configure(
            monthStart: displayedMonthStart,
            selectedDate: selectedDate,
            minDate: minDate,
            maxDate: maxDate,
            rangeStartDate: rangeStartDate,
            rangeEndDate: rangeEndDate,
            pickerRole: pickerRole,
            isInvalid: isInvalid,
            preserveFocusedDate: preserveFocusedDate
        )
    }

    func syncSelection(selectedDate: Date, moveMonthToSelection: Bool) {
        self.selectedDate = selectedDate
        if moveMonthToSelection {
            displayedMonthStart = Self.startOfMonth(for: selectedDate, calendar: calendar)
        }
        reloadCalendar()
    }

    func syncRange(start: Date?, end: Date?, role: DesignDatePicker.PickerRole, isInvalid: Bool) {
        self.rangeStartDate = start
        self.rangeEndDate = end
        self.pickerRole = role
        self.isInvalid = isInvalid
        reloadCalendar()
    }

    private func stepDisplayedMonth(by delta: Int, preserveFocusedDate: Bool = false) {
        if let next = calendar.date(byAdding: .month, value: delta, to: displayedMonthStart) {
            displayedMonthStart = Self.startOfMonth(for: next, calendar: calendar)
            reloadCalendar(preserveFocusedDate: preserveFocusedDate)
        }
    }

    private func handlePickedDate(_ date: Date) {
        let clickedMonth = Self.startOfMonth(for: date, calendar: calendar)
        if !calendar.isDate(clickedMonth, equalTo: displayedMonthStart, toGranularity: .month) {
            displayedMonthStart = clickedMonth
        }
        selectedDate = date
        onSelectDate?(date)
    }

    @objc func prevMonthPressed() {
        stepDisplayedMonth(by: -1)
    }

    @objc func nextMonthPressed() {
        stepDisplayedMonth(by: 1)
    }

    @objc func todayPressed() {
        let comps = calendar.dateComponents([.year, .month, .day], from: Date())
        var noon = DateComponents()
        noon.year = comps.year
        noon.month = comps.month
        noon.day = comps.day
        noon.hour = 12
        let today = calendar.date(from: noon) ?? Date()
        handlePickedDate(today)
    }
}

final class DesignCalendarGridView: NSView {
    static let cellWidth: CGFloat = 32
    static let cellHeight: CGFloat = 28
    static let columns: Int = 7
    static let rows: Int = 6
    static var gridWidth: CGFloat { cellWidth * CGFloat(columns) }
    static var gridHeight: CGFloat { cellHeight * CGFloat(rows) }

    override var isFlipped: Bool { true }
    override var allowsVibrancy: Bool { false }
    override var acceptsFirstResponder: Bool { true }

    private struct DayCell {
        let date: Date
        let dayNumber: Int
        let isCurrentMonth: Bool
        let isToday: Bool
        let isEnabled: Bool
        let row: Int
        let col: Int
    }

    private var calendar: Calendar
    private var monthStart: Date = Date()
    private var selectedDate: Date = Date()
    private var focusedDate: Date = Date()
    private var minDate: Date?
    private var maxDate: Date?
    private var rangeStartDate: Date?
    private var rangeEndDate: Date?
    private var pickerRole: DesignDatePicker.PickerRole = .single
    private var isInvalid: Bool = false

    private var cells: [DayCell] = []
    private var hoveredIndex: Int? {
        didSet {
            if oldValue != hoveredIndex {
                needsDisplay = true
            }
        }
    }
    private var trackingArea: NSTrackingArea?

    var onSelectDate: ((Date) -> Void)?
    var onRequestMonthStep: ((Int) -> Void)?
    var onDismissRequested: (() -> Void)?

    init(calendar: Calendar) {
        self.calendar = calendar
        super.init(frame: NSRect(x: 0, y: 0, width: Self.gridWidth, height: Self.gridHeight))
    }

    required init?(coder: NSCoder) { fatalError() }

    override var intrinsicContentSize: NSSize {
        NSSize(width: Self.gridWidth, height: Self.gridHeight)
    }

    func updateFirstWeekday(_ firstWeekday: Int) {
        guard calendar.firstWeekday != firstWeekday else { return }
        calendar.firstWeekday = firstWeekday
        rebuildCells()
    }

    func configure(
        monthStart: Date,
        selectedDate: Date,
        minDate: Date?,
        maxDate: Date?,
        rangeStartDate: Date?,
        rangeEndDate: Date?,
        pickerRole: DesignDatePicker.PickerRole,
        isInvalid: Bool,
        preserveFocusedDate: Bool = false
    ) {
        self.monthStart = monthStart
        self.selectedDate = selectedDate
        if !preserveFocusedDate {
            self.focusedDate = selectedDate
        }
        self.minDate = minDate
        self.maxDate = maxDate
        self.rangeStartDate = rangeStartDate
        self.rangeEndDate = rangeEndDate
        self.pickerRole = pickerRole
        self.isInvalid = isInvalid
        rebuildCells()
    }

    private func normalizedNoon(_ date: Date) -> Date {
        let comps = calendar.dateComponents([.year, .month, .day], from: date)
        var noon = DateComponents()
        noon.year = comps.year
        noon.month = comps.month
        noon.day = comps.day
        noon.hour = 12
        return calendar.date(from: noon) ?? date
    }

    private func isDateEnabled(_ day: Date) -> Bool {
        if let minDate, calendar.compare(day, to: normalizedNoon(minDate), toGranularity: .day) == .orderedAscending {
            return false
        }
        if let maxDate, calendar.compare(day, to: normalizedNoon(maxDate), toGranularity: .day) == .orderedDescending {
            return false
        }
        return true
    }

    private func rebuildCells() {
        let firstOfMonth = normalizedNoon(monthStart)
        let weekday = calendar.component(.weekday, from: firstOfMonth)
        let leadingDays = (weekday - calendar.firstWeekday + 7) % 7
        guard let gridOriginDate = calendar.date(byAdding: .day, value: -leadingDays, to: firstOfMonth) else { return }
        let today = normalizedNoon(Date())

        var nextCells: [DayCell] = []
        nextCells.reserveCapacity(42)
        for idx in 0..<42 {
            guard let date = calendar.date(byAdding: .day, value: idx, to: gridOriginDate) else { continue }
            let dayNum = calendar.component(.day, from: date)
            let inMonth = calendar.isDate(date, equalTo: firstOfMonth, toGranularity: .month)
            let isToday = calendar.isDate(date, inSameDayAs: today)
            let enabled = isDateEnabled(date)
            nextCells.append(DayCell(
                date: date,
                dayNumber: dayNum,
                isCurrentMonth: inMonth,
                isToday: isToday,
                isEnabled: enabled,
                row: idx / Self.columns,
                col: idx % Self.columns
            ))
        }
        cells = nextCells
        needsDisplay = true
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let area = trackingArea {
            removeTrackingArea(area)
        }
        let area = NSTrackingArea(
            rect: .zero,
            options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect],
            owner: self
        )
        trackingArea = area
        addTrackingArea(area)
    }

    private func index(at point: NSPoint) -> Int? {
        guard bounds.contains(point) else { return nil }
        let col = Int(floor(point.x / Self.cellWidth))
        let row = Int(floor(point.y / Self.cellHeight))
        guard col >= 0, col < Self.columns, row >= 0, row < Self.rows else { return nil }
        let idx = row * Self.columns + col
        return cells.indices.contains(idx) ? idx : nil
    }

    override func mouseMoved(with event: NSEvent) {
        let pt = convert(event.locationInWindow, from: nil)
        if let idx = index(at: pt), cells[idx].isEnabled {
            hoveredIndex = idx
        } else {
            hoveredIndex = nil
        }
    }

    override func mouseExited(with event: NSEvent) {
        hoveredIndex = nil
    }

    override func mouseDown(with event: NSEvent) {
        let pt = convert(event.locationInWindow, from: nil)
        guard let idx = index(at: pt) else { return }
        let cell = cells[idx]
        guard cell.isEnabled else { return }
        selectDate(cell.date)
    }

    func selectDate(_ date: Date) {
        let normalized = normalizedNoon(date)
        guard isDateEnabled(normalized) else { return }
        selectedDate = normalized
        focusedDate = normalized
        onSelectDate?(normalized)
    }

    override func keyDown(with event: NSEvent) {
        let stepDays: Int?
        switch event.keyCode {
        case 123: stepDays = -1   // Left
        case 124: stepDays = 1    // Right
        case 126: stepDays = -7   // Up
        case 125: stepDays = 7    // Down
        case 36, 76, 49:          // Return / Enter / Space
            selectDate(focusedDate)
            return
        case 53:                  // Esc
            onDismissRequested?()
            return
        default:
            stepDays = nil
        }
        guard let delta = stepDays,
              let next = calendar.date(byAdding: .day, value: delta, to: focusedDate) else {
            super.keyDown(with: event)
            return
        }
        focusedDate = next
        if !calendar.isDate(next, equalTo: monthStart, toGranularity: .month) {
            let curComps = calendar.dateComponents([.year, .month], from: monthStart)
            let nextComps = calendar.dateComponents([.year, .month], from: next)
            let monthDiff = ((nextComps.year ?? 0) - (curComps.year ?? 0)) * 12 + ((nextComps.month ?? 0) - (curComps.month ?? 0))
            if monthDiff != 0 {
                onRequestMonthStep?(monthDiff)
            }
        }
        needsDisplay = true
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let isDark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua

        // 1. 若有合法多日区间，先按行绘制连续柔和区间高亮带
        if !isInvalid, let rStartRaw = rangeStartDate, let rEndRaw = rangeEndDate {
            let rStart = normalizedNoon(rStartRaw)
            let rEnd = normalizedNoon(rEndRaw)
            let isMultiDayRange = calendar.compare(rStart, to: rEnd, toGranularity: .day) == .orderedAscending
            if isMultiDayRange {
                let bandColor = Design.blue.withAlphaComponent(isDark ? 0.20 : 0.11)
                bandColor.setFill()
                let bandH: CGFloat = 24
                let bandR: CGFloat = bandH / 2.0
                for row in 0..<Self.rows {
                    let rowCells = cells.filter { $0.row == row }
                    let matchingCols = rowCells.filter { cell in
                        calendar.compare(cell.date, to: rStart, toGranularity: .day) != .orderedAscending
                            && calendar.compare(cell.date, to: rEnd, toGranularity: .day) != .orderedDescending
                    }
                    guard let firstMatch = matchingCols.first, let lastMatch = matchingCols.last else { continue }
                    let isStartEdge = calendar.isDate(firstMatch.date, inSameDayAs: rStart)
                    let isEndEdge = calendar.isDate(lastMatch.date, inSameDayAs: rEnd)
                    let minX = CGFloat(firstMatch.col) * Self.cellWidth + (isStartEdge ? 4.0 : 0)
                    let maxX = CGFloat(lastMatch.col + 1) * Self.cellWidth - (isEndEdge ? 4.0 : 0)
                    let y = round(CGFloat(row) * Self.cellHeight + (Self.cellHeight - bandH) / 2.0)
                    let bandRect = NSRect(x: minX, y: y, width: max(0, maxX - minX), height: bandH)
                    let bandPath = NSBezierPath(
                        roundedRect: bandRect,
                        xRadius: (isStartEdge || isEndEdge) ? bandR : 3.0,
                        yRadius: (isStartEdge || isEndEdge) ? bandR : 3.0
                    )
                    bandPath.fill()
                }
            }
        }

        // 2. 逐格绘制端点环、选中实心蓝圆、今日指示点、悬停底与日期数字
        let pairedDate: Date? = {
            switch pickerRole {
            case .rangeStart: return rangeEndDate
            case .rangeEnd: return rangeStartDate
            case .single: return nil
            }
        }()

        for (idx, cell) in cells.enumerated() {
            let cellRect = NSRect(
                x: CGFloat(cell.col) * Self.cellWidth,
                y: CGFloat(cell.row) * Self.cellHeight,
                width: Self.cellWidth,
                height: Self.cellHeight
            )
            let circleD: CGFloat = 24
            let circleRect = NSRect(
                x: round(cellRect.midX - circleD / 2.0),
                y: round(cellRect.midY - circleD / 2.0),
                width: circleD,
                height: circleD
            )
            let circlePath = NSBezierPath(ovalIn: circleRect)

            let isSelected = calendar.isDate(cell.date, inSameDayAs: selectedDate)
            let isPairedEndpoint = pairedDate.map { calendar.isDate(cell.date, inSameDayAs: $0) } ?? false
            let isHovered = (hoveredIndex == idx) && cell.isEnabled
            let isKeyboardFocused = (window?.firstResponder === self)
                && calendar.isDate(cell.date, inSameDayAs: focusedDate)
                && !isSelected

            if isSelected {
                NSGraphicsContext.saveGraphicsState()
                let shadow = NSShadow()
                shadow.shadowColor = Design.blue.withAlphaComponent(isDark ? 0.36 : 0.26)
                shadow.shadowOffset = NSSize(width: 0, height: -1)
                shadow.shadowBlurRadius = 3
                shadow.set()
                Design.blue.setFill()
                circlePath.fill()
                NSGraphicsContext.restoreGraphicsState()

                Design.drawSpecularBevel(in: circleRect, cornerRadius: circleD / 2.0, isDark: true)
            } else if isPairedEndpoint && !isInvalid {
                Design.blue.withAlphaComponent(isDark ? 0.16 : 0.10).setFill()
                circlePath.fill()
                Design.blue.withAlphaComponent(isDark ? 0.72 : 0.58).setStroke()
                circlePath.lineWidth = 1.0
                circlePath.stroke()
            } else if isHovered {
                (isDark ? NSColor.white.withAlphaComponent(0.11) : NSColor.black.withAlphaComponent(0.06)).setFill()
                circlePath.fill()
            }

            if isKeyboardFocused {
                Design.blue.withAlphaComponent(0.55).setStroke()
                circlePath.lineWidth = 1.1
                circlePath.stroke()
            }

            let fgColor: NSColor
            if isSelected {
                fgColor = .white
            } else if !cell.isEnabled {
                fgColor = Design.secondary.withAlphaComponent(0.32)
            } else if isPairedEndpoint && !isInvalid {
                fgColor = isDark ? Design.activeBlue : Design.blue
            } else if cell.isToday {
                fgColor = isDark ? Design.activeBlue : Design.blue
            } else if cell.isCurrentMonth {
                fgColor = Design.primary
            } else {
                fgColor = Design.secondary.withAlphaComponent(0.45)
            }

            let weight: NSFont.Weight = (isSelected || cell.isToday || (isPairedEndpoint && !isInvalid)) ? .semibold : .regular
            let font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: weight)
            let style = NSMutableParagraphStyle()
            style.alignment = .center
            let attrs: [NSAttributedString.Key: Any] = [
                .font: font,
                .foregroundColor: fgColor,
                .paragraphStyle: style
            ]
            let title = "\(cell.dayNumber)"
            let sz = (title as NSString).size(withAttributes: attrs)
            let textY = round(cellRect.midY - sz.height / 2.0) - (cell.isToday && !isSelected ? 1.0 : 0)
            (title as NSString).draw(
                in: NSRect(x: cellRect.minX, y: textY, width: cellRect.width, height: ceil(sz.height) + 1),
                withAttributes: attrs
            )

            // 今日指示小圆点
            if cell.isToday && !isSelected {
                let dotD: CGFloat = 3.0
                let dotRect = NSRect(x: cellRect.midX - dotD / 2.0, y: circleRect.maxY - 4.0, width: dotD, height: dotD)
                (isDark ? Design.activeBlue : Design.blue).setFill()
                NSBezierPath(ovalIn: dotRect).fill()
            }
        }
    }
}
