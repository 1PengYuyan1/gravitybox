from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path

from PyQt5.QtGui import QColor, QPalette
from PyQt5.QtWidgets import QApplication


@dataclass(frozen=True)
class ThemeColors:
    dark: bool
    bg: str
    header_bg: str
    sidebar: str
    sidebar_hover: str
    sidebar_active_bg: str
    sidebar_active_fg: str
    sidebar_active_icon: str
    card: str
    subcard: str
    track: str
    border: str
    hairline: str
    text: str
    secondary: str
    tertiary: str
    blue: str
    blue_hover: str
    blue_soft: str
    blue_border: str
    green: str
    green_soft: str
    teal: str
    teal_soft: str
    amber: str
    amber_soft: str
    orange: str
    orange_soft: str
    red: str
    red_soft: str
    purple: str
    purple_soft: str
    indigo: str
    indigo_soft: str
    gray_soft: str
    btn_bg: str
    btn_hover: str
    btn_border: str
    seg_bg: str
    seg_active: str
    popover_bg: str
    popover_card: str
    popover_border: str
    shadow_rgba: tuple[int, int, int, int]


LIGHT = ThemeColors(
    dark=False,
    bg="#F5F6F9",
    header_bg="#FFFFFF",
    sidebar="#EBECEF",
    sidebar_hover="rgba(0, 0, 0, 12)",
    sidebar_active_bg="#D4E1F4",
    sidebar_active_fg="#0064DC",
    sidebar_active_icon="#0064DC",
    card="#FFFFFF",
    subcard="#F8F9FC",
    track="#E2E4EC",
    border="#E2E4EC",
    hairline="#EAECEF",
    text="#1D1D1F",
    secondary="#6E6E73",
    tertiary="#8E8E93",
    blue="#0068E6",
    blue_hover="#0058C7",
    blue_soft="rgba(0, 104, 230, 28)",
    blue_border="rgba(0, 104, 230, 96)",
    green="#1F8A4C",
    green_soft="rgba(31, 138, 76, 30)",
    teal="#0D9488",
    teal_soft="rgba(13, 148, 136, 30)",
    amber="#B45309",
    amber_soft="rgba(180, 83, 9, 30)",
    orange="#D97706",
    orange_soft="rgba(217, 119, 6, 32)",
    red="#C62828",
    red_soft="rgba(198, 40, 40, 28)",
    purple="#6D28D9",
    purple_soft="rgba(109, 40, 217, 30)",
    indigo="#4F46E5",
    indigo_soft="rgba(79, 70, 229, 30)",
    gray_soft="rgba(110, 110, 115, 28)",
    btn_bg="#F8F9FB",
    btn_hover="#EFF1F6",
    btn_border="#D8DCE5",
    seg_bg="#ECEEF3",
    seg_active="#FFFFFF",
    popover_bg="#E4E6EA",
    popover_card="#F7F8FA",
    popover_border="#CFD3DC",
    shadow_rgba=(14, 20, 38, 15),
)

DARK = ThemeColors(
    dark=True,
    bg="#1C1C1E",
    header_bg="#1E1E21",
    sidebar="#2A2A2D",
    sidebar_hover="rgba(255, 255, 255, 16)",
    sidebar_active_bg="#3A4B66",
    sidebar_active_fg="#FFFFFF",
    sidebar_active_icon="#3B96FF",
    card="#242428",
    subcard="#2B2B31",
    track="#3A3A40",
    border="#35353C",
    hairline="#313138",
    text="#F2F2F7",
    secondary="#98989F",
    tertiary="#6E6E75",
    blue="#0A84FF",
    blue_hover="#2392FF",
    blue_soft="rgba(10, 132, 255, 46)",
    blue_border="rgba(59, 130, 246, 132)",
    green="#30D158",
    green_soft="rgba(48, 209, 88, 44)",
    teal="#2DD4BF",
    teal_soft="rgba(45, 212, 191, 44)",
    amber="#FBBF24",
    amber_soft="rgba(251, 191, 36, 44)",
    orange="#F59E0B",
    orange_soft="rgba(245, 158, 11, 46)",
    red="#FB7185",
    red_soft="rgba(251, 113, 133, 44)",
    purple="#A78BFA",
    purple_soft="rgba(167, 139, 250, 46)",
    indigo="#818CF8",
    indigo_soft="rgba(129, 140, 248, 46)",
    gray_soft="rgba(152, 152, 159, 40)",
    btn_bg="#323238",
    btn_hover="#3C3C44",
    btn_border="#45454E",
    seg_bg="#2B2B30",
    seg_active="#3D3D45",
    popover_bg="#38383C",
    popover_card="#444449",
    popover_border="#54545B",
    shadow_rgba=(0, 0, 0, 72),
)


