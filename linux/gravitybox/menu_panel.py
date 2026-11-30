from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from PyQt5.QtCore import QPoint, QRectF, Qt
from PyQt5.QtGui import QColor, QPainter, QPainterPath, QPen
from PyQt5.QtWidgets import (
    QAction,
    QApplication,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QMenu,
    QPushButton,
    QScrollArea,
    QSizePolicy,
    QStackedWidget,
    QVBoxLayout,
    QWidget,
)

from .antigravity_ctl import launch_antigravity, safe_relaunch_antigravity
from .backend import BackendBridge
from .icons import extract_brand_mark, svg_icon, svg_pixmap
from .l10n import L10n
from .paths import resolve_app_icon_path
from .theme import ThemeColors
from .widgets import (
    BarTrendChart,
    Card,
    ModelIconProvider,
    ProgressBarWidget,
    QuotaBarRow,
    SegmentedControl,
    extract_quota_rows,
    fold_thinking_variants,
    format_int,
    format_short_timestamp,
    format_tokens,
    format_usd,
    make_hairline,
    make_tier_badge,
)


def _clear_vbox(lay: QVBoxLayout) -> None:
    while lay.count():
        item = lay.takeAt(0)
        w = item.widget()
        if w is not None:
            w.deleteLater()
        elif item.layout() is not None:
            sub = item.layout()
            while sub.count():
                si = sub.takeAt(0)
                if si.widget():
                    si.widget().deleteLater()


