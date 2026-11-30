from __future__ import annotations

import json
import os
import platform
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import (
    QAction,
    QComboBox,
    QFileDialog,
    QFrame,
    QHBoxLayout,
    QInputDialog,
    QLabel,
    QMenu,
    QMessageBox,
    QPlainTextEdit,
    QPushButton,
    QScrollArea,
    QSizePolicy,
    QVBoxLayout,
    QWidget,
)

from .antigravity_ctl import (
    find_antigravity_install,
    is_antigravity_running,
    is_autostart_enabled,
    launch_antigravity,
    open_path_or_url,
    safe_relaunch_antigravity,
    set_autostart_enabled,
    stop_antigravity_gracefully,
)
from .backend import BackendBridge
from .dialogs import (
    AutoSwitchPolicyDialog,
    MaintenanceDialog,
    ManageAccountsDialog,
    PricingSyncDialog,
    UsageEventsDialog,
)
from .icons import IconBadge, rounded_app_icon, svg_icon, svg_pixmap
from .l10n import L10n
from .paths import (
    default_log_dir,
    read_app_version,
    read_build_info,
    resolve_app_icon_path,
)
from .theme import ThemeColors
from .widgets import (
    DONUT_PALETTE_DARK,
    DONUT_PALETTE_LIGHT,
    BarTrendChart,
    CacheTrackBar,
    Card,
    DualCycleQuotaGrid,
    ElidedLabel,
    MacComboBox,
    MetricTile,
    ModelDonutChart,
    ModelIconProvider,
    PillBadge,
    ProgressBarWidget,
    SegmentedControl,
    ToggleSwitch,
    fold_thinking_variants,
    format_bytes,
    format_int,
    format_tokens,
    format_usd,
    make_hairline,
    make_tier_badge,
)


def _clear_layout(lay: QVBoxLayout | QHBoxLayout) -> None:
    while lay.count():
        item = lay.takeAt(0)
        w = item.widget()
        if w is not None:
            w.deleteLater()
        elif item.layout() is not None:
            sub = item.layout()
            _clear_layout(sub)  # type: ignore[arg-type]


def _build_page_shell(title: str) -> tuple[QVBoxLayout, QLabel, QHBoxLayout, QScrollArea, QVBoxLayout]:
    """Build macOS-style top header bar + scrollable content canvas."""
    root = QVBoxLayout()
    root.setContentsMargins(0, 0, 0, 0)
    root.setSpacing(0)

    header = QFrame()
    header.setObjectName("PageHeader")
    header.setFixedHeight(56)
    hdr_lay = QHBoxLayout(header)
    hdr_lay.setContentsMargins(24, 10, 24, 10)
    hdr_lay.setSpacing(8)
    title_lbl = QLabel(title)
    title_lbl.setObjectName("PageTitle")
    hdr_lay.addWidget(title_lbl)
    hdr_lay.addStretch(1)
    actions_lay = QHBoxLayout()
    actions_lay.setContentsMargins(0, 0, 0, 0)
    actions_lay.setSpacing(8)
    hdr_lay.addLayout(actions_lay)
    root.addWidget(header)

    scroll = QScrollArea()
    scroll.setWidgetResizable(True)
    scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
    inner = QWidget()
    inner.setObjectName("PageBody")
    body_lay = QVBoxLayout(inner)
    body_lay.setContentsMargins(20, 14, 20, 18)
    body_lay.setSpacing(12)
    scroll.setWidget(inner)
    root.addWidget(scroll, 1)
    return root, title_lbl, actions_lay, scroll, body_lay


def _build_today_hourly_points(
    hourly: list[dict[str, Any]],
    l10n: L10n,
    metric: str = "tokens",
) -> tuple[list[tuple[str, float, str, str, bool]], int, float]:
    """Normalize backend todayHourly into 24 slots (00..23) matching UsageTrendChartView.todayPoints()."""
    hour_map: dict[str, tuple[float, int]] = {}
    for h in hourly or []:
        raw_hr = str(h.get("hour") or h.get("label") or "")
        suffix = raw_hr.split()[-1] if raw_hr else ""
        if len(suffix) == 2 and suffix.isdigit():
            suffix = f"{suffix}:00"
        tok = float(h.get("total_tokens") or h.get("totalTokens") or h.get("tokens") or 0)
        reqs = int(h.get("request_count") or h.get("requestCount") or 0)
        prev_t, prev_r = hour_map.get(suffix, (0.0, 0))
        hour_map[suffix] = (prev_t + tok, prev_r + reqs)

    now_hr = datetime.now().hour
    pts: list[tuple[str, float, str, str, bool]] = []
    peak_hr = 0
    peak_val = 0.0
    for hr in range(24):
        key = f"{hr:02d}:00"
        tok, reqs = hour_map.get(key, (0.0, 0))
        val = float(reqs) if metric == "requests" else tok
        is_fut = val == 0 and hr > now_hr
        x_lbl = l10n.bi(f"{hr:02d}时", f"{hr:02d}h")
        tip_lbl = l10n.bi(f"今日 {key}", f"Today {key}")
        detail = (
            l10n.bi(f"{format_int(reqs)} 次请求", f"{format_int(reqs)} reqs")
            if metric == "requests"
            else f"{format_tokens(tok)} Token"
        )
        pts.append((x_lbl, val, tip_lbl, detail, is_fut))
        if val > peak_val:
            peak_val = val
            peak_hr = hr
    return pts, peak_hr, peak_val


# ---------------------------------------------------------------------------
# 1. OverviewPage
# ---------------------------------------------------------------------------