def detect_dark_mode(app: QApplication | None = None) -> bool:
    try:
        out = subprocess.check_output(
            ["gsettings", "get", "org.gnome.desktop.interface", "color-scheme"],
            stderr=subprocess.DEVNULL,
            timeout=0.8,
        ).decode("utf-8", errors="ignore").strip().lower()
        if "prefer-dark" in out:
            return True
        if "prefer-light" in out or "default" in out:
            return False
    except Exception:
        pass
    if app is not None:
        bg: QColor = app.palette().color(QPalette.Window)
        return bg.lightness() < 128
    return False


def resolve_theme(pref: str = "system", app: QApplication | None = None) -> ThemeColors:
    p = (pref or "system").strip().lower()
    if p == "dark":
        return DARK
    if p == "light":
        return LIGHT
    return DARK if detect_dark_mode(app) else LIGHT


def load_ui_preferences(state_dir: Path) -> dict[str, str]:
    path = state_dir / "ui-preferences.json"
    try:
        data = json.loads(path.read_text("utf-8"))
        if isinstance(data, dict):
            return {str(k): str(v) for k, v in data.items() if isinstance(v, str)}
    except Exception:
        pass
    return {}


def save_ui_preferences(state_dir: Path, updates: dict[str, str]) -> None:
    path = state_dir / "ui-preferences.json"
    try:
        state_dir.mkdir(parents=True, exist_ok=True)
        current = load_ui_preferences(state_dir)
        current.update(updates)
        path.write_text(json.dumps(current, indent=2, ensure_ascii=False) + "\n", "utf-8")
    except Exception:
        pass


