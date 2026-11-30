from __future__ import annotations

import os
from datetime import datetime
from typing import Any

from PyQt5.QtCore import Qt, QTimer
from PyQt5.QtWidgets import (
    QComboBox,
    QDialog,
    QFileDialog,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QSpinBox,
    QVBoxLayout,
    QWidget,
)

from .antigravity_ctl import open_path_or_url
from .backend import BackendBridge
from .icons import IconBadge
from .l10n import L10n
from .theme import ThemeColors
from .widgets import (
    Card,
    MacComboBox,
    ModelIconProvider,
    PillBadge,
    StorageCompositionBar,
    ToggleSwitch,
    format_bytes,
    format_short_timestamp,
    format_tokens,
    format_usd,
    make_hairline,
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


class ManageAccountsDialog(QDialog):
    """macOS AddAccountSheet-fidelity three-card account manager + optional OAuth/Refresh Token."""

    def __init__(
        self,
        bridge: BackendBridge,
        l10n: L10n,
        theme: ThemeColors,
        oauth_configured: bool = False,
        current_email: str = "",
        account_count: int = 0,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self._oauth_session_id: str | None = None
        self._oauth_timer = QTimer(self)
        self._oauth_timer.setInterval(1200)
        self._oauth_timer.timeout.connect(self._poll_oauth)
        self.changed = False

        self.setWindowTitle(l10n.bi("管理账号", "Manage Accounts"))
        self.setMinimumWidth(560)

        root = QVBoxLayout(self)
        root.setContentsMargins(20, 18, 20, 18)
        root.setSpacing(12)

        # Header
        hdr = QHBoxLayout()
        hdr.setSpacing(10)
        hdr.addWidget(IconBadge("accounts", tone="blue", theme=theme, size=32, icon_size=17, radius=9))
        hdr_title = QLabel(l10n.bi("管理账号", "Manage Accounts"))
        hdr_title.setStyleSheet("font-size: 17px; font-weight: 700;")
        hdr.addWidget(hdr_title)
        hdr.addStretch(1)
        root.addLayout(hdr)

        # Card 1: Save current Antigravity account
        c1 = Card("Card", theme=theme)
        c1_lay = QHBoxLayout(c1)
        c1_lay.setContentsMargins(14, 13, 14, 13)
        c1_lay.setSpacing(12)
        c1_lay.addWidget(IconBadge("person_card", tone="blue", theme=theme, size=34, icon_size=18, radius=9))
        c1_txt = QVBoxLayout()
        c1_txt.setSpacing(2)
        t1 = QLabel(l10n.bi("当前 Antigravity 账号", "Current Antigravity Account"))
        t1.setObjectName("SectionTitle")
        s1 = QLabel(
            l10n.bi(
                "导入当前 Antigravity 登录账号并安全存至本地（0600 私有权限）",
                "Import current Antigravity login into local 0600 vault",
            )
        )
        s1.setObjectName("Secondary")
        s1.setWordWrap(True)
        c1_txt.addWidget(t1)
        c1_txt.addWidget(s1)
        if current_email:
            em = QLabel(current_email)
            em.setObjectName("Secondary")
            em.setTextInteractionFlags(Qt.TextSelectableByMouse)
            c1_txt.addWidget(em)
        c1_lay.addLayout(c1_txt, 1)
        self.btn_save_current = QPushButton(l10n.bi("保存当前账号", "Save Current"))
        self.btn_save_current.setObjectName("PrimaryBtn")
        self.btn_save_current.setCursor(Qt.PointingHandCursor)
        self.btn_save_current.clicked.connect(self._on_save_current)
        c1_lay.addWidget(self.btn_save_current)
        root.addWidget(c1)

        # Card 2: Batch JSON import
        c2 = Card("Card", theme=theme)
        c2_lay = QHBoxLayout(c2)
        c2_lay.setContentsMargins(14, 13, 14, 13)
        c2_lay.setSpacing(12)
        c2_lay.addWidget(IconBadge("doc_plus", tone="blue", theme=theme, size=34, icon_size=18, radius=9))
        c2_txt = QVBoxLayout()
        c2_txt.setSpacing(2)
        t2 = QLabel(l10n.bi("导入账号", "Import Accounts"))
        t2.setObjectName("SectionTitle")
        s2 = QLabel(
            l10n.bi(
                "支持导入 GravityBox 备份文件、单账号 JSON 或账号文件夹",
                "Supports GravityBox backups, single account JSON, or folders",
            )
        )
        s2.setObjectName("Secondary")
        s2.setWordWrap(True)
        c2_txt.addWidget(t2)
        c2_txt.addWidget(s2)
        c2_lay.addLayout(c2_txt, 1)
        imp_btns = QVBoxLayout()
        imp_btns.setSpacing(6)
        self.btn_import_files = QPushButton(l10n.bi("选择文件…", "Select Files…"))
        self.btn_import_files.setCursor(Qt.PointingHandCursor)
        self.btn_import_files.clicked.connect(self._on_import_files)
        self.btn_import_dir = QPushButton(l10n.bi("选择目录…", "Select Folder…"))
        self.btn_import_dir.setCursor(Qt.PointingHandCursor)
        self.btn_import_dir.clicked.connect(self._on_import_dir)
        imp_btns.addWidget(self.btn_import_files)
        imp_btns.addWidget(self.btn_import_dir)
        c2_lay.addLayout(imp_btns)
        root.addWidget(c2)

        # Card 3: Export 0600 backup
        c3 = Card("Card", theme=theme)
        c3_lay = QHBoxLayout(c3)
        c3_lay.setContentsMargins(14, 13, 14, 13)
        c3_lay.setSpacing(12)
        c3_lay.addWidget(IconBadge("share_up", tone="blue", theme=theme, size=34, icon_size=18, radius=9))
        c3_txt = QVBoxLayout()
        c3_txt.setSpacing(2)
        t3 = QLabel(l10n.bi("导出账号", "Export Accounts"))
        t3.setObjectName("SectionTitle")
        exp_sub = (
            l10n.bi(
                f"将已保存的 {account_count} 个账号导出为 0600 JSON 备份文件（含登录凭据，请妥善保管）",
                f"Export {account_count} saved accounts to a 0600 JSON backup (keep securely)",
            )
            if account_count > 0
            else l10n.bi(
                "经二次确认后由后端以 0600 权限原子落盘，凭据不经界面层暴露",
                "Atomically written by backend with 0600 permissions after confirmation",
            )
        )
        s3 = QLabel(exp_sub)
        s3.setObjectName("Secondary")
        s3.setWordWrap(True)
        c3_txt.addWidget(t3)
        c3_txt.addWidget(s3)
        c3_lay.addLayout(c3_txt, 1)
        self.btn_export = QPushButton(l10n.bi("导出文件…", "Export…"))
        self.btn_export.setCursor(Qt.PointingHandCursor)
        self.btn_export.clicked.connect(self._on_export_backup)
        c3_lay.addWidget(self.btn_export)
        root.addWidget(c3)

        # Card 4: Advanced OAuth / Manual Refresh Token
        c4 = Card("Card", theme=theme)
        c4_lay = QVBoxLayout(c4)
        c4_lay.setContentsMargins(14, 12, 14, 12)
        c4_lay.setSpacing(9)
        c4_hdr = QHBoxLayout()
        c4_hdr.setSpacing(10)
        c4_hdr.addWidget(IconBadge("key", tone="purple", theme=theme, size=28, icon_size=15, radius=8))
        t4 = QLabel(l10n.bi("通过 Refresh Token 或 Google OAuth 添加", "Add via Refresh Token / Google OAuth"))
        t4.setObjectName("SectionTitle")
        c4_hdr.addWidget(t4, 1)
        c4_lay.addLayout(c4_hdr)

        tok_row = QHBoxLayout()
        tok_row.setSpacing(8)
        self.token_input = QLineEdit()
        self.token_input.setEchoMode(QLineEdit.Password)
        self.token_input.setPlaceholderText(l10n.bi("粘贴 Refresh Token (1//...)", "Paste Refresh Token (1//...)"))
        self.btn_add_token = QPushButton(l10n.bi("添加凭据", "Add Token"))
        self.btn_add_token.setCursor(Qt.PointingHandCursor)
        self.btn_add_token.clicked.connect(self._on_add_token)
        tok_row.addWidget(self.token_input, 1)
        tok_row.addWidget(self.btn_add_token)
        c4_lay.addLayout(tok_row)

        oauth_row = QHBoxLayout()
        oauth_row.setSpacing(8)
        self.btn_oauth = QPushButton(l10n.bi("通过浏览器 Google 登录", "Sign in with Google"))
        self.btn_oauth.setCursor(Qt.PointingHandCursor)
        self.btn_oauth.setEnabled(oauth_configured)
        self.btn_oauth.clicked.connect(self._on_start_oauth)
        oauth_hint = QLabel(
            l10n.bi("已配置 OAuth 客户端", "OAuth client configured")
            if oauth_configured
            else l10n.bi("可选：在数据目录 .env 中配置 OAuth", "Optional: configure OAuth in .env")
        )
        oauth_hint.setObjectName("Secondary")
        oauth_hint.setWordWrap(True)
        oauth_row.addWidget(self.btn_oauth)
        oauth_row.addWidget(oauth_hint, 1)
        c4_lay.addLayout(oauth_row)
        root.addWidget(c4)

        self.status_label = QLabel("")
        self.status_label.setObjectName("Secondary")
        self.status_label.setWordWrap(True)
        self.status_label.setVisible(False)
        root.addWidget(self.status_label)

        footer = QHBoxLayout()
        footer.addStretch(1)
        btn_close = QPushButton(l10n.bi("完成", "Done"))
        btn_close.setCursor(Qt.PointingHandCursor)
        btn_close.clicked.connect(self.accept)
        footer.addWidget(btn_close)
        root.addLayout(footer)

    def _set_status(self, msg: str) -> None:
        self.status_label.setText(msg)
        self.status_label.setVisible(bool(msg.strip()))

    def _set_busy(self, busy: bool, msg: str = "") -> None:
        for b in (self.btn_save_current, self.btn_import_files, self.btn_import_dir, self.btn_export, self.btn_add_token):
            b.setEnabled(not busy)
        if msg:
            self._set_status(msg)

    def _on_save_current(self) -> None:
        self._set_busy(True, self.l10n.bi("正在读取当前 Antigravity 登录账号…", "Saving current account…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self._set_busy(False)
            if err or not res or not res.get("ok"):
                self._set_status(str(err) if err else str((res or {}).get("error") or "Failed"))
                return
            email = (res.get("account") or {}).get("email", "")
            self.changed = True
            self._set_status(self.l10n.bi(f"已保存当前账号：{email}", f"Saved current account: {email}"))

        self.bridge.call_async({"command": "account_save_current"}, _done, timeout=20.0)

    def _run_import(self, paths: list[str]) -> None:
        if not paths:
            return
        self._set_busy(True, self.l10n.bi("正在导入账号 JSON…", "Importing JSON accounts…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self._set_busy(False)
            if err or not res or not res.get("ok"):
                self._set_status(str(err) if err else str((res or {}).get("error") or "Import failed"))
                return
            self.changed = True
            imp = res.get("imported", 0)
            upd = res.get("updated", 0)
            skip = res.get("skipped", 0)
            self._set_status(
                self.l10n.bi(
                    f"导入完成：新增 {imp}，更新 {upd}，跳过 {skip}",
                    f"Import complete: {imp} imported, {upd} updated, {skip} skipped",
                )
            )

        self.bridge.call_async({"command": "account_import_json", "paths": paths}, _done, timeout=30.0)

    def _on_import_files(self) -> None:
        files, _ = QFileDialog.getOpenFileNames(
            self,
            self.l10n.bi("选择账号 JSON 文件", "Select Account JSON Files"),
            os.path.expanduser("~"),
            "JSON Files (*.json);;All Files (*)",
        )
        self._run_import(files)

    def _on_import_dir(self) -> None:
        directory = QFileDialog.getExistingDirectory(
            self,
            self.l10n.bi("选择包含账号 JSON 的目录", "Select Directory with JSON Accounts"),
            os.path.expanduser("~"),
        )
        if directory:
            self._run_import([directory])

    def _on_export_backup(self) -> None:
        default_name = f"gravitybox-accounts-backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}.json"
        dest, _ = QFileDialog.getSaveFileName(
            self,
            self.l10n.bi("导出账号备份（0600 权限）", "Export Account Backup (0600)"),
            os.path.join(os.path.expanduser("~"), default_name),
            "JSON Files (*.json)",
        )
        if not dest:
            return
        confirm = QMessageBox.question(
            self,
            self.l10n.bi("确认导出敏感备份", "Confirm Sensitive Backup Export"),
            self.l10n.bi(
                f"导出的备份文件包含账号凭据，将以 0600 仅当前用户可读权限写入：\n{dest}\n\n确认继续？",
                f"The backup contains account credentials and will be written with 0600 permissions to:\n{dest}\n\nContinue?",
            ),
            QMessageBox.Yes | QMessageBox.No,
            QMessageBox.No,
        )
        if confirm != QMessageBox.Yes:
            return
        self._set_busy(True, self.l10n.bi("正在安全写入备份文件…", "Exporting backup…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self._set_busy(False)
            if err or not res or not res.get("ok"):
                self._set_status(str(err) if err else str((res or {}).get("error") or "Export failed"))
                return
            self._set_status(
                self.l10n.bi(
                    f"已安全导出 {res.get('count', 0)} 个账号至 {res.get('path', dest)} (0600)",
                    f"Exported {res.get('count', 0)} accounts to {res.get('path', dest)} (0600)",
                )
            )

        self.bridge.call_async(
            {"command": "account_export_backup", "path": dest, "confirmed": True},
            _done,
            timeout=20.0,
        )

    def _on_add_token(self) -> None:
        token = self.token_input.text().strip()
        if not token:
            return
        self._set_busy(True, self.l10n.bi("正在验证并保存凭据…", "Validating and saving token…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self._set_busy(False)
            if err or not res or not res.get("ok"):
                self._set_status(str(err) if err else str((res or {}).get("error") or "Failed"))
                return
            self.token_input.clear()
            self.changed = True
            self._set_status(self.l10n.bi("已启动凭据验证任务，完成后自动刷新列表。", "Token verification task started."))

        self.bridge.call_async({"command": "account_add_token_start", "refreshToken": token}, _done)

    def _on_start_oauth(self) -> None:
        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            if err or not res or not res.get("ok"):
                self._set_status(str(err or (res or {}).get("error") or "OAuth failed"))
                return
            self._oauth_session_id = str(res.get("id") or "")
            auth_url = str(res.get("authUrl") or res.get("url") or "")
            if auth_url:
                open_path_or_url(auth_url)
            self._set_status(self.l10n.bi("请在浏览器中完成 Google 登录授权…", "Complete Google sign-in in your browser…"))
            self._oauth_timer.start()

        self.bridge.call_async({"command": "account_oauth_begin"}, _done)

    def _poll_oauth(self) -> None:
        if not self._oauth_session_id:
            self._oauth_timer.stop()
            return
        sid = self._oauth_session_id

        def _done(res: dict[str, Any] | None, _err: Exception | None) -> None:
            if not res:
                return
            state = str(res.get("state") or res.get("status") or "")
            if state in ("done", "completed", "success"):
                self._oauth_timer.stop()
                self.changed = True
                self._set_status(self.l10n.bi("Google 授权登录成功！", "Google OAuth login succeeded!"))
            elif state in ("failed", "error", "cancelled"):
                self._oauth_timer.stop()
                self._set_status(str(res.get("error") or state))

        self.bridge.call_async({"command": "account_oauth_status", "id": sid}, _done)

    def closeEvent(self, event: Any) -> None:
        self._oauth_timer.stop()
        if self._oauth_session_id:
            self.bridge.call_async({"command": "account_oauth_cancel", "id": self._oauth_session_id}, lambda *_: None)
        super().closeEvent(event)


class AutoSwitchPolicyDialog(QDialog):
    def __init__(self, bridge: BackendBridge, l10n: L10n, theme: ThemeColors, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self.saved_config: dict[str, Any] | None = None
        self.setWindowTitle(l10n.bi("备用推荐策略", "Backup Recommendation Policy"))
        self.setMinimumWidth(480)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(20, 18, 20, 18)
        lay.setSpacing(12)

        hdr = QHBoxLayout()
        hdr.setSpacing(10)
        hdr.addWidget(IconBadge("refresh_arrows", tone="blue", theme=theme, size=32, icon_size=17, radius=9))
        ht = QLabel(l10n.bi("备用推荐策略", "Backup Recommendation Policy"))
        ht.setStyleSheet("font-size: 16px; font-weight: 700;")
        hdr.addWidget(ht, 1)
        lay.addLayout(hdr)

        card = Card("Card", theme=theme)
        form = QVBoxLayout(card)
        form.setContentsMargins(16, 14, 16, 14)
        form.setSpacing(12)

        row_en = QHBoxLayout()
        en_col = QVBoxLayout()
        en_col.setSpacing(2)
        en_t = QLabel(l10n.bi("启用低额度备用推荐", "Enable Low-Quota Recommendations"))
        en_t.setObjectName("SectionTitle")
        en_s = QLabel(l10n.bi("达到阈值时推荐高剩余配额的备用账号（需手动确认切换）", "Recommend high-quota backup accounts when low (manual confirm)"))
        en_s.setObjectName("Secondary")
        en_s.setWordWrap(True)
        en_col.addWidget(en_t)
        en_col.addWidget(en_s)
        row_en.addLayout(en_col, 1)
        self.sw_enabled = ToggleSwitch(theme=theme)
        row_en.addWidget(self.sw_enabled)
        form.addLayout(row_en)

        form.addWidget(make_hairline(theme))

        row_thresh = QHBoxLayout()
        row_thresh.addWidget(QLabel(l10n.bi("剩余额度触发阈值 (%)", "Trigger threshold (%)")))
        self.spin_threshold = QSpinBox()
        self.spin_threshold.setRange(5, 80)
        self.spin_threshold.setValue(10)
        self.spin_threshold.setSuffix("%")
        row_thresh.addStretch(1)
        row_thresh.addWidget(self.spin_threshold)
        form.addLayout(row_thresh)

        form.addWidget(make_hairline(theme))

        row_strat = QHBoxLayout()
        row_strat.addWidget(QLabel(l10n.bi("备选账号排序策略", "Candidate selection strategy")))
        self.combo_strategy = MacComboBox(theme)
        self.combo_strategy.addItem(l10n.bi("优先级最高优先", "Priority order"), "priority")
        self.combo_strategy.addItem(l10n.bi("均衡轮转 (Round-Robin)", "Balanced Round-Robin"), "round_robin")
        row_strat.addStretch(1)
        row_strat.addWidget(self.combo_strategy)
        form.addLayout(row_strat)
        lay.addWidget(card)

        preview_card = Card("SubCard", theme=theme, shadow=False)
        pl = QVBoxLayout(preview_card)
        pl.setContentsMargins(14, 10, 14, 10)
        self.preview_label = QLabel(l10n.bi("正在读取策略配置…", "Loading policy…"))
        self.preview_label.setObjectName("Secondary")
        self.preview_label.setWordWrap(True)
        pl.addWidget(self.preview_label)
        lay.addWidget(preview_card)

        btns = QHBoxLayout()
        self.btn_preview = QPushButton(l10n.bi("评估推荐账号", "Evaluate Now"))
        self.btn_preview.setCursor(Qt.PointingHandCursor)
        self.btn_preview.clicked.connect(self._on_preview)
        btns.addWidget(self.btn_preview)
        btns.addStretch(1)
        btn_cancel = QPushButton(l10n.bi("取消", "Cancel"))
        btn_cancel.setCursor(Qt.PointingHandCursor)
        btn_cancel.clicked.connect(self.reject)
        self.btn_save = QPushButton(l10n.bi("保存策略", "Save Policy"))
        self.btn_save.setObjectName("PrimaryBtn")
        self.btn_save.setCursor(Qt.PointingHandCursor)
        self.btn_save.clicked.connect(self._on_save)
        btns.addWidget(btn_cancel)
        btns.addWidget(self.btn_save)
        lay.addLayout(btns)

        self._load_config()

    def _current_cfg(self) -> dict[str, Any]:
        return {
            "enabled": self.sw_enabled.isChecked(),
            "reserve_percentage": self.spin_threshold.value(),
            "strategy": self.combo_strategy.currentData(),
        }

    def _load_config(self) -> None:
        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            if err or not res or not res.get("ok"):
                self.preview_label.setText(str(err or (res or {}).get("error") or ""))
                return
            cfg = res.get("config") or {}
            self.sw_enabled.setChecked(bool(cfg.get("enabled", False)))
            self.spin_threshold.setValue(int(cfg.get("reserve_percentage", cfg.get("threshold", 10))))
            strat = str(cfg.get("strategy", "priority"))
            idx = self.combo_strategy.findData(strat)
            if idx >= 0:
                self.combo_strategy.setCurrentIndex(idx)
            self.preview_label.setText(self.l10n.bi("已加载当前策略。", "Policy loaded."))

        self.bridge.call_async({"command": "auto_switch_get"}, _done)

    def _on_preview(self) -> None:
        self.preview_label.setText(self.l10n.bi("正在评估最佳候选账号…", "Evaluating best candidate…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            if err or not res or not res.get("ok"):
                self.preview_label.setText(str(err or (res or {}).get("error") or "Error"))
                return
            reason = str(res.get("reason") or res.get("message") or "")
            cand = res.get("bestCandidate") or {}
            if cand.get("email"):
                self.preview_label.setText(f"{reason}\n→ {cand.get('email')}")
            else:
                self.preview_label.setText(reason or self.l10n.bi("无需切换", "No switch needed"))

        self.bridge.call_async({"command": "auto_switch_best", "config": self._current_cfg()}, _done)

    def _on_save(self) -> None:
        cfg = self._current_cfg()

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            if err or not res or not res.get("ok"):
                self.preview_label.setText(str(err or (res or {}).get("error") or "Save failed"))
                return
            self.saved_config = cfg
            self.accept()

        self.bridge.call_async({"command": "auto_switch_set", "config": cfg}, _done)


class MaintenanceDialog(QDialog):
    """macOS maintenance.png-fidelity Storage & Maintenance sheet with 3-segment composition bar & 1-click undo."""

    def __init__(self, bridge: BackendBridge, l10n: L10n, theme: ThemeColors, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self._runtime_bytes = 0
        self._history_bytes = 0
        self._protected_bytes = 0
        self._latest_snapshot_id = ""
        self._trash_dir = ""
        self._snapshots: list[dict[str, Any]] = []
        self._history_expanded = False

        self.setWindowTitle(l10n.bi("存储与维护", "Storage & Maintenance"))
        self.setMinimumSize(680, 520)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(22, 18, 22, 18)
        lay.setSpacing(14)

        # Header
        hdr = QHBoxLayout()
        title = QLabel(l10n.bi("存储与维护", "Storage & Maintenance"))
        title.setObjectName("PageTitle")
        hdr.addWidget(title)
        hdr.addStretch(1)
        self.btn_refresh = QPushButton(l10n.bi("刷新", "Refresh"))
        self.btn_refresh.setCursor(Qt.PointingHandCursor)
        self.btn_refresh.clicked.connect(self._scan)
        hdr.addWidget(self.btn_refresh)
        lay.addLayout(hdr)

        # Card 1: Hero Reclaimable Overview + 3-Segment Composition Bar
        hero = Card("Card", theme=theme)
        hl = QVBoxLayout(hero)
        hl.setContentsMargins(18, 16, 18, 16)
        hl.setSpacing(11)

        top_hero = QHBoxLayout()
        hero_left = QVBoxLayout()
        hero_left.setSpacing(5)
        lbl_h_cap = QLabel(l10n.bi("已选可释放空间", "Selected Reclaimable Space"))
        lbl_h_cap.setObjectName("Secondary")
        self.lbl_reclaimable = QLabel(l10n.bi("扫描中…", "Scanning…"))
        self.lbl_reclaimable.setObjectName("MetricValue")
        self.lbl_reclaimable.setMinimumHeight(38)
        lbl_protect = QLabel(
            l10n.bi("账号登录、聊天记录与费用统计均受自动保护", "Account logins, chat history, and usage ledger are protected")
        )
        lbl_protect.setObjectName("Secondary")
        hero_left.addWidget(lbl_h_cap)
        hero_left.addWidget(self.lbl_reclaimable)
        hero_left.addWidget(lbl_protect)
        top_hero.addLayout(hero_left, 1)

        self.btn_clean = QPushButton(l10n.bi("一键清理", "Clean Now"))
        self.btn_clean.setObjectName("PrimaryBtn")
        self.btn_clean.setMinimumWidth(116)
        self.btn_clean.setMinimumHeight(34)
        self.btn_clean.setCursor(Qt.PointingHandCursor)
        self.btn_clean.setEnabled(False)
        self.btn_clean.clicked.connect(self._clean_now)
        top_hero.addWidget(self.btn_clean, 0, Qt.AlignVCenter)
        hl.addLayout(top_hero)

        self.comp_bar = StorageCompositionBar(theme)
        hl.addWidget(self.comp_bar)

        legend_row = QHBoxLayout()
        legend_row.setSpacing(16)
        self.lbl_leg_runtime = self._make_dot_legend(theme.blue, l10n.bi("运行缓存 —", "Runtime Cache —"))
        self.lbl_leg_logs = self._make_dot_legend(theme.orange, l10n.bi("后台日志 —", "Background Logs —"))
        self.lbl_leg_core = self._make_dot_legend(
            "#7C7E87" if theme.dark else "#B3B6BF", l10n.bi("核心数据 —", "Core Data —")
        )
        legend_row.addWidget(self.lbl_leg_runtime[0])
        legend_row.addWidget(self.lbl_leg_logs[0])
        legend_row.addWidget(self.lbl_leg_core[0])
        legend_row.addStretch(1)
        hl.addLayout(legend_row)
        lay.addWidget(hero)

        # Card 2: 2-Switch Scope Card
        scope_card = Card("Card", theme=theme)
        sl = QVBoxLayout(scope_card)
        sl.setContentsMargins(16, 15, 16, 15)
        sl.setSpacing(14)

        # Row 1: Runtime Cache
        r1 = QHBoxLayout()
        r1.setSpacing(12)
        r1.addWidget(IconBadge("sparkles", tone="blue", theme=theme, size=34, icon_size=18, radius=9))
        r1_txt = QVBoxLayout()
        r1_txt.setSpacing(3)
        r1_t = QLabel(l10n.bi("应用运行缓存", "App Runtime Cache"))
        r1_t.setObjectName("SectionTitle")
        r1_s = QLabel(l10n.bi("临时网页、编译与崩溃残留，清理后零副作用", "Temporary web, compile & crash cache; zero side effects"))
        r1_s.setObjectName("Secondary")
        r1_txt.addWidget(r1_t)
        r1_txt.addWidget(r1_s)
        r1.addLayout(r1_txt, 1)
        self.lbl_runtime_size = QLabel("0 B")
        self.lbl_runtime_size.setStyleSheet("font-size: 13px; font-weight: 700;")
        self.sw_runtime = ToggleSwitch(theme=theme, checked=True)
        self.sw_runtime.toggled.connect(self._recalc_selected)
        r1.addWidget(self.lbl_runtime_size)
        r1.addWidget(self.sw_runtime)
        sl.addLayout(r1)

        sl.addWidget(make_hairline(theme))

        # Row 2: Background Logs
        r2 = QHBoxLayout()
        r2.setSpacing(12)
        r2.addWidget(IconBadge("history", tone="orange", theme=theme, size=34, icon_size=18, radius=9))
        r2_txt = QVBoxLayout()
        r2_txt.setSpacing(5)
        r2_head = QHBoxLayout()
        r2_head.setSpacing(8)
        r2_t = QLabel(l10n.bi("后台运行日志", "Background Logs"))
        r2_t.setObjectName("SectionTitle")
        self.combo_days = MacComboBox(theme)
        self.combo_days.setFixedHeight(26)
        self.combo_days.addItem(l10n.bi("清理 7 天前", "Older than 7d"), 7)
        self.combo_days.addItem(l10n.bi("清理 30 天前", "Older than 30d"), 30)
        self.combo_days.addItem(l10n.bi("全部可清理项", "All clearable"), 0)
        self.combo_days.currentIndexChanged.connect(self._scan)
        r2_head.addWidget(r2_t)
        r2_head.addWidget(self.combo_days)
        r2_head.addStretch(1)
        self.lbl_history_sub = QLabel(
            l10n.bi(
                "保留近 7 天，仅清理更早对话的后台过程；聊天记录与账单完整保留",
                "Keeps last 7 days; chat history and usage ledger stay intact",
            )
        )
        self.lbl_history_sub.setObjectName("Secondary")
        self.lbl_history_sub.setWordWrap(True)
        r2_txt.addLayout(r2_head)
        r2_txt.addWidget(self.lbl_history_sub)
        r2.addLayout(r2_txt, 1)
        self.lbl_history_size = QLabel("0 B")
        self.lbl_history_size.setStyleSheet(f"font-size: 13px; font-weight: 700; color: {theme.secondary};")
        self.sw_history = ToggleSwitch(theme=theme, checked=False)
        self.sw_history.toggled.connect(self._recalc_selected)
        r2.addWidget(self.lbl_history_size)
        r2.addWidget(self.sw_history)
        sl.addLayout(r2)
        lay.addWidget(scope_card)

        # Card 3: Safety & Single-Click Undo Card
        rec_card = Card("Card", theme=theme)
        rec_outer = QVBoxLayout(rec_card)
        rec_outer.setContentsMargins(16, 13, 16, 13)
        rec_outer.setSpacing(10)

        rec_row = QHBoxLayout()
        rec_row.setSpacing(12)
        self.rec_icon = IconBadge("undo", tone="blue", theme=theme, size=34, icon_size=18, radius=9)
        rec_row.addWidget(self.rec_icon)
        rec_txt = QVBoxLayout()
        rec_txt.setSpacing(3)
        self.lbl_rec_title = QLabel(l10n.bi("安全隔离区就绪", "Safe Recovery Vault Ready"))
        self.lbl_rec_title.setObjectName("SectionTitle")
        self.lbl_rec_sub = QLabel(
            l10n.bi("清理内容将移入可恢复隔离区，绝不物理硬删除，支持一键原位还原", "Items move to reversible vault, never hard-deleted")
        )
        self.lbl_rec_sub.setObjectName("Secondary")
        self.lbl_rec_sub.setWordWrap(True)
        rec_txt.addWidget(self.lbl_rec_title)
        rec_txt.addWidget(self.lbl_rec_sub)
        rec_row.addLayout(rec_txt, 1)

        self.btn_undo = QPushButton(l10n.bi("撤回上次清理", "Undo Last Clean"))
        self.btn_undo.setObjectName("PrimaryPillBtn")
        self.btn_undo.setCursor(Qt.PointingHandCursor)
        self.btn_undo.setVisible(False)
        self.btn_undo.clicked.connect(self._undo_latest)
        self.btn_open_trash = QPushButton(l10n.bi("查看隔离区", "Show Vault"))
        self.btn_open_trash.setObjectName("PillBtn")
        self.btn_open_trash.setCursor(Qt.PointingHandCursor)
        self.btn_open_trash.clicked.connect(self._open_trash)
        rec_row.addWidget(self.btn_undo)
        rec_row.addWidget(self.btn_open_trash)
        rec_outer.addLayout(rec_row)
        lay.addWidget(rec_card)

        self.status_label = QLabel("")
        self.status_label.setObjectName("Secondary")
        self.status_label.setWordWrap(True)
        self.status_label.setVisible(False)
        lay.addWidget(self.status_label)

        lay.addWidget(make_hairline(theme))

        footer = QHBoxLayout()
        footer.addStretch(1)
        btn_done = QPushButton(l10n.bi("完成", "Done"))
        btn_done.setObjectName("PrimaryBtn")
        btn_done.setMinimumWidth(82)
        btn_done.setCursor(Qt.PointingHandCursor)
        btn_done.clicked.connect(self.accept)
        footer.addWidget(btn_done)
        lay.addLayout(footer)

        self._scan()

    def _make_dot_legend(self, color: str, text: str) -> tuple[QWidget, QLabel]:
        w = QWidget()
        hl = QHBoxLayout(w)
        hl.setContentsMargins(0, 0, 0, 0)
        hl.setSpacing(6)
        dot = QLabel()
        dot.setFixedSize(8, 8)
        dot.setStyleSheet(f"background-color: {color}; border-radius: 4px;")
        lbl = QLabel(text)
        lbl.setObjectName("Secondary")
        hl.addWidget(dot)
        hl.addWidget(lbl)
        return w, lbl

    def _recalc_selected(self) -> None:
        sel = 0
        if self.sw_runtime.isChecked() and self._runtime_bytes > 0:
            sel += self._runtime_bytes
        if self.sw_history.isChecked() and self._history_bytes > 0:
            sel += self._history_bytes
        self.lbl_reclaimable.setText(format_bytes(sel))
        self.btn_clean.setEnabled(sel > 0)
        self.lbl_runtime_size.setStyleSheet(
            f"font-size: 13px; font-weight: 700; color: {self.theme.text if self.sw_runtime.isChecked() else self.theme.secondary};"
        )
        self.lbl_history_size.setStyleSheet(
            f"font-size: 13px; font-weight: 700; color: {self.theme.text if self.sw_history.isChecked() else self.theme.secondary};"
        )

    def apply_scan_result(self, res: dict[str, Any]) -> None:
        buckets = res.get("buckets") or {}
        rt = buckets.get("runtimeCache") or {}
        hs = buckets.get("historyLogs") or {}
        self._runtime_bytes = int(rt.get("clearableBytes") or rt.get("bytes") or res.get("safeBytes") or 0)
        self._history_bytes = int(hs.get("clearableBytes") or hs.get("bytes") or res.get("statefulBytes") or 0)
        self._protected_bytes = int(res.get("protectedBytes") or 0)
        self._trash_dir = str(res.get("trashDir") or "")
        self._snapshots = list(res.get("snapshots") or [])

        self.comp_bar.set_values(self._runtime_bytes, self._history_bytes, self._protected_bytes, self.theme)
        self.lbl_leg_runtime[1].setText(
            self.l10n.bi(f"运行缓存 {format_bytes(self._runtime_bytes)}", f"Runtime Cache {format_bytes(self._runtime_bytes)}")
        )
        self.lbl_leg_logs[1].setText(
            self.l10n.bi(f"后台日志 {format_bytes(self._history_bytes)}", f"Background Logs {format_bytes(self._history_bytes)}")
        )
        self.lbl_leg_core[1].setText(
            self.l10n.bi(f"核心数据 {format_bytes(self._protected_bytes)}", f"Core Data {format_bytes(self._protected_bytes)}")
        )
        self.lbl_runtime_size.setText(format_bytes(self._runtime_bytes))
        self.lbl_history_size.setText(format_bytes(self._history_bytes))
        self.sw_runtime.setEnabled(self._runtime_bytes > 0)
        self.sw_history.setEnabled(self._history_bytes > 0)
        if self._runtime_bytes == 0:
            self.sw_runtime.setChecked(False)
        if self._history_bytes == 0:
            self.sw_history.setChecked(False)

        days = int(self.combo_days.currentData() or 0)
        if days > 0:
            self.lbl_history_sub.setText(
                self.l10n.bi(
                    f"保留近 {days} 天，仅清理更早对话的后台过程；聊天记录与账单完整保留",
                    f"Keeps last {days} days; chat history and usage ledger stay intact",
                )
            )
        else:
            self.lbl_history_sub.setText(
                self.l10n.bi(
                    "清理全部非活跃后台过程日志；聊天记录与账单完整保留",
                    "Clears all inactive background logs; chat history and ledger stay intact",
                )
            )

        latest = res.get("latestRestorableSnapshot")
        if isinstance(latest, dict) and latest.get("id"):
            self._latest_snapshot_id = str(latest["id"])
            b = int(latest.get("totalBytes") or 0)
            ts = format_short_timestamp(latest.get("createdAt"))
            ts_part = f" ({ts})" if ts else ""
            self.lbl_rec_title.setText(
                self.l10n.bi(f"上次清理已释放 {format_bytes(b)}{ts_part}", f"Last clean freed {format_bytes(b)}{ts_part}")
            )
            self.lbl_rec_sub.setText(self.l10n.bi("支持一键原位还原上次清理内容", "Supports one-click in-place restore"))
            self.btn_undo.setVisible(True)
        else:
            self._latest_snapshot_id = ""
            self.lbl_rec_title.setText(self.l10n.bi("安全隔离区就绪", "Safe Recovery Vault Ready"))
            self.lbl_rec_sub.setText(
                self.l10n.bi("清理内容将移入可恢复隔离区，绝不物理硬删除", "Cleaned items move to a reversible vault")
            )
            self.btn_undo.setVisible(False)
        self._recalc_selected()

    def _scan(self) -> None:
        self.btn_refresh.setEnabled(False)
        self.btn_clean.setEnabled(False)
        days = self.combo_days.currentData()

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self.btn_refresh.setEnabled(True)
            if err or not res or not res.get("ok"):
                self.status_label.setText(str(err or (res or {}).get("error") or "Scan failed"))
                self.status_label.setVisible(True)
                return
            self.apply_scan_result(res)

        self.bridge.call_async({"command": "maintenance_scan", "retentionDays": days}, _done, timeout=30.0)

    def _clean_now(self) -> None:
        scopes: list[str] = []
        if self.sw_runtime.isChecked() and self._runtime_bytes > 0:
            scopes.append("runtime_cache")
        if self.sw_history.isChecked() and self._history_bytes > 0:
            scopes.append("history_logs")
        if not scopes:
            return
        self.btn_clean.setEnabled(False)
        self.status_label.setText(self.l10n.bi("正在固化用量账本并安全移入隔离区…", "Solidifying ledger and moving to safe vault…"))
        self.status_label.setVisible(True)

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            if err or not res or not res.get("ok"):
                self.btn_clean.setEnabled(True)
                self.status_label.setText(str(err or (res or {}).get("error") or "Clean failed"))
                return
            freed = int(res.get("freedBytes") or res.get("movedBytes") or 0)
            self.status_label.setText(
                self.l10n.bi(f"清理完成，已安全释放 {format_bytes(freed)}。", f"Done! Safely freed {format_bytes(freed)}.")
            )
            self._scan()

        self.bridge.call_async(
            {"command": "maintenance_smart_clear", "scopes": scopes, "retentionDays": self.combo_days.currentData()},
            _done,
            timeout=60.0,
        )

    def _undo_latest(self) -> None:
        if not self._latest_snapshot_id:
            return
        self.btn_undo.setEnabled(False)
        self.status_label.setText(self.l10n.bi("正在原位还原上次清理内容…", "Restoring last snapshot…"))
        self.status_label.setVisible(True)

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self.btn_undo.setEnabled(True)
            if err or not res or not res.get("ok"):
                self.status_label.setText(str(err or (res or {}).get("error") or "Restore failed"))
                return
            self.status_label.setText(self.l10n.bi("已完整原位还原上次清理内容。", "Last cleanup fully restored."))
            self._scan()

        self.bridge.call_async({"command": "maintenance_restore", "snapshotId": self._latest_snapshot_id}, _done, timeout=45.0)

    def _open_trash(self) -> None:
        if self._trash_dir:
            open_path_or_url(self._trash_dir)
        else:
            open_path_or_url(str(self.bridge.state_dir))


class PricingSyncDialog(QDialog):
    """Remote pricing feed hot-sync & ledger revaluation sheet."""

    def __init__(self, bridge: BackendBridge, l10n: L10n, theme: ThemeColors, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self.changed = False
        self.setWindowTitle(l10n.bi("价格基准同步", "Pricing Feed Sync"))
        self.setMinimumWidth(500)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(20, 18, 20, 18)
        lay.setSpacing(12)

        hdr = QHBoxLayout()
        hdr.setSpacing(10)
        hdr.addWidget(IconBadge("dollar_circle", tone="blue", theme=theme, size=32, icon_size=17, radius=9))
        ht = QLabel(l10n.bi("价格基准与账本重估", "Pricing Feed & Revaluation"))
        ht.setStyleSheet("font-size: 16px; font-weight: 700;")
        hdr.addWidget(ht, 1)
        lay.addLayout(hdr)

        card = Card("Card", theme=theme)
        cl = QVBoxLayout(card)
        cl.setContentsMargins(16, 14, 16, 14)
        cl.setSpacing(12)

        self.info_label = QLabel(l10n.bi("正在读取价格目录状态…", "Loading pricing feed status…"))
        self.info_label.setObjectName("Secondary")
        self.info_label.setWordWrap(True)
        cl.addWidget(self.info_label)

        cl.addWidget(make_hairline(theme))

        auto_row = QHBoxLayout()
        auto_txt = QVBoxLayout()
        auto_txt.setSpacing(2)
        at = QLabel(l10n.bi("自动增量同步价格基准", "Auto-sync Pricing Feed"))
        at.setObjectName("SectionTitle")
        asub = QLabel(l10n.bi("每 24 小时校验 ETag / SHA-256 同步公开模型费率", "Checks public model rates every 24h via ETag / SHA-256"))
        asub.setObjectName("Secondary")
        auto_txt.addWidget(at)
        auto_txt.addWidget(asub)
        auto_row.addLayout(auto_txt, 1)
        self.sw_auto = ToggleSwitch(theme=theme)
        self.sw_auto.toggled.connect(self._on_toggle_auto)
        auto_row.addWidget(self.sw_auto)
        cl.addLayout(auto_row)

        cl.addWidget(make_hairline(theme))

        btn_row = QHBoxLayout()
        btn_row.setSpacing(8)
        self.btn_sync_now = QPushButton(l10n.bi("立即检查更新", "Check & Sync Now"))
        self.btn_sync_now.setObjectName("PrimaryBtn")
        self.btn_sync_now.setCursor(Qt.PointingHandCursor)
        self.btn_sync_now.clicked.connect(self._on_sync_now)
        self.btn_revalue = QPushButton(l10n.bi("重估未计价历史记录", "Revalue Unpriced History"))
        self.btn_revalue.setCursor(Qt.PointingHandCursor)
        self.btn_revalue.clicked.connect(self._on_revalue_preview)
        btn_row.addWidget(self.btn_sync_now)
        btn_row.addWidget(self.btn_revalue)
        btn_row.addStretch(1)
        cl.addLayout(btn_row)
        lay.addWidget(card)

        self.result_label = QLabel("")
        self.result_label.setObjectName("Secondary")
        self.result_label.setWordWrap(True)
        self.result_label.setVisible(False)
        lay.addWidget(self.result_label)

        footer = QHBoxLayout()
        footer.addStretch(1)
        btn_close = QPushButton(l10n.bi("完成", "Done"))
        btn_close.setCursor(Qt.PointingHandCursor)
        btn_close.clicked.connect(self.accept)
        footer.addWidget(btn_close)
        lay.addLayout(footer)

        self._load_status()

    def _set_result(self, text: str) -> None:
        self.result_label.setText(text)
        self.result_label.setVisible(bool(text.strip()))

    def _load_status(self) -> None:
        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            if err or not res or not res.get("ok"):
                self.info_label.setText(str(err or (res or {}).get("error") or "Unavailable"))
                return
            st = res.get("status") or {}
            self.sw_auto.blockSignals(True)
            self.sw_auto.setChecked(bool(st.get("autoSyncEnabled", False)))
            self.sw_auto.blockSignals(False)
            ver = st.get("activeVersion") or st.get("version") or "--"
            src = st.get("activeSource") or st.get("source") or "bundled"
            checked = format_short_timestamp(st.get("lastCheckedAt")) or str(st.get("lastCheckedAt") or "--")
            self.info_label.setText(
                self.l10n.bi(
                    f"当前版本：{ver}  ·  来源：{src}  ·  最近检查：{checked}",
                    f"Version: {ver}  ·  Source: {src}  ·  Checked: {checked}",
                )
            )

        self.bridge.call_async({"command": "pricing_sync_status"}, _done)

    def _on_toggle_auto(self, checked: bool) -> None:
        self.bridge.call_async({"command": "pricing_sync_set", "enabled": checked}, lambda *_: None)

    def _on_sync_now(self) -> None:
        self.btn_sync_now.setEnabled(False)
        self._set_result(self.l10n.bi("正在拉取远端价格目录…", "Fetching remote pricing feed…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self.btn_sync_now.setEnabled(True)
            if err or not res or not res.get("ok"):
                self._set_result(str(err or (res or {}).get("error") or "Sync failed"))
                return
            self.changed = True
            self._set_result(str(res.get("message") or self.l10n.bi("价格目录已是最新。", "Pricing catalog up to date.")))
            self._load_status()

        self.bridge.call_async({"command": "pricing_sync_check"}, _done, timeout=25.0)

    def _on_revalue_preview(self) -> None:
        self.btn_revalue.setEnabled(False)
        self._set_result(self.l10n.bi("正在预估历史账本变更…", "Previewing ledger revaluation…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            self.btn_revalue.setEnabled(True)
            if err or not res or not res.get("ok"):
                self._set_result(str(err or (res or {}).get("error") or "Preview failed"))
                return
            preview = res.get("preview") or {}
            affected = int(preview.get("affectedEvents") or preview.get("changedCount") or 0)
            pid = str(preview.get("previewId") or "")
            if affected <= 0 or not pid:
                self._set_result(self.l10n.bi("所有历史记录均已按当前费率核算，无需重估。", "No historical records need revaluation."))
                return
            ans = QMessageBox.question(
                self,
                self.l10n.bi("确认重估历史费用", "Confirm Ledger Revaluation"),
                self.l10n.bi(f"将按最新权威费率重估 {affected} 条历史记录，确认应用？", f"Revalue {affected} historical events with latest rates?"),
                QMessageBox.Yes | QMessageBox.No,
            )
            if ans == QMessageBox.Yes:
                self.bridge.call_async(
                    {"command": "api_pricing_revalue", "mode": "unpriced_only", "confirm": True, "previewId": pid},
                    self._on_revalue_applied,
                    timeout=30.0,
                )

        self.bridge.call_async({"command": "api_pricing_revalue_preview", "mode": "unpriced_only"}, _done, timeout=25.0)

    def _on_revalue_applied(self, res: dict[str, Any] | None, err: Exception | None) -> None:
        if err or not res or not res.get("ok"):
            self._set_result(str(err or (res or {}).get("error") or "Revaluation failed"))
            return
        self.changed = True
        self._set_result(str(res.get("message") or self.l10n.bi("历史费用重估完成。", "Revaluation applied.")))


class UsageEventsDialog(QDialog):
    """Searchable, paginated request details sheet matching macOS UsageLogController."""

    def __init__(
        self,
        bridge: BackendBridge,
        l10n: L10n,
        theme: ThemeColors,
        icons: ModelIconProvider,
        period: str = "today",
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.bridge = bridge
        self.l10n = l10n
        self.theme = theme
        self.icons = icons
        self._period = period
        self._offset = 0
        self._limit = 25
        self._total = 0

        self.setWindowTitle(l10n.bi("请求明细", "Request Details"))
        self.setMinimumSize(640, 520)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(20, 18, 20, 18)
        lay.setSpacing(12)

        hdr = QHBoxLayout()
        t = QLabel(l10n.bi("请求明细", "Request Details"))
        t.setStyleSheet("font-size: 18px; font-weight: 700;")
        hdr.addWidget(t)
        hdr.addStretch(1)
        self.search_input = QLineEdit()
        self.search_input.setPlaceholderText(l10n.bi("筛选模型名称…", "Filter model…"))
        self.search_input.setFixedWidth(210)
        self.search_input.returnPressed.connect(self._reset_and_load)
        hdr.addWidget(self.search_input)
        btn_search = QPushButton(l10n.bi("搜索", "Search"))
        btn_search.setCursor(Qt.PointingHandCursor)
        btn_search.clicked.connect(self._reset_and_load)
        hdr.addWidget(btn_search)
        lay.addLayout(hdr)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        inner = QWidget()
        inner.setObjectName("PageBody")
        self.rows_lay = QVBoxLayout(inner)
        self.rows_lay.setContentsMargins(2, 2, 2, 2)
        self.rows_lay.setSpacing(8)
        self.rows_lay.addStretch(1)
        scroll.setWidget(inner)
        lay.addWidget(scroll, 1)

        footer = QHBoxLayout()
        self.lbl_page = QLabel("")
        self.lbl_page.setObjectName("Secondary")
        footer.addWidget(self.lbl_page)
        footer.addStretch(1)
        self.btn_prev = QPushButton(l10n.bi("上一页", "Previous"))
        self.btn_prev.clicked.connect(self._prev_page)
        self.btn_next = QPushButton(l10n.bi("下一页", "Next"))
        self.btn_next.clicked.connect(self._next_page)
        btn_done = QPushButton(l10n.bi("完成", "Done"))
        btn_done.setObjectName("PrimaryBtn")
        btn_done.clicked.connect(self.accept)
        footer.addWidget(self.btn_prev)
        footer.addWidget(self.btn_next)
        footer.addWidget(btn_done)
        lay.addLayout(footer)

        self._load()

    def _reset_and_load(self) -> None:
        self._offset = 0
        self._load()

    def _prev_page(self) -> None:
        self._offset = max(0, self._offset - self._limit)
        self._load()

    def _next_page(self) -> None:
        if self._offset + self._limit < self._total:
            self._offset += self._limit
            self._load()

    def _load(self) -> None:
        query = self.search_input.text().strip()
        self.lbl_page.setText(self.l10n.bi("加载中…", "Loading…"))

        def _done(res: dict[str, Any] | None, err: Exception | None) -> None:
            _clear_vbox(self.rows_lay)
            if err or not res or not res.get("ok"):
                lbl = QLabel(str(err or (res or {}).get("error") or "Failed"))
                lbl.setObjectName("Secondary")
                self.rows_lay.addWidget(lbl)
                self.rows_lay.addStretch(1)
                return
            rows = res.get("rows") or []
            self._total = int(res.get("total") or len(rows))
            if not rows:
                lbl = QLabel(self.l10n.bi("该时间范围内暂无请求记录。", "No usage events found."))
                lbl.setObjectName("Secondary")
                self.rows_lay.addWidget(lbl)
            else:
                for ev in rows:
                    card = Card("Card", theme=self.theme, shadow=False, radius=11)
                    hl = QHBoxLayout(card)
                    hl.setContentsMargins(12, 9, 12, 9)
                    hl.setSpacing(10)
                    model = str(ev.get("displayName") or ev.get("model") or "Model")
                    pm = self.icons.pixmap_for(model, 18, dark=self.theme.dark)
                    if pm:
                        il = QLabel()
                        il.setPixmap(pm)
                        il.setFixedSize(22, 22)
                        il.setAlignment(Qt.AlignCenter)
                        hl.addWidget(il)
                    left = QVBoxLayout()
                    left.setSpacing(2)
                    l1 = QLabel(model)
                    l1.setStyleSheet("font-size: 13px; font-weight: 600;")
                    ts = format_short_timestamp(ev.get("timestamp") or ev.get("time")) or str(ev.get("timestamp") or "")
                    inp = format_tokens(ev.get("promptTokens") or ev.get("input_tokens") or 0)
                    cac = format_tokens(ev.get("cachedTokens") or ev.get("cached_tokens") or 0)
                    outp = format_tokens(ev.get("candidatesTokens") or ev.get("output_tokens") or 0)
                    l2 = QLabel(f"{ts}  ·  {self.l10n.bi('输入', 'In')} {inp} · {self.l10n.bi('缓存', 'Cache')} {cac} · {self.l10n.bi('输出', 'Out')} {outp}")
                    l2.setObjectName("Secondary")
                    left.addWidget(l1)
                    left.addWidget(l2)
                    hl.addLayout(left, 1)

                    right = QVBoxLayout()
                    right.setSpacing(1)
                    r1 = QLabel(format_usd(ev.get("estimatedUsd") or ev.get("estimated_usd")))
                    r1.setStyleSheet("font-size: 13px; font-weight: 700;")
                    r1.setAlignment(Qt.AlignRight)
                    r2 = QLabel(f"{format_tokens(ev.get('totalTokens') or ev.get('total_tokens'))} Token")
                    r2.setObjectName("Secondary")
                    r2.setAlignment(Qt.AlignRight)
                    right.addWidget(r1)
                    right.addWidget(r2)
                    hl.addLayout(right)
                    self.rows_lay.addWidget(card)
            self.rows_lay.addStretch(1)
            start = self._offset + 1 if rows else 0
            end = self._offset + len(rows)
            self.lbl_page.setText(self.l10n.bi(f"第 {start}–{end} 条 / 共 {self._total} 条", f"{start}–{end} of {self._total}"))
            self.btn_prev.setEnabled(self._offset > 0)
            self.btn_next.setEnabled(self._offset + self._limit < self._total)

        self.bridge.call_async(
            {"command": "usage_events", "period": self._period, "query": query, "offset": self._offset, "limit": self._limit},
            _done,
            timeout=25.0,
        )