class OverviewPage(QWidget):
    def __init__(
        self,
        bridge: BackendBridge,
        l10n: L10n,
        theme: ThemeColors,
        icons: ModelIconProvider,
        on_refresh_all: Callable[[], None],
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self.icons = icons
        self.on_refresh_all = on_refresh_all
        self._last_dashboard: dict[str, Any] = {}
        self._last_status: dict[str, Any] = {}
        self._default_trend_sub = ""

        root, self.title_lbl, actions_lay, _scroll, lay = _build_page_shell(l10n.bi("总览", "Overview"))
        self.setLayout(root)

        self.conn_badge = PillBadge("", "neutral", theme)
        self.conn_badge.setVisible(False)
        actions_lay.addWidget(self.conn_badge)

        # Debug port missing warning banner (hidden when connected)
        self.debug_banner = Card("WarnBanner", theme=theme, shadow=False)
        db_lay = QHBoxLayout(self.debug_banner)
        db_lay.setContentsMargins(16, 11, 16, 11)
        db_txt = QVBoxLayout()
        db_txt.setSpacing(2)
        self.debug_title = QLabel(l10n.bi("未开启调试端口", "Debug port not enabled"))
        self.debug_title.setStyleSheet("font-weight: 700;")
        self.debug_body = QLabel(
            l10n.bi(
                "Antigravity 未带 --remote-debugging-port=0 运行，请先保存工作后安全重启以连接。",
                "Antigravity is running without --remote-debugging-port=0. Save your work and safely relaunch to connect.",
            )
        )
        self.debug_body.setObjectName("Secondary")
        self.debug_body.setWordWrap(True)
        db_txt.addWidget(self.debug_title)
        db_txt.addWidget(self.debug_body)
        db_lay.addLayout(db_txt, 1)
        self.btn_relaunch = QPushButton(l10n.bi("安全重启以连接", "Safe Relaunch"))
        self.btn_relaunch.setObjectName("PrimaryBtn")
        self.btn_relaunch.setCursor(Qt.PointingHandCursor)
        self.btn_relaunch.clicked.connect(self._safe_relaunch)
        db_lay.addWidget(self.btn_relaunch)
        self.debug_banner.setVisible(False)
        lay.addWidget(self.debug_banner)

        # Hero Active Account + Dual-Cycle Quota Card (matches overview.png)
        self.hero_card = Card("Card", theme=theme)
        hlay = QVBoxLayout(self.hero_card)
        hlay.setContentsMargins(18, 14, 18, 13)
        hlay.setSpacing(9)

        top_row = QHBoxLayout()
        top_row.setSpacing(10)
        acc_col = QVBoxLayout()
        acc_col.setSpacing(2)
        name_row = QHBoxLayout()
        name_row.setSpacing(8)
        self.acc_name_lbl = QLabel(l10n.bi("正在读取当前账号…", "Loading active account…"))
        self.acc_name_lbl.setStyleSheet("font-size: 16px; font-weight: 700;")
        self.tier_holder = QHBoxLayout()
        self.tier_holder.setContentsMargins(0, 0, 0, 0)
        self.tier_holder.setSpacing(6)
        name_row.addWidget(self.acc_name_lbl)
        name_row.addLayout(self.tier_holder)
        name_row.addStretch(1)
        self.acc_email_lbl = QLabel("")
        self.acc_email_lbl.setObjectName("Secondary")
        self.acc_email_lbl.setTextInteractionFlags(Qt.TextSelectableByMouse)
        self.acc_warn_lbl = QLabel("")
        self.acc_warn_lbl.setObjectName("Secondary")
        self.acc_warn_lbl.setWordWrap(True)
        self.acc_warn_lbl.setVisible(False)
        acc_col.addLayout(name_row)
        acc_col.addWidget(self.acc_email_lbl)
        acc_col.addWidget(self.acc_warn_lbl)
        top_row.addLayout(acc_col, 1)

        self.btn_refresh = QPushButton(l10n.bi("刷新配额", "Refresh Quota"))
        self.btn_refresh.setCursor(Qt.PointingHandCursor)
        self.btn_refresh.clicked.connect(self._refresh_quota)
        top_row.addWidget(self.btn_refresh, 0, Qt.AlignTop)
        hlay.addLayout(top_row)

        self.hero_divider = make_hairline(theme)
        hlay.addWidget(self.hero_divider)

        self.quota_host = QVBoxLayout()
        self.quota_host.setContentsMargins(0, 0, 0, 0)
        hlay.addLayout(self.quota_host)
        lay.addWidget(self.hero_card)

        # 3 Bento KPI Tiles (exact order from overview.png: Tokens / Cost / Requests)
        kpi_row = QHBoxLayout()
        kpi_row.setSpacing(14)
        self.tile_tokens = MetricTile(
            l10n.bi("今日 Token 用量", "Today Token Usage"), "--", "", icon_name="sparkles", tone="blue", theme=theme
        )
        self.tile_cost = MetricTile(
            l10n.bi("今日费用估算", "Today Est. Cost"), "--", "", icon_name="dollar_circle", tone="teal", theme=theme
        )
        self.tile_requests = MetricTile(
            l10n.bi("今日请求数", "Today Requests"), "--", "", icon_name="paper_plane", tone="indigo", theme=theme
        )
        kpi_row.addWidget(self.tile_tokens, 1)
        kpi_row.addWidget(self.tile_cost, 1)
        kpi_row.addWidget(self.tile_requests, 1)
        lay.addLayout(kpi_row)

        # Bottom 2-Column Bento Row (50/50 split)
        bento = QHBoxLayout()
        bento.setSpacing(14)

        # Left: Today Hourly Consumption
        self.trend_card = Card("Card", theme=theme)
        tl = QVBoxLayout(self.trend_card)
        tl.setContentsMargins(16, 15, 16, 15)
        tl.setSpacing(10)
        thdr = QHBoxLayout()
        thdr.setSpacing(8)
        self.trend_icon = IconBadge("bar_chart", tone="blue", theme=theme, size=26, icon_size=14, radius=7)
        self.trend_title = QLabel(l10n.bi("今日时段消耗", "Today Hourly Usage"))
        self.trend_title.setObjectName("SectionTitle")
        self.peak_badge = PillBadge("", "blue", theme)
        self.peak_badge.setVisible(False)
        thdr.addWidget(self.trend_icon)
        thdr.addWidget(self.trend_title)
        thdr.addStretch(1)
        thdr.addWidget(self.peak_badge)
        tl.addLayout(thdr)

        self.trend_divider = make_hairline(theme)
        tl.addWidget(self.trend_divider)

        self.trend_sub_lbl = QLabel("")
        self.trend_sub_lbl.setObjectName("Secondary")
        tl.addWidget(self.trend_sub_lbl)

        self.trend_chart = BarTrendChart(theme, compact=False)
        self.trend_chart.setFixedHeight(148)
        self.trend_chart.point_hovered.connect(self._on_chart_hover)
        tl.addWidget(self.trend_chart)
        tl.addStretch(1)
        bento.addWidget(self.trend_card, 1)

        # Right: Active Models Today
        self.models_card = Card("Card", theme=theme)
        ml = QVBoxLayout(self.models_card)
        ml.setContentsMargins(16, 15, 16, 15)
        ml.setSpacing(10)
        mhdr = QHBoxLayout()
        mhdr.setSpacing(8)
        self.models_icon = IconBadge("layers", tone="blue", theme=theme, size=26, icon_size=14, radius=7)
        self.models_title = QLabel(l10n.bi("今日活跃模型", "Active Models Today"))
        self.models_title.setObjectName("SectionTitle")
        self.models_badge = PillBadge("", "blue", theme)
        self.models_badge.setVisible(False)
        mhdr.addWidget(self.models_icon)
        mhdr.addWidget(self.models_title)
        mhdr.addStretch(1)
        mhdr.addWidget(self.models_badge)
        ml.addLayout(mhdr)

        self.models_divider = make_hairline(theme)
        ml.addWidget(self.models_divider)

        self.models_list_lay = QVBoxLayout()
        self.models_list_lay.setSpacing(10)
        ml.addLayout(self.models_list_lay)
        ml.addStretch(1)
        bento.addWidget(self.models_card, 1)

        lay.addLayout(bento)
        lay.addStretch(1)

    def apply_theme(self, theme: ThemeColors) -> None:
        self.theme = theme
        for card in (self.hero_card, self.trend_card, self.models_card, self.tile_tokens, self.tile_cost, self.tile_requests):
            card.set_theme(theme)
        self.trend_icon.set_theme(theme)
        self.models_icon.set_theme(theme)
        self.trend_chart.set_theme(theme)
        self.peak_badge.apply_tone("blue", theme)
        self.models_badge.apply_tone("blue", theme)
        for line in (self.hero_divider, self.trend_divider, self.models_divider):
            line.setStyleSheet(f"background-color: {theme.hairline}; border: none;")
        if self._last_status:
            self.update_status(self._last_status)
        if self._last_dashboard:
            self.update_dashboard(self._last_dashboard)

    def retranslate(self) -> None:
        self.title_lbl.setText(self.l10n.bi("总览", "Overview"))
        self.btn_refresh.setText(self.l10n.bi("刷新配额", "Refresh Quota"))
        self.debug_title.setText(self.l10n.bi("未开启调试端口", "Debug port not enabled"))
        self.debug_body.setText(
            self.l10n.bi(
                "Antigravity 未带 --remote-debugging-port=0 运行，请先保存工作后安全重启以连接。",
                "Antigravity is running without --remote-debugging-port=0. Save your work and safely relaunch to connect.",
            )
        )
        self.btn_relaunch.setText(self.l10n.bi("安全重启以连接", "Safe Relaunch"))
        self.trend_title.setText(self.l10n.bi("今日时段消耗", "Today Hourly Usage"))
        self.models_title.setText(self.l10n.bi("今日活跃模型", "Active Models Today"))
        if self._last_status:
            self.update_status(self._last_status)
        if self._last_dashboard:
            self.update_dashboard(self._last_dashboard)

    def _on_chart_hover(self, info: dict[str, Any] | None) -> None:
        if not info:
            self.trend_sub_lbl.setText(self._default_trend_sub)
            return
        self.trend_sub_lbl.setText(f"{info['tooltip_label']} · {info['detail']}")

    def update_status(self, st: dict[str, Any]) -> None:
        self._last_status = st
        mode = str(st.get("mode") or "")
        if mode == "connected":
            self.conn_badge.setVisible(False)
            self.debug_banner.setVisible(False)
        elif mode == "paused":
            self.conn_badge.setText(self.l10n.bi("已暂停汉化", "Localization Paused"))
            self.conn_badge.apply_tone("amber", self.theme)
            self.conn_badge.setVisible(True)
            self.debug_banner.setVisible(False)
        else:
            running = is_antigravity_running()
            if running and mode in ("waiting", "debug_port_missing", "disconnected", ""):
                self.conn_badge.setText(self.l10n.bi("未开启调试端口", "Debug Port Missing"))
                self.conn_badge.apply_tone("amber", self.theme)
                self.conn_badge.setVisible(True)
                self.debug_banner.setVisible(True)
            else:
                self.conn_badge.setVisible(False)
                self.debug_banner.setVisible(False)

    def update_dashboard(self, data: dict[str, Any]) -> None:
        self._last_dashboard = data
        acc = data.get("accounts") or {}
        usage = data.get("usage") or {}

        email = str(acc.get("activeEmail") or acc.get("currentEmail") or acc.get("liveAccountEmail") or "")
        name = str(acc.get("activeName") or email or self.l10n.bi("未检测到活跃账号", "No active account"))
        tier = str(acc.get("activeTier") or acc.get("subscription_tier") or "FREE").upper()
        self.acc_name_lbl.setText(name)
        self.acc_email_lbl.setText(email if email and email != name else "")
        self.acc_email_lbl.setVisible(bool(email and email != name))

        _clear_layout(self.tier_holder)
        self.tier_holder.addWidget(make_tier_badge(tier, self.theme))

        warnings = acc.get("quotaWarnings") or []
        if warnings:
            self.acc_warn_lbl.setText(" · ".join(str(w) for w in warnings))
            self.acc_warn_lbl.setVisible(True)
        else:
            self.acc_warn_lbl.setVisible(False)

        _clear_layout(self.quota_host)
        self.quota_host.addWidget(DualCycleQuotaGrid(acc, self.l10n, self.theme, icons=self.icons, columns=2))

        # KPI Tiles
        self.tile_tokens.set_data(
            self.l10n.bi("今日 Token 用量", "Today Token Usage"),
            format_tokens(usage.get("todayTokens")),
            self.l10n.bi(
                f"累计 {format_tokens(usage.get('totalTokens'))} Token",
                f"All-time {format_tokens(usage.get('totalTokens'))} Tokens",
            ),
        )
        self.tile_cost.set_data(
            self.l10n.bi("今日费用估算", "Today Est. Cost"),
            format_usd(usage.get("estimatedUsd")),
            self.l10n.bi(
                f"累计 {format_usd(usage.get('allTimeEstimatedUsd'))}",
                f"All-time {format_usd(usage.get('allTimeEstimatedUsd'))}",
            ),
        )
        self.tile_requests.set_data(
            self.l10n.bi("今日请求数", "Today Requests"),
            format_int(usage.get("requestCount")),
            self.l10n.bi(
                f"累计 {format_int(usage.get('totalRequestCount'))} 次",
                f"All-time {format_int(usage.get('totalRequestCount'))} reqs",
            ),
        )

        # 24h Hourly Trend
        hourly = usage.get("todayHourly") or []
        pts, peak_hr, peak_val = _build_today_hourly_points(hourly, self.l10n, metric="tokens")
        self.trend_chart.set_points(pts, self.theme)
        if peak_val > 0:
            self.peak_badge.setText(
                self.l10n.bi(f"峰值 {peak_hr:02d} 时 · {format_tokens(peak_val)}", f"Peak {peak_hr:02d}h · {format_tokens(peak_val)}")
            )
            self.peak_badge.setVisible(True)
        else:
            self.peak_badge.setVisible(False)

        now_hr = datetime.now().hour
        cur_pt = pts[now_hr] if 0 <= now_hr < len(pts) else pts[-1]
        self._default_trend_sub = f"{cur_pt[2]} · {cur_pt[3]}"
        self.trend_sub_lbl.setText(self._default_trend_sub)

        # Active Models Today (folded thinking variants, inset SubCard rows)
        _clear_layout(self.models_list_lay)
        raw_models = usage.get("todayByModel") or []
        models = fold_thinking_variants(raw_models)
        if not models:
            self.models_badge.setVisible(False)
            lbl = QLabel(self.l10n.bi("今日暂无模型调用记录", "No model calls recorded today"))
            lbl.setObjectName("Secondary")
            self.models_list_lay.addWidget(lbl)
        else:
            top_n = min(2, len(models))
            self.models_badge.setText(self.l10n.bi(f"Top {top_n} / 共 {len(models)} 个", f"Top {top_n} / {len(models)}"))
            self.models_badge.setVisible(True)
            total_tok = sum(float(m.get("totalTokens") or 0) for m in models) or 1.0
            for m in models[:top_n]:
                mname = str(m.get("displayName") or m.get("model") or "Model")
                mtok = float(m.get("totalTokens") or 0)
                mcost = float(m.get("estimatedUsd") or 0)
                mreqs = int(m.get("requestCount") or 0)
                share = int(round((mtok / total_tok) * 100))

                sub = Card("SubCard", theme=self.theme, shadow=False, radius=11)
                sub.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Fixed)
                rl = QVBoxLayout(sub)
                rl.setContentsMargins(14, 14, 14, 14)
                rl.setSpacing(8)
                top = QHBoxLayout()
                top.setSpacing(6)
                nl = QLabel(mname)
                nl.setStyleSheet("font-size: 13px; font-weight: 700;")
                top.addWidget(nl, 1)
                vl = QLabel(f"{format_tokens(mtok)} Token")
                vl.setStyleSheet("font-size: 12px; font-weight: 700;")
                top.addWidget(vl)
                rl.addLayout(top)
                rl.addWidget(ProgressBarWidget(mtok / total_tok, self.theme, height=5, semantic_color=False))
                detail = QLabel(
                    self.l10n.bi(
                        f"今日调用 {format_int(mreqs)} 次 · 占比 {share}% · {format_usd(mcost)}",
                        f"{format_int(mreqs)} calls today · {share}% · {format_usd(mcost)}",
                    )
                )
                detail.setObjectName("Secondary")
                rl.addWidget(detail)
                self.models_list_lay.addWidget(sub)

    def _refresh_quota(self) -> None:
        self.btn_refresh.setEnabled(False)

        def _done(_res: dict[str, Any] | None, _err: Exception | None) -> None:
            self.btn_refresh.setEnabled(True)
            self.on_refresh_all()

        self.bridge.call_async({"command": "quota_refresh"}, _done, timeout=30.0)

    def _safe_relaunch(self) -> None:
        ok, err = safe_relaunch_antigravity()
        if not ok:
            QMessageBox.warning(self, "GravityBox", err)
        else:
            self.on_refresh_all()


# ---------------------------------------------------------------------------
# 2. AccountsPage
# ---------------------------------------------------------------------------


