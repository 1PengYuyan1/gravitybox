import Cocoa

/// 周配额三段式水平堆叠占比条（已观测本端蓝 / 确定他端暖琥珀 / 未观测或混合浅灰 / 剩余灰轨）。
final class WeeklyAttributionStackedBarView: NSView {
    private var totalUsedPct: Double = 0
    private var observedLocalPct: Double = 0
    private var confirmedOtherPct: Double = 0
    private var unobservedMixedPct: Double = 0

    override init(frame frameRect: NSRect = .zero) {
        super.init(frame: frameRect)
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: 8).isActive = true
        setAccessibilityElement(true)
        setAccessibilityRole(.progressIndicator)
    }

    required init?(coder: NSCoder) { fatalError() }

    private static func clampPct(_ v: Double) -> Double {
        v.isFinite ? max(0, min(100, v)) : 0
    }

    func update(totalUsedPct: Double, observedLocalPct: Double, confirmedOtherPct: Double, unobservedMixedPct: Double) {
        self.totalUsedPct = Self.clampPct(totalUsedPct)
        self.observedLocalPct = Self.clampPct(observedLocalPct)
        self.confirmedOtherPct = Self.clampPct(confirmedOtherPct)
        self.unobservedMixedPct = Self.clampPct(unobservedMixedPct)
        setAccessibilityValue(NSNumber(value: Int(self.totalUsedPct.rounded())))
        setAccessibilityLabel(
            L10n.t("weekly_attribution.pool.official_used", fallback: "Total Used")
                + " \(UsageMetricsPresentation.formatQuotaPct(self.totalUsedPct))%"
        )
        needsDisplay = true
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 2, bounds.height > 2 else { return }
        let radius = bounds.height / 2.0
        let trackPath = NSBezierPath(roundedRect: bounds, xRadius: radius, yRadius: radius)
        Design.track.setFill()
        trackPath.fill()

        NSGraphicsContext.current?.saveGraphicsState()
        trackPath.addClip()

        let w = bounds.width
        let h = bounds.height
        let segments: [(pct: Double, color: NSColor)] = [
            (observedLocalPct, Design.blue),
            (confirmedOtherPct, Design.color(0xD97706, 0xF59E0B)),
            (unobservedMixedPct, Design.color(0xA1A1AA, 0x71717A))
        ]
        var cursorX: CGFloat = 0
        for (pct, color) in segments where pct > 0.05 {
            let segW = min(w - cursorX, max(2.0, w * CGFloat(pct / 100.0)))
            if segW > 0 {
                color.setFill()
                NSRect(x: cursorX, y: 0, width: segW, height: h).fill()
                cursorX += segW
            }
        }
        NSGraphicsContext.current?.restoreGraphicsState()
    }
}

/// 用量页底层默认折叠的「周配额本端核对」卡片（D1 / D2）：
/// 默认折叠不占视觉重心，折叠态永不主动发起 `weekly_quota_usage` IPC，仅用户展开或外部 hint 提示后按需加载。
final class WeeklyQuotaReconciliationCard: NSView {
    private let cardBox = DesignCardBox()
    let headerButton = NSButton(title: "", target: nil, action: nil)
    private let chevronImage = NSImageView()
    private let titleLabel = text(L10n.t("weekly_attribution.card.title"), size: 13, weight: .semibold)
    private let passiveBadge = pillBadge(L10n.t("weekly_attribution.card.passive_badge"), color: Design.secondary)
    let headerHintDot = NSBox()
    let collapsedSummaryLabel = text("", size: 11.5, color: Design.secondary)
    private let headerRow: NSStackView

    let expandedContainer = NSStackView()
    private let topDivider = divider()
    let accountSegment = DesignSegmentedControl(labels: [], trackingMode: .selectOne, target: nil, action: nil, compact: true, equalWidthSegments: false, maxSegmentWidth: 160)
    private let accountHeaderRow = NSStackView()
    let accountNameLabel = text("", size: 12.5, weight: .semibold)
    private let activeAccountBadge = pillBadge(L10n.t("weekly_attribution.card.active_badge"), color: Design.blue)
    private let sshBadge = pillBadge(L10n.t("weekly_attribution.card.ssh_badge"), color: Design.blue)
    let poolsStack = NSStackView()
    let historyToggleButton = NSButton(title: "", target: nil, action: nil)
    let historyRowsStack = NSStackView()
    private let statusLabel = text("", size: 11.5, color: .secondaryLabelColor, wrap: true)
    private let footerNoteLabel = text(L10n.t("weekly_attribution.card.footer_note"), size: 10.5, color: Design.secondary, wrap: true)