class MenuPanelPopup(QWidget):
    """Floating tray popover matching macOS MenuPanelController (Usage / Quota / Accounts)."""

    _PERIODS = ("today", "7d", "30d", "all")

    def __init__(
        self,
        resource_root: Path,
        bridge: BackendBridge,
        l10n: L10n,
        theme: ThemeColors,
        icons: ModelIconProvider,
        on_open_page: Callable[[int], None],
        on_refresh_all: Callable[[], None],
        on_toggle_i18n: Callable[[], None],
        on_quit: Callable[[], None],
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent, Qt.Popup | Qt.FramelessWindowHint | Qt.NoDropShadowWindowHint)
        self.setAttribute(Qt.WA_TranslucentBackground, True)
        self.resource_root = resource_root
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self.icons = icons
        self.on_open_page = on_open_page
        self.on_refresh_all = on_refresh_all
        self.on_toggle_i18n = on_toggle_i18n
        self.on_quit = on_quit

        self._usage_period = "today"
        self._usage_metric = "tokens"
        self._usage_models_expanded = False
        self._expanded_account_id: str | None = None
        self._last_usage: dict[str, Any] = {}
        self._last_dashboard: dict[str, Any] = {}
        self._last_accounts: dict[str, Any] = {}
        self._cards: list[Card] = []

        self.setFixedWidth(382)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(14, 14, 14, 14)
        outer.setSpacing(10)

        # Header: Brand mark + GravityBox + Refresh + Ellipsis menu
        hdr = QHBoxLayout()
        hdr.setSpacing(8)
        brand_pm = extract_brand_mark(resolve_app_icon_path(resource_root), size=22)
        if brand_pm:
            logo = QLabel()
            logo.setPixmap(brand_pm)
            logo.setFixedSize(22, 22)
            hdr.addWidget(logo)
        title = QLabel("GravityBox")
        title.setStyleSheet("font-size: 16px; font-weight: 700;")
        hdr.addWidget(title)
        hdr.addStretch(1)

        self.btn_refresh = QPushButton(l10n.bi("刷新", "Refresh"))
        self.btn_refresh.setObjectName("PillBtn")
        self.btn_refresh.setCursor(Qt.PointingHandCursor)
        self.btn_refresh.clicked.connect(self._on_refresh_clicked)
        hdr.addWidget(self.btn_refresh)

        self.btn_more = QPushButton()
        self.btn_more.setObjectName("PillBtn")
        self.btn_more.setIcon(svg_icon("ellipsis", theme.text, 15))
        self.btn_more.setFixedSize(30, 28)
        self.btn_more.setCursor(Qt.PointingHandCursor)
        self.btn_more.clicked.connect(self._show_more_menu)
        hdr.addWidget(self.btn_more)
        outer.addLayout(hdr)

        # Main 3-way tab segment: Usage | Quota | Accounts
        self.tab_seg = SegmentedControl(
            [l10n.bi("用量", "Usage"), l10n.bi("配额", "Quota"), l10n.bi("账号", "Accounts")],
            theme=theme,
            selected=0,
        )
        self.tab_seg.current_changed.connect(self._on_tab_changed)
        outer.addWidget(self.tab_seg)

        self.top_hl = make_hairline(theme)
        outer.addWidget(self.top_hl)

        # Scrollable stack body
        self.stack = QStackedWidget()
        self.stack.setStyleSheet("background: transparent;")
        self.stack.addWidget(self._build_usage_tab())
        self.stack.addWidget(self._build_quota_tab())
        self.stack.addWidget(self._build_accounts_tab())
        outer.addWidget(self.stack)
        self._sync_stack_height(0)

        # Updated timestamp + Footer actions
        self.lbl_updated = QLabel("")
        self.lbl_updated.setObjectName("Secondary")
        self.lbl_updated.setAlignment(Qt.AlignRight)
        outer.addWidget(self.lbl_updated)

        self.bot_hl = make_hairline(theme)
        outer.addWidget(self.bot_hl)

        footer = QHBoxLayout()
        footer.setSpacing(8)
        self.btn_open_ag = QPushButton(l10n.bi("打开 Antigravity", "Open Antigravity"))
        self.btn_open_ag.setObjectName("PillBtn")
        self.btn_open_ag.setIcon(svg_icon("external_box", theme.text, 14))
        self.btn_open_ag.setCursor(Qt.PointingHandCursor)
        self.btn_open_ag.clicked.connect(lambda: (self.hide(), launch_antigravity(with_debug_port=True)))
        footer.addWidget(self.btn_open_ag)
        footer.addStretch(1)

        self.btn_open_page = QPushButton(l10n.bi("打开用量页 ↗", "Open Usage ↗"))
        self.btn_open_page.setObjectName("PillBtn")
        self.btn_open_page.setCursor(Qt.PointingHandCursor)
        self.btn_open_page.clicked.connect(self._open_matching_page)
        footer.addWidget(self.btn_open_page)
        outer.addLayout(footer)

    def paintEvent(self, _event: Any) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        t = self.theme
        rect = QRectF(1.0, 1.0, self.width() - 2.0, self.height() - 2.0)
        path = QPainterPath()
        path.addRoundedRect(rect, 15.0, 15.0)
        p.fillPath(path, QColor(t.popover_bg))
        p.setPen(QPen(QColor(t.popover_border), 1.0))
        p.drawPath(path)

    # ---- Tab builders ----

    def _build_usage_tab(self) -> QWidget:
        w = QWidget()
        w.setStyleSheet("background: transparent;")
        lay = QVBoxLayout(w)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(9)

        self.period_seg = SegmentedControl(
            [self.l10n.bi("今日", "Today"), self.l10n.bi("近 7 天", "7d"), self.l10n.bi("近 30 天", "30d"), self.l10n.bi("全部", "All")],
            theme=self.theme,
            selected=0,
            compact=True,
        )
        self.period_seg.current_changed.connect(self._on_period_changed)
        lay.addWidget(self.period_seg)

        # 2x2 KPI Grid
        grid = QGridLayout()
        grid.setContentsMargins(0, 0, 0, 0)
        grid.setSpacing(8)
        self.kpi_tok = self._make_mini_kpi("sparkles", self.l10n.bi("Token 用量", "Tokens"))
        self.kpi_req = self._make_mini_kpi("paper_plane", self.l10n.bi("请求数", "Requests"))
        self.kpi_cost = self._make_mini_kpi("dollar_circle", self.l10n.bi("API 费用估算", "Est. Cost"))
        self.kpi_cache = self._make_mini_kpi("bolt_clock", self.l10n.bi("缓存命中率", "Cache Hit"))
        grid.addWidget(self.kpi_tok[0], 0, 0)
        grid.addWidget(self.kpi_req[0], 0, 1)
        grid.addWidget(self.kpi_cost[0], 1, 0)
        grid.addWidget(self.kpi_cache[0], 1, 1)
        lay.addLayout(grid)

        # Mini Trend Card
        self.mini_trend_card = Card("Card", theme=self.theme, popover=True, shadow=False, radius=12)
        self._cards.append(self.mini_trend_card)
        tl = QVBoxLayout(self.mini_trend_card)
        tl.setContentsMargins(12, 10, 12, 10)
        tl.setSpacing(6)
        thdr = QHBoxLayout()
        self.lbl_mini_trend = QLabel(self.l10n.bi("今日趋势", "Today Trend"))
        self.lbl_mini_trend.setStyleSheet("font-size: 13px; font-weight: 700;")
        thdr.addWidget(self.lbl_mini_trend)
        thdr.addStretch(1)
        self.btn_metric_tok = QPushButton("Token")
        self.btn_metric_tok.setCursor(Qt.PointingHandCursor)
        self.btn_metric_tok.clicked.connect(lambda: self._set_usage_metric("tokens"))
        self.btn_metric_req = QPushButton(self.l10n.bi("请求", "Reqs"))
        self.btn_metric_req.setCursor(Qt.PointingHandCursor)
        self.btn_metric_req.clicked.connect(lambda: self._set_usage_metric("requests"))
        thdr.addWidget(self.btn_metric_tok)
        thdr.addWidget(self.btn_metric_req)
        tl.addLayout(thdr)
        self.mini_chart = BarTrendChart(self.theme, compact=True)
        self.mini_chart.setFixedHeight(106)
        tl.addWidget(self.mini_chart)
        lay.addWidget(self.mini_trend_card)
        self._style_metric_pills()

        # Mini Models Card
        self.mini_models_card = Card("Card", theme=self.theme, popover=True, shadow=False, radius=12)
        self._cards.append(self.mini_models_card)
        ml = QVBoxLayout(self.mini_models_card)
        ml.setContentsMargins(12, 10, 12, 10)
        ml.setSpacing(8)
        mhdr = QHBoxLayout()
        self.lbl_mini_models = QLabel(self.l10n.bi("模型用量", "Model Usage"))
        self.lbl_mini_models.setStyleSheet("font-size: 13px; font-weight: 700;")
        self.lbl_mini_models_cnt = QLabel("")
        self.lbl_mini_models_cnt.setObjectName("Secondary")
        mhdr.addWidget(self.lbl_mini_models)
        mhdr.addStretch(1)
        mhdr.addWidget(self.lbl_mini_models_cnt)
        ml.addLayout(mhdr)
        self.mini_models_lay = QVBoxLayout()
        self.mini_models_lay.setSpacing(7)
        ml.addLayout(self.mini_models_lay)
        lay.addWidget(self.mini_models_card)
        return w

    def _make_mini_kpi(self, icon_name: str, title: str) -> tuple[Card, QLabel, QLabel, QLabel]:
        c = Card("Card", theme=self.theme, popover=True, shadow=False, radius=12)
        self._cards.append(c)
        cl = QVBoxLayout(c)
        cl.setContentsMargins(11, 9, 11, 9)
        cl.setSpacing(4)
        top = QHBoxLayout()
        top.setSpacing(5)
        ic = QLabel()
        ic.setPixmap(svg_pixmap(icon_name, self.theme.secondary, 13))
        ic.setFixedSize(14, 14)
        tl = QLabel(title)
        tl.setObjectName("Secondary")
        tl.setStyleSheet("font-size: 11px; font-weight: 600;")
        top.addWidget(ic)
        top.addWidget(tl, 1)
        cl.addLayout(top)
        val = QLabel("--")
        val.setStyleSheet("font-size: 20px; font-weight: 700;")
        cl.addWidget(val)
        return c, ic, tl, val

    def _build_quota_tab(self) -> QWidget:
        w = QWidget()
        w.setStyleSheet("background: transparent;")
        lay = QVBoxLayout(w)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(10)

        self.quota_acc_card = Card("Card", theme=self.theme, popover=True, shadow=False, radius=12)
        self._cards.append(self.quota_acc_card)
        al = QVBoxLayout(self.quota_acc_card)
        al.setContentsMargins(13, 11, 13, 11)
        al.setSpacing(3)
        nrow = QHBoxLayout()
        nrow.setSpacing(7)
        self.q_name_lbl = QLabel("--")
        self.q_name_lbl.setStyleSheet("font-size: 15px; font-weight: 700;")
        self.q_tier_holder = QHBoxLayout()
        self.q_tier_holder.setContentsMargins(0, 0, 0, 0)
        nrow.addWidget(self.q_name_lbl)
        nrow.addLayout(self.q_tier_holder)
        nrow.addStretch(1)
        self.q_email_lbl = QLabel("")
        self.q_email_lbl.setObjectName("Secondary")
        al.addLayout(nrow)
        al.addWidget(self.q_email_lbl)
        lay.addWidget(self.quota_acc_card)

        self.quota_bars_card = Card("Card", theme=self.theme, popover=True, shadow=False, radius=12)
        self._cards.append(self.quota_bars_card)
        self.q_bars_lay = QVBoxLayout(self.quota_bars_card)
        self.q_bars_lay.setContentsMargins(13, 11, 13, 11)
        self.q_bars_lay.setSpacing(8)
        lay.addWidget(self.quota_bars_card)
        return w

    def _build_accounts_tab(self) -> QWidget:
        w = QWidget()
        w.setStyleSheet("background: transparent;")
        lay = QVBoxLayout(w)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(8)
        lay.setAlignment(Qt.AlignTop)

        hdr = QHBoxLayout()
        self.lbl_saved_hdr = QLabel(self.l10n.bi("已保存账号", "Saved Accounts"))
        self.lbl_saved_hdr.setStyleSheet("font-size: 13px; font-weight: 700;")
        self.lbl_saved_cnt = QLabel("")
        self.lbl_saved_cnt.setObjectName("Secondary")
        hdr.addWidget(self.lbl_saved_hdr)
        hdr.addStretch(1)
        hdr.addWidget(self.lbl_saved_cnt)
        lay.addLayout(hdr)

        self.acc_scroll = QScrollArea()
        self.acc_scroll.setWidgetResizable(True)
        self.acc_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        self.acc_scroll.setStyleSheet("QScrollArea, QScrollArea > QWidget, QScrollArea > QWidget > QWidget { background: transparent; border: none; }")
        self.acc_scroll.setMaximumHeight(440)
        self.acc_inner = QWidget()
        self.acc_inner.setStyleSheet("background: transparent;")
        self.acc_list_lay = QVBoxLayout(self.acc_inner)
        self.acc_list_lay.setContentsMargins(0, 0, 2, 0)
        self.acc_list_lay.setSpacing(8)
        self.acc_list_lay.setAlignment(Qt.AlignTop)
        self.acc_scroll.setWidget(self.acc_inner)
        lay.addWidget(self.acc_scroll)
        return w

    def _style_metric_pills(self) -> None:
        t = self.theme
        for btn, active in (
            (self.btn_metric_tok, self._usage_metric == "tokens"),
            (self.btn_metric_req, self._usage_metric == "requests"),
        ):
            if active:
                btn.setStyleSheet(
                    f"QPushButton {{ background-color: {t.blue_soft}; color: {t.blue}; border: none; "
                    "border-radius: 7px; padding: 2px 10px; font-size: 11px; font-weight: 600; min-height: 16px; }"
                )
            else:
                btn.setStyleSheet(
                    f"QPushButton {{ background-color: transparent; color: {t.secondary}; border: none; "
                    "border-radius: 7px; padding: 2px 8px; font-size: 11px; font-weight: 500; min-height: 16px; }"
                )

    def _set_usage_metric(self, metric: str) -> None:
        self._usage_metric = metric
        self._style_metric_pills()
        if self._last_usage:
            self.apply_usage_data(self._last_usage)

    def _sync_stack_height(self, active_idx: int) -> None:
        for i in range(self.stack.count()):
            w = self.stack.widget(i)
            if w is not None:
                if i == active_idx:
                    w.setSizePolicy(QSizePolicy.Preferred, QSizePolicy.Preferred)
                else:
                    w.setSizePolicy(QSizePolicy.Ignored, QSizePolicy.Ignored)
        self.stack.adjustSize()
        self.adjustSize()

    def _on_tab_changed(self, idx: int) -> None:
        self.stack.setCurrentIndex(idx)
        labels = [
            self.l10n.bi("打开用量页 ↗", "Open Usage ↗"),
            self.l10n.bi("打开总览页 ↗", "Open Overview ↗"),
            self.l10n.bi("打开账号页 ↗", "Open Accounts ↗"),
        ]
        self.btn_open_page.setText(labels[idx])
        self._sync_stack_height(idx)

    def _on_period_changed(self, idx: int) -> None:
        self._usage_period = self._PERIODS[max(0, min(idx, len(self._PERIODS) - 1))]
        self._fetch_usage()

    def _open_matching_page(self) -> None:
        idx = self.tab_seg.selected_index()
        page_map = {0: 2, 1: 0, 2: 1}  # Usage->2, Quota->Overview(0), Accounts->1
        self.hide()
        self.on_open_page(page_map.get(idx, 0))

    def _on_refresh_clicked(self) -> None:
        self.refresh_data(force=True)
        self.on_refresh_all()

    def _show_more_menu(self) -> None:
        menu = QMenu(self)
        a_open = QAction(self.l10n.bi("打开主窗口", "Open Main Window"), menu)
        a_open.triggered.connect(lambda: (self.hide(), self.on_open_page(0)))
        a_i18n = QAction(self.l10n.bi("暂停/恢复界面汉化", "Pause / Resume Localization"), menu)
        a_i18n.triggered.connect(lambda: (self.hide(), self.on_toggle_i18n()))
        a_relaunch = QAction(self.l10n.bi("安全重启 Antigravity", "Safe Relaunch Antigravity"), menu)
        a_relaunch.triggered.connect(lambda: (self.hide(), safe_relaunch_antigravity()))
        a_quit = QAction(self.l10n.bi("退出 GravityBox", "Quit GravityBox"), menu)
        a_quit.triggered.connect(lambda: (self.hide(), self.on_quit()))
        menu.addAction(a_open)
        menu.addAction(a_i18n)
        menu.addAction(a_relaunch)
        menu.addSeparator()
        menu.addAction(a_quit)
        menu.exec_(self.btn_more.mapToGlobal(self.btn_more.rect().bottomLeft()))

    # ---- Data population ----

    def refresh_data(self, force: bool = False) -> None:
        self._fetch_usage(force=force)
        self.bridge.call_async(
            {"command": "dashboard_summary"},
            lambda res, _e: self.apply_dashboard_data(res) if res and res.get("ok") else None,
            timeout=15.0,
        )
        self.bridge.call_async(
            {"command": "account_list"},
            lambda res, _e: self.apply_accounts_data(res) if res and res.get("ok") else None,
            timeout=15.0,
        )

    def _fetch_usage(self, force: bool = False) -> None:
        self.bridge.call_async(
            {"command": "usage_summary", "period": self._usage_period, "force": force},
            lambda res, _e: self.apply_usage_data(res) if res and res.get("ok") else None,
            timeout=20.0,
        )

    def apply_usage_data(self, res: dict[str, Any]) -> None:
        self._last_usage = res
        s = res.get("summary") or {}
        self.kpi_tok[3].setText(format_tokens(s.get("totalTokens")))
        self.kpi_req[3].setText(format_int(s.get("requestCount")))
        self.kpi_cost[3].setText(format_usd(s.get("estimatedUsd")))
        hit = float(s.get("cacheHitRate") or 0.0)
        hit_pct = hit * 100.0 if 0 < hit <= 1.0 else hit
        self.kpi_cache[3].setText(f"{hit_pct:.1f}%")

        # Chart
        period = str(res.get("period") or self._usage_period)
        if period == "today":
            from .pages import _build_today_hourly_points

            pts, _, _ = _build_today_hourly_points(res.get("todayHourly") or [], self.l10n, metric=self._usage_metric)
            fmt = format_int if self._usage_metric == "requests" else format_tokens
            self.mini_chart.set_points(pts, self.theme, value_formatter=fmt)
        else:
            daily = res.get("dailyTrends") or []
            limit = 7 if period == "7d" else 30
            dpts = []
            for d in daily[-limit:]:
                ds = str(d.get("date") or "")
                short_d = ds[-5:] if len(ds) >= 10 else ds
                val = (
                    float(d.get("requestCount") or d.get("request_count") or 0)
                    if self._usage_metric == "requests"
                    else float(d.get("totalTokens") or d.get("total_tokens") or 0)
                )
                dpts.append((short_d, val, ds, str(val), False))
            fmt = format_int if self._usage_metric == "requests" else format_tokens
            self.mini_chart.set_points(dpts, self.theme, value_formatter=fmt)

        # Top models list
        _clear_vbox(self.mini_models_lay)
        models = fold_thinking_variants(res.get("byModel") or res.get("models") or [])
        self.lbl_mini_models_cnt.setText(self.l10n.bi(f"{len(models)} 个模型", f"{len(models)} models") if models else "")
        total_tok = sum(float(m.get("totalTokens") or 0) for m in models) or 1.0
        show_limit = len(models) if self._usage_models_expanded else 3
        for idx, m in enumerate(models[:show_limit]):
            if idx > 0:
                self.mini_models_lay.addWidget(make_hairline(self.theme))
            mname = str(m.get("displayName") or m.get("model") or "Model")
            mtok = float(m.get("totalTokens") or 0)
            row = QWidget()
            row.setStyleSheet("background: transparent;")
            rl = QVBoxLayout(row)
            rl.setContentsMargins(0, 1, 0, 1)
            rl.setSpacing(4)
            top = QHBoxLayout()
            top.setSpacing(6)
            pm = self.icons.pixmap_for(mname, 14, dark=self.theme.dark)
            if pm:
                il = QLabel()
                il.setPixmap(pm)
                il.setFixedSize(15, 15)
                top.addWidget(il)
            nl = QLabel(mname)
            nl.setStyleSheet("font-size: 12px; font-weight: 600;")
            vl = QLabel(format_tokens(mtok))
            vl.setStyleSheet("font-size: 12px; font-weight: 700;")
            top.addWidget(nl, 1)
            top.addWidget(vl)
            rl.addLayout(top)
            rl.addWidget(ProgressBarWidget(mtok / total_tok, self.theme, height=5, semantic_color=False))
            self.mini_models_lay.addWidget(row)

        if len(models) > 3:
            rem = len(models) - 3
            btn_exp = QPushButton(
                self.l10n.bi("收起模型列表", "Show Fewer")
                if self._usage_models_expanded
                else self.l10n.bi(f"展开其余 {rem} 个模型", f"Show {rem} More")
            )
            btn_exp.setObjectName("PillBtn")
            btn_exp.setCursor(Qt.PointingHandCursor)
            btn_exp.clicked.connect(self._toggle_models_expanded)
            self.mini_models_lay.addWidget(btn_exp, 0, Qt.AlignLeft)

        now_str = datetime.now().strftime("%H:%M")
        self.lbl_updated.setText(self.l10n.bi(f"更新于 {now_str}", f"Updated {now_str}"))
        self.adjustSize()

    def _toggle_models_expanded(self) -> None:
        self._usage_models_expanded = not self._usage_models_expanded
        if self._last_usage:
            self.apply_usage_data(self._last_usage)

    def apply_dashboard_data(self, data: dict[str, Any]) -> None:
        self._last_dashboard = data
        acc = data.get("accounts") or {}
        email = str(acc.get("activeEmail") or acc.get("currentEmail") or "")
        name = str(acc.get("activeName") or email or self.l10n.bi("未检测到账号", "No account"))
        tier = str(acc.get("activeTier") or "FREE").upper()
        self.q_name_lbl.setText(name)
        self.q_email_lbl.setText(email if email != name else "")
        _clear_vbox(self.q_tier_holder)  # type: ignore[arg-type]
        self.q_tier_holder.addWidget(make_tier_badge(tier, self.theme))

        _clear_vbox(self.q_bars_lay)
        rows = extract_quota_rows(acc, self.l10n)
        if not rows:
            lbl = QLabel(self.l10n.bi("暂无配额数据", "No quota data"))
            lbl.setObjectName("Secondary")
            self.q_bars_lay.addWidget(lbl)
        else:
            # Group visually by model family just like menubar-quota.png
            last_family = None
            for title, pct, cd, hint, stale in rows:
                fam = title.split("·")[0].strip() if "·" in title else title
                sub_win = title.split("·", 1)[1].strip() if "·" in title else title
                if fam != last_family:
                    if last_family is not None:
                        self.q_bars_lay.addWidget(make_hairline(self.theme))
                    fhdr = QHBoxLayout()
                    fhdr.setSpacing(5)
                    for pm in self.icons.pixmaps_for(hint, size=14, dark=self.theme.dark):
                        il = QLabel()
                        il.setPixmap(pm)
                        il.setFixedSize(15, 15)
                        fhdr.addWidget(il)
                    flbl = QLabel(fam)
                    flbl.setStyleSheet(f"font-size: 12px; font-weight: 700; color: {self.theme.secondary};")
                    fhdr.addWidget(flbl)
                    fhdr.addStretch(1)
                    self.q_bars_lay.addLayout(fhdr)
                    last_family = fam
                self.q_bars_lay.addWidget(
                    QuotaBarRow(sub_win, pct, cd, self.theme, icons=None, stale=stale, compact=True)
                )

    def apply_accounts_data(self, res: dict[str, Any]) -> None:
        self._last_accounts = res
        active_id = res.get("activeId") or res.get("currentAccountId")
        accounts = res.get("accounts") or []
        self.lbl_saved_cnt.setText(self.l10n.bi(f"{len(accounts)} 个账号", f"{len(accounts)} accounts"))
        if self._expanded_account_id is None and accounts:
            self._expanded_account_id = str(active_id or accounts[0].get("id") or "")

        _clear_vbox(self.acc_list_lay)
        for acc in accounts:
            acc_id = str(acc.get("id") or "")
            email = str(acc.get("email") or "")
            name = str(acc.get("name") or email)
            tier = str(acc.get("subscription_tier") or "FREE").upper()
            is_active = acc_id == active_id or bool(acc.get("isActive"))
            expanded = acc_id == self._expanded_account_id

            card = Card("Card", theme=self.theme, highlighted=is_active, popover=True, shadow=False, radius=12)
            cl = QVBoxLayout(card)
            cl.setContentsMargins(12, 10, 12, 10)
            cl.setSpacing(7)

            top = QHBoxLayout()
            top.setSpacing(8)
            radio = QLabel()
            radio.setPixmap(
                svg_pixmap("check_circle" if is_active else "circle_outline", self.theme.blue if is_active else self.theme.tertiary, 17)
            )
            radio.setFixedSize(18, 18)
            top.addWidget(radio, 0, Qt.AlignTop)

            tcol = QVBoxLayout()
            tcol.setSpacing(1)
            nrow = QHBoxLayout()
            nrow.setSpacing(6)
            nl = QLabel(name)
            nl.setStyleSheet("font-size: 13px; font-weight: 700;")
            nrow.addWidget(nl)
            nrow.addWidget(make_tier_badge(tier, self.theme))
            nrow.addStretch(1)
            tcol.addLayout(nrow)
            if email and email != name:
                el = QLabel(email)
                el.setObjectName("Secondary")
                tcol.addWidget(el)
            top.addLayout(tcol, 1)

            chev = QPushButton()
            chev.setObjectName("IconGhostBtn")
            chev.setIcon(svg_icon("chevron_up" if expanded else "chevron_down", self.theme.secondary, 14))
            chev.setFixedSize(24, 24)
            chev.setCursor(Qt.PointingHandCursor)
            chev.clicked.connect(lambda _c=False, _id=acc_id: self._toggle_expand_account(_id))
            top.addWidget(chev, 0, Qt.AlignTop)
            cl.addLayout(top)

            if expanded:
                cl.addWidget(make_hairline(self.theme))
                rows = extract_quota_rows(acc, self.l10n)
                for title, pct, cd, _hint, stale in rows:
                    cl.addWidget(QuotaBarRow(title, pct, cd, self.theme, icons=None, stale=stale, compact=True))
                foot = QHBoxLayout()
                ts = format_short_timestamp(acc.get("quota_last_updated") or acc.get("quotaLastUpdated"), time_only=True)
                if ts:
                    tl = QLabel(self.l10n.bi(f"更新于 {ts}", f"Updated {ts}"))
                    tl.setObjectName("Secondary")
                    foot.addWidget(tl)
                foot.addStretch(1)
                btn_r = QPushButton(self.l10n.bi("刷新配额", "Refresh Quota"))
                btn_r.setObjectName("PillBtn")
                btn_r.setCursor(Qt.PointingHandCursor)
                btn_r.clicked.connect(
                    lambda _c=False, _id=acc_id: self.bridge.call_async(
                        {"command": "quota_refresh", "id": _id}, lambda *_: self.refresh_data(force=True)
                    )
                )
                foot.addWidget(btn_r)
                cl.addLayout(foot)

            self.acc_list_lay.addWidget(card)
        self.acc_inner.adjustSize()
        self.acc_scroll.setFixedHeight(min(440, max(120, self.acc_inner.sizeHint().height() + 6)))
        self._sync_stack_height(self.stack.currentIndex())

    def _toggle_expand_account(self, acc_id: str) -> None:
        self._expanded_account_id = "" if self._expanded_account_id == acc_id else acc_id
        if self._last_accounts:
            self.apply_accounts_data(self._last_accounts)

    def apply_theme(self, theme: ThemeColors) -> None:
        self.theme = theme
        self.tab_seg.set_theme(theme)
        self.period_seg.set_theme(theme)
        self.mini_chart.set_theme(theme)
        for c in self._cards:
            c.set_theme(theme)
        self._style_metric_pills()
        self.btn_more.setIcon(svg_icon("ellipsis", theme.text, 15))
        self.btn_open_ag.setIcon(svg_icon("external_box", theme.text, 14))
        self.top_hl.setStyleSheet(f"background-color: {theme.hairline}; border: none;")
        self.bot_hl.setStyleSheet(f"background-color: {theme.hairline}; border: none;")
        if self._last_usage:
            self.apply_usage_data(self._last_usage)
        if self._last_dashboard:
            self.apply_dashboard_data(self._last_dashboard)
        if self._last_accounts:
            self.apply_accounts_data(self._last_accounts)
        self.update()

    def retranslate(self) -> None:
        self.btn_refresh.setText(self.l10n.bi("刷新", "Refresh"))
        self.tab_seg.set_labels([self.l10n.bi("用量", "Usage"), self.l10n.bi("配额", "Quota"), self.l10n.bi("账号", "Accounts")])
        self.period_seg.set_labels(
            [self.l10n.bi("今日", "Today"), self.l10n.bi("近 7 天", "7d"), self.l10n.bi("近 30 天", "30d"), self.l10n.bi("全部", "All")]
        )
        self.btn_open_ag.setText(self.l10n.bi("打开 Antigravity", "Open Antigravity"))
        self._on_tab_changed(self.tab_seg.selected_index())

    def show_near(self, anchor_pos: QPoint | None = None) -> None:
        self.refresh_data(force=False)
        self.adjustSize()
        screen = QApplication.primaryScreen()
        avail = screen.availableGeometry() if screen else QApplication.desktop().availableGeometry()
        w, h = self.width(), self.sizeHint().height()
        if anchor_pos is not None and not anchor_pos.isNull():
            x = anchor_pos.x() - w // 2
            y = anchor_pos.y() + 8
            if y + h > avail.bottom():
                y = anchor_pos.y() - h - 8
        else:
            x = avail.right() - w - 14
            y = avail.top() + 36
        x = max(avail.left() + 8, min(avail.right() - w - 8, x))
        y = max(avail.top() + 8, min(avail.bottom() - h - 8, y))
        self.move(x, y)
        self.show()
        self.raise_()
        self.activateWindow()