class AccountsPage(QWidget):
    def __init__(
        self,
        bridge: BackendBridge,
        l10n: L10n,
        theme: ThemeColors,
        icons: ModelIconProvider,
        on_refresh_all: Callable[[], None],
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self.icons = icons
        self.on_refresh_all = on_refresh_all
        self._oauth_configured = False
        self._recovery_digest = ""
        self._accounts: list[dict[str, Any]] = []
        self._last_res: dict[str, Any] = {}
        self._auto_switch_cfg: dict[str, Any] = {"enabled": False, "reserve_percentage": 10, "strategy": "priority"}
        self._collapsed_ids: set[str] = set()
        self._all_collapsed = False

        root, self.title_lbl, actions_lay, _scroll, lay = _build_page_shell(l10n.bi("账号", "Accounts"))
        self.setLayout(root)

        self.btn_toggle_all = QPushButton(l10n.bi("收起配额", "Collapse Quotas"))
        self.btn_toggle_all.setIcon(svg_icon("chevron_up", theme.text, 13))
        self.btn_toggle_all.setCursor(Qt.PointingHandCursor)
        self.btn_toggle_all.clicked.connect(self._toggle_collapse_all)
        self.btn_refresh_all = QPushButton(l10n.bi("刷新配额", "Refresh Quota"))
        self.btn_refresh_all.setCursor(Qt.PointingHandCursor)
        self.btn_refresh_all.clicked.connect(self._refresh_all_quotas)
        self.btn_manage = QPushButton(l10n.bi("管理账号…", "Manage Accounts…"))
        self.btn_manage.setObjectName("PrimaryBtn")
        self.btn_manage.setCursor(Qt.PointingHandCursor)
        self.btn_manage.clicked.connect(self._open_manage)
        actions_lay.addWidget(self.btn_toggle_all)
        actions_lay.addWidget(self.btn_refresh_all)
        actions_lay.addWidget(self.btn_manage)

        # Backup Recommendation / Auto-Switch Banner Card (matches accounts.png!)
        self.policy_card = Card("Card", theme=theme)
        pl = QHBoxLayout(self.policy_card)
        pl.setContentsMargins(16, 13, 16, 13)
        pl.setSpacing(12)
        self.policy_icon = IconBadge("refresh_arrows", tone="neutral", theme=theme, size=34, icon_size=18, radius=9)
        pl.addWidget(self.policy_icon)
        ptxt = QVBoxLayout()
        ptxt.setSpacing(3)
        prow = QHBoxLayout()
        prow.setSpacing(8)
        self.policy_title = QLabel(l10n.bi("备用推荐", "Backup Recommendation"))
        self.policy_title.setObjectName("SectionTitle")
        self.policy_badge = PillBadge(l10n.bi("已停用", "Off"), "neutral", theme)
        prow.addWidget(self.policy_title)
        prow.addWidget(self.policy_badge)
        prow.addStretch(1)
        self.policy_sub = QLabel(
            l10n.bi(
                "监测 全部主力模型 · 剩余 ≤ 10% 时推荐备用（≥ 30%，需手动确认切换）",
                "Monitors core models · recommends backup when ≤ 10% (manual confirm)",
            )
        )
        self.policy_sub.setObjectName("Secondary")
        self.policy_sub.setWordWrap(True)
        ptxt.addLayout(prow)
        ptxt.addWidget(self.policy_sub)
        pl.addLayout(ptxt, 1)

        self.btn_policy = QPushButton(l10n.bi("配置…", "Configure…"))
        self.btn_policy.setIcon(svg_icon("sliders", theme.text, 13))
        self.btn_policy.setCursor(Qt.PointingHandCursor)
        self.btn_policy.clicked.connect(self._open_policy)
        self.sw_policy = ToggleSwitch(theme=theme, checked=False)
        self.sw_policy.toggled.connect(self._on_quick_toggle_policy)
        pl.addWidget(self.btn_policy)
        pl.addWidget(self.sw_policy)
        lay.addWidget(self.policy_card)

        # Rollback / Recovery banner
        self.recovery_banner = Card("WarnBanner", theme=theme, shadow=False)
        rb_lay = QHBoxLayout(self.recovery_banner)
        rb_lay.setContentsMargins(14, 10, 14, 10)
        self.recovery_lbl = QLabel("")
        self.recovery_lbl.setWordWrap(True)
        rb_lay.addWidget(self.recovery_lbl, 1)
        self.btn_rollback = QPushButton(l10n.bi("撤销上次切号", "Rollback Switch"))
        self.btn_rollback.clicked.connect(self._rollback_switch)
        self.btn_clear_rec = QPushButton(l10n.bi("清除恢复记录", "Clear Recovery"))
        self.btn_clear_rec.clicked.connect(self._clear_recovery)
        rb_lay.addWidget(self.btn_rollback)
        rb_lay.addWidget(self.btn_clear_rec)
        self.recovery_banner.setVisible(False)
        lay.addWidget(self.recovery_banner)

        self.status_lbl = QLabel("")
        self.status_lbl.setObjectName("Secondary")
        self.status_lbl.setWordWrap(True)
        self.status_lbl.setVisible(False)
        lay.addWidget(self.status_lbl)

        self.list_lay = QVBoxLayout()
        self.list_lay.setSpacing(12)
        lay.addLayout(self.list_lay)
        lay.addStretch(1)

    def apply_theme(self, theme: ThemeColors) -> None:
        self.theme = theme
        self.policy_card.set_theme(theme)
        self.sw_policy.set_theme(theme)
        self.btn_policy.setIcon(svg_icon("sliders", theme.text, 13))
        self.btn_toggle_all.setIcon(svg_icon("chevron_down" if self._all_collapsed else "chevron_up", theme.text, 13))
        self._sync_policy_banner()
        if self._last_res:
            self._render_accounts(self._last_res)

    def retranslate(self) -> None:
        self.title_lbl.setText(self.l10n.bi("账号", "Accounts"))
        self.btn_toggle_all.setText(
            self.l10n.bi("展开配额", "Expand Quotas") if self._all_collapsed else self.l10n.bi("收起配额", "Collapse Quotas")
        )
        self.btn_refresh_all.setText(self.l10n.bi("刷新配额", "Refresh Quota"))
        self.btn_manage.setText(self.l10n.bi("管理账号…", "Manage Accounts…"))
        self.policy_title.setText(self.l10n.bi("备用推荐", "Backup Recommendation"))
        self.btn_policy.setText(self.l10n.bi("配置…", "Configure…"))
        self.btn_rollback.setText(self.l10n.bi("撤销上次切号", "Rollback Switch"))
        self.btn_clear_rec.setText(self.l10n.bi("清除恢复记录", "Clear Recovery"))
        self._sync_policy_banner()
        if self._last_res:
            self._render_accounts(self._last_res)

    def set_oauth_configured(self, configured: bool) -> None:
        self._oauth_configured = configured

    def _set_status(self, msg: str) -> None:
        self.status_lbl.setText(msg)
        self.status_lbl.setVisible(bool(msg.strip()))

    def _sync_policy_banner(self) -> None:
        enabled = bool(self._auto_switch_cfg.get("enabled", False))
        thresh = int(self._auto_switch_cfg.get("reserve_percentage", self._auto_switch_cfg.get("threshold", 10)))
        self.sw_policy.blockSignals(True)
        self.sw_policy.setChecked(enabled)
        self.sw_policy.blockSignals(False)
        self.policy_icon.set_theme(self.theme, tone="blue" if enabled else "neutral")
        self.policy_badge.setText(self.l10n.bi("已启用", "Active") if enabled else self.l10n.bi("已停用", "Off"))
        self.policy_badge.apply_tone("blue" if enabled else "neutral", self.theme)
        self.policy_sub.setText(
            self.l10n.bi(
                f"监测 全部主力模型 · 剩余 ≤ {thresh}% 时推荐备用（≥ 30%，需手动确认切换）",
                f"Monitors core models · recommends backup when ≤ {thresh}% (manual confirm)",
            )
        )

    def reload(self) -> None:
        def _done_acc(res: dict[str, Any] | None, err: Exception | None) -> None:
            if err or not res or not res.get("ok"):
                self._set_status(str(err or (res or {}).get("error") or ""))
                return
            self._render_accounts(res)

        def _done_policy(res: dict[str, Any] | None, _err: Exception | None) -> None:
            if res and res.get("ok") and isinstance(res.get("config"), dict):
                self._auto_switch_cfg = res["config"]
                self._sync_policy_banner()

        self.bridge.call_async({"command": "account_list"}, _done_acc, timeout=20.0)
        self.bridge.call_async({"command": "auto_switch_get"}, _done_policy, timeout=10.0)

    def _toggle_collapse_all(self) -> None:
        self._all_collapsed = not self._all_collapsed
        if self._all_collapsed:
            self._collapsed_ids = {str(a.get("id") or "") for a in self._accounts}
        else:
            self._collapsed_ids.clear()
        self.btn_toggle_all.setText(
            self.l10n.bi("展开配额", "Expand Quotas") if self._all_collapsed else self.l10n.bi("收起配额", "Collapse Quotas")
        )
        self.btn_toggle_all.setIcon(svg_icon("chevron_down" if self._all_collapsed else "chevron_up", self.theme.text, 13))
        if self._last_res:
            self._render_accounts(self._last_res)

    def _toggle_card_collapse(self, acc_id: str) -> None:
        if acc_id in self._collapsed_ids:
            self._collapsed_ids.discard(acc_id)
        else:
            self._collapsed_ids.add(acc_id)
        if self._last_res:
            self._render_accounts(self._last_res)

    def _render_accounts(self, res: dict[str, Any]) -> None:
        self._last_res = res
        active_id = res.get("activeId") or res.get("currentAccountId")
        accounts = res.get("accounts") or []
        self._accounts = accounts

        rec = res.get("recovery") or {}
        if rec.get("available") and rec.get("status") not in ("cleared", "rolled-back"):
            self._recovery_digest = str(rec.get("digest") or "")
            self.recovery_lbl.setText(
                self.l10n.bi(
                    f"检测到可回滚的切号快照（状态：{rec.get('status')}），可一键撤销恢复至原账号。",
                    f"Rollback recovery snapshot available (status: {rec.get('status')}).",
                )
            )
            self.recovery_banner.setVisible(True)
        else:
            self.recovery_banner.setVisible(False)

        _clear_layout(self.list_lay)
        if not accounts:
            empty = Card("Card", theme=self.theme)
            el = QVBoxLayout(empty)
            el.setContentsMargins(20, 26, 20, 26)
            lbl = QLabel(
                self.l10n.bi(
                    "尚未保存任何账号。点击右上角「管理账号…」可保存当前登录账号或从 JSON 批量导入。",
                    "No saved accounts yet. Click 'Manage Accounts…' to save the current login or batch import JSON.",
                )
            )
            lbl.setObjectName("Secondary")
            lbl.setWordWrap(True)
            el.addWidget(lbl)
            self.list_lay.addWidget(empty)
            return

        for idx, acc in enumerate(accounts):
            acc_id = str(acc.get("id") or "")
            email = str(acc.get("email") or "")
            name = str(acc.get("name") or email)
            tier = str(acc.get("subscription_tier") or "FREE").upper()
            is_active = acc_id == active_id or bool(acc.get("isActive"))
            is_collapsed = acc_id in self._collapsed_ids

            card = Card("Card", theme=self.theme, highlighted=is_active)
            cl = QVBoxLayout(card)
            cl.setContentsMargins(18, 15, 18, 14)
            cl.setSpacing(10)

            top = QHBoxLayout()
            top.setSpacing(8)
            info_col = QVBoxLayout()
            info_col.setSpacing(2)
            name_row = QHBoxLayout()
            name_row.setSpacing(7)
            title = QLabel(name)
            title.setStyleSheet("font-size: 15px; font-weight: 700;")
            name_row.addWidget(title)
            name_row.addWidget(make_tier_badge(tier, self.theme))
            standby = acc.get("standbyRefreshStatus") or {}
            if not is_active and standby.get("state") == "expired_standby":
                name_row.addWidget(PillBadge(self.l10n.bi("备用静默", "Standby"), "neutral", self.theme))
            name_row.addStretch(1)
            info_col.addLayout(name_row)
            if email and email != name:
                el = QLabel(email)
                el.setObjectName("Secondary")
                el.setTextInteractionFlags(Qt.TextSelectableByMouse)
                info_col.addWidget(el)
            top.addLayout(info_col, 1)

            if not is_active:
                btn_sw = QPushButton(self.l10n.bi("切换账号", "Switch Account"))
                btn_sw.setCursor(Qt.PointingHandCursor)
                btn_sw.clicked.connect(lambda _c=False, _id=acc_id, _em=email: self._switch_account(_id, _em))
                top.addWidget(btn_sw)

            btn_more = QPushButton()
            btn_more.setObjectName("IconGhostBtn")
            btn_more.setIcon(svg_icon("ellipsis", self.theme.secondary, 16))
            btn_more.setFixedSize(28, 28)
            btn_more.setCursor(Qt.PointingHandCursor)
            btn_more.clicked.connect(
                lambda _c=False, _b=btn_more, _id=acc_id, _em=email, _nm=name, _i=idx, _act=is_active: self._open_account_menu(
                    _b, _id, _em, _nm, _i, _act
                )
            )
            top.addWidget(btn_more)

            btn_chev = QPushButton()
            btn_chev.setObjectName("IconGhostBtn")
            btn_chev.setIcon(svg_icon("chevron_down" if is_collapsed else "chevron_up", self.theme.secondary, 15))
            btn_chev.setFixedSize(28, 28)
            btn_chev.setCursor(Qt.PointingHandCursor)
            btn_chev.clicked.connect(lambda _c=False, _id=acc_id: self._toggle_card_collapse(_id))
            top.addWidget(btn_chev)
            cl.addLayout(top)

            if not is_collapsed:
                cl.addWidget(make_hairline(self.theme))
                cl.addWidget(DualCycleQuotaGrid(acc, self.l10n, self.theme, icons=self.icons, columns=2))

            err_msg = acc.get("quota_refresh_error")
            if err_msg:
                err_lbl = QLabel(str(err_msg))
                err_lbl.setStyleSheet(f"font-size: 12px; color: {self.theme.amber};")
                err_lbl.setWordWrap(True)
                cl.addWidget(err_lbl)

            self.list_lay.addWidget(card)

    def _open_account_menu(
        self,
        anchor: QPushButton,
        acc_id: str,
        email: str,
        name: str,
        idx: int,
        is_active: bool,
    ) -> None:
        menu = QMenu(self)
        act_ref = QAction(self.l10n.bi("刷新此账号配额", "Refresh Quota"), menu)
        act_ref.triggered.connect(lambda: self._refresh_one(acc_id))
        menu.addAction(act_ref)

        act_ren = QAction(self.l10n.bi("修改备注名…", "Rename…"), menu)
        act_ren.triggered.connect(lambda: self._rename_one(acc_id, name))
        menu.addAction(act_ren)

        if idx > 0 and not is_active:
            act_up = QAction(self.l10n.bi("上移优先级", "Move Up"), menu)
            act_up.triggered.connect(lambda: self._move_account(idx, -1))
            menu.addAction(act_up)
        if idx + 1 < len(self._accounts) and not is_active:
            act_dn = QAction(self.l10n.bi("下移优先级", "Move Down"), menu)
            act_dn.triggered.connect(lambda: self._move_account(idx, 1))
            menu.addAction(act_dn)

        menu.addSeparator()
        act_del = QAction(self.l10n.bi("移除账号…", "Remove Account…"), menu)
        act_del.triggered.connect(lambda: self._delete_one(acc_id, email))
        menu.addAction(act_del)
        menu.exec_(anchor.mapToGlobal(anchor.rect().bottomLeft()))

    def _on_quick_toggle_policy(self, checked: bool) -> None:
        cfg = dict(self._auto_switch_cfg)
        cfg["enabled"] = checked
        self._auto_switch_cfg = cfg
        self._sync_policy_banner()
        self.bridge.call_async({"command": "auto_switch_set", "config": cfg}, lambda *_: None)

    def _open_manage(self) -> None:
        active_email = ""
        for a in self._accounts:
            if a.get("isActive"):
                active_email = str(a.get("email") or "")
                break
        dlg = ManageAccountsDialog(
            self.bridge,
            self.l10n,
            self.theme,
            oauth_configured=self._oauth_configured,
            current_email=active_email,
            account_count=len(self._accounts),
            parent=self,
        )
        dlg.exec_()
        if dlg.changed:
            self.reload()
            self.on_refresh_all()

    def _open_policy(self) -> None:
        dlg = AutoSwitchPolicyDialog(self.bridge, self.l10n, self.theme, self)
        dlg.exec_()
        if dlg.saved_config is not None:
            self._auto_switch_cfg = dlg.saved_config
            self._sync_policy_banner()

    def _refresh_all_quotas(self) -> None:
        self.btn_refresh_all.setEnabled(False)
        self._set_status(self.l10n.bi("正在刷新所有有效账号配额…", "Refreshing all account quotas…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self.btn_refresh_all.setEnabled(True)
            if err:
                self._set_status(str(err))
            else:
                skipped = int((res or {}).get("skippedStandby") or 0)
                self._set_status(
                    self.l10n.bi(
                        f"配额刷新完成（已静默跳过 {skipped} 个过期备用号）。",
                        f"Refresh complete ({skipped} expired standby skipped).",
                    )
                )
            self.reload()
            self.on_refresh_all()

        self.bridge.call_async({"command": "quota_refresh_all"}, _done, timeout=60.0)

    def _refresh_one(self, acc_id: str) -> None:
        self._set_status(self.l10n.bi("正在刷新账号配额…", "Refreshing quota…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self._set_status(str(err or (res or {}).get("message") or (res or {}).get("error") or ""))
            self.reload()
            self.on_refresh_all()

        self.bridge.call_async({"command": "quota_refresh", "id": acc_id}, _done, timeout=30.0)

    def _rename_one(self, acc_id: str, current_name: str) -> None:
        text, ok = QInputDialog.getText(
            self,
            self.l10n.bi("修改账号备注", "Rename Account"),
            self.l10n.bi("请输入新备注名：", "Enter new display name:"),
            text=current_name,
        )
        if not ok or not text.strip():
            return
        self.bridge.call_async({"command": "account_rename", "id": acc_id, "name": text.strip()}, lambda *_: self.reload())

    def _delete_one(self, acc_id: str, email: str) -> None:
        ans = QMessageBox.question(
            self,
            self.l10n.bi("确认移除账号", "Confirm Account Removal"),
            self.l10n.bi(f"确定从 GravityBox 移除账号 {email}？（不影响云端 Google 账号）", f"Remove {email} from GravityBox?"),
            QMessageBox.Yes | QMessageBox.No,
            QMessageBox.No,
        )
        if ans != QMessageBox.Yes:
            return
        self.bridge.call_async({"command": "account_delete", "id": acc_id}, lambda *_: (self.reload(), self.on_refresh_all()))

    def _move_account(self, index: int, delta: int) -> None:
        ids = [str(a.get("id")) for a in self._accounts]
        target = index + delta
        if target < 0 or target >= len(ids):
            return
        ids[index], ids[target] = ids[target], ids[index]
        self.bridge.call_async({"command": "account_reorder", "ids": ids}, lambda *_: self.reload())

    def _switch_account(self, acc_id: str, email: str) -> None:
        self._set_status(self.l10n.bi("正在执行切号前安全检查…", "Running switch preflight check…"))

        def _after_preflight(res: dict[str, Any] | None, err: Exception | None) -> None:
            if err or not res or not res.get("ok"):
                self._set_status(str(err or (res or {}).get("error") or "Preflight failed"))
                return
            if res.get("hasRunningTask"):
                QMessageBox.warning(
                    self,
                    self.l10n.bi("检测到正在运行的任务", "Active Agent Task Running"),
                    self.l10n.bi(
                        f"Antigravity 正在执行任务（{res.get('taskReason', '')}），请等待任务完成后再切换账号。",
                        f"Antigravity has an active task ({res.get('taskReason', '')}). Wait until it finishes.",
                    ),
                )
                self._set_status("")
                return
            relaunch_after = False
            if res.get("appRunning"):
                ans = QMessageBox.question(
                    self,
                    self.l10n.bi("关闭 Antigravity 并切换账号", "Close Antigravity & Switch Account"),
                    self.l10n.bi(
                        f"切换至 {email} 需要先安全关闭 Antigravity。\n点击「是」将自动安全关闭、原子切号并重新启动 Antigravity。",
                        f"Switching to {email} requires closing Antigravity first.\nClick Yes to stop Antigravity, switch atomically, and relaunch.",
                    ),
                    QMessageBox.Yes | QMessageBox.No,
                    QMessageBox.No,
                )
                if ans != QMessageBox.Yes:
                    self._set_status("")
                    return
                if not stop_antigravity_gracefully(timeout=6.0):
                    QMessageBox.warning(
                        self,
                        "GravityBox",
                        self.l10n.bi("未能关闭 Antigravity，请手动退出后重试。", "Failed to close Antigravity. Please quit it manually."),
                    )
                    return
                relaunch_after = True

            self._set_status(self.l10n.bi(f"正在原子切换至 {email}…", f"Switching atomically to {email}…"))

            def _after_switch(sw_res: dict[str, Any] | None, sw_err: Exception | None) -> None:
                if sw_err or not sw_res or not sw_res.get("ok"):
                    msg = str(sw_err or (sw_res or {}).get("error") or "Switch failed")
                    self._set_status(msg)
                    QMessageBox.warning(self, self.l10n.bi("切号失败", "Switch Failed"), msg)
                else:
                    self._set_status(str(sw_res.get("message") or self.l10n.bi("切换成功", "Switched")))
                    if relaunch_after:
                        launch_antigravity(with_debug_port=True)
                self.reload()
                self.on_refresh_all()

            self.bridge.call_async({"command": "account_switch", "id": acc_id, "target": "all"}, _after_switch, timeout=30.0)

        self.bridge.call_async({"command": "account_switch_preflight"}, _after_preflight, timeout=15.0)

    def _rollback_switch(self) -> None:
        if is_antigravity_running():
            ans = QMessageBox.question(
                self,
                self.l10n.bi("关闭 Antigravity 并撤销切号", "Close Antigravity & Rollback"),
                self.l10n.bi("撤销切号需先安全关闭 Antigravity，是否继续？", "Rollback requires closing Antigravity first. Continue?"),
                QMessageBox.Yes | QMessageBox.No,
            )
            if ans != QMessageBox.Yes:
                return
            if not stop_antigravity_gracefully(timeout=6.0):
                QMessageBox.warning(self, "GravityBox", self.l10n.bi("请先手动退出 Antigravity。", "Please quit Antigravity first."))
                return

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self._set_status(str(err or (res or {}).get("message") or (res or {}).get("error") or ""))
            self.reload()
            self.on_refresh_all()

        self.bridge.call_async({"command": "account_switch_rollback"}, _done, timeout=30.0)

    def _clear_recovery(self) -> None:
        if not self._recovery_digest:
            return
        self.bridge.call_async(
            {"command": "account_recovery_clear", "digest": self._recovery_digest, "confirm": True},
            lambda *_: self.reload(),
        )


# ---------------------------------------------------------------------------
# 3. UsagePage
# ---------------------------------------------------------------------------


class UsagePage(QWidget):
    _PERIODS = ("today", "7d", "30d", "all")

    def __init__(
        self,
        bridge: BackendBridge,
        l10n: L10n,
        theme: ThemeColors,
        icons: ModelIconProvider,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self.icons = icons
        self._period = "today"
        self._last_report: dict[str, Any] = {}

        root, self.title_lbl, actions_lay, _scroll, lay = _build_page_shell(l10n.bi("用量", "Usage"))
        self.setLayout(root)

        self.seg_period = SegmentedControl(
            [l10n.bi("今日", "Today"), l10n.bi("近 7 天", "7 Days"), l10n.bi("近 30 天", "30 Days"), l10n.bi("全部", "All")],
            theme=theme,
            selected=0,
        )
        self.seg_period.current_changed.connect(self._on_period_changed)
        self.btn_reload = QPushButton(l10n.bi("刷新", "Refresh"))
        self.btn_reload.setCursor(Qt.PointingHandCursor)
        self.btn_reload.clicked.connect(lambda: self.reload(force=True))
        self.btn_export = QPushButton(l10n.bi("导出…", "Export…"))
        self.btn_export.setCursor(Qt.PointingHandCursor)
        self.btn_export.clicked.connect(self._export_usage)
        actions_lay.addWidget(self.seg_period)
        actions_lay.addWidget(self.btn_reload)
        actions_lay.addWidget(self.btn_export)

        # Card 1: Hero Token Usage + Trend Chart (matches usage.png)
        self.trend_card = Card("Card", theme=theme)
        tl = QVBoxLayout(self.trend_card)
        tl.setContentsMargins(18, 16, 18, 16)
        tl.setSpacing(10)

        thdr = QHBoxLayout()
        tleft = QVBoxLayout()
        tleft.setSpacing(3)
        self.lbl_tok_cap = QLabel(l10n.bi("Token 用量", "Token Usage"))
        self.lbl_tok_cap.setObjectName("Secondary")
        self.lbl_tok_val = QLabel("--")
        self.lbl_tok_val.setObjectName("MetricValue")
        self.lbl_tok_detail = QLabel("")
        self.lbl_tok_detail.setObjectName("Secondary")
        tleft.addWidget(self.lbl_tok_cap)
        tleft.addWidget(self.lbl_tok_val)
        tleft.addWidget(self.lbl_tok_detail)
        thdr.addLayout(tleft, 1)

        self.lbl_period_title = QLabel(l10n.bi("今日用量", "Today's Usage"))
        self.lbl_period_title.setStyleSheet("font-size: 14px; font-weight: 600;")
        thdr.addWidget(self.lbl_period_title, 0, Qt.AlignVCenter)
        tl.addLayout(thdr)

        self.chart = BarTrendChart(theme, compact=False)
        self.chart.setMinimumHeight(130)
        tl.addWidget(self.chart)
        lay.addWidget(self.trend_card)

        # Row 2: 2-Column Split (API Cost Donut | Requests & Cache)
        mid = QHBoxLayout()
        mid.setSpacing(14)

        # Left: API Cost Estimation + Donut Ring
        self.cost_card = Card("Card", theme=theme)
        cl = QVBoxLayout(self.cost_card)
        cl.setContentsMargins(18, 16, 18, 16)
        cl.setSpacing(12)
        chdr = QHBoxLayout()
        self.lbl_cost_title = QLabel(l10n.bi("API 费用估算", "API Cost Estimate"))
        self.lbl_cost_title.setObjectName("SectionTitle")
        self.cost_partial_badge = PillBadge(l10n.bi("部分计价", "Partial"), "amber", theme)
        self.cost_partial_badge.setVisible(False)
        self.lbl_cost_val = QLabel("$0.00")
        self.lbl_cost_val.setObjectName("MetricValueMd")
        chdr.addWidget(self.lbl_cost_title)
        chdr.addWidget(self.cost_partial_badge)
        chdr.addStretch(1)
        chdr.addWidget(self.lbl_cost_val)
        cl.addLayout(chdr)

        self.cost_divider = make_hairline(theme)
        cl.addWidget(self.cost_divider)

        donut_row = QHBoxLayout()
        donut_row.setSpacing(16)
        self.donut = ModelDonutChart(theme, caption=l10n.bi("等效账单", "Est. Bill"))
        donut_row.addWidget(self.donut, 0, Qt.AlignVCenter)
        self.donut_legend_lay = QVBoxLayout()
        self.donut_legend_lay.setSpacing(7)
        donut_row.addLayout(self.donut_legend_lay, 1)
        cl.addLayout(donut_row, 1)
        mid.addWidget(self.cost_card, 11)

        # Right: Requests & Cache Hit Rate
        self.req_card = Card("Card", theme=theme)
        rl = QVBoxLayout(self.req_card)
        rl.setContentsMargins(18, 16, 18, 16)
        rl.setSpacing(12)
        rhdr = QHBoxLayout()
        self.lbl_req_card_title = QLabel(l10n.bi("请求与缓存", "Requests & Cache"))
        self.lbl_req_card_title.setObjectName("SectionTitle")
        self.btn_events = QPushButton(l10n.bi("请求明细…", "Details…"))
        self.btn_events.setCursor(Qt.PointingHandCursor)
        self.btn_events.clicked.connect(self._open_events)
        rhdr.addWidget(self.lbl_req_card_title)
        rhdr.addStretch(1)
        rhdr.addWidget(self.btn_events)
        rl.addLayout(rhdr)

        self.req_div1 = make_hairline(theme)
        rl.addWidget(self.req_div1)

        req_stat = QHBoxLayout()
        req_left = QVBoxLayout()
        req_left.setSpacing(2)
        self.lbl_req_t = QLabel(l10n.bi("请求总数", "Total Requests"))
        self.lbl_req_t.setStyleSheet("font-size: 13px; font-weight: 600;")
        self.lbl_req_sub = QLabel("")
        self.lbl_req_sub.setObjectName("Secondary")
        req_left.addWidget(self.lbl_req_t)
        req_left.addWidget(self.lbl_req_sub)
        req_stat.addLayout(req_left, 1)
        self.lbl_req_val = QLabel("--")
        self.lbl_req_val.setObjectName("MetricValueMd")
        req_stat.addWidget(self.lbl_req_val)
        rl.addLayout(req_stat)

        self.req_div2 = make_hairline(theme)
        rl.addWidget(self.req_div2)

        cache_stat = QHBoxLayout()
        cache_left = QVBoxLayout()
        cache_left.setSpacing(2)
        self.lbl_cache_t = QLabel(l10n.bi("缓存命中率", "Cache Hit Rate"))
        self.lbl_cache_t.setStyleSheet("font-size: 13px; font-weight: 600;")
        self.lbl_cache_sub = QLabel("")
        self.lbl_cache_sub.setObjectName("Secondary")
        cache_left.addWidget(self.lbl_cache_t)
        cache_left.addWidget(self.lbl_cache_sub)
        cache_stat.addLayout(cache_left, 1)
        self.lbl_cache_val = QLabel("--")
        self.lbl_cache_val.setObjectName("MetricValueMd")
        cache_stat.addWidget(self.lbl_cache_val)
        rl.addLayout(cache_stat)

        self.cache_track = CacheTrackBar(theme)
        rl.addWidget(self.cache_track)
        rl.addStretch(1)
        mid.addWidget(self.req_card, 10)
        lay.addLayout(mid)

        # Card 3: Model Breakdown (folded thinking variants, crisp icon tiles)
        self.models_card = Card("Card", theme=theme)
        ml = QVBoxLayout(self.models_card)
        ml.setContentsMargins(18, 16, 18, 16)
        ml.setSpacing(12)
        mhdr = QHBoxLayout()
        self.models_hdr = QLabel(l10n.bi("模型用量", "Model Usage"))
        self.models_hdr.setObjectName("SectionTitle")
        self.models_count_lbl = QLabel("")
        self.models_count_lbl.setObjectName("Secondary")
        mhdr.addWidget(self.models_hdr)
        mhdr.addStretch(1)
        mhdr.addWidget(self.models_count_lbl)
        ml.addLayout(mhdr)

        self.models_lay = QVBoxLayout()
        self.models_lay.setSpacing(12)
        ml.addLayout(self.models_lay)
        lay.addWidget(self.models_card)

        lay.addStretch(1)

    def apply_theme(self, theme: ThemeColors) -> None:
        self.theme = theme
        self.seg_period.set_theme(theme)
        for c in (self.trend_card, self.cost_card, self.req_card, self.models_card):
            c.set_theme(theme)
        self.chart.set_theme(theme)
        self.donut.set_theme(theme)
        self.cost_partial_badge.apply_tone("amber", theme)
        for line in (self.cost_divider, self.req_div1, self.req_div2):
            line.setStyleSheet(f"background-color: {theme.hairline}; border: none;")
        if self._last_report:
            self.apply_report(self._last_report)

    def retranslate(self) -> None:
        self.title_lbl.setText(self.l10n.bi("用量", "Usage"))
        self.seg_period.set_labels(
            [self.l10n.bi("今日", "Today"), self.l10n.bi("近 7 天", "7 Days"), self.l10n.bi("近 30 天", "30 Days"), self.l10n.bi("全部", "All")]
        )
        self.btn_reload.setText(self.l10n.bi("刷新", "Refresh"))
        self.btn_export.setText(self.l10n.bi("导出…", "Export…"))
        self.lbl_tok_cap.setText(self.l10n.bi("Token 用量", "Token Usage"))
        self.lbl_cost_title.setText(self.l10n.bi("API 费用估算", "API Cost Estimate"))
        self.lbl_req_card_title.setText(self.l10n.bi("请求与缓存", "Requests & Cache"))
        self.btn_events.setText(self.l10n.bi("请求明细…", "Details…"))
        self.lbl_req_t.setText(self.l10n.bi("请求总数", "Total Requests"))
        self.lbl_cache_t.setText(self.l10n.bi("缓存命中率", "Cache Hit Rate"))
        self.models_hdr.setText(self.l10n.bi("模型用量", "Model Usage"))
        if self._last_report:
            self.apply_report(self._last_report)

    def _on_period_changed(self, idx: int) -> None:
        self._period = self._PERIODS[max(0, min(idx, len(self._PERIODS) - 1))]
        self.reload(force=False)

    def _open_events(self) -> None:
        dlg = UsageEventsDialog(self.bridge, self.l10n, self.theme, self.icons, period=self._period, parent=self)
        dlg.exec_()

    def _export_usage(self) -> None:
        if not self._last_report:
            return
        default_name = f"gravitybox-usage-{self._period}-{datetime.now().strftime('%Y%m%d')}.json"
        dest, _ = QFileDialog.getSaveFileName(
            self,
            self.l10n.bi("导出用量报表", "Export Usage Report"),
            os.path.join(os.path.expanduser("~"), default_name),
            "JSON Files (*.json)",
        )
        if not dest:
            return
        try:
            Path(dest).write_text(json.dumps(self._last_report, indent=2, ensure_ascii=False) + "\n", "utf-8")
        except Exception as exc:
            QMessageBox.warning(self, "GravityBox", str(exc))

    def reload(self, force: bool = False) -> None:
        period = self._period

        def _done(res: dict[str, Any] | None, _err: Exception | None) -> None:
            if not res or not res.get("ok"):
                return
            self.apply_report(res)

        self.bridge.call_async({"command": "usage_summary", "period": period, "force": force}, _done, timeout=30.0)

    def apply_report(self, res: dict[str, Any]) -> None:
        self._last_report = res
        period = str(res.get("period") or self._period)
        s = res.get("summary") or {}

        period_titles = {
            "today": self.l10n.bi("今日用量", "Today's Usage"),
            "7d": self.l10n.bi("近 7 天用量", "Last 7 Days"),
            "30d": self.l10n.bi("近 30 天用量", "Last 30 Days"),
            "all": self.l10n.bi("全部用量", "All-Time Usage"),
        }
        self.lbl_period_title.setText(period_titles.get(period, ""))

        total = int(s.get("totalTokens") or 0)
        prompt = int(s.get("promptTokens") or 0)
        cached = int(s.get("cachedTokens") or 0)
        output = int(s.get("candidatesTokens") or 0)
        reqs = int(s.get("requestCount") or 0)
        usd = float(s.get("estimatedUsd") or 0.0)
        hit = float(s.get("cacheHitRate") or 0.0)
        hit_pct = hit * 100.0 if 0 < hit <= 1.0 else hit

        self.lbl_tok_val.setText(format_tokens(total))
        self.lbl_tok_detail.setText(
            self.l10n.bi(
                f"输入 {format_tokens(prompt)} · 缓存读取 {format_tokens(cached)} · 输出 {format_tokens(output)}",
                f"Input {format_tokens(prompt)} · Cache Read {format_tokens(cached)} · Output {format_tokens(output)}",
            )
        )

        # Chart
        if period == "today":
            pts, _pk_h, _pk_v = _build_today_hourly_points(res.get("todayHourly") or [], self.l10n, metric="tokens")
            self.chart.set_points(pts, self.theme)
        else:
            daily = res.get("dailyTrends") or []
            limit = 7 if period == "7d" else (30 if period == "30d" else max(30, len(daily)))
            dpts: list[tuple[str, float, str, str, bool]] = []
            for d in daily[-limit:]:
                ds = str(d.get("date") or d.get("day") or "")
                short_d = ds[-5:] if len(ds) >= 10 else ds
                tok = float(d.get("totalTokens") or d.get("total_tokens") or 0)
                cost = float(d.get("estimatedUsd") or d.get("estimated_usd") or 0)
                dpts.append((short_d, tok, ds, f"{format_tokens(tok)} · {format_usd(cost)}", False))
            self.chart.set_points(dpts, self.theme)

        # Fold thinking variants (matching Usage.swift)
        raw_models = res.get("byModel") or res.get("models") or []
        models = fold_thinking_variants(raw_models)

        unpriced_cnt = sum(1 for m in models if not m.get("priced", True) and not m.get("partiallyPriced", False))
        self.cost_partial_badge.setVisible(unpriced_cnt > 0 and usd > 0)
        self.lbl_cost_val.setText(format_usd(usd))

        # Requests & Cache
        avg_tok = int(total / reqs) if reqs > 0 else 0
        self.lbl_req_val.setText(self.l10n.bi(f"{format_int(reqs)} 次", format_int(reqs)))
        self.lbl_req_sub.setText(
            self.l10n.bi(f"平均每次约 {format_tokens(avg_tok)} Token", f"Avg ~{format_tokens(avg_tok)} tokens/req")
            if reqs > 0
            else self.l10n.bi("暂无请求", "No requests")
        )
        self.lbl_cache_val.setText(f"{hit_pct:.1f}%")
        self.lbl_cache_sub.setText(self.l10n.bi(f"读取 {format_tokens(cached)} Token", f"Read {format_tokens(cached)} tokens"))
        self.cache_track.set_percent(hit_pct, self.theme)

        # Donut Chart + Legend
        palette = DONUT_PALETTE_DARK if self.theme.dark else DONUT_PALETTE_LIGHT
        priced_models = sorted(
            [m for m in models if float(m.get("estimatedUsd") or 0) > 0],
            key=lambda x: float(x.get("estimatedUsd") or 0),
            reverse=True,
        )
        eff_total_usd = max(usd, sum(float(m.get("estimatedUsd") or 0) for m in priced_models))
        slices: list[tuple[str, float, str]] = []
        other_usd = 0.0
        other_cnt = 0
        for i, m in enumerate(priced_models):
            mname = str(m.get("displayName") or m.get("model") or "Model")
            musd = float(m.get("estimatedUsd") or 0)
            if i < 4 or len(priced_models) <= 5:
                slices.append((mname, musd, palette[i % len(palette)]))
            else:
                other_usd += musd
                other_cnt += 1
        if other_cnt > 0 and other_usd > 0:
            slices.append((self.l10n.bi(f"其他 ({other_cnt})", f"Other ({other_cnt})"), other_usd, "#8E8E93"))

        self.donut.set_data(slices, eff_total_usd, self.l10n.bi("等效账单", "Est. Bill"), self.theme)
        self.donut.setVisible(bool(slices))

        _clear_layout(self.donut_legend_lay)
        if not slices:
            empty_leg = QLabel(self.l10n.bi("暂无计费明细", "No priced usage yet"))
            empty_leg.setObjectName("Secondary")
            self.donut_legend_lay.addWidget(empty_leg)
        else:
            for sname, susd, scol in slices:
                pct = int(round((susd / eff_total_usd) * 100)) if eff_total_usd > 0 else 0
                pct_str = "<1%" if (susd > 0 and pct == 0) else f"{pct}%"
                row = QHBoxLayout()
                row.setSpacing(8)
                dot = QLabel()
                dot.setFixedSize(8, 8)
                dot.setStyleSheet(f"background-color: {scol}; border-radius: 4px;")
                row.addWidget(dot, 0, Qt.AlignTop)
                txt = QVBoxLayout()
                txt.setSpacing(1)
                n_lbl = QLabel(sname)
                n_lbl.setStyleSheet("font-size: 13px; font-weight: 600;")
                v_lbl = QLabel(self.l10n.bi(f"{format_usd(susd)} · 占比 {pct_str}", f"{format_usd(susd)} · {pct_str}"))
                v_lbl.setObjectName("Secondary")
                txt.addWidget(n_lbl)
                txt.addWidget(v_lbl)
                row.addLayout(txt, 1)
                self.donut_legend_lay.addLayout(row)

        # Model Breakdown Rows (matches usage.png bottom card)
        _clear_layout(self.models_lay)
        self.models_count_lbl.setText(self.l10n.bi(f"{len(models)} 个模型", f"{len(models)} models") if models else "")
        if not models:
            lbl = QLabel(self.l10n.bi("该时间范围内暂无模型用量数据。", "No model usage data in this period."))
            lbl.setObjectName("Secondary")
            self.models_lay.addWidget(lbl)
            return

        denom_tok = float(total) if total > 0 else (sum(float(m.get("totalTokens") or 0) for m in models) or 1.0)
        for idx, m in enumerate(models[:14]):
            if idx > 0:
                self.models_lay.addWidget(make_hairline(self.theme))
            mname = str(m.get("displayName") or m.get("model") or "Unknown")
            mtok = int(m.get("totalTokens") or 0)
            mcost = float(m.get("estimatedUsd") or 0)
            mreqs = int(m.get("requestCount") or 0)
            priced = bool(m.get("priced", True)) or bool(m.get("partiallyPriced", False))
            share = min(100, int(round((mtok / denom_tok) * 100)))
            share_txt = "<1%" if (mtok > 0 and share == 0) else f"{share}%"

            row_w = QWidget()
            rl = QVBoxLayout(row_w)
            rl.setContentsMargins(0, 2, 0, 2)
            rl.setSpacing(6)

            top = QHBoxLayout()
            top.setSpacing(10)
            icon_box = QFrame()
            icon_box.setFixedSize(30, 30)
            icon_box.setStyleSheet(
                f"background-color: {self.theme.subcard}; border: 1px solid {self.theme.hairline}; border-radius: 8px;"
            )
            ib_lay = QHBoxLayout(icon_box)
            ib_lay.setContentsMargins(0, 0, 0, 0)
            pm = self.icons.pixmap_for(mname, 18, dark=self.theme.dark)
            il = QLabel()
            il.setAlignment(Qt.AlignCenter)
            if pm:
                il.setPixmap(pm)
            else:
                il.setPixmap(svg_pixmap("sparkles", self.theme.blue, 16))
            ib_lay.addWidget(il)
            top.addWidget(icon_box)

            nl = QLabel(mname)
            nl.setStyleSheet("font-size: 14px; font-weight: 700;")
            top.addWidget(nl)
            if not priced and mtok > 0:
                top.addWidget(PillBadge(self.l10n.bi("未计价", "Unpriced"), "amber", self.theme))
            top.addStretch(1)

            cost_str = format_usd(mcost) if priced else self.l10n.bi("未计价", "Unpriced")
            clbl = QLabel(cost_str)
            clbl.setStyleSheet("font-size: 14px; font-weight: 700;")
            top.addWidget(clbl)
            rl.addLayout(top)

            bot = QHBoxLayout()
            bot.setSpacing(12)
            tok_lbl = QLabel(f"{format_tokens(mtok)} Token")
            tok_lbl.setStyleSheet("font-size: 12px; font-weight: 700;")
            req_lbl = QLabel(self.l10n.bi(f"{format_int(mreqs)} 次请求", f"{format_int(mreqs)} reqs"))
            req_lbl.setObjectName("Secondary")
            sh_lbl = QLabel(self.l10n.bi(f"Token 占比 {share_txt}", f"{share_txt} of tokens"))
            sh_lbl.setObjectName("Secondary")
            bot.addWidget(tok_lbl)
            bot.addWidget(req_lbl)
            bot.addStretch(1)
            bot.addWidget(sh_lbl)
            rl.addLayout(bot)

            self.models_lay.addWidget(row_w)


# ---------------------------------------------------------------------------
# 4. SettingsPage
# ---------------------------------------------------------------------------


class SettingsPage(QWidget):
    def __init__(
        self,
        bridge: BackendBridge,
        l10n: L10n,
        theme: ThemeColors,
        theme_pref: str,
        on_locale_changed: Callable[[str], None],
        on_theme_changed: Callable[[str], None],
        on_refresh_all: Callable[[], None],
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self._theme_pref = theme_pref
        self.on_locale_changed = on_locale_changed
        self.on_theme_changed = on_theme_changed
        self.on_refresh_all = on_refresh_all
        self._cards: list[Card] = []
        self._badges: list[IconBadge] = []
        self._switches: list[ToggleSwitch] = []
        self._hairlines: list[QFrame] = []

        root, self.title_lbl, _actions_lay, _scroll, lay = _build_page_shell(l10n.bi("设置", "Settings"))
        self.setLayout(root)

        def _make_row(
            icon_name: str,
            tone: str,
            title_text: str,
            sub_text: str,
            controls: list[QWidget],
            inline_badge: PillBadge | None = None,
        ) -> tuple[QHBoxLayout, QLabel, QLabel]:
            row = QHBoxLayout()
            row.setContentsMargins(0, 2, 0, 2)
            row.setSpacing(13)
            ib = IconBadge(icon_name, tone=tone, theme=theme, size=34, icon_size=18, radius=9)
            self._badges.append(ib)
            row.addWidget(ib)
            tcol = QVBoxLayout()
            tcol.setSpacing(2)
            trow = QHBoxLayout()
            trow.setSpacing(8)
            tl = QLabel(title_text)
            tl.setObjectName("SectionTitle")
            trow.addWidget(tl)
            if inline_badge is not None:
                trow.addWidget(inline_badge)
            trow.addStretch(1)
            sl = QLabel(sub_text)
            sl.setObjectName("Secondary")
            sl.setWordWrap(True)
            tcol.addLayout(trow)
            tcol.addWidget(sl)
            row.addLayout(tcol, 1)
            for ctrl in controls:
                row.addWidget(ctrl)
            return row, tl, sl

        def _add_hl(target: QVBoxLayout) -> None:
            hl = make_hairline(theme)
            self._hairlines.append(hl)
            target.addWidget(hl)

        # Section 1: Antigravity 增强
        self.sec1_lbl = QLabel(l10n.bi("Antigravity 增强", "Antigravity Enhancements"))
        self.sec1_lbl.setObjectName("SectionHeading")
        lay.addWidget(self.sec1_lbl)

        c1 = Card("Card", theme=theme)
        self._cards.append(c1)
        c1_lay = QVBoxLayout(c1)
        c1_lay.setContentsMargins(16, 13, 16, 13)
        c1_lay.setSpacing(11)

        self.combo_lang = MacComboBox(theme)
        self.combo_lang.addItem(l10n.bi("跟随系统", "Follow System"), "system")
        self.combo_lang.addItem("简体中文", "zh-Hans")
        self.combo_lang.addItem("English", "en")
        idx = self.combo_lang.findData(l10n.preference)
        if idx >= 0:
            self.combo_lang.setCurrentIndex(idx)
        self.combo_lang.currentIndexChanged.connect(self._on_lang_changed)
        r_lang, self.lbl_lang_t, self.lbl_lang_s = _make_row(
            "globe",
            "green",
            l10n.bi("显示语言", "Display Language"),
            l10n.bi("同时决定 GravityBox 与 Antigravity 的界面语言，不改动官方应用", "Controls GravityBox & Antigravity UI language non-invasively"),
            [self.combo_lang],
        )
        c1_lay.addLayout(r_lang)
        _add_hl(c1_lay)

        self.sw_i18n = ToggleSwitch(theme=theme, checked=True)
        self.sw_i18n.toggled.connect(self._on_toggle_i18n)
        self._switches.append(self.sw_i18n)
        r_i18n, self.lbl_i18n_t, self.lbl_i18n_s = _make_row(
            "sparkles",
            "blue",
            l10n.bi("界面中文热适配", "Live Chinese Localization"),
            l10n.bi("基于本机回环 CDP 隔离上下文实时适配，零入侵官方二进制", "Zero-intrusion loopback CDP localization without patching binaries"),
            [self.sw_i18n],
        )
        c1_lay.addLayout(r_i18n)
        _add_hl(c1_lay)

        self.sw_hud = ToggleSwitch(theme=theme, checked=True)
        self.sw_hud.toggled.connect(self._on_toggle_hud)
        self._switches.append(self.sw_hud)
        r_hud, self.lbl_hud_t, self.lbl_hud_s = _make_row(
            "bar_chart",
            "indigo",
            l10n.bi("对话状态栏", "Session Telemetry HUD"),
            l10n.bi("在 Antigravity 输入框下方显示轮次、Token 与上下文", "Show turns, tokens, and context window beneath the input bar"),
            [self.sw_hud],
        )
        c1_lay.addLayout(r_hud)
        _add_hl(c1_lay)

        self.combo_theme = MacComboBox(theme)
        self.combo_theme.addItem(l10n.bi("跟随系统", "System"), "system")
        self.combo_theme.addItem(l10n.bi("浅色外观", "Light"), "light")
        self.combo_theme.addItem(l10n.bi("深色外观", "Dark"), "dark")
        tidx = self.combo_theme.findData(theme_pref)
        if tidx >= 0:
            self.combo_theme.setCurrentIndex(tidx)
        self.combo_theme.currentIndexChanged.connect(self._on_theme_changed)
        r_theme, self.lbl_theme_t, self.lbl_theme_s = _make_row(
            "sun_moon",
            "purple",
            l10n.bi("外观主题", "Appearance"),
            l10n.bi("切换浅色或深色界面，或自动跟随系统主题", "Choose Light, Dark, or follow system appearance"),
            [self.combo_theme],
        )
        c1_lay.addLayout(r_theme)
        lay.addWidget(c1)

        # Section 2: 配额与计价
        self.sec2_lbl = QLabel(l10n.bi("配额与计价", "Quota & Pricing"))
        self.sec2_lbl.setObjectName("SectionHeading")
        lay.addWidget(self.sec2_lbl)

        c2 = Card("Card", theme=theme)
        self._cards.append(c2)
        c2_lay = QVBoxLayout(c2)
        c2_lay.setContentsMargins(16, 13, 16, 13)
        c2_lay.setSpacing(11)

        self.btn_check_pricing = QPushButton(l10n.bi("立即检查", "Check Now"))
        self.btn_check_pricing.setCursor(Qt.PointingHandCursor)
        self.btn_check_pricing.clicked.connect(self._open_pricing)
        self.sw_pricing = ToggleSwitch(theme=theme, checked=False)
        self.sw_pricing.toggled.connect(self._on_toggle_pricing)
        self._switches.append(self.sw_pricing)
        r_price, self.lbl_price_t, self.lbl_price_s = _make_row(
            "dollar_circle",
            "blue",
            l10n.bi("自动更新价格基准", "Auto-Update Pricing Catalog"),
            l10n.bi("自动同步公开模型费率，每 24 小时检查一次", "Syncs public model API rates automatically every 24h"),
            [self.btn_check_pricing, self.sw_pricing],
        )
        c2_lay.addLayout(r_price)
        lay.addWidget(c2)

        # Section 3: 系统与存储
        self.sec3_lbl = QLabel(l10n.bi("系统与存储", "System & Storage"))
        self.sec3_lbl.setObjectName("SectionHeading")
        lay.addWidget(self.sec3_lbl)

        c3 = Card("Card", theme=theme)
        self._cards.append(c3)
        c3_lay = QVBoxLayout(c3)
        c3_lay.setContentsMargins(16, 13, 16, 13)
        c3_lay.setSpacing(11)

        self.sw_autostart = ToggleSwitch(theme=theme, checked=is_autostart_enabled())
        self.sw_autostart.toggled.connect(lambda checked: set_autostart_enabled(checked))
        self._switches.append(self.sw_autostart)
        r_auto, self.lbl_auto_t, self.lbl_auto_s = _make_row(
            "power",
            "neutral",
            l10n.bi("登录时启动", "Launch at Login"),
            l10n.bi("登录 Ubuntu / Linux 桌面时自动在系统托盘驻留", "Automatically start in system tray when logging in"),
            [self.sw_autostart],
        )
        c3_lay.addLayout(r_auto)
        _add_hl(c3_lay)

        self.reclaim_badge = PillBadge("", "blue", theme)
        self.reclaim_badge.setVisible(False)
        self.btn_maint = QPushButton(l10n.bi("管理存储…", "Manage Storage…"))
        self.btn_maint.setCursor(Qt.PointingHandCursor)
        self.btn_maint.clicked.connect(self._open_maintenance)
        r_maint, self.lbl_maint_t, self.lbl_maint_s = _make_row(
            "drive",
            "orange",
            l10n.bi("存储与维护", "Storage & Maintenance"),
            l10n.bi("安全清理运行缓存与历史后台日志，移入可恢复隔离区", "Safely reclaim cache and logs into reversible recovery vault"),
            [self.btn_maint],
            inline_badge=self.reclaim_badge,
        )
        c3_lay.addLayout(r_maint)
        _add_hl(c3_lay)

        self.btn_open_state = QPushButton(l10n.bi("数据目录", "Data Folder"))
        self.btn_open_state.setCursor(Qt.PointingHandCursor)
        self.btn_open_state.clicked.connect(lambda: open_path_or_url(str(bridge.state_dir)))
        self.btn_view_log = QPushButton(l10n.bi("后端日志", "Backend Log"))
        self.btn_view_log.setCursor(Qt.PointingHandCursor)
        self.btn_view_log.clicked.connect(self._view_log)
        self.btn_restart = QPushButton(l10n.bi("重启后端", "Restart"))
        self.btn_restart.setCursor(Qt.PointingHandCursor)
        self.btn_restart.clicked.connect(self._restart_backend)
        r_diag, self.lbl_diag_t, self.lbl_diag_s = _make_row(
            "terminal",
            "teal",
            l10n.bi("运行诊断与服务", "Runtime Diagnostics"),
            f"{bridge.state_dir}",
            [self.btn_open_state, self.btn_view_log, self.btn_restart],
        )
        c3_lay.addLayout(r_diag)
        lay.addWidget(c3)
        lay.addStretch(1)

    def apply_theme(self, theme: ThemeColors) -> None:
        self.theme = theme
        for c in self._cards:
            c.set_theme(theme)
        for b in self._badges:
            b.set_theme(theme)
        for s in self._switches:
            s.set_theme(theme)
        for hl in self._hairlines:
            hl.setStyleSheet(f"background-color: {theme.hairline}; border: none;")
        self.combo_lang.set_theme(theme)
        self.combo_theme.set_theme(theme)
        self.reclaim_badge.apply_tone("blue", theme)

    def retranslate(self) -> None:
        self.title_lbl.setText(self.l10n.bi("设置", "Settings"))
        self.sec1_lbl.setText(self.l10n.bi("Antigravity 增强", "Antigravity Enhancements"))
        self.sec2_lbl.setText(self.l10n.bi("配额与计价", "Quota & Pricing"))
        self.sec3_lbl.setText(self.l10n.bi("系统与存储", "System & Storage"))
        self.lbl_lang_t.setText(self.l10n.bi("显示语言", "Display Language"))
        self.lbl_lang_s.setText(
            self.l10n.bi("同时决定 GravityBox 与 Antigravity 的界面语言，不改动官方应用", "Controls GravityBox & Antigravity UI language non-invasively")
        )
        self.lbl_i18n_t.setText(self.l10n.bi("界面中文热适配", "Live Chinese Localization"))
        self.lbl_hud_t.setText(self.l10n.bi("对话状态栏", "Session Telemetry HUD"))
        self.lbl_theme_t.setText(self.l10n.bi("外观主题", "Appearance"))
        self.lbl_price_t.setText(self.l10n.bi("自动更新价格基准", "Auto-Update Pricing Catalog"))
        self.btn_check_pricing.setText(self.l10n.bi("立即检查", "Check Now"))
        self.lbl_auto_t.setText(self.l10n.bi("登录时启动", "Launch at Login"))
        self.lbl_maint_t.setText(self.l10n.bi("存储与维护", "Storage & Maintenance"))
        self.btn_maint.setText(self.l10n.bi("管理存储…", "Manage Storage…"))
        self.lbl_diag_t.setText(self.l10n.bi("运行诊断与服务", "Runtime Diagnostics"))
        self.btn_open_state.setText(self.l10n.bi("数据目录", "Data Folder"))
        self.btn_view_log.setText(self.l10n.bi("后端日志", "Backend Log"))
        self.btn_restart.setText(self.l10n.bi("重启后端", "Restart"))

    def reload_async_summaries(self) -> None:
        def _done_pricing(res: dict[str, Any] | None, _err: Exception | None) -> None:
            if res and res.get("ok"):
                st = res.get("status") or {}
                self.sw_pricing.blockSignals(True)
                self.sw_pricing.setChecked(bool(st.get("autoSyncEnabled", False)))
                self.sw_pricing.blockSignals(False)

        def _done_maint(res: dict[str, Any] | None, _err: Exception | None) -> None:
            if not res or not res.get("ok"):
                return
            buckets = res.get("buckets") or {}
            rt = int((buckets.get("runtimeCache") or {}).get("bytes") or res.get("safeBytes") or 0)
            hs = int((buckets.get("historyLogs") or {}).get("bytes") or res.get("statefulBytes") or 0)
            if rt > 0:
                self.reclaim_badge.setText(self.l10n.bi(f"可释放 {format_bytes(rt)}", f"{format_bytes(rt)} reclaimable"))
                self.reclaim_badge.setVisible(True)
            else:
                self.reclaim_badge.setVisible(False)
            if rt > 0 or hs > 0:
                self.lbl_maint_s.setText(
                    self.l10n.bi(
                        f"运行缓存 {format_bytes(rt)}，另有 {format_bytes(hs)} 后台日志可按需释放",
                        f"Runtime cache {format_bytes(rt)}, plus {format_bytes(hs)} background logs optional",
                    )
                )

        self.bridge.call_async({"command": "pricing_sync_status"}, _done_pricing, timeout=10.0)
        self.bridge.call_async({"command": "maintenance_scan", "retentionDays": 7}, _done_maint, timeout=20.0)

    def sync_status(self, st: dict[str, Any]) -> None:
        self.sw_i18n.blockSignals(True)
        self.sw_i18n.setChecked(bool(st.get("translationEnabled", True)))
        self.sw_i18n.blockSignals(False)
        self.sw_hud.blockSignals(True)
        self.sw_hud.setChecked(bool(st.get("hudEnabled", True)))
        self.sw_hud.blockSignals(False)

    def _on_lang_changed(self) -> None:
        pref = str(self.combo_lang.currentData() or "system")
        self.on_locale_changed(pref)

    def _on_theme_changed(self) -> None:
        pref = str(self.combo_theme.currentData() or "system")
        self._theme_pref = pref
        self.on_theme_changed(pref)

    def _on_toggle_i18n(self, checked: bool) -> None:
        self.bridge.call_async({"command": "resume" if checked else "pause"}, lambda *_: self.on_refresh_all())

    def _on_toggle_hud(self, checked: bool) -> None:
        self.bridge.call_async({"command": "hud_set", "enabled": checked}, lambda *_: self.on_refresh_all())

    def _on_toggle_pricing(self, checked: bool) -> None:
        self.bridge.call_async({"command": "pricing_sync_set", "enabled": checked}, lambda *_: None)

    def _open_pricing(self) -> None:
        dlg = PricingSyncDialog(self.bridge, self.l10n, self.theme, self)
        dlg.exec_()
        self.reload_async_summaries()

    def _open_maintenance(self) -> None:
        dlg = MaintenanceDialog(self.bridge, self.l10n, self.theme, self)
        dlg.exec_()
        self.reload_async_summaries()

    def _view_log(self) -> None:
        log_path = default_log_dir() / "backend.log"
        try:
            content = log_path.read_text("utf-8", errors="replace")[-30000:]
        except Exception as exc:
            content = str(exc)
        dlg = QWidget()
        dlg.setWindowTitle(str(log_path))
        dlg.resize(760, 480)
        lay = QVBoxLayout(dlg)
        edit = QPlainTextEdit()
        edit.setReadOnly(True)
        edit.setPlainText(content or "(empty)")
        lay.addWidget(edit)
        self._log_window = dlg
        dlg.show()

    def _restart_backend(self) -> None:
        try:
            self.bridge.restart()
        except Exception as exc:
            QMessageBox.warning(self, "GravityBox", str(exc))


# ---------------------------------------------------------------------------
# 5. AboutPage
# ---------------------------------------------------------------------------


class AboutPage(QWidget):
    def __init__(
        self,
        resource_root: Path,
        state_dir: Path,
        l10n: L10n,
        theme: ThemeColors,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.resource_root = resource_root
        self.state_dir = state_dir
        self.l10n = l10n
        self.theme = theme
        self.version = read_app_version(resource_root)
        self.build_info = read_build_info(resource_root)
        self._cards: list[Card] = []
        self._badges: list[IconBadge] = []
        self._hairlines: list[QFrame] = []

        root, self.title_lbl, _actions_lay, _scroll, lay = _build_page_shell(l10n.bi("关于", "About"))
        self.setLayout(root)

        # Card 1: Hero App Card (matches about.png)
        hero = Card("Card", theme=theme)
        self._cards.append(hero)
        h_outer = QVBoxLayout(hero)
        h_outer.setContentsMargins(18, 16, 18, 14)
        h_outer.setSpacing(12)

        top = QHBoxLayout()
        top.setSpacing(14)
        icon_path = resolve_app_icon_path(resource_root)
        pm = rounded_app_icon(icon_path, size=52, radius=12)
        if pm:
            il = QLabel()
            il.setPixmap(pm)
            il.setFixedSize(52, 52)
            top.addWidget(il)
        title_box = QHBoxLayout()
        title_box.setSpacing(10)
        t_lbl = QLabel("GravityBox")
        t_lbl.setStyleSheet("font-size: 20px; font-weight: 700;")
        self.ver_badge = PillBadge(f"v{self.version}", "blue", theme)
        title_box.addWidget(t_lbl)
        title_box.addWidget(self.ver_badge)
        title_box.addStretch(1)
        top.addLayout(title_box, 1)

        self.btn_update = QPushButton(l10n.bi("检查更新", "Check for Updates"))
        self.btn_update.setMinimumWidth(112)
        self.btn_update.setCursor(Qt.PointingHandCursor)
        self.btn_update.clicked.connect(self._check_update)
        top.addWidget(self.btn_update)
        h_outer.addLayout(top)

        hl1 = make_hairline(theme)
        self._hairlines.append(hl1)
        h_outer.addWidget(hl1)

        sub_row = QHBoxLayout()
        self.runtime_sub = QLabel(
            l10n.bi(
                f"Ubuntu / Linux 桌面伴侣 ({platform.machine()}) · 纯本地 · 零遥测 · 开源 MIT 协议",
                f"Ubuntu / Linux Desktop Companion ({platform.machine()}) · Local-First · Zero Telemetry · MIT License",
            )
        )
        self.runtime_sub.setObjectName("Secondary")
        sub_row.addWidget(self.runtime_sub, 1)
        self.update_lbl = QLabel("")
        self.update_lbl.setObjectName("Secondary")
        sub_row.addWidget(self.update_lbl)
        h_outer.addLayout(sub_row)
        lay.addWidget(hero)

        # Section: 运行信息
        self.sec_runtime = QLabel(l10n.bi("运行信息", "Runtime Information"))
        self.sec_runtime.setObjectName("SectionHeading")
        lay.addWidget(self.sec_runtime)

        info_card = Card("Card", theme=theme)
        self._cards.append(info_card)
        ilay = QVBoxLayout(info_card)
        ilay.setContentsMargins(16, 13, 16, 13)
        ilay.setSpacing(11)

        # Row 1: Target App
        r1 = QHBoxLayout()
        r1.setSpacing(12)
        b1 = IconBadge("cpu", tone="purple", theme=theme, size=32, icon_size=17, radius=8)
        self._badges.append(b1)
        r1.addWidget(b1)
        self.lbl_target_t = QLabel(l10n.bi("目标应用", "Target App"))
        self.lbl_target_t.setObjectName("SectionTitle")
        r1.addWidget(self.lbl_target_t)
        r1.addStretch(1)
        install = find_antigravity_install()
        self.lbl_target_val = QLabel(f"Antigravity ({install})" if install else "Antigravity")
        self.lbl_target_val.setStyleSheet("font-size: 13px; font-weight: 600;")
        r1.addWidget(self.lbl_target_val)
        ilay.addLayout(r1)

        hl2 = make_hairline(theme)
        self._hairlines.append(hl2)
        ilay.addWidget(hl2)

        # Row 2: Data Dir
        r2 = QHBoxLayout()
        r2.setSpacing(12)
        b2 = IconBadge("folder", tone="orange", theme=theme, size=32, icon_size=17, radius=8)
        self._badges.append(b2)
        r2.addWidget(b2)
        self.lbl_data_t = QLabel(l10n.bi("GravityBox 数据目录", "GravityBox Data Directory"))
        self.lbl_data_t.setObjectName("SectionTitle")
        self.lbl_data_t.setSizePolicy(QSizePolicy.Maximum, QSizePolicy.Preferred)
        r2.addWidget(self.lbl_data_t)
        path_lbl = ElidedLabel(str(state_dir), mode=Qt.ElideMiddle)
        path_lbl.setObjectName("Secondary")
        path_lbl.setAlignment(Qt.AlignRight | Qt.AlignVCenter)
        r2.addWidget(path_lbl, 1)
        self.btn_open_dir = QPushButton(l10n.bi("打开目录", "Show in Files"))
        self.btn_open_dir.setCursor(Qt.PointingHandCursor)
        self.btn_open_dir.clicked.connect(lambda: open_path_or_url(str(state_dir)))
        r2.addWidget(self.btn_open_dir)
        ilay.addLayout(r2)

        hl3 = make_hairline(theme)
        self._hairlines.append(hl3)
        ilay.addWidget(hl3)

        # Row 3: Privacy & License
        r3 = QHBoxLayout()
        r3.setSpacing(12)
        b3 = IconBadge("shield_check", tone="green", theme=theme, size=32, icon_size=17, radius=8)
        self._badges.append(b3)
        r3.addWidget(b3)
        self.lbl_priv_t = QLabel(l10n.bi("隐私与开源许可", "Privacy & Open Source License"))
        self.lbl_priv_t.setObjectName("SectionTitle")
        r3.addWidget(self.lbl_priv_t)
        r3.addStretch(1)
        self.btn_license = QPushButton(l10n.bi("查看许可", "License"))
        self.btn_license.setCursor(Qt.PointingHandCursor)
        self.btn_license.clicked.connect(self._open_license)
        r3.addWidget(self.btn_license)
        ilay.addLayout(r3)
        lay.addWidget(info_card)

        # Card 3: GitHub Releases (matches about.png bottom card)
        gh_card = Card("Card", theme=theme)
        self._cards.append(gh_card)
        ghl = QHBoxLayout(gh_card)
        ghl.setContentsMargins(16, 13, 16, 13)
        ghl.setSpacing(12)
        b4 = IconBadge("cube", tone="blue", theme=theme, size=32, icon_size=17, radius=8)
        self._badges.append(b4)
        ghl.addWidget(b4)
        gh_t = QLabel("GitHub Releases")
        gh_t.setObjectName("SectionTitle")
        ghl.addWidget(gh_t)
        ghl.addStretch(1)
        self.btn_github = QPushButton("GitHub ↗")
        self.btn_github.setObjectName("PillBtn")
        self.btn_github.setCursor(Qt.PointingHandCursor)
        self.btn_github.clicked.connect(lambda: open_path_or_url("https://github.com/Enzoo404/gravitybox/releases"))
        ghl.addWidget(self.btn_github)
        lay.addWidget(gh_card)
        lay.addStretch(1)

    def update_app_version(self, app_ver: str) -> None:
        if app_ver:
            self.lbl_target_val.setText(f"Antigravity {app_ver}")

    def apply_theme(self, theme: ThemeColors) -> None:
        self.theme = theme
        for c in self._cards:
            c.set_theme(theme)
        for b in self._badges:
            b.set_theme(theme)
        for hl in self._hairlines:
            hl.setStyleSheet(f"background-color: {theme.hairline}; border: none;")
        self.ver_badge.apply_tone("blue", theme)

    def retranslate(self) -> None:
        self.title_lbl.setText(self.l10n.bi("关于", "About"))
        self.btn_update.setText(self.l10n.bi("检查更新", "Check for Updates"))
        self.sec_runtime.setText(self.l10n.bi("运行信息", "Runtime Information"))
        self.lbl_target_t.setText(self.l10n.bi("目标应用", "Target App"))
        self.lbl_data_t.setText(self.l10n.bi("GravityBox 数据目录", "GravityBox Data Directory"))
        self.btn_open_dir.setText(self.l10n.bi("打开目录", "Show in Files"))
        self.lbl_priv_t.setText(self.l10n.bi("隐私与开源许可", "Privacy & Open Source License"))
        self.btn_license.setText(self.l10n.bi("查看许可", "License"))

    def _check_update(self) -> None:
        self.update_lbl.setText(self.l10n.bi("正在检查…", "Checking…"))
        try:
            req = urllib.request.Request(
                "https://api.github.com/repos/Enzoo404/gravitybox/releases/latest",
                headers={"User-Agent": f"GravityBox-Linux/{self.version}"},
            )
            with urllib.request.urlopen(req, timeout=6) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            tag = str(data.get("tag_name") or "").lstrip("v")
            if tag and tag != self.version:
                self.update_lbl.setText(self.l10n.bi(f"发现新版本 v{tag}", f"Update available: v{tag}"))
            else:
                self.update_lbl.setText(self.l10n.bi("已是最新版本", "Up to date"))
        except Exception as exc:
            self.update_lbl.setText(self.l10n.bi(f"检查失败：{exc}", f"Check failed: {exc}"))

    def _open_license(self) -> None:
        for name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
            p = self.resource_root / name
            if p.is_file():
                open_path_or_url(str(p))
                return
