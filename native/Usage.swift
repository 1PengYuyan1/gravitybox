import Cocoa

struct UsageQueryIdentity: Equatable {
    let period: String
    let environmentId: String
    let accountId: String
    let customStartDate: String
    let customEndDate: String

    init(
        period: String,
        environmentId: String = "all",
        accountId: String = "all",
        customStartDate: String = "",
        customEndDate: String = ""
    ) {
        self.period = period
        let trimmedEnv = environmentId.trimmingCharacters(in: .whitespacesAndNewlines)
        self.environmentId = trimmedEnv.isEmpty ? "all" : trimmedEnv
        let trimmedAcc = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
        self.accountId = trimmedAcc.isEmpty ? "all" : trimmedAcc
        self.customStartDate = period == "custom" ? customStartDate.trimmingCharacters(in: .whitespacesAndNewlines) : ""
        self.customEndDate = period == "custom" ? customEndDate.trimmingCharacters(in: .whitespacesAndNewlines) : ""
    }

    func matches(_ report: [String: Any]) -> Bool {
        guard report["period"] as? String == period else { return false }
        if period == "custom",
           let range = (report["customRange"] as? [String: Any]) ?? (report["custom_range"] as? [String: Any]) {
            let rStart = ((range["startDate"] as? String) ?? (range["start_date"] as? String) ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let rEnd = ((range["endDate"] as? String) ?? (range["end_date"] as? String) ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !rStart.isEmpty && rStart != customStartDate { return false }
            if !rEnd.isEmpty && rEnd != customEndDate { return false }
        }
        let summary = report["summary"] as? [String: Any]
        let rawEnv = (report["selectedEnvironmentId"] as? String)
            ?? (report["selected_environment_id"] as? String)
            ?? (summary?["selectedEnvironmentId"] as? String)
            ?? (summary?["selected_environment_id"] as? String)
            ?? "all"
        let trimmedEnv = rawEnv.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedEnv = trimmedEnv.isEmpty ? "all" : trimmedEnv
        let rawAcc = (report["selectedAccountId"] as? String)
            ?? (report["selected_account_id"] as? String)
            ?? (summary?["selectedAccountId"] as? String)
            ?? (summary?["selected_account_id"] as? String)
            ?? "all"
        let trimmedAcc = rawAcc.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedAcc = trimmedAcc.isEmpty ? "all" : trimmedAcc
        return normalizedEnv == environmentId && normalizedAcc == accountId
    }
}

enum UsageFilterSupport {
    static func extractAvailableEnvironments(from report: [String: Any]) -> [[String: Any]] {
        let summary = report["summary"] as? [String: Any]
        return (report["availableEnvironments"] as? [[String: Any]])
            ?? (report["available_environments"] as? [[String: Any]])
            ?? (summary?["availableEnvironments"] as? [[String: Any]])
            ?? (summary?["available_environments"] as? [[String: Any]])
            ?? []
    }

    static func extractAvailableAccounts(from report: [String: Any]) -> [[String: Any]] {
        let summary = report["summary"] as? [String: Any]
        return (report["availableAccounts"] as? [[String: Any]])
            ?? (report["available_accounts"] as? [[String: Any]])
            ?? (summary?["availableAccounts"] as? [[String: Any]])
            ?? (summary?["available_accounts"] as? [[String: Any]])
            ?? []
    }

    static func extractEnvironmentBreakdown(from report: [String: Any]) -> [String: Any]? {
        let summary = report["summary"] as? [String: Any]
        return (report["environmentBreakdown"] as? [String: Any])
            ?? (report["environment_breakdown"] as? [String: Any])
            ?? (summary?["environmentBreakdown"] as? [String: Any])
            ?? (summary?["environment_breakdown"] as? [String: Any])
    }

    static func hasSshEnvironment(environments: [[String: Any]], breakdown: [String: Any]?, rows: [[String: Any]] = []) -> Bool {
        if environments.contains(where: { item in
            let kind = (item["kind"] as? String) ?? ""
            let id = (item["id"] as? String) ?? ""
            return kind == "ssh" || id.hasPrefix("ssh:")
        }) {
            return true
        }
        if let breakdown {
            if (breakdown["has_ssh_data"] as? Bool == true) || (breakdown["hasSshData"] as? Bool == true) {
                return true
            }
            if intVal(breakdown, "ssh_tokens", fallback: intVal(breakdown, "sshTokens")) > 0 {
                return true
            }
        }
        return rows.contains { row in
            let kind = (row["environment_kind"] as? String) ?? (row["environmentKind"] as? String) ?? ""
            let id = (row["environment_id"] as? String) ?? (row["environmentId"] as? String) ?? ""
            return kind == "ssh" || id.hasPrefix("ssh:")
        }
    }

    static func offlineSshHosts(environments: [[String: Any]], breakdown: [String: Any]?, report: [String: Any] = [:]) -> [String] {
        let summary = report["summary"] as? [String: Any]
        if let explicit = (breakdown?["offline_ssh_hosts"] as? [String])
            ?? (breakdown?["offlineSshHosts"] as? [String])
            ?? (report["offlineSshHosts"] as? [String])
            ?? (report["offline_ssh_hosts"] as? [String])
            ?? (summary?["offlineSshHosts"] as? [String])
            ?? (summary?["offline_ssh_hosts"] as? [String]) {
            return explicit.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        }
        var hosts: [String] = []
        for item in environments {
            let kind = (item["kind"] as? String) ?? ""
            let id = (item["id"] as? String) ?? ""
            guard kind == "ssh" || id.hasPrefix("ssh:") else { continue }
            guard (item["online"] as? Bool) == false else { continue }
            let rawHost = ((item["host_label"] as? String)
                ?? (item["hostLabel"] as? String)
                ?? (item["label"] as? String)
                ?? id).trimmingCharacters(in: .whitespacesAndNewlines)
            let cleaned = strippedSshPrefix(rawHost)
            if !cleaned.isEmpty && !hosts.contains(cleaned) {
                hosts.append(cleaned)
            }
        }
        return hosts
    }

    static func strippedOfflineSuffix(_ raw: String) -> String {
        var result = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        for suffix in ["（离线）", " (Offline)", "(Offline)"] {
            if result.hasSuffix(suffix) {
                result = String(result.dropLast(suffix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        return result
    }

    static func strippedSshPrefix(_ raw: String) -> String {
        var trimmed = strippedOfflineSuffix(raw)
        for prefix in ["SSH: ", "SSH · ", "ssh: ", "ssh · ", "ssh:", "host:"] {
            if trimmed.hasPrefix(prefix) {
                trimmed = String(trimmed.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                break
            }
        }
        return trimmed
    }

    static func cleanedHostLabel(
        from row: [String: Any],
        environments: [[String: Any]] = [],
        canonicalHosts: [CanonicalHostEnvironment] = []
    ) -> String {
        let envId = ((row["environment_id"] as? String) ?? (row["environmentId"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let rawLabel = ((row["environment_label"] as? String) ?? (row["environmentLabel"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !rawLabel.isEmpty {
            let cleaned = strippedSshPrefix(rawLabel)
            if !cleaned.isEmpty { return cleaned }
        }
        if !envId.isEmpty {
            if let live = canonicalHosts.first(where: { $0.environmentId == envId }) {
                return live.hostLabel
            }
            if let envItem = environments.first(where: { ($0["id"] as? String) == envId }) {
                let candidate = ((envItem["host_label"] as? String)
                    ?? (envItem["hostLabel"] as? String)
                    ?? (envItem["label"] as? String)
                    ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let cleaned = strippedSshPrefix(candidate)
                if !cleaned.isEmpty { return cleaned }
            }
            let cleanedId = strippedSshPrefix(envId)
            if !cleanedId.isEmpty { return cleanedId }
        }
        return "SSH"
    }

    static func localSharePercent(environments: [[String: Any]], breakdown: [String: Any]?) -> Int? {
        if let breakdown {
            if breakdown["local_share_pct"] != nil || breakdown["localSharePct"] != nil {
                let rawLocal = doubleVal(breakdown, "local_share_pct", fallback: doubleVal(breakdown, "localSharePct"))
                return max(0, min(100, Int(round(rawLocal))))
            }
            let localTokens = intVal(breakdown, "local_tokens", fallback: intVal(breakdown, "localTokens"))
            let sshTokens = intVal(breakdown, "ssh_tokens", fallback: intVal(breakdown, "sshTokens"))
            let total = localTokens + sshTokens
            if total > 0 {
                return max(0, min(100, Int(round((Double(localTokens) / Double(total)) * 100.0))))
            }
        }
        var localTokens = 0
        var totalEnvTokens = 0
        for env in environments {
            let id = (env["id"] as? String) ?? ""
            let kind = (env["kind"] as? String) ?? ""
            if id == "all" || kind == "all" { continue }
            let tokens = max(0, intVal(env, "total_tokens", fallback: intVal(env, "totalTokens")))
            if id == "local" || kind == "local" {
                localTokens += tokens
            }
            totalEnvTokens += tokens
        }
        guard totalEnvTokens > 0 else { return nil }
        return max(0, min(100, Int(round((Double(localTokens) / Double(totalEnvTokens)) * 100.0))))
    }

    static func sshSharePercentText(
        for environmentId: String,
        environments: [[String: Any]],
        breakdown: [String: Any]?,
        sshCount: Int
    ) -> String? {
        var totalEnvTokens = 0
        var hostTokens: Int?
        for env in environments {
            let id = (env["id"] as? String) ?? ""
            let kind = (env["kind"] as? String) ?? ""
            if id == "all" || kind == "all" { continue }
            let tokens = max(0, intVal(env, "total_tokens", fallback: intVal(env, "totalTokens")))
            totalEnvTokens += tokens
            if id == environmentId {
                hostTokens = tokens
            }
        }
        if totalEnvTokens <= 0, let breakdown {
            let localT = max(0, intVal(breakdown, "local_tokens", fallback: intVal(breakdown, "localTokens")))
            let sshT = max(0, intVal(breakdown, "ssh_tokens", fallback: intVal(breakdown, "sshTokens")))
            totalEnvTokens = localT + sshT
        }
        if let hostTokens, hostTokens > 0, totalEnvTokens > 0 {
            let pct = max(0, min(100, Int(round((Double(hostTokens) / Double(totalEnvTokens)) * 100.0))))
            return pct == 0 ? "<1%" : "\(pct)%"
        }
        if sshCount == 1, let breakdown {
            if breakdown["ssh_share_pct"] != nil || breakdown["sshSharePct"] != nil {
                let rawSsh = doubleVal(breakdown, "ssh_share_pct", fallback: doubleVal(breakdown, "sshSharePct"))
                let pct = max(0, min(100, Int(round(rawSsh))))
                return pct > 0 ? "\(pct)%" : nil
            }
            if let localPct = localSharePercent(environments: environments, breakdown: breakdown) {
                let sshPct = max(0, 100 - localPct)
                return sshPct > 0 ? "\(sshPct)%" : nil
            }
        }
        return nil
    }

    static func environmentShareNote(breakdown: [String: Any]?, selectedEnvironmentId: String) -> String? {
        guard selectedEnvironmentId == "all", let breakdown else { return nil }
        let localTokens = intVal(breakdown, "local_tokens", fallback: intVal(breakdown, "localTokens"))
        let sshTokens = intVal(breakdown, "ssh_tokens", fallback: intVal(breakdown, "sshTokens"))
        let hasSsh = (breakdown["has_ssh_data"] as? Bool) ?? (breakdown["hasSshData"] as? Bool) ?? (sshTokens > 0)
        guard hasSsh else { return nil }
        let hasExplicitPct = breakdown["local_share_pct"] != nil || breakdown["localSharePct"] != nil
        let localPct: Int
        let sshPct: Int
        if hasExplicitPct {
            let rawLocal = doubleVal(breakdown, "local_share_pct", fallback: doubleVal(breakdown, "localSharePct"))
            let clampedLocal = max(0, min(100, Int(round(rawLocal))))
            localPct = clampedLocal
            if breakdown["ssh_share_pct"] != nil || breakdown["sshSharePct"] != nil {
                let rawSsh = doubleVal(breakdown, "ssh_share_pct", fallback: doubleVal(breakdown, "sshSharePct"))
                sshPct = max(0, min(100, Int(round(rawSsh))))
            } else {
                sshPct = 100 - clampedLocal
            }
        } else {
            let total = localTokens + sshTokens
            guard total > 0 else { return nil }
            localPct = max(0, min(100, Int(round((Double(localTokens) / Double(total)) * 100.0))))
            sshPct = 100 - localPct
        }
        guard localTokens + sshTokens > 0 || (localPct + sshPct > 0) else { return nil }
        return L10n.t("usage.env.share_note", ["localPct": localPct, "sshPct": sshPct])
    }

    @discardableResult
    static func syncAccountPopup(
        _ popup: NSPopUpButton,
        accounts: [[String: Any]],
        cachedAccounts: [[String: Any]] = [],
        selectedId: String,
        allTitle: String,
        maxWidth: CGFloat = 220,
        fitsSelectedTitleOnly: Bool = true,
        masked: Bool = AccountIdentity.isPrivacyMaskEnabled
    ) -> String {
        if (popup.cell as? DesignPopUpCell)?.isTrackingMenu == true {
            let trimmed = selectedId.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? "all" : trimmed
        }
        if !(popup.cell is DesignPopUpCell) {
            Design.applyControls(popup)
        }
        if let cell = popup.cell as? DesignPopUpCell {
            cell.leadingImage = nil
            cell.leadingSymbolName = "person.crop.circle"
            cell.visualStyle = .headerPill
            cell.customHeight = 26
        }
        var items: [(id: String, title: String)] = [("all", allTitle)]
        var seen = Set<String>(["all", "unattributed"])
        let source = accounts.isEmpty ? cachedAccounts : accounts
        for acc in source {
            guard let rawId = (acc["id"] as? String) ?? (acc["email"] as? String) else { continue }
            let id = rawId.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !id.isEmpty, !seen.contains(id) else { continue }
            seen.insert(id)
            let email = (acc["email"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let label = (acc["label"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let name = (acc["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let title: String
            if masked {
                let shownEmail = AccountIdentity.displayEmail(email, masked: true)
                let shownName = AccountIdentity.maskDisplayName(name)
                if !shownName.isEmpty && name.caseInsensitiveCompare(email) != .orderedSame && !shownEmail.isEmpty {
                    title = "\(shownName) (\(shownEmail))"
                } else if !shownEmail.isEmpty {
                    title = shownEmail
                } else if !label.isEmpty {
                    title = AccountIdentity.maskDisplayName(label)
                } else if id.contains("@") {
                    title = AccountIdentity.displayEmail(id, masked: true)
                } else {
                    title = AccountIdentity.maskDisplayName(id)
                }
            } else {
                title = !email.isEmpty ? email : (!label.isEmpty ? label : (!name.isEmpty ? name : id))
            }
            items.append((id, title))
        }
        let trimmedSelected = selectedId.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedSelected: String
        if trimmedSelected.isEmpty
            || trimmedSelected == "unattributed"
            || !items.contains(where: { $0.id == trimmedSelected }) {
            normalizedSelected = "all"
        } else {
            normalizedSelected = trimmedSelected
        }
        applyPopupItems(
            popup,
            items: items,
            selectedId: normalizedSelected,
            maxWidth: maxWidth,
            fitsSelectedTitleOnly: fitsSelectedTitleOnly,
            isActiveState: normalizedSelected != "all"
        )
        return normalizedSelected
    }

    private static func applyPopupItems(
        _ popup: NSPopUpButton,
        items: [(id: String, title: String)],
        selectedId: String,
        maxWidth: CGFloat,
        fitsSelectedTitleOnly: Bool = true,
        isActiveState: Bool = false
    ) {
        let existingCell = popup.cell as? DesignPopUpCell
        let oldFits = existingCell?.fitsSelectedTitleOnly ?? false
        let oldStyle = existingCell?.visualStyle ?? .form
        let oldCustomHeight = existingCell?.customHeight
        let oldActive = existingCell?.isActiveState ?? false
        let currentItems: [(id: String, title: String)] = (popup.menu?.items ?? []).map {
            (id: ($0.representedObject as? String) ?? "", title: $0.title)
        }
        var itemsMatch = currentItems.count == items.count
        if itemsMatch {
            for idx in 0..<items.count {
                if currentItems[idx].id != items[idx].id || currentItems[idx].title != items[idx].title {
                    itemsMatch = false
                    break
                }
            }
        }
        let targetIdx = items.firstIndex(where: { $0.id == selectedId }) ?? 0
        let targetId = items.indices.contains(targetIdx) ? items[targetIdx].id : ""
        let currentSelectedId = popup.selectedItem?.representedObject as? String
        let currentMaxWidth = popup.constraints.first(where: { $0.identifier == "usage-popup-max-width" })?.constant
        let currentDesignMax = popup.constraints.first(where: { $0.identifier == "design-control-max-width" })?.constant
        let currentHeightConstraint = popup.constraints.first(where: { $0.identifier == "design-control-height" })?.constant
        let effectiveFits = true
        let designMaxMatches = currentDesignMax == maxWidth

        if itemsMatch
            && currentSelectedId == targetId
            && oldFits == effectiveFits
            && oldStyle == .headerPill
            && oldCustomHeight == 26
            && oldActive == isActiveState
            && currentHeightConstraint == 26
            && currentMaxWidth == maxWidth
            && designMaxMatches {
            return
        }

        if let cell = popup.cell as? DesignPopUpCell {
            cell.visualStyle = .headerPill
            cell.customHeight = 26
            cell.fitsSelectedTitleOnly = true
            cell.isActiveState = isActiveState
        }
        if let existingH = popup.constraints.first(where: { $0.identifier == "design-control-height" }) {
            existingH.constant = 26
        } else {
            let hConstraint = popup.heightAnchor.constraint(equalToConstant: 26)
            hConstraint.identifier = "design-control-height"
            hConstraint.isActive = true
        }
        if !itemsMatch {
            popup.removeAllItems()
            for entry in items {
                let item = NSMenuItem(title: entry.title, action: nil, keyEquivalent: "")
                item.representedObject = entry.id
                popup.menu?.addItem(item)
            }
        }
        if popup.numberOfItems > targetIdx {
            popup.selectItem(at: targetIdx)
        }
        let fitted = Design.syncPopUpWidth(popup, maxWidth: maxWidth)
        if let widthConstraint = popup.constraints.first(where: { $0.identifier == "design-control-width" }) {
            widthConstraint.constant = min(maxWidth, fitted)
        }
        if let existingMax = popup.constraints.first(where: { $0.identifier == "usage-popup-max-width" }) {
            existingMax.constant = maxWidth
        } else {
            let maxConstraint = popup.widthAnchor.constraint(lessThanOrEqualToConstant: maxWidth)
            maxConstraint.identifier = "usage-popup-max-width"
            maxConstraint.priority = NSLayoutConstraint.Priority(999)
            maxConstraint.isActive = true
        }
        popup.invalidateIntrinsicContentSize()
        popup.needsDisplay = true
    }

    static func breakdownFingerprint(_ breakdown: [String: Any]?, environments: [[String: Any]]) -> String {
        let envSig = environments.map { env in
            let id = env["id"] as? String ?? ""
            let online = (env["online"] as? Bool).map { $0 ? "1" : "0" } ?? "?"
            return "\(id):\(online)"
        }.joined(separator: ",")
        let localT = breakdown.map { intVal($0, "local_tokens", fallback: intVal($0, "localTokens")) } ?? 0
        let sshT = breakdown.map { intVal($0, "ssh_tokens", fallback: intVal($0, "sshTokens")) } ?? 0
        let hasSsh = breakdown.map { (($0["has_ssh_data"] as? Bool) ?? ($0["hasSshData"] as? Bool) ?? (sshT > 0)) ? "1" : "0" } ?? "0"
        let offline = offlineSshHosts(environments: environments, breakdown: breakdown).joined(separator: ",")
        return "\(L10n.shared.currentLocale)|\(envSig)|\(hasSsh):\(localT):\(sshT):\(offline)"
    }
}

final class UsagePage: NSObject {
    unowned let app: Assistant
    let view: NSView

    let periodSegment = DesignSegmentedControl(
        labels: [
            L10n.t("usage.period.today"),
            L10n.t("usage.period.7d"),
            L10n.t("usage.period.30d"),
            L10n.t("usage.period.all"),
            L10n.t("usage.period.custom")
        ],
        trackingMode: .selectOne,
        target: nil,
        action: nil,
        equalWidthSegments: false,
        segmentHorizontalPadding: 12,
        minSegmentWidth: 42
    )
    private var remoteSessionsObserver: NSObjectProtocol?
    let environmentPill = EnvironmentContextPill(style: .headerPill, compact: false, minWidth: 68, maxWidth: 180, height: 26)
    let shareNoteLabel = text("", size: 11.5, color: .secondaryLabelColor)
    let accountPopup = DesignPopUpButton(frame: .zero, pullsDown: false)
    let contextBarRow: NSStackView
    let customDateRow = DesignCardBox()
    let startDateLabel = text(L10n.t("usage.custom.start_date"), size: 11.5, weight: .medium, color: Design.secondary)
    let startDatePicker = DesignDatePicker()
    let customRangeArrowView = symbol("arrow.right", size: 10, color: Design.secondary.withAlphaComponent(0.65))
    let endDateLabel = text(L10n.t("usage.custom.end_date"), size: 11.5, weight: .medium, color: Design.secondary)
    let endDatePicker = DesignDatePicker()
    let customDateSummaryBadge = pillBadge("", color: Design.blue)
    let customDateErrorLabel = text("", size: 11, color: accessibleWarningColor(), wrap: false)
    let historicalEnvNoticeBox = DesignCardBox()
    let historicalEnvNoticeLabel = text("", size: 11.5, color: .secondaryLabelColor, wrap: true)
    let historicalEnvBadge = pillBadge(L10n.t("usage.env.historical_badge", fallback: "历史已归档"), color: Design.blue)
    let refreshButton: InlineRefreshButton
    let exportButton = DesignButton(title: L10n.t("usage.export_btn"), target: nil, action: #selector(exportUsage))

    // 顶部 4 张 KPI 指标卡
    let totalTokensMetric = metricValue()
    let tokensDetail = text(L10n.t("usage.tokens.placeholder"), size: 11, color: .secondaryLabelColor, wrap: true)
    let costTitle = text(L10n.t("usage.section.cost"), size: 12, weight: .semibold)
    let costStatusBadge = pillBadge("", color: accessibleWarningColor())
    let usdMetric = metricValue()
    let usdDetail = text("", size: 11, color: .secondaryLabelColor, wrap: true)
    let cacheRateMetric = metricValue()
    let cacheTrack = UsageCacheTrack()
    let requestDetailsButton = button(L10n.t("usage.request_details_btn"), target: nil, action: #selector(showLog))
    let cacheRateDetail = text("", size: 11, color: .secondaryLabelColor, wrap: true)
    let requestsMetric = metricValue()
    let requestsDetail = text("", size: 10.5, color: Design.secondary, wrap: false)
    let speedMetric = metricValue()
    let speedDetail = text(L10n.t("usage.speed.no_samples"), size: 10.5, color: Design.secondary, wrap: false)
    private var requestsSubcardBox: DesignCardBox?
    private var speedSubcardBox: DesignCardBox?

    // 中部可视化图表
    let trendTitleLabel = text(L10n.t("usage.trend_title.today"), size: 13.5, weight: .semibold)
    let trendHoverDetailLabel = text("", size: 11, color: Design.secondary)
    let trendChart = UsageTrendChartView()
    let donutChart = ModelDonutChartView()
    let donutLegendStack = NSStackView()

    // Model summaries share the same card surface as the rest of the application.
    let effortModeSegment = DesignSegmentedControl(
        labels: [L10n.t("usage.model_view.folded"), L10n.t("usage.model_view.by_effort")],
        trackingMode: .selectOne,
        target: nil,
        action: nil,
        compact: true,
        equalWidthSegments: false,
        segmentHorizontalPadding: 12,
        minSegmentWidth: 48
    )
    let modelsBreakdownStack = NSStackView()
    let modelsCountLabel = text("", size: 11.5, color: .secondaryLabelColor)

    let statusSummary = text("", size: 11.5, color: .secondaryLabelColor, wrap: true)
    let footerBox = DesignCardBox()

    var latestReport: [String: Any] = [:]
    var latestReportIdentity: UsageQueryIdentity?
    var logController: UsageLogController?
    var loading = false
    private var requestGeneration: Int = 0
    private var pendingFilterFetchGeneration: Int = 0
    var selectedEnvironmentId: String = "all"
    var selectedAccountId: String = "all"
    private(set) var customStartDate: String
    private(set) var customEndDate: String
    private var availableEnvironments: [[String: Any]] = []
    private var availableAccounts: [[String: Any]] = []
    // E02: 与总览页一致的 15s 节流指纹，避免每次 3s tick 都重拉 usage_summary 并重建图表。
    var metricsKey = ""
    private var renderedSnapshotKey = ""
    private var lastFallbackRefetchKey = ""
    private var restoreScroll = true
    var lastFetchTime: Date = .distantPast
    var modelRows: [[String: Any]] = []
    var effortModelRows: [[String: Any]] = []
    var hasThinkingEffortVariants: Bool = false
    var isEffortSplitMode: Bool = false
    let periods = ["today", "7d", "30d", "all", "custom"]
    let palette: [NSColor] = [
        Design.color(0x2563EB, 0x3B82F6),
        Design.color(0x0D9488, 0x2DD4BF),
        Design.color(0x7C3AED, 0xA78BFA),
        Design.color(0xD97706, 0xFBBF24),
        Design.color(0x4F46E5, 0x818CF8),
        Design.color(0xDB2777, 0xF472B6)
    ]

    private static let isoDayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func isoDayString(from date: Date) -> String {
        isoDayFormatter.string(from: date)
    }

    static func parseIsoDay(_ raw: String) -> Date? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count == 10, let base = isoDayFormatter.date(from: trimmed) else { return nil }
        return base.addingTimeInterval(12 * 3600)
    }

    static func defaultCustomDateRange(reference: Date = Date()) -> (start: String, end: String) {
        let cal = Calendar(identifier: .gregorian)
        let startDate = cal.date(byAdding: .day, value: -6, to: reference) ?? reference
        return (isoDayString(from: startDate), isoDayString(from: reference))
    }

    deinit {
        if let remoteSessionsObserver {
            NotificationCenter.default.removeObserver(remoteSessionsObserver)
        }
    }

    init(app: Assistant) {
        self.app = app
        let defaultRange = Self.defaultCustomDateRange()
        let savedStart = app.usageCustomStartDate.trimmingCharacters(in: .whitespacesAndNewlines)
        let savedEnd = app.usageCustomEndDate.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasValidSaved = Self.parseIsoDay(savedStart) != nil && Self.parseIsoDay(savedEnd) != nil
        self.customStartDate = hasValidSaved ? savedStart : defaultRange.start
        self.customEndDate = hasValidSaved ? savedEnd : defaultRange.end
        if app.usageCustomStartDate != self.customStartDate {
            app.usageCustomStartDate = self.customStartDate
        }
        if app.usageCustomEndDate != self.customEndDate {
            app.usageCustomEndDate = self.customEndDate
        }
        self.isEffortSplitMode = app.usageModelEffortSplit
        let scopeEnv = app.usageFilterScope.rawEnvironmentId
        let legacyEnv = app.usageSelectedEnvironment.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedInitialEnv = (scopeEnv != "all" || legacyEnv.isEmpty) ? scopeEnv : legacyEnv
        self.selectedEnvironmentId = resolvedInitialEnv
        if app.usageFilterScope.rawEnvironmentId != resolvedInitialEnv {
            app.setUsageFilterScope(
                EnvironmentScope(rawEnvironmentId: resolvedInitialEnv),
                persist: false,
                syncOverview: false,
                syncUsagePage: false,
                syncMenuPanel: false
            )
        }
        let initialAcc = app.usageSelectedAccount.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedInitialAcc = (initialAcc.isEmpty || initialAcc == "unattributed") ? "all" : initialAcc
        self.selectedAccountId = normalizedInitialAcc
        if app.usageSelectedAccount != normalizedInitialAcc {
            app.usageSelectedAccount = normalizedInitialAcc
        }
        refreshButton = InlineRefreshButton(
            L10n.t("common.refresh"),
            width: 78,
            target: nil,
            action: #selector(refreshUsage)
        )
        refreshButton.toolTip = nil
        refreshButton.setAccessibilityLabel(L10n.t("common.refresh"))
        refreshButton.setContentHuggingPriority(.required, for: .horizontal)
        refreshButton.setContentCompressionResistancePriority(.required, for: .horizontal)

        exportButton.bezelStyle = .rounded
        exportButton.isBordered = false
        exportButton.font = .systemFont(ofSize: 12, weight: .medium)
        exportButton.controlSize = .regular
        exportButton.toolTip = nil
        exportButton.setAccessibilityLabel(L10n.t("usage.export_btn"))
        exportButton.setContentHuggingPriority(.required, for: .horizontal)
        exportButton.setContentCompressionResistancePriority(.required, for: .horizontal)

        let initialPeriodSeg = max(0, min(periods.count - 1, app.usageSelectedPeriod))
        if app.usageSelectedPeriod != initialPeriodSeg {
            app.usageSelectedPeriod = initialPeriodSeg
        }
        periodSegment.selectedSegment = initialPeriodSeg
        periodSegment.controlSize = .regular
        periodSegment.setAccessibilityLabel(L10n.t("usage.period_a11y"))
        periodSegment.setContentHuggingPriority(.required, for: .horizontal)
        periodSegment.setContentCompressionResistancePriority(.required, for: .horizontal)
        periodSegment.translatesAutoresizingMaskIntoConstraints = false
        periodSegment.heightAnchor.constraint(equalToConstant: 28).isActive = true

        startDateLabel.setContentHuggingPriority(.required, for: .horizontal)
        startDateLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        endDateLabel.setContentHuggingPriority(.required, for: .horizontal)
        endDateLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        customRangeArrowView.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 10, weight: .medium)
        customRangeArrowView.setContentHuggingPriority(.required, for: .horizontal)
        customRangeArrowView.setContentCompressionResistancePriority(.required, for: .horizontal)
        customDateSummaryBadge.label.font = .monospacedDigitSystemFont(ofSize: 10.5, weight: .semibold)
        customDateSummaryBadge.setContentHuggingPriority(.required, for: .horizontal)
        customDateSummaryBadge.setContentCompressionResistancePriority(.required, for: .horizontal)
        for picker in [startDatePicker, endDatePicker] {
            picker.locale = Locale(identifier: "en_US_POSIX")
            picker.calendar = Calendar(identifier: .gregorian)
            picker.timeZone = .current
        }
        startDatePicker.pickerRole = .rangeStart
        endDatePicker.pickerRole = .rangeEnd
        startDatePicker.identifier = NSUserInterfaceItemIdentifier("usage-custom-start-picker")
        endDatePicker.identifier = NSUserInterfaceItemIdentifier("usage-custom-end-picker")
        startDatePicker.dateValue = Self.parseIsoDay(customStartDate) ?? Date()
        endDatePicker.dateValue = Self.parseIsoDay(customEndDate) ?? Date()
        startDatePicker.setAccessibilityLabel(L10n.t("usage.custom.start_date"))
        endDatePicker.setAccessibilityLabel(L10n.t("usage.custom.end_date"))
        customDateErrorLabel.font = .systemFont(ofSize: 11, weight: .medium)
        customDateErrorLabel.textColor = accessibleWarningColor()
        customDateErrorLabel.lineBreakMode = .byTruncatingTail
        customDateErrorLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        customDateErrorLabel.isHidden = true

        let customDateInner = horizontal(
            [startDateLabel, startDatePicker, customRangeArrowView, endDateLabel, endDatePicker, customDateSummaryBadge, customDateErrorLabel, flexibleSpace()],
            spacing: 7
        )
        customDateInner.setCustomSpacing(10, after: startDatePicker)
        customDateInner.setCustomSpacing(10, after: customRangeArrowView)
        customDateInner.setCustomSpacing(10, after: endDatePicker)
        customDateInner.alignment = .centerY
        customDateInner.detachesHiddenViews = true
        customDateRow.boxType = .custom
        customDateRow.cornerRadius = 10
        customDateRow.borderWidth = 0.5
        customDateRow.borderColor = Design.border
        customDateRow.fillColor = Design.subcard
        customDateRow.enablesHoverHighlight = false
        customDateRow.identifier = NSUserInterfaceItemIdentifier("usage-custom-date-row")
        customDateRow.addSubview(customDateInner)
        customDateInner.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            customDateInner.leadingAnchor.constraint(equalTo: customDateRow.leadingAnchor, constant: 12),
            customDateInner.trailingAnchor.constraint(equalTo: customDateRow.trailingAnchor, constant: -12),
            customDateInner.topAnchor.constraint(equalTo: customDateRow.topAnchor, constant: 7),
            customDateInner.bottomAnchor.constraint(equalTo: customDateRow.bottomAnchor, constant: -7)
        ])
        customDateRow.isHidden = (periods[initialPeriodSeg] != "custom")

        environmentPill.setAccessibilityLabel(L10n.t("usage.env.a11y", fallback: "按环境筛选用量"))

        shareNoteLabel.font = .monospacedDigitSystemFont(ofSize: 11.5, weight: .regular)
        shareNoteLabel.maximumNumberOfLines = 1
        shareNoteLabel.lineBreakMode = .byTruncatingTail
        shareNoteLabel.setContentHuggingPriority(.defaultHigh, for: .horizontal)
        shareNoteLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        shareNoteLabel.isHidden = true

        accountPopup.controlSize = .regular
        accountPopup.toolTip = nil
        accountPopup.setAccessibilityLabel(L10n.t("usage.account.a11y"))
        accountPopup.setContentHuggingPriority(.required, for: .horizontal)
        accountPopup.setContentCompressionResistancePriority(.required, for: .horizontal)

        effortModeSegment.selectedSegment = isEffortSplitMode ? 1 : 0
        effortModeSegment.controlSize = .small
        effortModeSegment.setAccessibilityLabel(L10n.t("usage.model_view.a11y"))
        effortModeSegment.toolTip = nil
        effortModeSegment.setAccessibilityHelp(L10n.t("usage.model_view.tooltip"))
        effortModeSegment.identifier = NSUserInterfaceItemIdentifier("usage-effort-mode-segment")
        effortModeSegment.setContentHuggingPriority(.required, for: .horizontal)
        effortModeSegment.setContentCompressionResistancePriority(.required, for: .horizontal)
        effortModeSegment.translatesAutoresizingMaskIntoConstraints = false
        effortModeSegment.heightAnchor.constraint(equalToConstant: 24).isActive = true
        effortModeSegment.isHidden = true

        contextBarRow = horizontal([environmentPill, shareNoteLabel, flexibleSpace(), accountPopup, effortModeSegment], spacing: 8)
        contextBarRow.alignment = .centerY
        contextBarRow.detachesHiddenViews = true
        contextBarRow.identifier = NSUserInterfaceItemIdentifier("usage-context-bar")
        contextBarRow.translatesAutoresizingMaskIntoConstraints = false
        contextBarRow.heightAnchor.constraint(equalToConstant: 28).isActive = true
        contextBarRow.isHidden = true

        let histIcon = symbol("clock.badge.checkmark", size: 13, color: Design.blue)
        histIcon.setContentHuggingPriority(.required, for: .horizontal)
        historicalEnvNoticeLabel.setContentHuggingPriority(.defaultLow, for: .horizontal)
        historicalEnvNoticeLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        historicalEnvBadge.label.font = .systemFont(ofSize: 10, weight: .semibold)
        historicalEnvBadge.setContentHuggingPriority(.required, for: .horizontal)
        historicalEnvBadge.setContentCompressionResistancePriority(.required, for: .horizontal)
        let histRow = horizontal([histIcon, historicalEnvNoticeLabel, flexibleSpace(), historicalEnvBadge], spacing: 8)
        histRow.alignment = .centerY
        historicalEnvNoticeBox.boxType = .custom
        historicalEnvNoticeBox.cornerRadius = 10
        historicalEnvNoticeBox.borderWidth = 0.75
        historicalEnvNoticeBox.borderColor = Design.dynamicAlpha(Design.blue, 0.22, 0.30)
        historicalEnvNoticeBox.fillColor = Design.dynamicAlpha(Design.blue, 0.05, 0.09)
        historicalEnvNoticeBox.enablesHoverHighlight = false
        historicalEnvNoticeBox.addSubview(histRow)
        histRow.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            histRow.leadingAnchor.constraint(equalTo: historicalEnvNoticeBox.leadingAnchor, constant: 12),
            histRow.trailingAnchor.constraint(equalTo: historicalEnvNoticeBox.trailingAnchor, constant: -12),
            histRow.topAnchor.constraint(equalTo: historicalEnvNoticeBox.topAnchor, constant: 9),
            histRow.bottomAnchor.constraint(equalTo: historicalEnvNoticeBox.bottomAnchor, constant: -9)
        ])
        historicalEnvNoticeBox.isHidden = true

        let titleLabel = text(L10n.t("usage.title"), size: 24, weight: .semibold)
        titleLabel.identifier = NSUserInterfaceItemIdentifier("page-title")
        titleLabel.setContentHuggingPriority(.required, for: .horizontal)
        titleLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        titleLabel.setContentCompressionResistancePriority(.required, for: .vertical)

        let headerSpacer = NSView()
        headerSpacer.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        headerSpacer.setContentCompressionResistancePriority(NSLayoutConstraint.Priority(1), for: .horizontal)

        let headerActions = horizontal([periodSegment, refreshButton, exportButton], spacing: 6)
        headerActions.alignment = .centerY
        headerActions.setContentHuggingPriority(.required, for: .horizontal)
        headerActions.setContentCompressionResistancePriority(.required, for: .horizontal)

        let headerRow = horizontal([titleLabel, headerSpacer, headerActions], spacing: 10)
        headerRow.alignment = .centerY
        headerRow.detachesHiddenViews = true
        headerRow.identifier = NSUserInterfaceItemIdentifier("usage-page-header")
        headerRow.setCustomSpacing(0, after: headerSpacer)

        let root = vertical([headerRow], spacing: Design.Spacing.standard)
        root.detachesHiddenViews = true
        root.addArrangedSubview(customDateRow)
        root.setCustomSpacing(8, after: customDateRow)
        root.addArrangedSubview(historicalEnvNoticeBox)
        totalTokensMetric.font = .monospacedDigitSystemFont(ofSize: 30, weight: .semibold)
        trendHoverDetailLabel.font = .monospacedDigitSystemFont(ofSize: 11, weight: .medium)
        trendHoverDetailLabel.alignment = .right
        trendHoverDetailLabel.maximumNumberOfLines = 1
        trendHoverDetailLabel.lineBreakMode = .byTruncatingTail
        trendHoverDetailLabel.isHidden = true
        let trendTitleStack = vertical([trendTitleLabel, trendHoverDetailLabel], spacing: 3)
        trendTitleStack.alignment = .trailing
        trendTitleStack.detachesHiddenViews = true
        let trendHeader = horizontal([vertical([text(L10n.t("usage.section.token_usage"), size: 11, color: Design.secondary), totalTokensMetric, tokensDetail], spacing: 4), flexibleSpace(), trendTitleStack])

        trendChart.setFixedHeight(86)
        let trend = vertical([trendHeader, trendChart], spacing: 8)
        trend.detachesHiddenViews = true
        fillWidth(trendHeader, in: trend); fillWidth(trendChart, in: trend)
        root.addArrangedSubview(group([trend], inset: 14))
        costTitle.font = .systemFont(ofSize: 13, weight: .semibold)
        costTitle.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        costStatusBadge.label.font = .systemFont(ofSize: 10, weight: .semibold)
        costStatusBadge.isHidden = true
        costStatusBadge.setContentHuggingPriority(.required, for: .horizontal)
        costStatusBadge.setContentCompressionResistancePriority(.required, for: .horizontal)
        usdMetric.font = .monospacedDigitSystemFont(ofSize: 24, weight: .semibold)
        usdMetric.setContentCompressionResistancePriority(.required, for: .horizontal)
        donutLegendStack.orientation = .vertical; donutLegendStack.alignment = .leading; donutLegendStack.spacing = 5
        donutLegendStack.setContentHuggingPriority(.defaultLow, for: .horizontal)
        let costHeading = horizontal([costTitle, costStatusBadge, flexibleSpace(), usdMetric], spacing: 8)
        costHeading.alignment = .centerY
        costHeading.detachesHiddenViews = true
        costHeading.heightAnchor.constraint(equalToConstant: 28).isActive = true
        let donutBody = horizontal([donutChart, donutLegendStack], spacing: 10)
        donutBody.alignment = .centerY
        donutBody.distribution = .fill
        donutBody.detachesHiddenViews = true
        donutChart.setContentHuggingPriority(.required, for: .horizontal)
        donutChart.setContentCompressionResistancePriority(.required, for: .horizontal)
        donutLegendStack.translatesAutoresizingMaskIntoConstraints = false
        donutLegendStack.setContentHuggingPriority(NSLayoutConstraint.Priority(100), for: .horizontal)
        donutLegendStack.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let donutBodyHost = NSView()
        donutBodyHost.translatesAutoresizingMaskIntoConstraints = false
        donutBodyHost.setContentHuggingPriority(NSLayoutConstraint.Priority(200), for: .vertical)
        donutBodyHost.addSubview(donutBody)
        let donutBodyTight = donutBodyHost.heightAnchor.constraint(equalTo: donutBody.heightAnchor)
        donutBodyTight.priority = NSLayoutConstraint.Priority(210)
        NSLayoutConstraint.activate([
            donutBody.leadingAnchor.constraint(equalTo: donutBodyHost.leadingAnchor),
            donutBody.trailingAnchor.constraint(equalTo: donutBodyHost.trailingAnchor),
            donutBody.centerYAnchor.constraint(equalTo: donutBodyHost.centerYAnchor),
            donutBody.topAnchor.constraint(greaterThanOrEqualTo: donutBodyHost.topAnchor),
            donutBody.bottomAnchor.constraint(lessThanOrEqualTo: donutBodyHost.bottomAnchor),
            donutBodyTight
        ])
        usdDetail.isHidden = true
        let donutContent = vertical([costHeading, divider(), donutBodyHost, usdDetail], spacing: 12)
        donutContent.detachesHiddenViews = true
        for row in donutContent.arrangedSubviews { fillWidth(row, in: donutContent) }

        cacheRateMetric.font = .monospacedDigitSystemFont(ofSize: 22, weight: .semibold)
        Self.applyRequestsMetricValue(requestsMetric, requests: nil)
        Self.applySpeedMetricValue(speedMetric, tps: nil)
        requestDetailsButton.controlSize = .small
        let requestHeading = horizontal([text(L10n.t("usage.section.requests_cache"), size: 13, weight: .semibold), flexibleSpace(), requestDetailsButton], spacing: 8)
        requestHeading.alignment = .centerY
        requestHeading.heightAnchor.constraint(equalToConstant: 28).isActive = true

        let cacheTitle = text(L10n.t("usage.section.cache_hit_rate"), size: 12, weight: .semibold, color: .labelColor)
        cacheTitle.identifier = NSUserInterfaceItemIdentifier("usage-cache-title")
        let cacheLeft = vertical([cacheTitle, cacheRateDetail], spacing: 3)
        let cacheHeading = horizontal([cacheLeft, flexibleSpace(), cacheRateMetric], spacing: 10)
        cacheHeading.alignment = .centerY
        let cacheStats = vertical([cacheHeading, cacheTrack], spacing: 9)
        fillWidth(cacheHeading, in: cacheStats); fillWidth(cacheTrack, in: cacheStats)

        // 当左侧费用卡因 5 行图例变高时，保留右侧首行与左侧图例首行同一 12pt 起跑线，把额外纵向空间放在进度条与下方双列子卡之间
        let cacheFlexGap = NSView()
        cacheFlexGap.translatesAutoresizingMaskIntoConstraints = false
        cacheFlexGap.setContentHuggingPriority(NSLayoutConstraint.Priority(200), for: .vertical)
        cacheFlexGap.setContentCompressionResistancePriority(NSLayoutConstraint.Priority(200), for: .vertical)
        let collapseFlexGap = cacheFlexGap.heightAnchor.constraint(equalToConstant: 0)
        collapseFlexGap.priority = NSLayoutConstraint.Priority(210)
        collapseFlexGap.isActive = true

        func makeEfficiencySubcard(id: String, title: String, metric: NSTextField, detail: NSTextField) -> DesignCardBox {
            let titleLabel = text(title, size: 11, weight: .medium, color: Design.secondary)
            titleLabel.cell?.wraps = false
            titleLabel.maximumNumberOfLines = 1
            titleLabel.lineBreakMode = .byTruncatingTail
            titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

            metric.cell?.wraps = false
            metric.maximumNumberOfLines = 1
            metric.lineBreakMode = .byTruncatingTail
            metric.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

            detail.font = .monospacedDigitSystemFont(ofSize: 10.5, weight: .regular)
            detail.textColor = Design.secondary
            detail.cell?.wraps = false
            detail.maximumNumberOfLines = 1
            detail.lineBreakMode = .byTruncatingTail
            detail.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

            let stack = vertical([titleLabel, metric, detail], spacing: 4)
            stack.setCustomSpacing(5, after: metric)
            fillWidth(titleLabel, in: stack)
            fillWidth(metric, in: stack)
            fillWidth(detail, in: stack)

            let box = DesignCardBox()
            box.identifier = NSUserInterfaceItemIdentifier(id)
            box.boxType = .custom
            box.cornerRadius = 10
            box.borderWidth = 0.5
            box.borderColor = Design.border
            box.fillColor = Design.dynamicAlpha(Design.color(0x000000, 0xFFFFFF), 0.025, 0.035)
            box.enablesHoverHighlight = false
            box.contentViewMargins = .zero
            box.translatesAutoresizingMaskIntoConstraints = false
            box.setContentHuggingPriority(.required, for: .vertical)
            box.addSubview(stack)
            stack.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                stack.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 11),
                stack.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -11),
                stack.topAnchor.constraint(equalTo: box.topAnchor, constant: 10),
                stack.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -10)
            ])
            return box
        }

        let requestsSubcard = makeEfficiencySubcard(
            id: "requests-subcard",
            title: L10n.t("usage.section.total_requests"),
            metric: requestsMetric,
            detail: requestsDetail
        )
        let speedSubcard = makeEfficiencySubcard(
            id: "speed-subcard",
            title: L10n.t("usage.section.output_speed"),
            metric: speedMetric,
            detail: speedDetail
        )
        let subcardsRow = horizontal([requestsSubcard, speedSubcard], spacing: 10)
        subcardsRow.distribution = .fillEqually
        subcardsRow.alignment = .top
        subcardsRow.setContentHuggingPriority(.required, for: .vertical)
        requestsSubcard.heightAnchor.constraint(equalTo: speedSubcard.heightAnchor).isActive = true

        let requestContent = vertical([requestHeading, divider(), cacheStats, cacheFlexGap, subcardsRow], spacing: 12)
        requestContent.setCustomSpacing(0, after: cacheStats)
        requestContent.detachesHiddenViews = true
        for row in requestContent.arrangedSubviews { fillWidth(row, in: requestContent) }
        let costCard = group([donutContent], inset: 15); let requestCard = group([requestContent], inset: 15); requestCard.identifier = NSUserInterfaceItemIdentifier("requests-cache-card")
        let middle = horizontal([costCard, requestCard], spacing: 12); middle.distribution = .fill; middle.alignment = .top
        costCard.heightAnchor.constraint(equalTo: requestCard.heightAnchor).isActive = true
        costCard.widthAnchor.constraint(equalTo: requestCard.widthAnchor, multiplier: 1.12).isActive = true
        root.addArrangedSubview(middle)
        modelsBreakdownStack.orientation = .vertical; modelsBreakdownStack.alignment = .leading; modelsBreakdownStack.spacing = 14
        modelsBreakdownStack.identifier = NSUserInterfaceItemIdentifier("model-usage-list")
        let breakdownHeader = horizontal([text(L10n.t("usage.section.model_breakdown"), size: 13, weight: .semibold), flexibleSpace(), modelsCountLabel], spacing: 8)
        breakdownHeader.alignment = .centerY
        breakdownHeader.detachesHiddenViews = true
        let breakdown = vertical([breakdownHeader, modelsBreakdownStack], spacing: 16)
        for row in breakdown.arrangedSubviews { fillWidth(row, in: breakdown) }
        let footerRow = horizontal([statusSummary], spacing: 8)
        footerRow.alignment = .centerY
        footerBox.boxType = .custom
        footerBox.cornerRadius = 10
        footerBox.borderWidth = 0.5
        footerBox.borderColor = Design.border
        footerBox.fillColor = Design.subcard
        footerBox.contentViewMargins = NSSize(width: 12, height: 10)
        footerBox.addSubview(footerRow)
        footerRow.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            footerRow.leadingAnchor.constraint(equalTo: footerBox.leadingAnchor, constant: 12),
            footerRow.trailingAnchor.constraint(equalTo: footerBox.trailingAnchor, constant: -12),
            footerRow.topAnchor.constraint(equalTo: footerBox.topAnchor, constant: 10),
            footerRow.bottomAnchor.constraint(equalTo: footerBox.bottomAnchor, constant: -10)
        ])
        footerBox.isHidden = true
        let breakdownCard = group([breakdown])
        breakdownCard.identifier = NSUserInterfaceItemIdentifier("model-breakdown-card")
        root.addArrangedSubview(breakdownCard); root.addArrangedSubview(footerBox)

        view = scrollPage(root, stickySubHeader: contextBarRow)
        super.init()

        self.requestsSubcardBox = requestsSubcard
        self.speedSubcardBox = speedSubcard

        trendTitleLabel.stringValue = Self.trendTitleForPeriod(periods[initialPeriodSeg])
        trendChart.onHoverPoint = { [weak self] point in
            self?.syncTrendHoverDetail(point)
        }
        syncCustomDateRangeError()
        exportButton.target = self
        accountPopup.target = self
        accountPopup.action = #selector(accountChanged(_:))
        startDatePicker.target = self
        startDatePicker.action = #selector(customDatePickerChanged(_:))
        endDatePicker.target = self
        endDatePicker.action = #selector(customDatePickerChanged(_:))
        startDatePicker.onWillOpenPopover = { [weak self] in
            self?.endDatePicker.dismissPopover()
        }
        endDatePicker.onWillOpenPopover = { [weak self] in
            self?.startDatePicker.dismissPopover()
        }
        effortModeSegment.target = self
        effortModeSegment.action = #selector(effortModeChanged(_:))
        environmentPill.onSelectScope = { [weak self] scope in
            self?.applyEnvironmentSelection(scope.rawEnvironmentId)
        }
        UsageFilterSupport.syncAccountPopup(
            accountPopup,
            accounts: [],
            cachedAccounts: app.cachedAccounts,
            selectedId: selectedAccountId,
            allTitle: L10n.t("usage.account.all"),
            maxWidth: 210,
            fitsSelectedTitleOnly: true
        )
        accountPopup.toolTip = nil
        refreshEnvironmentContextBarFromCurrentState()
        syncContextBarVisibility()
        func connect(_ view: NSView) { if let control = view as? NSButton, control.target == nil { control.target = self }; for child in view.subviews { connect(child) } }; connect(view)
        refreshButton.target = self
        periodSegment.target = self
        periodSegment.action = #selector(periodChanged(_:))

        remoteSessionsObserver = NotificationCenter.default.addObserver(
            forName: Assistant.remoteSessionsDidChangeNotification,
            object: app,
            queue: .main
        ) { [weak self, weak app] _ in
            guard let self, let _ = app else { return }
            if !self.latestReport.isEmpty {
                self.updateFilterBar(from: self.latestReport)
            } else {
                self.refreshEnvironmentContextBarFromCurrentState()
                self.syncContextBarVisibility()
            }
        }

        fetch()
    }

    func refreshPrivacyMaskState() {
        if !latestReport.isEmpty {
            _ = updateFilterBar(from: latestReport)
        } else {
            _ = UsageFilterSupport.syncAccountPopup(
                accountPopup,
                accounts: availableAccounts,
                cachedAccounts: app.cachedAccounts,
                selectedId: selectedAccountId,
                allTitle: L10n.t("usage.account.all"),
                maxWidth: 210,
                fitsSelectedTitleOnly: true
            )
            refreshEnvironmentContextBarFromCurrentState()
            syncContextBarVisibility()
        }
    }

    private func scheduleFilterFetch() {
        pendingFilterFetchGeneration &+= 1
        let scheduledGen = pendingFilterFetchGeneration
        // Invalidate any older in-flight fetch immediately and expose loading state
        // right away while deferring heavy IPC + chart work until the menu/segment animation settles.
        requestGeneration += 1
        loading = true
        refreshButton.setBusy(true, available: app.reachable)
        exportButton.isEnabled = false
        DispatchQueue.main.async { [weak self, weak app = self.app] in
            guard let self, let _ = app, scheduledGen == self.pendingFilterFetchGeneration else { return }
            self.fetch(force: false, interruptInFlight: true)
        }
    }

    private func applyEnvironmentSelection(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = trimmed.isEmpty ? "all" : trimmed
        guard normalized != selectedEnvironmentId else { return }
        selectedEnvironmentId = normalized
        let scope = EnvironmentScope(rawEnvironmentId: normalized)
        app.setUsageFilterScope(
            scope,
            persist: true,
            syncOverview: true,
            syncUsagePage: false,
            syncMenuPanel: true
        )
        refreshEnvironmentContextBarFromCurrentState()
        syncContextBarVisibility()
        lastFallbackRefetchKey = ""
        renderedSnapshotKey = ""
        scheduleFilterFetch()
    }

    private func resolvedEnvironmentPillItems(
        environments: [[String: Any]],
        breakdown: [String: Any]?
    ) -> [EnvironmentContextPill.Item] {
        var baseItems = app.buildContextPillItems(
            includeAll: true,
            includeHistorical: true,
            includeSharePct: true
        )
        var seenIds = Set(baseItems.map(\.id))

        for env in environments {
            let id = ((env["environmentId"] as? String) ?? (env["id"] as? String) ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard !id.isEmpty, !seenIds.contains(id) else { continue }
            let kindStr = ((env["kind"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard kindStr == "ssh" || id.hasPrefix("ssh:") || id.hasPrefix("host:") else { continue }
            seenIds.insert(id)
            let rawHost = ((env["host_label"] as? String)
                ?? (env["hostLabel"] as? String)
                ?? (env["label"] as? String)
                ?? id).trimmingCharacters(in: .whitespacesAndNewlines)
            let cleanHost = SshEnvironmentResolver.cleanHostLabel(rawHost)
            let hostLabel = cleanHost.isEmpty ? id : cleanHost
            let rawState = (env["lifecycleState"] as? String) ?? (env["state"] as? String)
            let state: SshHostState
            if let rawState, !rawState.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                state = SshHostState(rawSessionState: rawState)
            } else if (env["online"] as? Bool) == true {
                state = .online
            } else {
                state = .historicalOnly
            }
            let winCount = state.isOfflineLike ? 0 : ((env["windowCount"] as? Int) ?? (env["window_count"] as? Int) ?? 1)
            baseItems.append(EnvironmentContextPill.Item(
                scope: .remote(environmentId: id),
                hostLabel: hostLabel,
                state: state,
                windowCount: winCount
            ))
        }

        let currentScope = EnvironmentScope(rawEnvironmentId: selectedEnvironmentId)
        if case .remote(let remoteEnvId) = currentScope, !seenIds.contains(currentScope.rawEnvironmentId) {
            let fallbackHost = SshEnvironmentResolver.cleanHostLabel(remoteEnvId)
            baseItems.append(EnvironmentContextPill.Item(
                scope: currentScope,
                hostLabel: fallbackHost.isEmpty ? remoteEnvId : fallbackHost,
                state: .historicalOnly,
                windowCount: 0
            ))
        }

        let sshItemsCount = max(
            baseItems.filter { $0.kind == .ssh }.count,
            environments.filter { (($0["kind"] as? String) ?? "") == "ssh" || (($0["id"] as? String) ?? "").hasPrefix("ssh:") }.count
        )
        let localSharePct = UsageFilterSupport.localSharePercent(environments: environments, breakdown: breakdown)
        let hasReportShare = !environments.isEmpty || breakdown != nil

        return baseItems.map { item in
            let reportSecondary: String?
            if hasReportShare {
                switch item.kind {
                case .all:
                    reportSecondary = (localSharePct != nil || sshItemsCount > 0) ? "100%" : nil
                case .local:
                    reportSecondary = localSharePct.map { "\($0)%" }
                case .ssh:
                    reportSecondary = UsageFilterSupport.sshSharePercentText(
                        for: item.id,
                        environments: environments,
                        breakdown: breakdown,
                        sshCount: max(1, sshItemsCount)
                    )
                }
            } else {
                reportSecondary = nil
            }
            let resolvedSecondary = reportSecondary ?? item.secondaryText
            guard resolvedSecondary != item.secondaryText else { return item }
            return EnvironmentContextPill.Item(
                scope: item.scope,
                hostLabel: item.hostLabel,
                state: item.state,
                windowCount: item.windowCount,
                email: item.email,
                secondaryText: resolvedSecondary
            )
        }
    }

    @discardableResult
    private func refreshEnvironmentContextBarFromCurrentState() -> [EnvironmentContextPill.Item] {
        let breakdown = UsageFilterSupport.extractEnvironmentBreakdown(from: latestReport)
        let items = resolvedEnvironmentPillItems(environments: availableEnvironments, breakdown: breakdown)
        let selectedScope = EnvironmentScope(rawEnvironmentId: selectedEnvironmentId)
        environmentPill.update(items: items, selectedScope: selectedScope)

        if !environmentPill.isHidden,
           selectedScope == .all,
           let shareNote = UsageFilterSupport.environmentShareNote(breakdown: breakdown, selectedEnvironmentId: "all") {
            shareNoteLabel.stringValue = shareNote
            shareNoteLabel.isHidden = false
        } else {
            shareNoteLabel.stringValue = ""
            shareNoteLabel.isHidden = true
        }
        return items
    }

    private func syncContextBarVisibility() {
        let realAccountIds = Set(
            (accountPopup.menu?.items ?? [])
                .compactMap { $0.representedObject as? String }
                .filter { !$0.isEmpty && $0 != "all" && $0 != "unattributed" }
        )
        let showEnvPill = !environmentPill.isHidden
        let showAccountPopup = realAccountIds.count > 1 || selectedAccountId != "all"
        let showEffortToggle = hasThinkingEffortVariants
        accountPopup.isHidden = !showAccountPopup
        effortModeSegment.isHidden = !showEffortToggle
        let shouldHide = !showEnvPill && !showAccountPopup && !showEffortToggle
        if contextBarRow.isHidden != shouldHide {
            contextBarRow.isHidden = shouldHide
            (view as? StickyHeaderScrollView)?.refreshHeaderHeight()
        }
    }

    private static func trendTitleForPeriod(_ period: String) -> String {
        switch period {
        case "today": return L10n.t("usage.trend_title.today")
        case "7d": return L10n.t("usage.trend_title.7d")
        case "30d": return L10n.t("usage.trend_title.30d")
        case "all": return L10n.t("usage.trend_title.all")
        case "custom": return L10n.t("usage.trend_title.custom")
        default: return period
        }
    }

    private static func optionalPositiveDoubleVal(_ dict: [String: Any], keys: [String]) -> Double? {
        for key in keys {
            if let num = dict[key] as? NSNumber {
                let d = num.doubleValue
                if d.isFinite && d > 0 { return d }
            } else if let str = dict[key] as? String, let d = Double(str), d.isFinite && d > 0 {
                return d
            }
        }
        return nil
    }

    private static func applyRequestsMetricValue(_ label: NSTextField, requests: Int?) {
        let mainFont = NSFont.monospacedDigitSystemFont(ofSize: 18, weight: .semibold)
        let unitFont = NSFont.systemFont(ofSize: 11.5, weight: .medium)
        guard let requests else {
            label.font = mainFont
            label.textColor = Design.primary
            label.stringValue = "—"
            return
        }
        let countStr = InterfaceText.formatCompactCount(requests, compactThreshold: 100_000)
        let full = L10n.t("usage.requests.value", ["count": countStr])
        let attr = NSMutableAttributedString(string: full, attributes: [
            .font: mainFont,
            .foregroundColor: Design.primary
        ])
        if let countRange = full.range(of: countStr) {
            let nsCount = NSRange(countRange, in: full)
            if nsCount.location > 0 {
                attr.addAttributes([.font: unitFont, .foregroundColor: Design.secondary], range: NSRange(location: 0, length: nsCount.location))
            }
            let suffixStart = nsCount.location + nsCount.length
            let fullLength = (full as NSString).length
            if suffixStart < fullLength {
                attr.addAttributes([.font: unitFont, .foregroundColor: Design.secondary], range: NSRange(location: suffixStart, length: fullLength - suffixStart))
            }
        }
        label.attributedStringValue = attr
    }

    private static func applySpeedMetricValue(_ label: NSTextField, tps: Double?) {
        let mainFont = NSFont.monospacedDigitSystemFont(ofSize: 18, weight: .semibold)
        let unitFont = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .medium)
        guard let tps, tps.isFinite, tps > 0 else {
            label.font = mainFont
            label.textColor = Design.primary
            label.stringValue = "—"
            return
        }
        let numStr = String(format: "%.1f", locale: Locale(identifier: "en_US_POSIX"), tps)
        let attr = NSMutableAttributedString(string: numStr, attributes: [
            .font: mainFont,
            .foregroundColor: Design.primary
        ])
        attr.append(NSAttributedString(string: " tok/s", attributes: [
            .font: unitFont,
            .foregroundColor: Design.secondary
        ]))
        label.attributedStringValue = attr
    }

    static let maxCustomDateRangeDays = 3660

    private enum CustomDateRangeValidation {
        case valid(days: Int)
        case reversed
        case tooLarge(days: Int)
    }

    private func customDateRangeValidation() -> CustomDateRangeValidation {
        guard !customStartDate.isEmpty,
              !customEndDate.isEmpty,
              customStartDate <= customEndDate,
              let start = Self.parseIsoDay(customStartDate),
              let end = Self.parseIsoDay(customEndDate) else {
            return .reversed
        }
        let cal = Calendar(identifier: .gregorian)
        let startDay = cal.startOfDay(for: start)
        let endDay = cal.startOfDay(for: end)
        let diff = cal.dateComponents([.day], from: startDay, to: endDay).day ?? 0
        let days = max(1, diff + 1)
        if days > Self.maxCustomDateRangeDays {
            return .tooLarge(days: days)
        }
        return .valid(days: days)
    }

    private func isCustomDateRangeValid() -> Bool {
        if case .valid = customDateRangeValidation() { return true }
        return false
    }

    private func customRangeDayCount() -> Int? {
        if case .valid(let days) = customDateRangeValidation() { return days }
        return nil
    }

    private func syncCustomDatePickersVisualState() {
        let startD = Self.parseIsoDay(customStartDate)
        let endD = Self.parseIsoDay(customEndDate)
        let invalid = !isCustomDateRangeValid()
        startDatePicker.pickerRole = .rangeStart
        endDatePicker.pickerRole = .rangeEnd
        startDatePicker.rangeStartDate = startD
        startDatePicker.rangeEndDate = endD
        endDatePicker.rangeStartDate = startD
        endDatePicker.rangeEndDate = endD
        startDatePicker.isInvalid = invalid
        endDatePicker.isInvalid = invalid

        if let days = customRangeDayCount() {
            customDateSummaryBadge.title = days == 1
                ? L10n.t("usage.custom.single_day")
                : L10n.t("usage.custom.days_count", ["days": days])
            customDateSummaryBadge.isHidden = false
        } else {
            customDateSummaryBadge.title = ""
            customDateSummaryBadge.isHidden = true
        }
    }

    private func syncCustomDateControls() {
        let segIdx = max(0, min(periods.count - 1, periodSegment.selectedSegment))
        let isCustom = periods[segIdx] == "custom"
        customDateRow.isHidden = !isCustom
        if !isCustom {
            startDatePicker.dismissPopover()
            endDatePicker.dismissPopover()
        }
        syncCustomDateRangeError()
    }

    private func syncTrendHoverDetail(_ point: UsageTrendChartView.Point?) {
        guard let point else {
            trendHoverDetailLabel.stringValue = ""
            trendHoverDetailLabel.isHidden = true
            return
        }
        if point.isFuture {
            trendHoverDetailLabel.stringValue = L10n.t(
                "menu_panel.hover.future",
                ["label": point.tooltipLabel],
                fallback: "\(point.tooltipLabel) · 尚未到达"
            )
        } else {
            let tokens = InterfaceText.formatCompactTokens(point.tokens, formatSmallWithLocale: true)
            trendHoverDetailLabel.stringValue = L10n.t(
                "menu_panel.hover.tokens",
                ["label": point.tooltipLabel, "tokens": tokens],
                fallback: "\(point.tooltipLabel) · \(tokens) Token"
            )
        }
        trendHoverDetailLabel.isHidden = false
    }

    private func syncCustomDateRangeError() {
        syncCustomDatePickersVisualState()
        let segIdx = max(0, min(periods.count - 1, periodSegment.selectedSegment))
        guard periods[segIdx] == "custom" else {
            customDateErrorLabel.stringValue = ""
            customDateErrorLabel.isHidden = true
            requestDetailsButton.isEnabled = true
            return
        }
        switch customDateRangeValidation() {
        case .valid:
            customDateErrorLabel.stringValue = ""
            customDateErrorLabel.isHidden = true
            requestDetailsButton.isEnabled = true
        case .reversed:
            customDateErrorLabel.stringValue = L10n.t("usage.custom.invalid_range")
            customDateErrorLabel.isHidden = false
            requestDetailsButton.isEnabled = false
        case .tooLarge:
            customDateErrorLabel.stringValue = L10n.t(
                "usage.custom.range_too_large",
                ["max": Self.maxCustomDateRangeDays],
                fallback: L10n.shared.isEnglish
                    ? "Custom date range cannot exceed \(Self.maxCustomDateRangeDays) days"
                    : "自定义日期范围不能超过 \(Self.maxCustomDateRangeDays) 天"
            )
            customDateErrorLabel.isHidden = false
            requestDetailsButton.isEnabled = false
        }
    }

    func applyExternalFilter(period: Int? = nil, environmentId: String? = nil) {
        if let period {
            let clamped = max(0, min(periods.count - 1, period))
            periodSegment.selectedSegment = clamped
            app.usageSelectedPeriod = clamped
            trendTitleLabel.stringValue = Self.trendTitleForPeriod(periods[clamped])
            syncCustomDateControls()
        }
        if let environmentId {
            let trimmed = environmentId.trimmingCharacters(in: .whitespacesAndNewlines)
            let normalized = trimmed.isEmpty ? "all" : trimmed
            selectedEnvironmentId = normalized
            let scope = EnvironmentScope(rawEnvironmentId: normalized)
            if app.usageFilterScope != scope || app.usageSelectedEnvironment != normalized {
                app.setUsageFilterScope(
                    scope,
                    persist: false,
                    syncOverview: false,
                    syncUsagePage: false,
                    syncMenuPanel: true
                )
            }
            refreshEnvironmentContextBarFromCurrentState()
            syncContextBarVisibility()
        }
        lastFallbackRefetchKey = ""
        renderedSnapshotKey = ""
        fetch(force: false, interruptInFlight: true)
    }

    @objc func periodChanged(_ sender: DesignSegmentedControl) {
        let segIdx = max(0, min(periods.count - 1, sender.selectedSegment))
        app.usageSelectedPeriod = segIdx
        trendTitleLabel.stringValue = Self.trendTitleForPeriod(periods[segIdx])
        if periods[segIdx] == "custom", customStartDate.isEmpty || customEndDate.isEmpty {
            let def = Self.defaultCustomDateRange()
            customStartDate = def.start
            customEndDate = def.end
            startDatePicker.dateValue = Self.parseIsoDay(customStartDate) ?? Date()
            endDatePicker.dateValue = Self.parseIsoDay(customEndDate) ?? Date()
            app.usageCustomStartDate = customStartDate
            app.usageCustomEndDate = customEndDate
        }
        syncCustomDateControls()
        lastFallbackRefetchKey = ""
        if periods[segIdx] == "custom" && !isCustomDateRangeValid() {
            pendingFilterFetchGeneration &+= 1
            requestGeneration += 1
            loading = false
            refreshButton.setBusy(false, available: app.reachable)
            syncExportButtonState(for: periods[segIdx], environmentId: selectedEnvironmentId, accountId: selectedAccountId)
            return
        }
        scheduleFilterFetch()
    }

    @objc func customDatePickerChanged(_ sender: DesignDatePicker) {
        customStartDate = Self.isoDayString(from: startDatePicker.dateValue)
        customEndDate = Self.isoDayString(from: endDatePicker.dateValue)
        app.usageCustomStartDate = customStartDate
        app.usageCustomEndDate = customEndDate
        syncCustomDateRangeError()
        guard periods[max(0, min(periods.count - 1, periodSegment.selectedSegment))] == "custom" else { return }
        lastFallbackRefetchKey = ""
        renderedSnapshotKey = ""
        if !isCustomDateRangeValid() {
            pendingFilterFetchGeneration &+= 1
            requestGeneration += 1
            loading = false
            refreshButton.setBusy(false, available: app.reachable)
            syncExportButtonState(for: "custom", environmentId: selectedEnvironmentId, accountId: selectedAccountId)
            return
        }
        scheduleFilterFetch()
    }

    @objc func effortModeChanged(_ sender: DesignSegmentedControl) {
        let split = sender.selectedSegment == 1
        guard split != isEffortSplitMode else { return }
        isEffortSplitMode = split
        app.usageModelEffortSplit = split
        guard !latestReport.isEmpty else { return }
        let summary = latestReport["summary"] as? [String: Any] ?? [:]
        let total = intVal(summary, "totalTokens")
        let usd = doubleVal(summary, "estimatedUsd")
        let segIdx = max(0, min(periods.count - 1, periodSegment.selectedSegment))
        updateChartsAndBreakdown(summary: summary, value: latestReport, segIdx: segIdx, totalTokens: total, totalUsd: usd)
    }

    @objc func accountChanged(_ sender: NSPopUpButton) {
        let next = ((sender.selectedItem?.representedObject as? String) ?? "all").trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = (next.isEmpty || next == "unattributed") ? "all" : next
        if let cell = sender.cell as? DesignPopUpCell {
            cell.visualStyle = .headerPill
            cell.customHeight = 26
            cell.fitsSelectedTitleOnly = true
            cell.isActiveState = (normalized != "all")
        }
        _ = Design.syncPopUpWidth(sender, maxWidth: 210)
        sender.toolTip = nil
        sender.needsDisplay = true
        guard normalized != selectedAccountId else { return }
        selectedAccountId = normalized
        app.usageSelectedAccount = normalized
        syncContextBarVisibility()
        lastFallbackRefetchKey = ""
        renderedSnapshotKey = ""
        scheduleFilterFetch()
    }

    @objc func refreshUsage() {
        guard !loading else { return }
        lastFallbackRefetchKey = ""
        fetch(force: true)
    }

    /// E02: 仅在数据/时间范围/任务状态变化或距上次刷新 ≥15s 时重新拉取；hover 与滚动不再每 3 秒被打断。
    func update(force: Bool = false) {
        let appEnv = app.usageFilterScope.rawEnvironmentId
        if appEnv != selectedEnvironmentId {
            selectedEnvironmentId = appEnv
            refreshEnvironmentContextBarFromCurrentState()
            syncContextBarVisibility()
            lastFallbackRefetchKey = ""
            renderedSnapshotKey = ""
            fetch(force: force, interruptInFlight: true)
            return
        }
        if force {
            pendingFilterFetchGeneration &+= 1
            fetch(force: true, interruptInFlight: true)
            return
        }
        guard !loading else { return }
        let key = metricsKeyForCurrentPeriod()
        let timeExpired = Date().timeIntervalSince(lastFetchTime) >= 15.0
        if !timeExpired && key == metricsKey { return }
        fetch(force: false)
    }

    private func metricsKeyForCurrentPeriod() -> String {
        let segIdx = max(0, min(periods.count - 1, periodSegment.selectedSegment))
        let period = periods[segIdx]
        let dateSuffix = period == "custom" ? "_\(customStartDate)_\(customEndDate)" : ""
        return "\(period)\(dateSuffix)_\(selectedEnvironmentId)_\(selectedAccountId)_\(app.activeAccountId)_\(app.statusValue.activeAccountEmail)_\(app.statusValue.remoteSyncRevision)_\(app.reachable)"
    }

    private func formatCompactTokens(_ count: Int) -> String {
        InterfaceText.formatCompactTokens(count, formatSmallWithLocale: true)
    }

    /// F14: one currency format everywhere on the usage surfaces.
    private func formatUsd(_ value: Double) -> String {
        InterfaceText.formatUsd(value)
    }

    private func syncExportButtonState(for period: String, environmentId: String? = nil, accountId: String? = nil) {
        let envId = environmentId ?? selectedEnvironmentId
        let accId = accountId ?? selectedAccountId
        let summary = latestReport["summary"] as? [String: Any] ?? [:]
        let invalidCustom = (period == "custom" && !isCustomDateRangeValid())
        exportButton.isEnabled = !loading
            && !invalidCustom
            && UsageQueryIdentity(
                period: period,
                environmentId: envId,
                accountId: accId,
                customStartDate: customStartDate,
                customEndDate: customEndDate
            ).matches(latestReport)
            && latestReport["snapshotId"] != nil
            && (summary["availability"] as? String) != "unavailable"
    }

    func fetch(force: Bool = false, interruptInFlight: Bool = false) {
        if loading && !interruptInFlight { return }
        pendingFilterFetchGeneration &+= 1
        let requestKey = metricsKeyForCurrentPeriod()
        let segIdx = max(0, min(periods.count - 1, periodSegment.selectedSegment))
        let period = periods[segIdx]
        let requestedEnv = selectedEnvironmentId
        let requestedAcc = selectedAccountId
        let reqStart = period == "custom" ? customStartDate : ""
        let reqEnd = period == "custom" ? customEndDate : ""
        trendTitleLabel.stringValue = Self.trendTitleForPeriod(period)
        syncCustomDateControls()
        if period == "custom" && !isCustomDateRangeValid() {
            loading = false
            refreshButton.setBusy(false, available: app.reachable)
            syncExportButtonState(for: period, environmentId: requestedEnv, accountId: requestedAcc)
            return
        }
        let periodToken = period == "custom" ? "\(period):\(reqStart)..\(reqEnd)" : period
        let cacheKey = (requestedEnv == "all" && requestedAcc == "all") ? periodToken : "\(periodToken)|env=\(requestedEnv)|acc=\(requestedAcc)"
        let identity = UsageQueryIdentity(
            period: period,
            environmentId: requestedEnv,
            accountId: requestedAcc,
            customStartDate: reqStart,
            customEndDate: reqEnd
        )
        if !force, let preloaded = app.cachedUsageReportsByPeriod[cacheKey], !identity.matches(latestReport), identity.matches(preloaded) {
            applyUsagePayload(preloaded, period: period, segIdx: segIdx, requestKey: requestKey, environmentId: requestedEnv, accountId: requestedAcc)
            if selectedEnvironmentId != requestedEnv || selectedAccountId != requestedAcc {
                return
            }
        }
        requestGeneration += 1
        let gen = requestGeneration
        loading = true
        refreshButton.setBusy(true, available: app.reachable)
        exportButton.isEnabled = false

        app.fetchUsageSummary(
            period: period,
            environmentId: requestedEnv,
            accountId: requestedAcc,
            startDate: period == "custom" ? reqStart : nil,
            endDate: period == "custom" ? reqEnd : nil,
            force: force,
            allowCached: !force
        ) { [weak self, weak app = self.app] response in
            guard let self, let _ = app else { return }
            guard gen == self.requestGeneration else { return }
            self.loading = false
            self.refreshButton.setBusy(false, available: self.app.reachable)
            self.lastFetchTime = Date()
            let currentPeriod = self.periods[max(0, min(self.periods.count - 1, self.periodSegment.selectedSegment))]
            if currentPeriod != period
                || (period == "custom" && (reqStart != self.customStartDate || reqEnd != self.customEndDate))
                || self.selectedEnvironmentId != requestedEnv
                || self.selectedAccountId != requestedAcc {
                self.fetch(force: force, interruptInFlight: true)
                return
            }
            switch response {
            case .failure(let error):
                // 失败同样进入 15s 退避，避免每个 3s tick 反复请求。
                self.metricsKey = requestKey
                let sameScope = self.latestReportIdentity?.environmentId == requestedEnv
                    && self.latestReportIdentity?.accountId == requestedAcc
                let rawOldPeriod = (self.latestReport["period"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let safeError = AccountIdentity.maskEmailsInText(
                    error.localizedDescription,
                    knownEmails: [],
                    masked: AccountIdentity.isPrivacyMaskEnabled
                )
                if sameScope, !self.latestReport.isEmpty, !rawOldPeriod.isEmpty {
                    let localizedOldPeriod: String
                    switch rawOldPeriod {
                    case "today": localizedOldPeriod = L10n.t("usage.period.today")
                    case "7d": localizedOldPeriod = L10n.t("usage.period.7d")
                    case "30d": localizedOldPeriod = L10n.t("usage.period.30d")
                    case "all": localizedOldPeriod = L10n.t("usage.period.all")
                    case "custom": localizedOldPeriod = L10n.t("usage.period.custom")
                    default: localizedOldPeriod = rawOldPeriod
                    }
                    self.statusSummary.stringValue = L10n.t("usage.error.read_keep_cached", ["period": localizedOldPeriod, "error": safeError])
                } else {
                    self.clearDisplayedUsageState(resetIdentity: true)
                    self.statusSummary.stringValue = L10n.t("menu_panel.usage.read_failed", ["error": safeError], fallback: "读取失败：\(safeError)")
                }
                self.syncExportButtonState(for: period, environmentId: requestedEnv, accountId: requestedAcc)
                self.statusSummary.textColor = accessibleWarningColor()
                self.footerBox.isHidden = false
            case .success(let value):
                self.applyUsagePayload(value, period: period, segIdx: segIdx, requestKey: requestKey, environmentId: requestedEnv, accountId: requestedAcc)
            }
        }
    }

    @discardableResult
    private func updateFilterBar(from value: [String: Any]) -> Bool {
        let prevEnv = selectedEnvironmentId
        let prevAcc = selectedAccountId
        app.syncUsageEnvironmentsFromReport(value)
        let envs = UsageFilterSupport.extractAvailableEnvironments(from: value)
        let accounts = UsageFilterSupport.extractAvailableAccounts(from: value)
        let breakdown = UsageFilterSupport.extractEnvironmentBreakdown(from: value)
        self.availableEnvironments = envs
        self.availableAccounts = accounts
        let hasSsh = UsageFilterSupport.hasSshEnvironment(environments: envs, breakdown: breakdown)
            || !app.canonicalAllEnvironments(includeLocal: false, includeHistorical: true).isEmpty
        if !hasSsh && selectedEnvironmentId != "all" {
            let stillExists = envs.contains { ($0["id"] as? String) == selectedEnvironmentId }
            if (!stillExists || selectedEnvironmentId == "local") && !envs.isEmpty {
                selectedEnvironmentId = "all"
                app.setUsageFilterScope(
                    .all,
                    persist: true,
                    syncOverview: true,
                    syncUsagePage: false,
                    syncMenuPanel: true
                )
            }
        }
        let pillItems = refreshEnvironmentContextBarFromCurrentState()
        let normalizedAcc = UsageFilterSupport.syncAccountPopup(
            accountPopup,
            accounts: accounts,
            cachedAccounts: app.cachedAccounts,
            selectedId: selectedAccountId,
            allTitle: L10n.t("usage.account.all"),
            maxWidth: 210,
            fitsSelectedTitleOnly: true
        )
        if selectedAccountId == "unattributed"
            || (!(accounts.isEmpty && app.cachedAccounts.isEmpty) && normalizedAcc != selectedAccountId) {
            selectedAccountId = normalizedAcc
            app.usageSelectedAccount = normalizedAcc
        }
        accountPopup.toolTip = nil
        syncContextBarVisibility()
        let summaryDict = value["summary"] as? [String: Any] ?? [:]
        let isAvailable = (summaryDict["availability"] as? String) != "unavailable"
        syncHistoricalEnvNotice(items: pillItems, available: isAvailable)

        let didFallback = (selectedEnvironmentId != prevEnv) || (selectedAccountId != prevAcc)
        guard didFallback else { return false }
        let reportPeriod = (value["period"] as? String)
            ?? periods[max(0, min(periods.count - 1, periodSegment.selectedSegment))]
        return !UsageQueryIdentity(
            period: reportPeriod,
            environmentId: selectedEnvironmentId,
            accountId: selectedAccountId,
            customStartDate: customStartDate,
            customEndDate: customEndDate
        ).matches(value)
    }

    private func syncHistoricalEnvNotice(items: [EnvironmentContextPill.Item], available: Bool) {
        guard available,
              selectedEnvironmentId != "all",
              selectedEnvironmentId != "local",
              let selectedItem = items.first(where: { $0.id == selectedEnvironmentId }) else {
            historicalEnvNoticeBox.isHidden = true
            return
        }
        switch selectedItem.state {
        case .historicalOnly:
            historicalEnvNoticeLabel.stringValue = L10n.t(
                "usage.env.historical_notice",
                ["host": selectedItem.hostLabel],
                fallback: "\(selectedItem.hostLabel) 当前未连接，以下为已同步的历史用量记录。"
            )
            historicalEnvBadge.title = L10n.t("usage.env.historical_badge", fallback: "历史已归档")
            historicalEnvBadge.isHidden = false
            historicalEnvNoticeBox.isHidden = false
        case .offlineRecent:
            historicalEnvNoticeLabel.stringValue = L10n.t(
                "usage.env.offline_recent_notice",
                ["host": selectedItem.hostLabel],
                fallback: "\(selectedItem.hostLabel) 刚刚断开连接，以下为已同步的近期与历史用量。"
            )
            historicalEnvBadge.isHidden = true
            historicalEnvNoticeBox.isHidden = false
        case .online, .authExpired:
            historicalEnvNoticeBox.isHidden = true
        }
    }

    func clearDisplayedUsageState(resetIdentity: Bool) {
        if resetIdentity {
            latestReport = [:]
            latestReportIdentity = nil
            renderedSnapshotKey = ""
            historicalEnvNoticeBox.isHidden = true
        }
        for label in [totalTokensMetric, usdMetric, cacheRateMetric] { label.stringValue = "—" }
        Self.applyRequestsMetricValue(requestsMetric, requests: nil)
        Self.applySpeedMetricValue(speedMetric, tps: nil)
        requestsSubcardBox?.setAccessibilityHelp(nil)
        speedSubcardBox?.setAccessibilityHelp(nil)
        speedDetail.stringValue = L10n.t("usage.speed.no_samples")
        costStatusBadge.isHidden = true
        tokensDetail.stringValue = L10n.t("usage.unavailable.tokens")
        usdDetail.stringValue = L10n.t("usage.unavailable.cost")
        usdDetail.textColor = .secondaryLabelColor
        usdDetail.isHidden = false
        requestsDetail.stringValue = L10n.t("usage.unavailable.requests")
        cacheRateDetail.stringValue = L10n.t("usage.unavailable.cache")
        cacheTrack.update(percent: .nan)
        modelRows = []; effortModelRows = []; hasThinkingEffortVariants = false
        syncContextBarVisibility()
        trendChart.points = []; syncTrendHoverDetail(nil); donutChart.slices = []
        donutChart.isHidden = true
        donutLegendStack.arrangedSubviews.forEach { donutLegendStack.removeArrangedSubview($0); $0.removeFromSuperview() }
        modelsCountLabel.stringValue = ""
        modelsBreakdownStack.arrangedSubviews.forEach { modelsBreakdownStack.removeArrangedSubview($0); $0.removeFromSuperview() }
    }

    func applyUsagePayload(_ value: [String: Any], period: String, segIdx: Int, requestKey: String, environmentId: String? = nil, accountId: String? = nil) {
        let expectedEnv = environmentId ?? selectedEnvironmentId
        let expectedAcc = accountId ?? selectedAccountId
        let identity = UsageQueryIdentity(
            period: period,
            environmentId: expectedEnv,
            accountId: expectedAcc,
            customStartDate: customStartDate,
            customEndDate: customEndDate
        )
        guard identity.matches(value) else {
            self.statusSummary.stringValue = L10n.t("usage.error.period_mismatch")
            self.statusSummary.textColor = accessibleWarningColor()
            self.footerBox.isHidden = false
            self.exportButton.isEnabled = false
            self.historicalEnvNoticeBox.isHidden = true
            return
        }
        self.metricsKey = requestKey
        self.latestReport = value
        self.latestReportIdentity = identity
        let summary = value["summary"] as? [String: Any] ?? [:]
        // Request state is independent of chart identity: a successful retry must
        // clear the old error even when the data snapshot itself did not change.
        self.updateReadStatus(summary)
        let didFallbackFilter = self.updateFilterBar(from: value)
        if didFallbackFilter {
            let fallbackKey = "\(period)|\(expectedEnv)|\(expectedAcc)->\(self.selectedEnvironmentId)|\(self.selectedAccountId)"
            if self.lastFallbackRefetchKey != fallbackKey {
                self.lastFallbackRefetchKey = fallbackKey
                self.renderedSnapshotKey = ""
                self.metricsKey = ""
                self.fetch(force: false, interruptInFlight: true)
                return
            }
        } else {
            self.lastFallbackRefetchKey = ""
        }
        let envs = UsageFilterSupport.extractAvailableEnvironments(from: value)
        let breakdown = UsageFilterSupport.extractEnvironmentBreakdown(from: value)
        let total = intVal(summary, "totalTokens")
        let isUnavailable = (summary["availability"] as? String) == "unavailable"
        let envFingerprint = UsageFilterSupport.breakdownFingerprint(breakdown, environments: envs)
        let rawTpsKey = (Self.optionalPositiveDoubleVal(summary, keys: ["avgOutputTps", "avg_output_tps", "medianOutputTps", "median_output_tps"])
            ?? Self.optionalPositiveDoubleVal(value, keys: ["avgOutputTps", "avg_output_tps", "medianOutputTps", "median_output_tps"])).map { String(format: "%.1f", $0) } ?? "nil"
        let speedCountKey = intVal(summary, "speedSampleCount", fallback: intVal(summary, "speed_sample_count", fallback: intVal(value, "speedSampleCount", fallback: intVal(value, "speed_sample_count"))))
        let speedOutKey = intVal(summary, "speedOutputTokens", fallback: intVal(summary, "speed_output_tokens", fallback: intVal(value, "speedOutputTokens", fallback: intVal(value, "speed_output_tokens"))))
        let customRangeKey = period == "custom" ? ":\(customStartDate)..\(customEndDate)" : ""
        let rawHasEffortFlag = (value["hasThinkingEffortVariants"] as? Bool) ?? (value["has_thinking_effort_variants"] as? Bool)
        let snapshotKey = "\(value["snapshotId"] ?? ""):\(period)\(customRangeKey):\(expectedEnv):\(expectedAcc):\(summary["availability"] ?? ""):\(summary["failedDatabasesCount"] ?? 0):\(summary["skippedLargeRecords"] ?? 0):\(summary["unknownTimeRecords"] ?? 0):\(total):\(rawTpsKey):\(speedCountKey):\(speedOutKey):\(rawHasEffortFlag ?? false):\(envFingerprint)"
        if !snapshotKey.hasPrefix(":") && snapshotKey == self.renderedSnapshotKey {
            self.syncExportButtonState(for: period, environmentId: expectedEnv, accountId: expectedAcc)
            return
        }
        self.renderedSnapshotKey = snapshotKey
        self.syncExportButtonState(for: period, environmentId: expectedEnv, accountId: expectedAcc)
        if isUnavailable {
            self.clearDisplayedUsageState(resetIdentity: false)
            self.statusSummary.stringValue = L10n.t("usage.unavailable.banner"); self.statusSummary.textColor = accessibleWarningColor(); self.footerBox.isHidden = false
            return
        }
        let prompt = intVal(summary, "promptTokens")
        let output = intVal(summary, "candidatesTokens")
        let cached = intVal(summary, "cachedTokens")
        let cacheWrite = intVal(summary, "cacheWriteTokens", fallback: intVal(summary, "cache_write_tokens"))
        let requests = intVal(summary, "requestCount")
        let usd = doubleVal(summary, "estimatedUsd")
        let cacheDenom = prompt + cached + cacheWrite
        let cacheHit = doubleVal(summary, "cacheHitRate", fallback: cacheDenom > 0 ? (Double(cached) / Double(cacheDenom)) * 100.0 : 0.0)

        self.totalTokensMetric.stringValue = self.formatCompactTokens(total)
        let cacheWritePart = cacheWrite > 0 ? L10n.t("usage.tokens.cache_write_part", ["count": self.formatCompactTokens(cacheWrite)]) : ""
        let baseTokensSummary = L10n.t("usage.tokens.summary", [
            "input": self.formatCompactTokens(prompt),
            "cached": self.formatCompactTokens(cached),
            "cacheWrite": cacheWritePart,
            "output": self.formatCompactTokens(output)
        ])
        self.tokensDetail.stringValue = baseTokensSummary
        let rawRows = (value["byModel"] as? [[String: Any]]) ?? (value["models"] as? [[String: Any]]) ?? []
        let rows = ModelUsageFold.sortByUsage(ModelUsageFold.foldThinkingVariants(rawRows))
        let rawEffortRows = (value["byModelEffort"] as? [[String: Any]]) ?? (value["by_model_effort"] as? [[String: Any]]) ?? []
        let detectedVariants = rawEffortRows.contains {
            UsageMetricsPresentation.thinkingEffortDisplayLabel(($0["thinkingEffort"] as? String) ?? ($0["thinking_effort"] as? String)) != nil
        }
        self.hasThinkingEffortVariants = rawHasEffortFlag ?? detectedVariants
        self.effortModelRows = rawEffortRows.isEmpty ? rows : ModelUsageFold.sortByUsage(rawEffortRows)
        self.effortModeSegment.selectedSegment = self.isEffortSplitMode ? 1 : 0
        self.syncContextBarVisibility()
        let pricedCount = (summary["pricedModels"] as? Int) ?? (summary["priced_models"] as? Int) ?? (value["pricedModels"] as? Int) ?? 0
        let unpricedCount = (summary["unpricedModels"] as? Int) ?? (summary["unpriced_models"] as? Int) ?? (value["unpricedModels"] as? Int) ?? 0
        let costSummary = UsageMetricsPresentation.evaluateCost(
            foldedModels: rows,
            pricedCount: pricedCount,
            unpricedCount: unpricedCount,
            usd: usd
        )
        let effectiveUnpricedCount = costSummary.effectiveUnpricedCount
        self.costTitle.stringValue = L10n.t("usage.section.cost")
        let isAllUnpriced = costSummary.isAllUnpriced
        let isPartialCost = costSummary.isPartialCost
        self.usdMetric.stringValue = isAllUnpriced ? L10n.t("menu_panel.usage.unpriced") : self.formatUsd(usd)
        self.costStatusBadge.isHidden = !isPartialCost
        if isPartialCost {
            self.costStatusBadge.title = L10n.t("usage.cost.partial_badge")
            self.costStatusBadge.tint = accessibleWarningColor()
        }
        self.usdDetail.stringValue = ""
        self.usdDetail.isHidden = true

        self.cacheRateMetric.stringValue = UsageMetricsPresentation.formatCacheHitRate(denom: cacheDenom, cacheHitRate: cacheHit)
        self.cacheTrack.update(percent: cacheDenom > 0 ? cacheHit : 0)
        self.cacheRateDetail.stringValue = L10n.t("usage.cache.read_detail", ["count": self.formatCompactTokens(cached)])

        Self.applyRequestsMetricValue(self.requestsMetric, requests: requests)
        let avgIn = requests > 0 ? total / requests : 0
        self.requestsDetail.stringValue = requests > 0 ? L10n.t("usage.requests.avg_per_call", ["count": self.formatCompactTokens(avgIn)]) : L10n.t("usage.requests.none")
        let reqHelp: String? = requests > 0
            ? L10n.t("usage.requests.subcard_tooltip", [
                "count": InterfaceText.formatInteger(requests),
                "avg": self.formatCompactTokens(avgIn)
            ])
            : nil
        self.requestsSubcardBox?.setAccessibilityHelp(reqHelp)
        self.requestsMetric.setAccessibilityHelp(reqHelp)
        self.requestsDetail.setAccessibilityHelp(reqHelp)

        let avgTps = Self.optionalPositiveDoubleVal(summary, keys: ["avgOutputTps", "avg_output_tps", "medianOutputTps", "median_output_tps"])
            ?? Self.optionalPositiveDoubleVal(value, keys: ["avgOutputTps", "avg_output_tps", "medianOutputTps", "median_output_tps"])
        let speedSamples = intVal(
            summary,
            "speedSampleCount",
            fallback: intVal(summary, "speed_sample_count", fallback: intVal(value, "speedSampleCount", fallback: intVal(value, "speed_sample_count")))
        )
        let speedOutputTokens = intVal(
            summary,
            "speedOutputTokens",
            fallback: intVal(summary, "speed_output_tokens", fallback: intVal(value, "speedOutputTokens", fallback: intVal(value, "speed_output_tokens")))
        )
        Self.applySpeedMetricValue(self.speedMetric, tps: avgTps)
        if UsageMetricsPresentation.formatOutputTps(avgTps) != nil {
            self.speedDetail.stringValue = speedSamples > 0
                ? L10n.t("usage.speed.weighted_desc", ["count": InterfaceText.formatCompactCount(speedSamples, compactThreshold: 10_000)])
                : ""
            let speedHelp: String? = speedSamples > 0
                ? (speedOutputTokens > 0
                    ? L10n.t("usage.speed.subcard_tooltip_tokens", [
                        "count": InterfaceText.formatInteger(speedSamples),
                        "tokens": self.formatCompactTokens(speedOutputTokens)
                    ])
                    : L10n.t("usage.speed.subcard_tooltip", ["count": InterfaceText.formatInteger(speedSamples)]))
                : nil
            self.speedSubcardBox?.setAccessibilityHelp(speedHelp)
            self.speedMetric.setAccessibilityHelp(speedHelp)
            self.speedDetail.setAccessibilityHelp(speedHelp)
        } else {
            self.speedDetail.stringValue = L10n.t("usage.speed.no_samples")
            self.speedSubcardBox?.setAccessibilityHelp(nil)
            self.speedMetric.setAccessibilityHelp(nil)
            self.speedDetail.setAccessibilityHelp(nil)
        }

        self.updateReadStatus(summary, foldedUnpricedCount: effectiveUnpricedCount)

        let outdated = rows.filter { ($0["pricingStatus"] as? String ?? "") == "expired" }.count
        var costNotes: [String] = []
        if effectiveUnpricedCount > 0 {
            costNotes.append(L10n.t("usage.cost.unpriced_models_note", ["count": effectiveUnpricedCount]))
        }
        if outdated > 0 {
            costNotes.append(L10n.t("usage.cost.outdated_models", ["count": outdated]))
        }
        if !costNotes.isEmpty {
            self.usdDetail.stringValue = costNotes.joined(separator: " · ")
            self.usdDetail.textColor = accessibleWarningColor()
            self.usdDetail.isHidden = false
        } else {
            self.usdDetail.textColor = .secondaryLabelColor
            self.usdDetail.isHidden = true
        }
        self.modelRows = rows
        let scroll = self.view as? NSScrollView
        let preservedOrigin = self.restoreScroll ? self.app.usageScrollOrigin : (scroll?.contentView.bounds.origin ?? .zero)
        self.restoreScroll = false
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0
            ctx.allowsImplicitAnimation = false
            self.updateChartsAndBreakdown(summary: summary, value: value, segIdx: segIdx, totalTokens: total, totalUsd: usd)
            scroll?.layoutSubtreeIfNeeded()
            if let scroll {
                let maxY = max(0, (scroll.documentView?.bounds.height ?? 0) - scroll.contentView.bounds.height)
                let clampedY = max(0, min(preservedOrigin.y, maxY))
                scroll.contentView.scroll(to: NSPoint(x: 0, y: clampedY))
                scroll.reflectScrolledClipView(scroll.contentView)
            }
        }
    }

    func updateReadStatus(_ summary: [String: Any], foldedUnpricedCount: Int? = nil) {
        let failed = intVal(summary, "failedDatabasesCount", fallback: intVal(summary, "failed_databases_count"))
        let skipped = intVal(summary, "skippedLargeRecords", fallback: intVal(summary, "skipped_large_records"))
        let unknown = intVal(summary, "unknownTimeRecords")
        let scanned = intVal(summary, "databasesScanned")
        let discovered = intVal(summary, "databasesDiscovered", fallback: scanned)
        let unpriced = foldedUnpricedCount ?? intVal(summary, "unpricedModels", fallback: intVal(summary, "unpriced_models"))
        let scope = InterfaceText.usageScope(scanned: scanned, discovered: discovered, failed: failed, skipped: skipped, unknown: unknown)
        let cached = summary["availability"] as? String == "cached"
        let rawWarnings = summary["pricing_warnings"] as? [String] ?? []
        let warningCodes = summary["pricing_warning_codes"] as? [String]
        let suppressedCodes: Set<String> = ["legacy_json_migrated", "legacy_ledger_migrated", "historical_receipts_locked"]
        let isLegacyWarningText: (String) -> Bool = { text in
            text.hasPrefix("旧JSON")
                || text.hasPrefix("旧账本")
                || text.hasPrefix("历史金额凭据")
                || text.hasPrefix("Legacy JSON")
                || text.hasPrefix("Legacy ledger")
                || text.hasPrefix("Historical cost")
        }
        let warnings: [String]
        if let warningCodes, warningCodes.count == rawWarnings.count {
            warnings = zip(warningCodes, rawWarnings).compactMap { code, text in
                guard !suppressedCodes.contains(code), !isLegacyWarningText(text) else { return nil }
                return text
            }
        } else {
            warnings = rawWarnings.filter { !isLegacyWarningText($0) }
        }
        var parts: [String] = []
        if cached { parts.append(L10n.t("usage.status.cached_record")) }
        let hasScopeIssue = failed > 0 || skipped > 0 || unknown > 0 || (discovered > 0 && scanned < discovered)
        if hasScopeIssue || cached {
            parts.append(scope)
        }
        if unpriced > 0 {
            parts.append(L10n.t("usage.status.unpriced_models", ["count": unpriced]))
        }
        if !warnings.isEmpty {
            parts.append(warnings.joined(separator: L10n.shared.isEnglish ? "; " : "；"))
        }
        statusSummary.stringValue = parts.joined(separator: " · ")
        let hasWarning = hasScopeIssue || cached || unpriced > 0 || !warnings.isEmpty
        statusSummary.textColor = hasWarning ? accessibleWarningColor() : .secondaryLabelColor
        footerBox.isHidden = !hasWarning
    }

    func updateChartsAndBreakdown(summary: [String: Any], value: [String: Any], segIdx: Int, totalTokens: Int, totalUsd: Double) {
        let signpost = PerformanceSignpost.begin("UsageChartsAndBreakdown")
        defer { PerformanceSignpost.end("UsageChartsAndBreakdown", signpost) }
        if let rows = (value["byModel"] as? [[String: Any]]) ?? (value["models"] as? [[String: Any]]) {
            self.modelRows = ModelUsageFold.sortByUsage(ModelUsageFold.foldThinkingVariants(rows))
        }
        if let rawEffort = (value["byModelEffort"] as? [[String: Any]]) ?? (value["by_model_effort"] as? [[String: Any]]) {
            let detected = rawEffort.contains {
                UsageMetricsPresentation.thinkingEffortDisplayLabel(($0["thinkingEffort"] as? String) ?? ($0["thinking_effort"] as? String)) != nil
            }
            let backendFlag = (value["hasThinkingEffortVariants"] as? Bool) ?? (value["has_thinking_effort_variants"] as? Bool)
            self.hasThinkingEffortVariants = backendFlag ?? detected
            self.effortModelRows = rawEffort.isEmpty ? self.modelRows : ModelUsageFold.sortByUsage(rawEffort)
            self.syncContextBarVisibility()
        }
        let showEffortSplit = hasThinkingEffortVariants && isEffortSplitMode
        let activeRows = showEffortSplit ? effortModelRows : modelRows

        // 1. 更新趋势柱状图
        let resolvedPeriod = periods[max(0, min(periods.count - 1, segIdx))]
        if resolvedPeriod == "today" {
            let hourly = (value["todayHourly"] as? [[String: Any]]) ?? (summary["today_hourly"] as? [[String: Any]]) ?? []
            let pts = UsageTrendChartView.todayPoints(hourly)
            trendChart.points = pts
        } else if resolvedPeriod == "custom" {
            let customRange = (value["customRange"] as? [String: Any]) ?? (value["custom_range"] as? [String: Any])
            let resolvedStart = ((customRange?["startDate"] as? String) ?? (customRange?["start_date"] as? String) ?? customStartDate)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let isSingleDay = (customRange?["isSingleDay"] as? Bool)
                ?? (customRange?["is_single_day"] as? Bool)
                ?? (!customStartDate.isEmpty && customStartDate == customEndDate)
            if isSingleDay {
                let hourly = (value["todayHourly"] as? [[String: Any]]) ?? (summary["today_hourly"] as? [[String: Any]]) ?? []
                let isToday = resolvedStart == Self.isoDayString(from: Date())
                trendChart.points = UsageTrendChartView.hourlyPoints(hourly, isToday: isToday, datePrefix: resolvedStart.isEmpty ? nil : resolvedStart)
            } else {
                let daily = (value["dailyTrends"] as? [[String: Any]]) ?? (summary["daily_trends"] as? [[String: Any]]) ?? []
                trendChart.points = UsageTrendChartView.dailyPoints(daily)
            }
        } else {
            let daily = (value["dailyTrends"] as? [[String: Any]]) ?? (summary["daily_trends"] as? [[String: Any]]) ?? []
            // segIdx == 1: 7天; segIdx == 2: 30天; segIdx == 3: 全部 (展示完整 30 天或更长历史，长跨度由 dailyPoints 自动周/月聚合)
            let count = segIdx == 1 ? 7 : (segIdx == 2 ? 30 : max(30, daily.count))
            let slice = Array(daily.suffix(count))
            trendChart.points = UsageTrendChartView.dailyPoints(slice)
        }
        let maxPoint = trendChart.points.max(by: { $0.tokens < $1.tokens })
        syncTrendHoverDetail(nil)
        let peakText = (maxPoint != nil && maxPoint!.tokens > 0) ? L10n.t("usage.chart.peak_suffix", ["label": maxPoint!.label, "tokens": formatCompactTokens(maxPoint!.tokens)]) : ""
        trendChart.setAccessibilityElement(true)
        trendChart.setAccessibilityLabel("\(trendTitleLabel.stringValue)\(peakText)")

        // 2. 更新环图与图例 (N09: 按费用降序排列，超出项合并为「其他」，保证图例百分比与环图 360° 完全对齐)
        donutLegendStack.arrangedSubviews.forEach {
            donutLegendStack.removeArrangedSubview($0)
            $0.removeFromSuperview()
        }
        var slices: [ModelDonutChartView.Slice] = []

        // 先筛选已计价且有费用的模型，按费用降序排序
        let pricedModels = activeRows.filter {
            let mUsd = doubleVal($0, "estimatedUsd", fallback: doubleVal($0, "estimated_usd"))
            let isPriced = (($0["priced"] as? Bool) ?? (mUsd > 0)) || ($0["partiallyPriced"] as? Bool == true)
            return isPriced && mUsd > 0
        }.sorted {
            let u1 = doubleVal($0, "estimatedUsd", fallback: doubleVal($0, "estimated_usd"))
            let u2 = doubleVal($1, "estimatedUsd", fallback: doubleVal($1, "estimated_usd"))
            return u1 > u2
        }

        let totalPricedUsd = pricedModels.reduce(0.0) { $0 + doubleVal($1, "estimatedUsd", fallback: doubleVal($1, "estimated_usd")) }
        let effectiveTotalUsd = max(totalUsd, totalPricedUsd)

        let topCount = 4
        var topSlices: [(name: String, usd: Double, tokens: Int, color: NSColor, accessibilityDetail: String?)] = []
        var otherUsd = 0.0
        var otherTokens = 0
        var otherCount = 0
        var otherItems: [(name: String, usd: Double)] = []

        for (idx, item) in pricedModels.enumerated() {
            let baseName = InterfaceText.localizedModelLabel(item["model"] as? String)
            let effortRaw = showEffortSplit ? ((item["thinkingEffort"] as? String) ?? (item["thinking_effort"] as? String)) : nil
            let effortLabel = UsageMetricsPresentation.thinkingEffortDisplayLabel(effortRaw)
            let name = effortLabel.map { "\(baseName) (\($0))" } ?? baseName
            let mUsd = doubleVal(item, "estimatedUsd", fallback: doubleVal(item, "estimated_usd"))
            let mTokens = intVal(item, "totalTokens", fallback: intVal(item, "total_tokens"))
            if idx < topCount || pricedModels.count <= 5 {
                let color = palette[idx % palette.count]
                topSlices.append((name: name, usd: mUsd, tokens: mTokens, color: color, accessibilityDetail: nil))
            } else {
                otherUsd += mUsd
                otherTokens += mTokens
                otherCount += 1
                otherItems.append((name: name, usd: mUsd))
            }
        }

        if otherCount > 0 && otherUsd > 0 {
            let sep = L10n.shared.isEnglish ? ", " : "、"
            let preview = otherItems.prefix(6).map { "\($0.name) (\(self.formatUsd($0.usd)))" }.joined(separator: sep)
            let tip = otherItems.count > 6 ? "\(preview)…" : preview
            topSlices.append((
                name: L10n.t("usage.donut.other_models", ["count": otherCount]),
                usd: otherUsd,
                tokens: otherTokens,
                color: Design.color(0x94A3B8, 0x64748B),
                accessibilityDetail: tip
            ))
        }

        for (_, slice) in topSlices.enumerated() {
            slices.append(.init(model: slice.name, usd: slice.usd, tokens: slice.tokens, color: slice.color))

            let dot = NSBox()
            dot.boxType = .custom; dot.borderWidth = 0; dot.cornerRadius = 4; dot.fillColor = slice.color
            dot.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([dot.widthAnchor.constraint(equalToConstant: 8), dot.heightAnchor.constraint(equalToConstant: 8)])

            let pct = effectiveTotalUsd > 0 ? Int(round((slice.usd / effectiveTotalUsd) * 100)) : 0
            let pctText = (slice.usd > 0 && pct == 0) ? "<1%" : "\(pct)%"
            let nameLbl = text(slice.name, size: 12, weight: .medium, wrap: false)
            nameLbl.maximumNumberOfLines = 1
            nameLbl.lineBreakMode = .byTruncatingTail
            nameLbl.cell?.wraps = false
            nameLbl.cell?.truncatesLastVisibleLine = true
            nameLbl.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

            let usdDisplay = self.formatUsd(slice.usd)
            let valLbl = text(L10n.t("usage.donut.value_share", ["usd": usdDisplay, "pct": pctText]), size: 10.5, weight: .regular, color: .secondaryLabelColor)
            valLbl.lineBreakMode = .byTruncatingTail
            valLbl.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            valLbl.font = .monospacedDigitSystemFont(ofSize: 10.5, weight: .regular)
            let details = vertical([nameLbl, valLbl], spacing: 1.5)
            fillWidth(nameLbl, in: details); fillWidth(valLbl, in: details)
            let dotWrap = NSView()
            dotWrap.translatesAutoresizingMaskIntoConstraints = false
            dotWrap.addSubview(dot)
            NSLayoutConstraint.activate([
                dotWrap.widthAnchor.constraint(equalToConstant: 8),
                dotWrap.heightAnchor.constraint(equalToConstant: 14),
                dot.centerXAnchor.constraint(equalTo: dotWrap.centerXAnchor),
                dot.centerYAnchor.constraint(equalTo: dotWrap.centerYAnchor)
            ])
            let row = horizontal([dotWrap, details], spacing: 7)
            row.alignment = .top
            row.setAccessibilityHelp(slice.accessibilityDetail)
            nameLbl.setAccessibilityHelp(slice.accessibilityDetail)
            valLbl.setAccessibilityHelp(slice.accessibilityDetail)
            details.translatesAutoresizingMaskIntoConstraints = false
            details.widthAnchor.constraint(equalTo: row.widthAnchor, constant: -15).isActive = true
            donutLegendStack.addArrangedSubview(row)
            fillWidth(row, in: donutLegendStack)
        }

        if slices.isEmpty {
            let zeroHint = activeRows.isEmpty ? L10n.t("usage.donut.empty_calls") : activeRows.contains(where: { $0["priced"] as? Bool == true }) ? L10n.t("usage.donut.zero_cost") : L10n.t("usage.donut.no_pricing")
            let hintLbl = text(zeroHint, size: 12, color: .secondaryLabelColor, wrap: true)
            donutLegendStack.addArrangedSubview(hintLbl)
            fillWidth(hintLbl, in: donutLegendStack)
        }
        donutChart.isHidden = slices.isEmpty
        donutChart.slices = slices
        donutChart.totalUsd = effectiveTotalUsd
        let topModelName = topSlices.first?.name ?? L10n.t("usage.donut.none_model")
        let topPct = topSlices.first.map { slice in effectiveTotalUsd > 0 ? Int(round((slice.usd / effectiveTotalUsd) * 100)) : 0 } ?? 0
        donutChart.setAccessibilityElement(true)
        donutChart.setAccessibilityLabel(pricedModels.isEmpty && !activeRows.isEmpty ? L10n.t("usage.donut.a11y_unpriced") : L10n.t("usage.donut.a11y_summary", ["total": self.formatUsd(effectiveTotalUsd), "model": topModelName, "pct": topPct]))

        // Visible summaries use real model metrics.
        modelsBreakdownStack.arrangedSubviews.forEach {
            modelsBreakdownStack.removeArrangedSubview($0)
            $0.removeFromSuperview()
        }
        if activeRows.isEmpty {
            modelsCountLabel.stringValue = ""
        } else if showEffortSplit {
            modelsCountLabel.stringValue = activeRows.count == 1
                ? L10n.t("usage.models.entry_single")
                : L10n.t("usage.models.entries_count", ["count": activeRows.count])
        } else {
            modelsCountLabel.stringValue = L10n.t("usage.models.count", ["count": activeRows.count])
        }

        guard !activeRows.isEmpty else {
            let empty = vertical([symbol("chart.bar.doc.horizontal", size: 22, color: Design.secondary), text(L10n.t("usage.models.empty"), size: 13, color: Design.secondary)], spacing: 10)
            empty.alignment = .centerX; empty.heightAnchor.constraint(greaterThanOrEqualToConstant: 90).isActive = true
            modelsBreakdownStack.addArrangedSubview(empty); fillWidth(empty, in: modelsBreakdownStack)
            return
        }

        for item in activeRows {
            let name = InterfaceText.localizedModelLabel(item["model"] as? String)
            let rawModelId = (item["modelId"] as? String) ?? (item["model_id"] as? String)
            let effortRaw = showEffortSplit ? ((item["thinkingEffort"] as? String) ?? (item["thinking_effort"] as? String)) : nil
            let itemTps = Self.optionalPositiveDoubleVal(item, keys: ["avgOutputTps", "avg_output_tps", "medianOutputTps", "median_output_tps", "outputTps", "output_tps"])
            let mTokens = intVal(item, "totalTokens", fallback: intVal(item, "total_tokens"))
            let mIn = intVal(item, "promptTokens", fallback: intVal(item, "input_tokens"))
            let mOut = intVal(item, "candidatesTokens", fallback: intVal(item, "output_tokens"))
            let mReq = intVal(item, "requestCount", fallback: intVal(item, "request_count"))
            let mUsd = doubleVal(item, "estimatedUsd", fallback: doubleVal(item, "estimated_usd"))
            let rawRatio = totalTokens > 0 ? (Double(mTokens) / Double(totalTokens)) * 100.0 : 0.0
            let sharePct = totalTokens > 0 ? max(0, min(100, Int(round(rawRatio)))) : 0
            let shareText = (mTokens > 0 && sharePct == 0) ? "<1%" : "\(sharePct)%"
            let isItemPriced = UsageMetricsPresentation.isModelRowPriced(item)
            var usdStr: String
            let isItemUnpriced = !(isItemPriced || (item["partiallyPriced"] as? Bool == true)) && mTokens > 0
            if isItemPriced || (item["partiallyPriced"] as? Bool == true) {
                usdStr = self.formatUsd(mUsd)
            } else {
                usdStr = mTokens > 0 ? L10n.t("menu_panel.usage.unpriced") : "$0.00"
            }
            if item["partiallyPriced"] as? Bool == true { usdStr = L10n.t("usage.models.partial_prefix") + usdStr }
            let row = ModelUsageRow(
                name: name,
                rawModelId: rawModelId,
                tokens: formatCompactTokens(mTokens),
                input: formatCompactTokens(mIn),
                output: formatCompactTokens(mOut),
                requests: mReq,
                cost: usdStr,
                share: sharePct,
                shareText: shareText,
                isUnpriced: isItemUnpriced,
                thinkingEffort: effortRaw,
                medianOutputTps: itemTps
            )
            if !modelsBreakdownStack.arrangedSubviews.isEmpty {
                let line = divider(); modelsBreakdownStack.addArrangedSubview(line); fillWidth(line, in: modelsBreakdownStack)
            }
            modelsBreakdownStack.addArrangedSubview(row); fillWidth(row, in: modelsBreakdownStack)
        }
    }

    @objc func showLog() {
        guard let window = app.window, window.activeSheetWindow == nil else { return }
        let selectedPeriod = periods[max(0, min(periods.count - 1, periodSegment.selectedSegment))]
        if selectedPeriod == "custom" && !isCustomDateRangeValid() {
            syncCustomDateRangeError()
            return
        }
        let controller = UsageLogController(
            app: app,
            period: selectedPeriod,
            environmentId: selectedEnvironmentId,
            accountId: selectedAccountId,
            customStartDate: selectedPeriod == "custom" ? customStartDate : nil,
            customEndDate: selectedPeriod == "custom" ? customEndDate : nil
        )
        logController = controller; controller.show(in: window) { [weak self] in self?.logController = nil }
    }
    @objc func exportUsage() {
        let selected = periods[max(0, min(periods.count - 1, periodSegment.selectedSegment))]
        let identity = UsageQueryIdentity(
            period: selected,
            environmentId: selectedEnvironmentId,
            accountId: selectedAccountId,
            customStartDate: customStartDate,
            customEndDate: customEndDate
        )
        guard !loading, exportButton.isEnabled, identity.matches(latestReport), latestReport["snapshotId"] != nil, let window = app.window else { return }
        var snapshot = latestReport
        if snapshot["environmentId"] == nil { snapshot["environmentId"] = selectedEnvironmentId }
        if snapshot["accountId"] == nil { snapshot["accountId"] = selectedAccountId }
        if snapshot["selectedEnvironmentId"] == nil && snapshot["selected_environment_id"] == nil {
            snapshot["selectedEnvironmentId"] = selectedEnvironmentId
        }
        if snapshot["selectedAccountId"] == nil && snapshot["selected_account_id"] == nil {
            snapshot["selectedAccountId"] = selectedAccountId
        }
        if selected == "custom", snapshot["customRange"] == nil && snapshot["custom_range"] == nil {
            snapshot["customRange"] = ["startDate": customStartDate, "endDate": customEndDate]
        }
        let exportPeriodSlug = (selected == "custom" && !customStartDate.isEmpty && !customEndDate.isEmpty)
            ? "custom-\(customStartDate)-to-\(customEndDate)"
            : selected
        saveUsageJSON(snapshot, name: L10n.t("usage.models.export_filename", ["period": exportPeriodSlug]), window: window, app: app)
    }

}