    private(set) var isExpanded = false
    private(set) var isLoading = false
    private(set) var historyLoaded = false
    private(set) var historyExpanded = false
    private(set) var accounts: [[String: Any]] = []
    private var selectedAccountIndex = 0
    private var selectedOuterAccountId = "all"
    private var activeAccountId = ""
    private var activeAccountEmail = ""
    private var lastErrorMessage: String? = nil
    private var externalHint: [String: Any]? = nil

    var onToggleExpanded: ((Bool) -> Void)?
    var onRequestLoad: ((_ includeHistory: Bool) -> Void)?

    private static let shortDateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "MM-dd"
        return f
    }()

    private static func formatCycleDate(_ sec: Double) -> String {
        guard sec.isFinite, sec > 0 else { return "--" }
        let normalized = sec > 10_000_000_000 ? sec / 1000.0 : sec
        return shortDateFormatter.string(from: Date(timeIntervalSince1970: normalized))
    }

    override init(frame frameRect: NSRect = .zero) {
        headerRow = NSStackView()
        super.init(frame: frameRect)
        translatesAutoresizingMaskIntoConstraints = false
        identifier = NSUserInterfaceItemIdentifier("weekly-reconciliation-card")

        headerHintDot.boxType = .custom
        headerHintDot.borderWidth = 0
        headerHintDot.cornerRadius = 3
        headerHintDot.fillColor = Design.color(0xD97706, 0xF59E0B)
        headerHintDot.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            headerHintDot.widthAnchor.constraint(equalToConstant: 6),
            headerHintDot.heightAnchor.constraint(equalToConstant: 6)
        ])
        headerHintDot.isHidden = true
        headerHintDot.setAccessibilityElement(false)

        chevronImage.imageScaling = .scaleProportionallyDown
        chevronImage.contentTintColor = Design.secondary
        chevronImage.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            chevronImage.widthAnchor.constraint(equalToConstant: 12),
            chevronImage.heightAnchor.constraint(equalToConstant: 12)
        ])
        chevronImage.setAccessibilityElement(false)

        titleLabel.setContentHuggingPriority(.required, for: .horizontal)
        titleLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        passiveBadge.label.font = .systemFont(ofSize: 10, weight: .semibold)
        passiveBadge.setContentHuggingPriority(.required, for: .horizontal)
        collapsedSummaryLabel.lineBreakMode = .byTruncatingTail
        collapsedSummaryLabel.maximumNumberOfLines = 1
        collapsedSummaryLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        headerRow.orientation = .horizontal
        headerRow.alignment = .centerY
        headerRow.spacing = 8
        headerRow.detachesHiddenViews = true
        headerRow.addArrangedSubview(chevronImage)
        headerRow.addArrangedSubview(titleLabel)
        headerRow.addArrangedSubview(passiveBadge)
        headerRow.addArrangedSubview(flexibleSpace())
        headerRow.addArrangedSubview(headerHintDot)
        headerRow.addArrangedSubview(collapsedSummaryLabel)

        headerButton.isBordered = false
        headerButton.title = ""
        headerButton.setButtonType(.momentaryChange)
        headerButton.target = self
        headerButton.action = #selector(handleHeaderToggle)
        headerButton.translatesAutoresizingMaskIntoConstraints = false
        headerButton.identifier = NSUserInterfaceItemIdentifier("weekly-reconciliation-toggle")

        let headerHost = NSView()
        headerHost.translatesAutoresizingMaskIntoConstraints = false
        headerHost.addSubview(headerRow)
        headerHost.addSubview(headerButton)
        headerRow.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            headerHost.heightAnchor.constraint(greaterThanOrEqualToConstant: 26),
            headerRow.leadingAnchor.constraint(equalTo: headerHost.leadingAnchor),
            headerRow.trailingAnchor.constraint(equalTo: headerHost.trailingAnchor),
            headerRow.centerYAnchor.constraint(equalTo: headerHost.centerYAnchor),
            headerButton.leadingAnchor.constraint(equalTo: headerHost.leadingAnchor),
            headerButton.trailingAnchor.constraint(equalTo: headerHost.trailingAnchor),
            headerButton.topAnchor.constraint(equalTo: headerHost.topAnchor),
            headerButton.bottomAnchor.constraint(equalTo: headerHost.bottomAnchor)
        ])

        expandedContainer.orientation = .vertical
        expandedContainer.alignment = .leading
        expandedContainer.spacing = 12
        expandedContainer.detachesHiddenViews = true
        expandedContainer.isHidden = true

        accountSegment.target = self
        accountSegment.action = #selector(handleAccountSegmentChanged(_:))
        accountSegment.controlSize = .small
        accountSegment.translatesAutoresizingMaskIntoConstraints = false
        accountSegment.heightAnchor.constraint(equalToConstant: 24).isActive = true
        accountSegment.isHidden = true

        activeAccountBadge.label.font = .systemFont(ofSize: 10, weight: .semibold)
        sshBadge.label.font = .systemFont(ofSize: 10, weight: .semibold)
        accountHeaderRow.orientation = .horizontal
        accountHeaderRow.alignment = .centerY
        accountHeaderRow.spacing = 6
        accountHeaderRow.detachesHiddenViews = true
        accountHeaderRow.addArrangedSubview(accountNameLabel)
        accountHeaderRow.addArrangedSubview(activeAccountBadge)
        accountHeaderRow.addArrangedSubview(sshBadge)
        accountHeaderRow.addArrangedSubview(flexibleSpace())
        accountHeaderRow.isHidden = true

        poolsStack.orientation = .vertical
        poolsStack.alignment = .leading
        poolsStack.spacing = 12

        historyToggleButton.bezelStyle = .inline
        historyToggleButton.isBordered = false
        historyToggleButton.font = .systemFont(ofSize: 11.5, weight: .medium)
        historyToggleButton.contentTintColor = Design.blue
        historyToggleButton.target = self
        historyToggleButton.action = #selector(handleHistoryToggle)
        historyToggleButton.isHidden = true

        historyRowsStack.orientation = .vertical
        historyRowsStack.alignment = .leading
        historyRowsStack.spacing = 6
        historyRowsStack.isHidden = true

        statusLabel.isHidden = true
        footerNoteLabel.isHidden = true

        expandedContainer.addArrangedSubview(topDivider)
        expandedContainer.addArrangedSubview(accountSegment)
        expandedContainer.addArrangedSubview(accountHeaderRow)
        expandedContainer.addArrangedSubview(statusLabel)
        expandedContainer.addArrangedSubview(poolsStack)
        expandedContainer.addArrangedSubview(historyToggleButton)
        expandedContainer.addArrangedSubview(historyRowsStack)
        expandedContainer.addArrangedSubview(footerNoteLabel)
        for v in expandedContainer.arrangedSubviews where !(v is NSButton) && v !== accountSegment {
            fillWidth(v, in: expandedContainer)
        }
        accountSegment.widthAnchor.constraint(lessThanOrEqualTo: expandedContainer.widthAnchor).isActive = true

        let root = vertical([headerHost, expandedContainer], spacing: 10)
        root.detachesHiddenViews = true
        fillWidth(headerHost, in: root)
        fillWidth(expandedContainer, in: root)

        cardBox.boxType = .custom
        cardBox.cornerRadius = Design.Radius.card
        cardBox.borderWidth = 0.5
        cardBox.borderColor = Design.border
        cardBox.fillColor = Design.card
        cardBox.shadow = Design.cardShadow()
        cardBox.contentViewMargins = .zero
        cardBox.addSubview(root)
        pin(root, to: cardBox, inset: 15)
        addSubview(cardBox)
        pin(cardBox, to: self)

        syncLocalizedChrome()
    }

    required init?(coder: NSCoder) { fatalError() }

    func syncLocalizedChrome() {
        titleLabel.stringValue = L10n.t("weekly_attribution.card.title")
        passiveBadge.title = L10n.t("weekly_attribution.card.passive_badge")
        activeAccountBadge.title = L10n.t("weekly_attribution.card.active_badge")
        sshBadge.title = L10n.t("weekly_attribution.card.ssh_badge")
        footerNoteLabel.stringValue = L10n.t("weekly_attribution.card.footer_note")
        updateChevronAndAccessibility()
        renderCollapsedHeader()
        if isExpanded {
            renderExpandedBody()
        }
    }

    func setOuterFilterAccount(_ accountId: String) {
        selectedOuterAccountId = accountId
    }

    func setActiveAccount(id: String, email: String) {
        let trimmedId = id.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmedId != activeAccountId || trimmedEmail != activeAccountEmail else { return }
        activeAccountId = trimmedId
        activeAccountEmail = trimmedEmail
        if isExpanded {
            renderExpandedBody()
        }
    }

    func updateExternalHint(_ hint: [String: Any]?) {
        externalHint = hint
        renderCollapsedHeader()
    }

    func setLoading(_ loading: Bool) {
        isLoading = loading
        if isExpanded {
            renderExpandedBody()
        }
    }

    func applyPayload(_ accountsPayload: [[String: Any]], includeHistory: Bool, errorMessage: String? = nil) {
        self.accounts = accountsPayload
        self.lastErrorMessage = errorMessage
        if includeHistory && errorMessage == nil {
            self.historyLoaded = true
        }
        if selectedAccountIndex >= accounts.count {
            selectedAccountIndex = 0
        }
        renderCollapsedHeader()
        if isExpanded {
            renderExpandedBody()
        }
    }

    func invalidateLoadedData(resetHistory: Bool = false) {
        if resetHistory {
            historyLoaded = false
            historyExpanded = false
        }
        accounts = []
        lastErrorMessage = nil
        renderCollapsedHeader()
        if isExpanded {
            renderExpandedBody()
        }
    }

    func refreshPrivacyMask() {
        renderCollapsedHeader()
        if isExpanded {
            renderExpandedBody()
        }
    }

    func setExpanded(_ expanded: Bool, triggerFetchIfNeeded: Bool = true) {
        guard isExpanded != expanded else { return }
        isExpanded = expanded
        expandedContainer.isHidden = !expanded
        updateChevronAndAccessibility()
        renderCollapsedHeader()
        if expanded {
            renderExpandedBody()
            if triggerFetchIfNeeded && (accounts.isEmpty || lastErrorMessage != nil) && !isLoading {
                onRequestLoad?(historyLoaded)
            }
        }
        onToggleExpanded?(expanded)
    }

    @objc private func handleHeaderToggle() {
        setExpanded(!isExpanded, triggerFetchIfNeeded: true)
    }

    @objc private func handleAccountSegmentChanged(_ sender: DesignSegmentedControl) {
        let idx = sender.selectedSegment
        guard idx >= 0, idx < accounts.count, idx != selectedAccountIndex else { return }
        selectedAccountIndex = idx
        renderExpandedBody()
    }

    @objc private func handleHistoryToggle() {
        guard !isLoading else { return }
        if lastErrorMessage != nil {
            let includeHistory = accounts.isEmpty ? historyLoaded : true
            if includeHistory {
                historyExpanded = true
            }
            onRequestLoad?(includeHistory)
            return
        }
        if !historyLoaded {
            historyExpanded = true
            onRequestLoad?(true)
            return
        }
        historyExpanded.toggle()
        renderExpandedBody()
    }

    private func updateChevronAndAccessibility() {
        let symName = isExpanded ? "chevron.down" : "chevron.right"
        if let sym = NSImage(systemSymbolName: symName, accessibilityDescription: nil)?
            .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold)) {
            sym.isTemplate = true
            chevronImage.image = sym
        }
        headerButton.setAccessibilityLabel(
            L10n.t(isExpanded ? "weekly_attribution.collapsed.collapse_a11y" : "weekly_attribution.collapsed.expand_a11y")
        )
    }

    private func currentAccountDict() -> [String: Any]? {
        guard !accounts.isEmpty else { return nil }
        let idx = max(0, min(accounts.count - 1, selectedAccountIndex))
        return accounts[idx]
    }

    private func renderCollapsedHeader() {
        if let acc = currentAccountDict(),
           let pools = acc["pools"] as? [[String: Any]], !pools.isEmpty {
            let focusPool: [String: Any] =
                pools.filter { doubleVal($0, "confirmedOtherUsedPct") >= 1.0 }
                    .max(by: { doubleVal($0, "confirmedOtherUsedPct") < doubleVal($1, "confirmedOtherUsedPct") })
                ?? pools.max(by: { doubleVal($0, "totalUsedPct") < doubleVal($1, "totalUsedPct") })
                ?? pools[0]
            let localPctText = UsageMetricsPresentation.formatQuotaPct(doubleVal(focusPool, "observedLocalUsedPct"))
            let otherPct = doubleVal(focusPool, "confirmedOtherUsedPct")
            let mixedPct = doubleVal(focusPool, "unobservedMixedUsedPct")
            let rawPoolName = ((focusPool["displayName"] as? String) ?? (focusPool["poolKey"] as? String) ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let poolPrefix = (pools.count > 1 && !rawPoolName.isEmpty) ? "\(rawPoolName) · " : ""
            if otherPct >= 1.0 {
                let otherText = UsageMetricsPresentation.formatQuotaPct(otherPct)
                headerHintDot.isHidden = false
                collapsedSummaryLabel.textColor = Design.warningText
                collapsedSummaryLabel.stringValue = poolPrefix + L10n.t("weekly_attribution.collapsed.summary_other", ["localPct": localPctText, "otherPct": otherText])
                return
            }
            headerHintDot.isHidden = true
            collapsedSummaryLabel.textColor = Design.secondary
            if mixedPct >= 1.0 {
                collapsedSummaryLabel.stringValue = poolPrefix + L10n.t("weekly_attribution.collapsed.summary_mixed", ["localPct": localPctText, "mixedPct": UsageMetricsPresentation.formatQuotaPct(mixedPct)])
            } else {
                collapsedSummaryLabel.stringValue = poolPrefix + L10n.t("weekly_attribution.collapsed.summary_single", ["localPct": localPctText])
            }
            return
        }

        if let externalHint,
           externalHint["hasConfirmedOther"] as? Bool == true {
            let pct = doubleVal(externalHint, "confirmedOtherPct")
            if pct >= 1.0 {
                let pctText = UsageMetricsPresentation.formatQuotaPct(pct)
                headerHintDot.isHidden = false
                collapsedSummaryLabel.textColor = Design.warningText
                collapsedSummaryLabel.stringValue = L10n.t("weekly_attribution.hint.confirmed_other", ["pct": pctText])
                return
            }
        }

        headerHintDot.isHidden = true
        collapsedSummaryLabel.textColor = Design.secondary
        collapsedSummaryLabel.stringValue = ""
    }

    private func renderExpandedBody() {
        poolsStack.arrangedSubviews.forEach { poolsStack.removeArrangedSubview($0); $0.removeFromSuperview() }
        historyRowsStack.arrangedSubviews.forEach { historyRowsStack.removeArrangedSubview($0); $0.removeFromSuperview() }
        historyToggleButton.isEnabled = !isLoading

        if isLoading && accounts.isEmpty {
            accountSegment.isHidden = true
            accountHeaderRow.isHidden = true
            historyToggleButton.isHidden = true
            historyRowsStack.isHidden = true
            footerNoteLabel.isHidden = true
            statusLabel.textColor = Design.secondary
            statusLabel.stringValue = L10n.t("usage_log.loading")
            statusLabel.isHidden = false
            return
        }

        if let err = lastErrorMessage, !err.isEmpty, accounts.isEmpty {
            accountSegment.isHidden = true
            accountHeaderRow.isHidden = true
            historyToggleButton.title = L10n.shared.isEnglish ? "Retry" : "重试"
            historyToggleButton.isHidden = false
            historyRowsStack.isHidden = true
            footerNoteLabel.isHidden = true
            statusLabel.textColor = accessibleWarningColor()
            let safeErr = AccountIdentity.maskEmailsInText(err, knownEmails: [], masked: AccountIdentity.isPrivacyMaskEnabled)
            statusLabel.stringValue = L10n.t("menu_panel.usage.read_failed", ["error": safeErr], fallback: safeErr)
            statusLabel.isHidden = false
            return
        }

        guard let acc = currentAccountDict() else {
            accountSegment.isHidden = true
            accountHeaderRow.isHidden = true
            historyToggleButton.isHidden = true
            historyRowsStack.isHidden = true
            footerNoteLabel.isHidden = false
            statusLabel.textColor = Design.secondary
            statusLabel.stringValue = L10n.t("weekly_attribution.confidence.none")
            statusLabel.isHidden = false
            return
        }

        if let err = lastErrorMessage, !err.isEmpty {
            let safeErr = AccountIdentity.maskEmailsInText(err, knownEmails: [], masked: AccountIdentity.isPrivacyMaskEnabled)
            statusLabel.textColor = accessibleWarningColor()
            statusLabel.stringValue = L10n.t("menu_panel.usage.read_failed", ["error": safeErr], fallback: safeErr)
            statusLabel.isHidden = false
        } else {
            statusLabel.isHidden = true
        }
        footerNoteLabel.isHidden = false

        let masked = AccountIdentity.isPrivacyMaskEnabled
        if selectedOuterAccountId == "all" && accounts.count > 1 {
            let labels: [String] = accounts.map { item in
                let email = item["email"] as? String ?? ""
                let name = item["name"] as? String
                return AccountIdentity.displayName(name: name, email: email, masked: masked)
            }
            let targetIdx = max(0, min(accounts.count - 1, selectedAccountIndex))
            accountSegment.updateSegments(labels: labels, selectedIndex: targetIdx, animated: false)
            accountSegment.isHidden = false
        } else {
            accountSegment.isHidden = true
        }

        let accEmail = acc["email"] as? String ?? ""
        let accName = acc["name"] as? String
        let shownIdentity = AccountIdentity.displayTarget(name: accName, email: accEmail, masked: masked)
        accountNameLabel.stringValue = shownIdentity
        accountNameLabel.setAccessibilityLabel(shownIdentity)
        let pools = acc["pools"] as? [[String: Any]] ?? []
        let totalSshReqs = pools.reduce(0) { $0 + intVal($1, "sshRequests") }
        let totalSshTokens = pools.reduce(0) { $0 + intVal($1, "sshTokens") }
        let accId = (acc["accountId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let isActiveAcc: Bool = {
            if let explicit = acc["isActive"] as? Bool { return explicit }
            if !activeAccountId.isEmpty && !accId.isEmpty {
                return accId == activeAccountId
            }
            if !activeAccountEmail.isEmpty && !accEmail.isEmpty {
                return accEmail.caseInsensitiveCompare(activeAccountEmail) == .orderedSame
            }
            return false
        }()
        activeAccountBadge.isHidden = !isActiveAcc
        if totalSshReqs > 0 {
            sshBadge.isHidden = false
            sshBadge.toolTip = L10n.t("weekly_attribution.card.ssh_tooltip", [
                "requests": InterfaceText.formatInteger(totalSshReqs),
                "tokens": InterfaceText.formatCompactTokens(totalSshTokens, formatSmallWithLocale: true)
            ])
        } else {
            sshBadge.isHidden = true
            sshBadge.toolTip = nil
        }
        accountHeaderRow.isHidden = false

        for pool in pools {
            let poolView = buildPoolSection(pool)
            poolsStack.addArrangedSubview(poolView)
            fillWidth(poolView, in: poolsStack)
        }

        // 历史周期区（聚合全部池，按 cycleStartSec 降序排序）
        let taggedRecent: [(poolName: String, entry: [String: Any])] = pools.flatMap { pool -> [(poolName: String, entry: [String: Any])] in
            let pName = (pool["displayName"] as? String) ?? (pool["poolKey"] as? String) ?? "Gemini"
            let cycles = pool["recentCycles"] as? [[String: Any]] ?? []
            return cycles.map { (poolName: pName, entry: $0) }
        }.sorted { doubleVal($0.entry, "cycleStartSec") > doubleVal($1.entry, "cycleStartSec") }

        let hasInlineError = !(lastErrorMessage ?? "").isEmpty
        if !historyLoaded {
            historyToggleButton.title = hasInlineError
                ? (L10n.shared.isEnglish ? "Retry" : "重试")
                : L10n.t("weekly_attribution.history.load_btn")
            historyToggleButton.isHidden = false
            historyRowsStack.isHidden = true
        } else if !taggedRecent.isEmpty {
            historyToggleButton.title = hasInlineError
                ? (L10n.shared.isEnglish ? "Retry" : "重试")
                : L10n.t(
                    historyExpanded ? "weekly_attribution.history.toggle_expanded" : "weekly_attribution.history.toggle_collapsed",
                    ["count": taggedRecent.count]
                )
            historyToggleButton.isHidden = false
            historyRowsStack.isHidden = !historyExpanded
            if historyExpanded {
                let showPoolName = pools.count > 1
                for item in taggedRecent {
                    let rowView = buildHistoryRow(item.entry, poolName: showPoolName ? item.poolName : nil)
                    historyRowsStack.addArrangedSubview(rowView)
                    fillWidth(rowView, in: historyRowsStack)
                }
            }
        } else if hasInlineError {
            historyToggleButton.title = L10n.shared.isEnglish ? "Retry" : "重试"
            historyToggleButton.isHidden = false
            historyRowsStack.isHidden = true
        } else {
            historyToggleButton.isHidden = true
            historyRowsStack.isHidden = true
        }
    }

    private func buildPoolSection(_ pool: [String: Any]) -> NSView {
        let name = (pool["displayName"] as? String) ?? (pool["poolKey"] as? String) ?? "Gemini"
        let cycleStart = doubleVal(pool, "cycleStartSec")
        let resetSec = doubleVal(pool, "resetTimeSec")
        let startStr = Self.formatCycleDate(cycleStart)
        let endStr = Self.formatCycleDate(resetSec)
        let nameLbl = text(name, size: 12.5, weight: .semibold)
        nameLbl.maximumNumberOfLines = 1
        nameLbl.lineBreakMode = .byTruncatingTail
        nameLbl.setContentCompressionResistancePriority(NSLayoutConstraint.Priority(720), for: .horizontal)
        let cycleLabel = text(L10n.t("weekly_attribution.card.cycle_window", ["start": startStr, "end": endStr]), size: 11, color: Design.secondary)
        cycleLabel.maximumNumberOfLines = 1
        cycleLabel.lineBreakMode = .byTruncatingTail
        cycleLabel.setContentCompressionResistancePriority(NSLayoutConstraint.Priority(700), for: .horizontal)

        let confidenceKey = (pool["confidence"] as? String ?? "none").trimmingCharacters(in: .whitespacesAndNewlines)
        let confText = L10n.t("weekly_attribution.confidence.\(confidenceKey)", fallback: confidenceKey)
        let confColor: NSColor = confidenceKey == "high" ? Design.blue : (confidenceKey == "medium" ? accessibleWarningColor() : Design.secondary)
        let confBadge = pillBadge(confText, color: confColor)
        confBadge.label.font = .systemFont(ofSize: 9.5, weight: .semibold)
        confBadge.setContentCompressionResistancePriority(.required, for: .horizontal)

        let totalUsed = doubleVal(pool, "totalUsedPct")
        let remaining = doubleVal(pool, "remainingPct")
        let localPct = doubleVal(pool, "observedLocalUsedPct")
        let otherPct = doubleVal(pool, "confirmedOtherUsedPct")
        let mixedPct = doubleVal(pool, "unobservedMixedUsedPct")

        let usedSummary = text(
            "\(L10n.t("weekly_attribution.pool.official_used")) \(UsageMetricsPresentation.formatQuotaPct(totalUsed))% · \(L10n.t("weekly_attribution.pool.remaining", ["pct": UsageMetricsPresentation.formatQuotaPct(remaining)]))",
            size: 11.5,
            weight: .medium
        )
        usedSummary.font = .monospacedDigitSystemFont(ofSize: 11.5, weight: .medium)
        usedSummary.maximumNumberOfLines = 1
        usedSummary.setContentCompressionResistancePriority(.required, for: .horizontal)
        let head = horizontal([nameLbl, cycleLabel, confBadge, flexibleSpace(), usedSummary], spacing: 6)
        head.alignment = .centerY

        let bar = WeeklyAttributionStackedBarView()
        bar.update(totalUsedPct: totalUsed, observedLocalPct: localPct, confirmedOtherPct: otherPct, unobservedMixedPct: mixedPct)

        func makeTierChip(color: NSColor, titleKey: String, pct: Double) -> NSView {
            let dot = NSBox()
            dot.boxType = .custom; dot.borderWidth = 0; dot.cornerRadius = 3; dot.fillColor = color
            dot.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([dot.widthAnchor.constraint(equalToConstant: 6), dot.heightAnchor.constraint(equalToConstant: 6)])
            let val = text("\(UsageMetricsPresentation.formatQuotaPct(pct))%", size: 11.5, weight: .semibold)
            val.font = .monospacedDigitSystemFont(ofSize: 11.5, weight: .semibold)
            let row = horizontal([dot, text(L10n.t(titleKey), size: 11, color: Design.secondary), val, flexibleSpace()], spacing: 5)
            row.alignment = .centerY
            return row
        }

        let tiersRow = horizontal([
            makeTierChip(color: Design.blue, titleKey: "weekly_attribution.tier.observed_local", pct: localPct),
            makeTierChip(color: Design.color(0xD97706, 0xF59E0B), titleKey: "weekly_attribution.tier.confirmed_other", pct: otherPct),
            makeTierChip(color: Design.color(0xA1A1AA, 0x71717A), titleKey: "weekly_attribution.tier.unobserved_mixed", pct: mixedPct)
        ], spacing: 10)
        tiersRow.distribution = .fillEqually
        tiersRow.alignment = .centerY

        let localTokens = intVal(pool, "localTokens")
        let localReqs = intVal(pool, "localRequests")
        let unpricedReqs = intVal(pool, "unpricedRequests")
        let samples = intVal(pool, "calibrationSamples")
        let snapshots = intVal(pool, "snapshotCount")
        var metaParts = [
            "\(L10n.t("weekly_attribution.pool.tokens_label")): \(InterfaceText.formatCompactTokens(localTokens, formatSmallWithLocale: true))",
            "\(L10n.t("weekly_attribution.pool.requests_label")): \(L10n.t("weekly_attribution.pool.requests_value", ["count": InterfaceText.formatInteger(localReqs)]))",
            L10n.t("weekly_attribution.pool.samples_meta", ["samples": samples, "snapshots": snapshots])
        ]
        if unpricedReqs > 0 {
            metaParts.append(L10n.t("weekly_attribution.pool.unpriced_note", ["count": unpricedReqs]))
        }
        let metaLabel = text(metaParts.joined(separator: " · "), size: 10.5, color: Design.secondary, wrap: true)
        metaLabel.font = .monospacedDigitSystemFont(ofSize: 10.5, weight: .regular)

        let box = NSBox()
        box.boxType = .custom
        box.cornerRadius = 9
        box.borderWidth = 0.5
        box.borderColor = Design.border
        box.fillColor = Design.subcard
        box.contentViewMargins = .zero
        let inner = vertical([head, bar, tiersRow, metaLabel], spacing: 8)
        for v in inner.arrangedSubviews { fillWidth(v, in: inner) }
        box.addSubview(inner)
        pin(inner, to: box, inset: 11)
        return box
    }

    private func buildHistoryRow(_ entry: [String: Any], poolName: String? = nil) -> NSView {
        let sStr = Self.formatCycleDate(doubleVal(entry, "cycleStartSec"))
        let eStr = Self.formatCycleDate(doubleVal(entry, "resetTimeSec"))
        let dateLbl = text(L10n.t("weekly_attribution.history.row_summary", ["start": sStr, "end": eStr]), size: 11, weight: .medium)
        dateLbl.maximumNumberOfLines = 1
        dateLbl.setContentCompressionResistancePriority(.required, for: .horizontal)
        let summaryText = [
            L10n.t("weekly_attribution.history.total_used", ["pct": UsageMetricsPresentation.formatQuotaPct(doubleVal(entry, "totalUsedPct"))]),
            L10n.t("weekly_attribution.history.local_used", ["pct": UsageMetricsPresentation.formatQuotaPct(doubleVal(entry, "observedLocalUsedPct"))]),
            L10n.t("weekly_attribution.history.others_used", ["pct": UsageMetricsPresentation.formatQuotaPct(doubleVal(entry, "confirmedOtherUsedPct"))]),
            L10n.t("weekly_attribution.history.mixed_used", ["pct": UsageMetricsPresentation.formatQuotaPct(doubleVal(entry, "unobservedMixedUsedPct"))])
        ].joined(separator: " · ")
        let statsLbl = text(summaryText, size: 11, color: Design.secondary)
        statsLbl.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        statsLbl.maximumNumberOfLines = 1
        statsLbl.lineBreakMode = .byTruncatingTail
        statsLbl.setContentCompressionResistancePriority(NSLayoutConstraint.Priority(710), for: .horizontal)
        let metricsLbl = text(
            L10n.t("weekly_attribution.history.metrics", [
                "tokens": InterfaceText.formatCompactTokens(intVal(entry, "localTokens"), formatSmallWithLocale: true),
                "requests": InterfaceText.formatInteger(intVal(entry, "localRequests"))
            ]),
            size: 10.5,
            color: Design.secondary
        )
        metricsLbl.font = .monospacedDigitSystemFont(ofSize: 10.5, weight: .regular)
        metricsLbl.maximumNumberOfLines = 1
        metricsLbl.lineBreakMode = .byTruncatingTail
        metricsLbl.setContentCompressionResistancePriority(NSLayoutConstraint.Priority(730), for: .horizontal)
        var rowItems: [NSView] = []
        if let poolName, !poolName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let poolLbl = text(poolName, size: 10.5, weight: .semibold, color: Design.blue)
            poolLbl.maximumNumberOfLines = 1
            poolLbl.lineBreakMode = .byTruncatingTail
            poolLbl.setContentCompressionResistancePriority(NSLayoutConstraint.Priority(720), for: .horizontal)
            rowItems.append(poolLbl)
        }
        rowItems.append(contentsOf: [dateLbl, statsLbl, flexibleSpace(), metricsLbl])
        let row = horizontal(rowItems, spacing: 10)
        row.alignment = .centerY
        return row
    }
}