def build_stylesheet(t: ThemeColors) -> str:
    scroll_handle = "rgba(255, 255, 255, 46)" if t.dark else "rgba(0, 0, 0, 40)"
    scroll_hover = "rgba(255, 255, 255, 76)" if t.dark else "rgba(0, 0, 0, 72)"
    menu_bg = "#2A2A2F" if t.dark else "#FFFFFF"
    menu_sel = t.blue
    input_bg = "#2C2C32" if t.dark else "#FFFFFF"
    return f"""
    QMainWindow, QDialog, QStackedWidget, QWidget#PageBody, QWidget#PageContainer {{
        background-color: {t.bg};
        color: {t.text};
        font-family: "Ubuntu", "Inter", "Noto Sans CJK SC", "PingFang SC", -apple-system, sans-serif;
        font-size: 13px;
    }}
    QScrollArea, QScrollArea > QWidget, QScrollArea > QWidget > QWidget {{
        background-color: {t.bg};
        border: none;
    }}
    QWidget {{
        color: {t.text};
    }}
    QLabel {{
        background: transparent;
    }}
    QFrame#Sidebar {{
        background-color: {t.sidebar};
        border-right: 1px solid {t.border};
    }}
    QFrame#PageHeader {{
        background-color: {t.header_bg};
        border-bottom: 1px solid {t.hairline};
    }}
    QFrame#Hairline {{
        background-color: {t.hairline};
        border: none;
        max-height: 1px;
        min-height: 1px;
    }}
    QFrame#WarnBanner {{
        background-color: {t.amber_soft};
        border: 1px solid {t.amber};
        border-radius: 14px;
    }}
    QFrame#DangerBanner {{
        background-color: {t.red_soft};
        border: 1px solid {t.red};
        border-radius: 14px;
    }}
    QLabel#PageTitle {{
        font-size: 21px;
        font-weight: 700;
        color: {t.text};
    }}
    QLabel#SectionHeading {{
        font-size: 12px;
        font-weight: 600;
        color: {t.secondary};
        padding-left: 2px;
    }}
    QLabel#SectionTitle {{
        font-size: 13px;
        font-weight: 600;
        color: {t.text};
    }}
    QLabel#MetricValue {{
        font-size: 28px;
        font-weight: 700;
        color: {t.text};
        padding-top: 2px;
        padding-bottom: 2px;
    }}
    QLabel#MetricValueMd {{
        font-size: 22px;
        font-weight: 700;
        color: {t.text};
    }}
    QLabel#Secondary {{
        color: {t.secondary};
        font-size: 12px;
    }}
    QLabel#Tertiary {{
        color: {t.tertiary};
        font-size: 11px;
    }}
    QPushButton {{
        background-color: {t.btn_bg};
        color: {t.text};
        border: 1px solid {t.btn_border};
        border-radius: 9px;
        padding: 5px 13px;
        font-size: 12px;
        font-weight: 500;
        min-height: 20px;
    }}
    QPushButton:hover {{
        background-color: {t.btn_hover};
        border-color: {t.blue_border};
    }}
    QPushButton:pressed {{
        background-color: {t.track};
    }}
    QPushButton:disabled {{
        color: {t.tertiary};
        background-color: {t.subcard};
        border-color: {t.hairline};
    }}
    QPushButton#PrimaryBtn {{
        background-color: {t.blue};
        color: #FFFFFF;
        border: 1px solid {t.blue};
        border-radius: 9px;
        padding: 5px 15px;
        font-size: 12px;
        font-weight: 600;
    }}
    QPushButton#PrimaryBtn:hover {{
        background-color: {t.blue_hover};
        border-color: {t.blue_hover};
    }}
    QPushButton#PrimaryBtn:disabled {{
        background-color: {t.blue_soft};
        color: {t.secondary};
        border-color: transparent;
    }}
    QPushButton#PillBtn {{
        background-color: {t.btn_bg};
        color: {t.text};
        border: 1px solid {t.btn_border};
        border-radius: 13px;
        padding: 4px 13px;
        font-size: 12px;
        font-weight: 500;
    }}
    QPushButton#PillBtn:hover {{
        background-color: {t.btn_hover};
        border-color: {t.blue_border};
    }}
    QPushButton#PrimaryPillBtn {{
        background-color: {t.blue};
        color: #FFFFFF;
        border: 1px solid {t.blue};
        border-radius: 13px;
        padding: 4px 14px;
        font-size: 12px;
        font-weight: 600;
    }}
    QPushButton#PrimaryPillBtn:hover {{
        background-color: {t.blue_hover};
    }}
    QPushButton#IconGhostBtn {{
        background-color: transparent;
        border: 1px solid transparent;
        border-radius: 7px;
        padding: 3px;
        min-height: 22px;
        min-width: 22px;
    }}
    QPushButton#IconGhostBtn:hover {{
        background-color: {t.sidebar_hover};
        border-color: {t.hairline};
    }}
    QPushButton#DangerBtn {{
        background-color: {t.red_soft};
        color: {t.red};
        border: 1px solid {t.red};
        border-radius: 9px;
    }}
    QPushButton#SidebarFooterBtn {{
        text-align: left;
        background-color: transparent;
        border: none;
        border-radius: 8px;
        padding: 7px 10px;
        font-size: 13px;
        font-weight: 500;
        color: {t.text};
    }}
    QPushButton#SidebarFooterBtn:hover {{
        background-color: {t.sidebar_hover};
    }}
    QComboBox, QLineEdit, QSpinBox, QTextEdit, QPlainTextEdit {{
        background-color: {input_bg};
        color: {t.text};
        border: 1px solid {t.btn_border};
        border-radius: 8px;
        padding: 4px 10px;
        font-size: 12px;
        min-height: 18px;
    }}
    QComboBox {{
        padding-right: 26px;
    }}
    QComboBox:hover, QLineEdit:hover, QSpinBox:hover {{
        border-color: {t.blue_border};
    }}
    QComboBox:focus, QLineEdit:focus, QSpinBox:focus {{
        border-color: {t.blue};
    }}
    QComboBox::drop-down {{
        border: none;
        width: 24px;
        background: transparent;
    }}
    QComboBox::down-arrow {{
        image: none;
        width: 0px;
        height: 0px;
    }}
    QComboBox QAbstractItemView {{
        background-color: {menu_bg};
        color: {t.text};
        border: 1px solid {t.border};
        border-radius: 8px;
        selection-background-color: {menu_sel};
        selection-color: #FFFFFF;
        padding: 4px;
        outline: 0;
    }}
    QMenu {{
        background-color: {menu_bg};
        color: {t.text};
        border: 1px solid {t.border};
        border-radius: 10px;
        padding: 5px;
    }}
    QMenu::item {{
        padding: 6px 14px;
        border-radius: 6px;
        font-size: 12px;
    }}
    QMenu::item:selected {{
        background-color: {menu_sel};
        color: #FFFFFF;
    }}
    QMenu::separator {{
        height: 1px;
        background: {t.hairline};
        margin: 4px 8px;
    }}
    QToolTip {{
        background-color: {"#2C2C32" if t.dark else "#1D1D1F"};
        color: #FFFFFF;
        border: 1px solid {"rgba(255,255,255,36)" if t.dark else "rgba(0,0,0,38)"};
        border-radius: 7px;
        padding: 4px 8px;
        font-size: 11px;
    }}
    QScrollBar:vertical {{
        background: transparent;
        width: 7px;
        margin: 3px 1px 3px 1px;
    }}
    QScrollBar::handle:vertical {{
        background: {scroll_handle};
        border-radius: 3px;
        min-height: 28px;
    }}
    QScrollBar::handle:vertical:hover {{
        background: {scroll_hover};
    }}
    QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{
        height: 0px;
    }}
    QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical {{
        background: transparent;
    }}
    """
