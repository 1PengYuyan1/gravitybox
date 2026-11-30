from __future__ import annotations

import math
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from PyQt5.QtCore import QPointF, QRectF, QSize, Qt, pyqtSignal
from PyQt5.QtGui import (
    QBrush,
    QColor,
    QFont,
    QFontMetrics,
    QLinearGradient,
    QPainter,
    QPainterPath,
    QPen,
    QPixmap,
)
from PyQt5.QtWidgets import (
    QAbstractButton,
    QComboBox,
    QFrame,
    QGraphicsDropShadowEffect,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QSizePolicy,
    QVBoxLayout,
    QWidget,
)

from .icons import IconBadge, svg_pixmap
from .l10n import L10n
from .paths import resolve_model_icons_dir
from .theme import ThemeColors

# ---------------------------------------------------------------------------
# Formatting & Presentation Helpers (matching native/Presentation.swift)
# ---------------------------------------------------------------------------

_THINKING_SUFFIX_RE = re.compile(
    r"(?:-(?:tiered|extra-high|extra-low|xhigh|extra|high|medium|low|minimal|thinking|max))+$",
    re.IGNORECASE,
)
_ZH_CD_UNIT_RE = re.compile(r"([0-9]+)\s*(天|小时|分钟|分|秒)")
_EN_CD_UNIT_RE = re.compile(r"([0-9]+)\s*(d|h|m|s)\b", re.IGNORECASE)


def format_tokens(count: int | float | None) -> str:
    value = max(0, int(round(float(count or 0))))
    if value < 1_000:
        return f"{value:,}"
    scale = 10.0 ** (math.floor(math.log10(float(value))) - 2)
    rounded = round(float(value) / scale) * scale
    if rounded >= 1e9:
        divisor, unit = 1e9, "B"
    elif rounded >= 1e6:
        divisor, unit = 1e6, "M"
    else:
        divisor, unit = 1e3, "K"
    scaled = rounded / divisor
    decimals = max(0, 2 - int(math.floor(math.log10(max(1e-9, scaled)))))
    num = f"{scaled:.{decimals}f}"
    if "." in num:
        num = num.rstrip("0").rstrip(".")
    return f"{num}{unit}"


def format_usd(amount: float | int | None) -> str:
    val = float(amount or 0.0)
    if not math.isfinite(val) or val <= 0:
        return "$0.00"
    if val < 0.001:
        return "<$0.001"
    if val < 0.01:
        return f"${val:.3f}"
    if val >= 1000:
        return f"${val:,.2f}"
    return f"${val:.2f}"


def format_int(value: int | float | None) -> str:
    return f"{int(round(float(value or 0))):,}"


def format_bytes(num_bytes: int | float | None) -> str:
    size = max(0.0, float(num_bytes or 0))
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024 or unit == "TB":
            if unit == "B":
                return f"{int(round(size))} B"
            if size >= 100:
                return f"{int(round(size))} {unit}"
            if size >= 10:
                return f"{size:.1f} {unit}".replace(".0 ", " ")
            return f"{size:.2f} {unit}".rstrip("0").rstrip(".")
        size /= 1024.0
    return "0 B"


def format_short_timestamp(ts: int | float | str | None, time_only: bool = False) -> str:
    if not ts:
        return ""
    try:
        if isinstance(ts, (int, float)):
            sec = float(ts)
            if sec <= 0:
                return ""
            if sec > 1e11:
                sec /= 1000.0
            dt = datetime.fromtimestamp(sec)
        else:
            raw = str(ts).strip()
            if not raw:
                return ""
            if raw.replace(".", "", 1).isdigit():
                sec = float(raw)
                if sec > 1e11:
                    sec /= 1000.0
                dt = datetime.fromtimestamp(sec)
            else:
                dt = datetime.fromisoformat(raw.replace("Z", "+00:00")).astimezone()
        return dt.strftime("%H:%M" if time_only else "%m-%d %H:%M")
    except Exception:
        return ""


def localize_countdown(raw: str, l10n: L10n) -> str:
    trimmed = (raw or "").strip()
    if not trimmed:
        return ""
    if not l10n.is_zh:
        if trimmed == "即将重置":
            return "Resetting soon"
        if trimmed in ("已过", "重置时间已过"):
            return "Overdue"
        matches = _ZH_CD_UNIT_RE.findall(trimmed)
        if matches:
            unit_map = {"天": "d", "小时": "h", "分钟": "m", "分": "m", "秒": "s"}
            dur = " ".join(f"{n}{unit_map.get(u, u)}" for n, u in matches)
            return f"Resets in {dur}" if "后重置" in trimmed else dur
        return trimmed

    if "resetting soon" in trimmed.lower():
        return "即将重置"
    if trimmed.lower() == "passed" or "overdue" in trimmed.lower():
        return "重置时间已过"
    if not any(ch in trimmed for ch in ("天", "小时", "分", "秒")):
        matches = _EN_CD_UNIT_RE.findall(trimmed)
        if matches:
            unit_map = {"d": "天", "h": "小时", "m": "分钟", "s": "秒"}
            dur = " ".join(f"{n} {unit_map.get(u.lower(), u)}" for n, u in matches)
            return f"{dur}后重置" if "reset" in trimmed.lower() else dur
    spaced = _ZH_CD_UNIT_RE.sub(lambda m: f"{m.group(1)} {'分钟' if m.group(2) == '分' else m.group(2)}", trimmed)
    return re.sub(r"(天|小时|分钟|秒)(?=[0-9])", r"\1 ", spaced)


def base_model_key(raw_model: str) -> str:
    trimmed = (raw_model or "").strip()
    if not trimmed or trimmed in ("未知模型", "Unknown Model"):
        return trimmed
    stripped = _THINKING_SUFFIX_RE.sub("", trimmed).strip()
    return stripped or trimmed


def fold_thinking_variants(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Port of ModelUsageFold.foldThinkingVariants() + sortByUsage() from Presentation.swift."""
    if not rows:
        return []
    order: list[str] = []
    buckets: dict[str, dict[str, Any]] = {}
    for item in rows:
        raw = str(item.get("displayName") or item.get("model") or item.get("name") or "").strip()
        folded = base_model_key(raw)
        key = folded.lower() if folded else f"__empty__:{len(order)}"
        t = int(item.get("totalTokens") or item.get("total_tokens") or 0)
        inp = int(item.get("promptTokens") or item.get("input_tokens") or 0)
        outp = int(item.get("candidatesTokens") or item.get("output_tokens") or 0)
        cac = int(item.get("cachedTokens") or item.get("cached_tokens") or 0)
        cw = int(item.get("cacheWriteTokens") or item.get("cache_write_tokens") or 0)
        req = int(item.get("requestCount") or item.get("request_count") or 0)
        usd = float(item.get("estimatedUsd") or item.get("estimated_usd") or 0.0)
        unpriced = int(item.get("unpricedTokens") or item.get("unpriced_tokens") or 0)
        item_partial = bool(item.get("partiallyPriced", False))
        raw_priced = item.get("priced")
        item_priced = bool(raw_priced) if raw_priced is not None else (usd > 0 or (unpriced == 0 and t > 0))
        eff_priced = item_priced or item_partial

        if key in buckets:
            b = buckets[key]
            b["total"] += t
            b["input"] += inp
            b["output"] += outp
            b["cached"] += cac
            b["cw"] += cw
            b["req"] += req
            b["usd"] += usd
            b["unpriced"] += unpriced
            b["any_priced"] = b["any_priced"] or eff_priced
            b["all_priced"] = b["all_priced"] and item_priced and not item_partial
            b["variant_count"] += 1
            if raw.lower() == folded.lower():
                b["row"]["model"] = raw
                b["row"]["displayName"] = raw
        else:
            order.append(key)
            seed = dict(item)
            if folded:
                seed["model"] = folded
                seed["displayName"] = folded
            buckets[key] = {
                "row": seed,
                "total": t,
                "input": inp,
                "output": outp,
                "cached": cac,
                "cw": cw,
                "req": req,
                "usd": usd,
                "unpriced": unpriced,
                "any_priced": eff_priced,
                "all_priced": item_priced and not item_partial,
                "variant_count": 1,
            }

    out: list[dict[str, Any]] = []
    for k in order:
        b = buckets[k]
        r = dict(b["row"])
        r["totalTokens"] = r["total_tokens"] = b["total"]
        r["promptTokens"] = r["input_tokens"] = b["input"]
        r["candidatesTokens"] = r["output_tokens"] = b["output"]
        r["cachedTokens"] = r["cached_tokens"] = b["cached"]
        r["cacheWriteTokens"] = r["cache_write_tokens"] = b["cw"]
        r["requestCount"] = r["request_count"] = b["req"]
        r["estimatedUsd"] = r["estimated_usd"] = b["usd"]
        r["unpricedTokens"] = r["unpriced_tokens"] = b["unpriced"]
        r["priced"] = b["all_priced"] and b["unpriced"] == 0
        r["partiallyPriced"] = b["any_priced"] and (not b["all_priced"] or b["unpriced"] > 0)
        r["variantCount"] = b["variant_count"]
        out.append(r)

    out.sort(
        key=lambda x: (
            int(x.get("totalTokens") or 0),
            float(x.get("estimatedUsd") or 0.0),
            int(x.get("requestCount") or 0),
        ),
        reverse=True,
    )
    return out


# ---------------------------------------------------------------------------
# Brand / Model Icons Provider
# ---------------------------------------------------------------------------


class ModelIconProvider:
    def __init__(self, resource_root: Path) -> None:
        self._dir = resolve_model_icons_dir(resource_root)
        self._cache: dict[tuple[str, int, int], QPixmap] = {}

    def brand_keys_for(self, name: str) -> list[str]:
        lower = (name or "").lower()
        keys: list[str] = []
        if "claude" in lower or "anthropic" in lower:
            keys.append("claude.png")
        if "gpt" in lower or "openai" in lower or "o1" in lower or "o3" in lower:
            keys.append("openai.png")
        if "gemini" in lower or "argon" in lower or "carbon" in lower or "neon" in lower or "google" in lower:
            keys.append("gemini.png")
        return keys

    def _load_key(self, key: str, size: int, dark: bool = False) -> QPixmap | None:
        dpr = 2
        cache_key = (key, size, 1 if (dark and key == "openai.png") else 0)
        if cache_key in self._cache:
            return self._cache[cache_key]
        path = self._dir / key
        if not path.is_file():
            return None
        pm = QPixmap(str(path))
        if pm.isNull():
            return None
        scaled = pm.scaled(size * dpr, size * dpr, Qt.KeepAspectRatio, Qt.SmoothTransformation)
        # OpenAI monochrome mark is dark black; tint light in dark mode for crisp legibility
        if dark and key == "openai.png":
            tinted = QPixmap(scaled.size())
            tinted.fill(Qt.transparent)
            p = QPainter(tinted)
            p.drawPixmap(0, 0, scaled)
            p.setCompositionMode(QPainter.CompositionMode_SourceIn)
            p.fillRect(tinted.rect(), QColor("#E5E7EB"))
            p.end()
            scaled = tinted
        scaled.setDevicePixelRatio(float(dpr))
        self._cache[cache_key] = scaled
        return scaled

    def pixmap_for(self, model_name: str, size: int = 16, dark: bool = False) -> QPixmap | None:
        keys = self.brand_keys_for(model_name)
        if not keys:
            return None
        return self._load_key(keys[0], size, dark=dark)

    def pixmaps_for(self, model_name: str, size: int = 15, dark: bool = False) -> list[QPixmap]:
        out: list[QPixmap] = []
        for k in self.brand_keys_for(model_name)[:2]:
            pm = self._load_key(k, size, dark=dark)
            if pm is not None:
                out.append(pm)
        return out


# ---------------------------------------------------------------------------
# Surfaces & Structural Primitives
# ---------------------------------------------------------------------------


def make_hairline(theme: ThemeColors | None = None) -> QFrame:
    line = QFrame()
    line.setObjectName("Hairline")
    line.setFrameShape(QFrame.NoFrame)
    line.setFixedHeight(1)
    if theme is not None:
        line.setStyleSheet(f"background-color: {theme.hairline}; border: none;")
    return line


class Card(QFrame):
    """Elevated surface matching macOS DesignCardBox with subtle specular top-bevel and soft drop shadow."""

    def __init__(
        self,
        object_name: str = "Card",
        theme: ThemeColors | None = None,
        highlighted: bool = False,
        shadow: bool = True,
        radius: int | None = None,
        popover: bool = False,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.setObjectName(object_name)
        self.setFrameShape(QFrame.NoFrame)
        self._theme = theme
        self._highlighted = highlighted
        self._popover = popover
        self._radius = radius if radius is not None else (11 if object_name == "SubCard" else 14)
        self._use_shadow = shadow and object_name == "Card" and not popover
        self.setAttribute(Qt.WA_TranslucentBackground, False)
        self._apply_shadow()

    def set_theme(self, theme: ThemeColors, highlighted: bool | None = None) -> None:
        self._theme = theme
        if highlighted is not None:
            self._highlighted = highlighted
        self._apply_shadow()
        self.update()

    def set_highlighted(self, highlighted: bool) -> None:
        if self._highlighted != highlighted:
            self._highlighted = highlighted
            self.update()

    def _apply_shadow(self) -> None:
        if not self._use_shadow or self._theme is None:
            self.setGraphicsEffect(None)
            return
        eff = QGraphicsDropShadowEffect(self)
        r, g, b, a = self._theme.shadow_rgba
        eff.setColor(QColor(r, g, b, a))
        eff.setBlurRadius(15 if not self._theme.dark else 16)
        eff.setOffset(0, 2)
        self.setGraphicsEffect(eff)

    def paintEvent(self, event: Any) -> None:
        name = self.objectName()
        if name in ("WarnBanner", "DangerBanner") or self._theme is None:
            super().paintEvent(event)
            return

        t = self._theme
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        rect = QRectF(0.5, 0.5, self.width() - 1.0, self.height() - 1.0)
        r = float(self._radius)
        path = QPainterPath()
        path.addRoundedRect(rect, r, r)

        if self._popover:
            fill = QColor(t.popover_card)
        elif name == "SubCard":
            fill = QColor(t.subcard)
        else:
            fill = QColor(t.card)
        p.fillPath(path, fill)

        # Specular top bevel inner highlight (matching Design.drawSpecularBevel)
        inner = rect.adjusted(0.8, 0.8, -0.8, -0.8)
        if inner.width() > 4 and inner.height() > 4:
            bevel_path = QPainterPath()
            bevel_path.addRoundedRect(inner, max(1.0, r - 0.8), max(1.0, r - 0.8))
            grad = QLinearGradient(inner.center().x(), inner.top(), inner.center().x(), inner.bottom())
            if t.dark:
                grad.setColorAt(0.0, QColor(255, 255, 255, 34))
                grad.setColorAt(0.45, QColor(255, 255, 255, 10))
                grad.setColorAt(1.0, QColor(255, 255, 255, 4))
            else:
                grad.setColorAt(0.0, QColor(255, 255, 255, 210))
                grad.setColorAt(0.45, QColor(255, 255, 255, 80))
                grad.setColorAt(1.0, QColor(255, 255, 255, 20))
            p.setPen(QPen(QBrush(grad), 0.8))
            p.drawPath(bevel_path)

        # Crisp outer border (or active blue highlight)
        if self._highlighted:
            border_color = QColor("#4A90E2" if not t.dark else "#3B82F6")
            border_color.setAlpha(210 if not t.dark else 195)
            p.setPen(QPen(border_color, 1.35))
        else:
            if self._popover:
                border_color = QColor(t.popover_border)
            else:
                border_color = QColor(255, 255, 255, 22) if t.dark else QColor(0, 0, 0, 18)
            p.setPen(QPen(border_color, 1.0))
        p.drawPath(path)


class ToggleSwitch(QAbstractButton):
    """Native macOS/iOS-style pill toggle switch (38x22)."""

    def __init__(self, theme: ThemeColors | None = None, checked: bool = False, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self._theme = theme
        self.setCheckable(True)
        self.setChecked(checked)
        self.setCursor(Qt.PointingHandCursor)
        self.setFixedSize(38, 22)

    def set_theme(self, theme: ThemeColors) -> None:
        self._theme = theme
        self.update()

    def sizeHint(self) -> QSize:
        return QSize(38, 22)

    def paintEvent(self, _event: Any) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        t = self._theme
        checked = self.isChecked()
        enabled = self.isEnabled()

        if checked:
            track = QColor(t.blue if t else "#007AFF")
            if not enabled:
                track.setAlpha(120)
        else:
            track = QColor("#48484F" if (t and t.dark) else "#D4D7DF")
            if not enabled:
                track.setAlpha(130)

        rect = QRectF(0.5, 0.5, self.width() - 1.0, self.height() - 1.0)
        radius = rect.height() / 2.0
        p.setBrush(track)
        border = QColor(0, 0, 0, 20) if not (t and t.dark) else QColor(255, 255, 255, 22)
        p.setPen(QPen(border, 0.8))
        p.drawRoundedRect(rect, radius, radius)

        knob_d = self.height() - 4.0
        knob_x = (self.width() - knob_d - 2.0) if checked else 2.0
        knob_rect = QRectF(knob_x, 2.0, knob_d, knob_d)

        # Subtle knob drop shadow
        shadow_rect = knob_rect.translated(0, 0.8)
        p.setPen(Qt.NoPen)
        p.setBrush(QColor(0, 0, 0, 38))
        p.drawEllipse(shadow_rect)

        p.setBrush(QColor("#FFFFFF" if enabled else "#EBECEF"))
        p.drawEllipse(knob_rect)


class SegmentedControl(QFrame):
    """macOS pill segmented control."""

    current_changed = pyqtSignal(int)

    def __init__(
        self,
        labels: list[str],
        theme: ThemeColors,
        selected: int = 0,
        compact: bool = False,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self._theme = theme
        self._labels = list(labels)
        self._selected = max(0, min(selected, max(0, len(labels) - 1)))
        self._compact = compact
        self._buttons: list[QPushButton] = []

        self.setSizePolicy(QSizePolicy.Preferred, QSizePolicy.Fixed)
        self._lay = QHBoxLayout(self)
        self._lay.setContentsMargins(3, 3, 3, 3)
        self._lay.setSpacing(2)

        for idx, text in enumerate(labels):
            btn = QPushButton(text)
            btn.setCursor(Qt.PointingHandCursor)
            btn.setFlat(True)
            btn.clicked.connect(lambda _c=False, i=idx: self.set_selected(i, emit=True))
            self._lay.addWidget(btn, 1)
            self._buttons.append(btn)

        self._apply_styles()

    def set_labels(self, labels: list[str]) -> None:
        self._labels = list(labels)
        for btn, lbl in zip(self._buttons, labels):
            btn.setText(lbl)

    def set_theme(self, theme: ThemeColors) -> None:
        self._theme = theme
        self._apply_styles()

    def selected_index(self) -> int:
        return self._selected

    def set_selected(self, index: int, emit: bool = False) -> None:
        if not self._buttons:
            return
        idx = max(0, min(index, len(self._buttons) - 1))
        changed = idx != self._selected
        self._selected = idx
        self._apply_styles()
        if emit and changed:
            self.current_changed.emit(idx)

    def _apply_styles(self) -> None:
        t = self._theme
        pad_v = 3 if self._compact else 4
        pad_h = 10 if self._compact else 13
        fs = 11 if self._compact else 12
        radius = 8 if self._compact else 9
        self.setStyleSheet(
            f"SegmentedControl {{ background-color: {t.seg_bg}; "
            f"border: 1px solid {t.hairline}; border-radius: {radius + 2}px; }}"
        )
        for idx, btn in enumerate(self._buttons):
            if idx == self._selected:
                btn.setStyleSheet(
                    f"QPushButton {{ background-color: {t.seg_active}; color: {t.text}; "
                    f"border: 1px solid {t.border}; border-radius: {radius}px; "
                    f"padding: {pad_v}px {pad_h}px; font-size: {fs}px; font-weight: 600; min-height: 16px; }}"
                )
            else:
                btn.setStyleSheet(
                    f"QPushButton {{ background-color: transparent; color: {t.secondary}; "
                    f"border: 1px solid transparent; border-radius: {radius}px; "
                    f"padding: {pad_v}px {pad_h}px; font-size: {fs}px; font-weight: 500; min-height: 16px; }}"
                    f"QPushButton:hover {{ color: {t.text}; }}"
                )


class PillBadge(QLabel):
    """Custom-painted rounded capsule badge so radius and borders are always crisp across all Qt styles."""

    def __init__(
        self,
        text: str = "",
        tone: str = "neutral",
        theme: ThemeColors | None = None,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(text, parent)
        self._tone = tone
        self._theme = theme
        self._bg_color = QColor(110, 110, 115, 28)
        self._fg_color = QColor("#6E6E73")
        self._border_color = QColor(0, 0, 0, 20)
        self.setAlignment(Qt.AlignCenter)
        self.setSizePolicy(QSizePolicy.Maximum, QSizePolicy.Fixed)
        self.setContentsMargins(9, 2, 9, 2)
        self.apply_tone(tone, theme)

    def apply_tone(self, tone: str, theme: ThemeColors | None = None) -> None:
        self._tone = tone
        if theme is not None:
            self._theme = theme
        t = self._theme
        if t is None:
            return
        fg_map = {
            "blue": t.blue,
            "tier": t.blue,
            "green": t.green,
            "amber": t.amber,
            "red": t.red,
            "purple": t.purple,
            "neutral": t.secondary,
        }
        fg_hex = fg_map.get(tone, t.secondary)
        self._fg_color = QColor(fg_hex)
        bg = QColor(fg_hex)
        bg.setAlpha(44 if t.dark else 26)
        self._bg_color = bg
        bdr = QColor(fg_hex)
        bdr.setAlpha(72 if tone in ("blue", "tier") else (38 if t.dark else 28))
        self._border_color = bdr
        self.setStyleSheet(f"background: transparent; color: {fg_hex}; font-size: 11px; font-weight: 600;")
        self.update()

    def sizeHint(self) -> QSize:
        sz = super().sizeHint()
        return QSize(max(28, sz.width() + 4), max(21, sz.height() + 2))

    def paintEvent(self, event: Any) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        rect = QRectF(0.5, 0.5, self.width() - 1.0, self.height() - 1.0)
        r = rect.height() / 2.0
        path = QPainterPath()
        path.addRoundedRect(rect, r, r)
        p.fillPath(path, self._bg_color)
        p.setPen(QPen(self._border_color, 0.9))
        p.drawPath(path)
        p.end()
        super().paintEvent(event)


class MacComboBox(QComboBox):
    """QComboBox with a crisp macOS-style double-chevron indicator on the right."""

    def __init__(self, theme: ThemeColors | None = None, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self._theme = theme
        self.setCursor(Qt.PointingHandCursor)

    def set_theme(self, theme: ThemeColors) -> None:
        self._theme = theme
        self.update()

    def paintEvent(self, event: Any) -> None:
        super().paintEvent(event)
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        col = QColor(self._theme.secondary if self._theme else "#6E6E73")
        p.setPen(QPen(col, 1.4, Qt.SolidLine, Qt.RoundCap, Qt.RoundJoin))
        cx = self.width() - 13.0
        cy = self.height() / 2.0
        # Up chevron
        p.drawLine(QPointF(cx - 3.0, cy - 2.0), QPointF(cx, cy - 4.8))
        p.drawLine(QPointF(cx, cy - 4.8), QPointF(cx + 3.0, cy - 2.0))
        # Down chevron
        p.drawLine(QPointF(cx - 3.0, cy + 2.0), QPointF(cx, cy + 4.8))
        p.drawLine(QPointF(cx, cy + 4.8), QPointF(cx + 3.0, cy + 2.0))


class ElidedLabel(QLabel):
    """Single-line label that elides overflow smoothly (default middle-elide for file paths)."""

    def __init__(
        self,
        text: str = "",
        mode: Qt.TextElideMode = Qt.ElideMiddle,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(text, parent)
        self._full_text = text
        self._mode = mode
        self.setSizePolicy(QSizePolicy.Ignored, QSizePolicy.Preferred)
        self.setMinimumWidth(60)
        self.setToolTip(text)

    def setText(self, text: str) -> None:  # noqa: N802
        self._full_text = text
        self.setToolTip(text)
        self._apply_elide()

    def resizeEvent(self, event: Any) -> None:
        super().resizeEvent(event)
        self._apply_elide()

    def _apply_elide(self) -> None:
        fm = self.fontMetrics()
        elided = fm.elidedText(self._full_text, self._mode, max(20, self.width() - 4))
        super().setText(elided)


def make_tier_badge(tier: str, theme: ThemeColors) -> PillBadge:
    clean = (tier or "FREE").strip().upper()
    if clean in ("PRO", "ULTRA", "ENTERPRISE", "TEAM", "PLUS"):
        return PillBadge(f"✦ {clean}", "tier", theme)
    return PillBadge(clean, "neutral", theme)


# ---------------------------------------------------------------------------
# Quota Bars & Dual-Cycle Quota Grid
# ---------------------------------------------------------------------------


class ProgressBarWidget(QWidget):
    """Smooth pill-shaped quota/share bar matching GravityBox Charts.swift TrackView."""

    def __init__(
        self,
        fraction: float | None = 0.0,
        theme: ThemeColors | None = None,
        height: int = 7,
        semantic_color: bool = True,
        stale: bool = False,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self._fraction = fraction
        self._theme = theme
        self._semantic = semantic_color
        self._stale = stale
        self.setFixedHeight(height)
        self.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Fixed)

    def set_value(
        self,
        fraction: float | None,
        theme: ThemeColors | None = None,
        stale: bool = False,
    ) -> None:
        self._fraction = fraction
        self._stale = stale
        if theme is not None:
            self._theme = theme
        self.update()

    def paintEvent(self, _event: Any) -> None:
        if self.width() <= 2 or self.height() <= 1:
            return
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        t = self._theme
        track_color = QColor(t.track if t else "#E2E4EC")
        radius = self.height() / 2.0
        track_rect = QRectF(0.5, 0.5, self.width() - 1.0, self.height() - 1.0)
        path = QPainterPath()
        path.addRoundedRect(track_rect, radius, radius)
        p.fillPath(path, track_color)
        hair = QColor(255, 255, 255, 14) if (t and t.dark) else QColor(0, 0, 0, 11)
        p.setPen(QPen(hair, 0.6))
        p.drawPath(path)

        if self._fraction is None:
            return
        frac = max(0.0, min(1.0, float(self._fraction)))
        if frac <= 0.0005:
            return

        if self._semantic:
            if frac <= 0.10:
                color = QColor(t.red if t else "#C62828")
            elif frac <= 0.20:
                color = QColor(t.amber if t else "#B45309")
            else:
                color = QColor(t.blue if t else "#0068E6")
        else:
            color = QColor(t.blue if t else "#0068E6")

        fill_w = max(float(self.height()), min(float(self.width()), self.width() * frac))
        p.setClipPath(path)
        grad = QLinearGradient(0, 0, fill_w, 0)
        start = QColor(color)
        end = QColor(color)
        if self._stale:
            start.setAlphaF(0.35)
            end.setAlphaF(0.45)
        else:
            start.setAlphaF(0.76)
            end.setAlphaF(1.0)
        grad.setColorAt(0.0, start)
        grad.setColorAt(1.0, end)
        fill_path = QPainterPath()
        fill_path.addRoundedRect(QRectF(0, 0, fill_w, self.height()), radius, radius)
        p.fillPath(fill_path, grad)


class QuotaBarRow(QWidget):
    """macOS QuotaBarView: Brand icon(s) + Title + Countdown + Colored Monospace % + Smooth Bar."""

    def __init__(
        self,
        title: str,
        percent: float | None,
        reset_text: str,
        theme: ThemeColors,
        icons: ModelIconProvider | None = None,
        icon_hint: str | None = None,
        stale: bool = False,
        compact: bool = False,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 1 if compact else 2, 0, 1 if compact else 2)
        lay.setSpacing(4 if compact else 5)

        top = QHBoxLayout()
        top.setContentsMargins(0, 0, 0, 0)
        top.setSpacing(5)

        if icons is not None:
            pms = icons.pixmaps_for(icon_hint if icon_hint is not None else title, size=14, dark=theme.dark)
            for pm in pms:
                il = QLabel()
                il.setPixmap(pm)
                il.setFixedSize(15, 15)
                il.setAlignment(Qt.AlignCenter)
                top.addWidget(il)

        lbl_title = QLabel(title)
        lbl_title.setStyleSheet(f"font-size: {'12px' if compact else '12px'}; font-weight: 500; color: {theme.text};")
        top.addWidget(lbl_title)
        top.addStretch(1)

        if reset_text:
            lbl_reset = QLabel(reset_text)
            lower = reset_text.lower()
            if any(k in lower for k in ("已过", "overdue", "exhausted", "passed")):
                r_color = theme.red
            elif stale or "即将" in reset_text or "soon" in lower:
                r_color = theme.amber
            else:
                r_color = theme.secondary
            lbl_reset.setStyleSheet(f"font-size: 11px; color: {r_color};")
            top.addWidget(lbl_reset)

        if percent is None:
            pct_str = "--"
            pct_color = theme.secondary
        else:
            p_int = max(0, min(100, int(round(percent))))
            pct_str = f"{p_int}%"
            if stale:
                pct_color = theme.amber
            elif p_int <= 10:
                pct_color = theme.red
            elif p_int <= 20:
                pct_color = theme.amber
            else:
                pct_color = theme.text

        lbl_pct = QLabel(pct_str)
        lbl_pct.setStyleSheet(
            f"font-size: {'12px' if compact else '13px'}; font-weight: 700; color: {pct_color}; min-width: 34px;"
        )
        lbl_pct.setAlignment(Qt.AlignRight | Qt.AlignVCenter)
        top.addWidget(lbl_pct)
        lay.addLayout(top)

        bar = ProgressBarWidget(
            (percent / 100.0) if percent is not None else None,
            theme,
            height=7,
            semantic_color=True,
            stale=stale,
        )
        lay.addWidget(bar)


def extract_quota_rows(
    acc: dict[str, Any],
    l10n: L10n,
) -> list[tuple[str, float | None, str, str, bool]]:
    """
    Extract ordered dual-cycle quota entries:
    returns list of (title, percent_0_100_or_None, reset_countdown, icon_hint, stale).
    Pairs 5h & Weekly consecutively so a 2-column grid aligns 5h left / Weekly right!
    """
    out: list[tuple[str, float | None, str, str, bool]] = []
    fw = acc.get("familyWindows") if isinstance(acc.get("familyWindows"), dict) else None

    def _win_from_fw(family_key: str, win_key: str) -> tuple[float | None, str, bool] | None:
        if not fw:
            return None
        fam = fw.get(family_key)
        if not isinstance(fam, dict):
            return None
        w = fam.get(win_key)
        if not isinstance(w, dict):
            return None
        known = bool(w.get("known", w.get("remaining") is not None))
        rem = w.get("remaining")
        pct = float(rem) * 100.0 if (known and isinstance(rem, (int, float))) else None
        cd = localize_countdown(str(w.get("resetCountdown") or w.get("reset_countdown") or ""), l10n)
        stale = bool(w.get("stale", False))
        return pct, cd, stale

    # 1. Gemini (5h + Weekly)
    g5_fw = _win_from_fw("gemini", "fiveHour")
    gw_fw = _win_from_fw("gemini", "weekly")
    g5_val = g5_fw[0] if g5_fw else (float(acc["geminiFiveHourRemaining"]) if acc.get("geminiFiveHourRemaining") is not None else None)
    g5_cd = g5_fw[1] if g5_fw else localize_countdown(str(acc.get("geminiFiveHourResetCountdown") or ""), l10n)
    g5_st = g5_fw[2] if g5_fw else False
    gw_val = gw_fw[0] if gw_fw else (float(acc["geminiWeeklyRemaining"]) if acc.get("geminiWeeklyRemaining") is not None else None)
    gw_cd = gw_fw[1] if gw_fw else localize_countdown(str(acc.get("geminiWeeklyResetCountdown") or ""), l10n)
    gw_st = gw_fw[2] if gw_fw else False

    if g5_val is not None or gw_val is not None:
        if g5_val is not None:
            out.append((l10n.bi("Gemini · 5 小时", "Gemini · 5h"), g5_val, g5_cd, "gemini", g5_st))
        if gw_val is not None:
            out.append((l10n.bi("Gemini · 每周", "Gemini · Weekly"), gw_val, gw_cd, "gemini", gw_st))

    # 2. Claude / GPT (5h + Weekly)
    c5_fw = _win_from_fw("claude", "fiveHour")
    cw_fw = _win_from_fw("claude", "weekly")
    c5_val = c5_fw[0] if c5_fw else (float(acc["claudeFiveHourRemaining"]) if acc.get("claudeFiveHourRemaining") is not None else None)
    c5_cd = c5_fw[1] if c5_fw else localize_countdown(str(acc.get("claudeFiveHourResetCountdown") or ""), l10n)
    c5_st = c5_fw[2] if c5_fw else False
    cw_val = cw_fw[0] if cw_fw else (float(acc["claudeWeeklyRemaining"]) if acc.get("claudeWeeklyRemaining") is not None else None)
    cw_cd = cw_fw[1] if cw_fw else localize_countdown(str(acc.get("claudeWeeklyResetCountdown") or ""), l10n)
    cw_st = cw_fw[2] if cw_fw else False

    if c5_val is not None or cw_val is not None:
        if c5_val is not None:
            out.append((l10n.bi("Claude/GPT · 5 小时", "Claude/GPT · 5h"), c5_val, c5_cd, "claude gpt", c5_st))
        if cw_val is not None:
            out.append((l10n.bi("Claude/GPT · 每周", "Claude/GPT · Weekly"), cw_val, cw_cd, "claude gpt", cw_st))

    # 3. Argon / Carbon / Standalone Models
    aw_fw = _win_from_fw("argon", "weekly")
    aw_val = aw_fw[0] if aw_fw else (float(acc["argonWeeklyRemaining"]) if acc.get("argonWeeklyRemaining") is not None else None)
    aw_cd = aw_fw[1] if aw_fw else localize_countdown(str(acc.get("argonWeeklyResetCountdown") or ""), l10n)
    aw_st = aw_fw[2] if aw_fw else False
    if aw_val is not None:
        out.append((l10n.bi("Gemini 4 Argon · 每周", "Gemini 4 Argon · Weekly"), aw_val, aw_cd, "gemini", aw_st))

    cw_c_fw = _win_from_fw("carbon", "weekly")
    cw_c_val = cw_c_fw[0] if cw_c_fw else (float(acc["carbonWeeklyRemaining"]) if acc.get("carbonWeeklyRemaining") is not None else None)
    cw_c_cd = cw_c_fw[1] if cw_c_fw else localize_countdown(str(acc.get("carbonWeeklyResetCountdown") or ""), l10n)
    cw_c_st = cw_c_fw[2] if cw_c_fw else False
    if cw_c_val is not None:
        out.append((l10n.bi("Gemini 4 Carbon · 每周", "Gemini 4 Carbon · Weekly"), cw_c_val, cw_c_cd, "gemini", cw_c_st))

    # Fallback to quotaGroups if still empty
    if not out:
        for grp in (acc.get("quotaGroups") or [])[:4]:
            gname = str(grp.get("display_name") or grp.get("label") or grp.get("name") or "Quota")
            buckets = grp.get("windows") or grp.get("buckets") or []
            for b in buckets[:2]:
                rem = b.get("remaining") if b.get("remaining") is not None else b.get("remaining_fraction")
                pct = float(rem) * 100.0 if isinstance(rem, (int, float)) else None
                win_lbl = str(b.get("label") or b.get("window") or b.get("period") or "")
                cd = localize_countdown(str(b.get("resetCountdown") or b.get("reset_countdown") or ""), l10n)
                title = f"{gname} · {win_lbl}" if win_lbl else gname
                out.append((title, pct, cd, gname, bool(b.get("stale", False))))

    return out


class DualCycleQuotaGrid(QWidget):
    """2-column dual-cycle quota bar grid matching macOS overview.png & accounts.png."""

    def __init__(
        self,
        acc: dict[str, Any],
        l10n: L10n,
        theme: ThemeColors,
        icons: ModelIconProvider | None = None,
        columns: int = 2,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(8)

        rows = extract_quota_rows(acc, l10n)
        if not rows:
            empty = QLabel(l10n.bi("暂无配额数据，点击右上角「刷新配额」获取。", "No quota data yet. Click Refresh Quota."))
            empty.setObjectName("Secondary")
            outer.addWidget(empty)
        else:
            grid = QGridLayout()
            grid.setContentsMargins(0, 2, 0, 2)
            grid.setHorizontalSpacing(18)
            grid.setVerticalSpacing(11)
            for idx, (title, pct, cd, hint, stale) in enumerate(rows):
                r_idx = idx // columns
                c_idx = idx % columns
                grid.addWidget(QuotaBarRow(title, pct, cd, theme, icons=icons, icon_hint=hint, stale=stale), r_idx, c_idx)
            for c_idx in range(columns):
                grid.setColumnStretch(c_idx, 1)
            outer.addLayout(grid)

        updated_ts = acc.get("quota_last_updated") or acc.get("quotaLastUpdated") or (acc.get("quota") or {}).get("last_updated")
        ts_str = format_short_timestamp(updated_ts, time_only=False)
        if ts_str:
            upd = QLabel(l10n.bi(f"更新于 {ts_str}", f"Updated {ts_str}"))
            upd.setObjectName("Secondary")
            outer.addWidget(upd)


# ---------------------------------------------------------------------------
# Bento KPI Tile
# ---------------------------------------------------------------------------


class MetricTile(Card):
    """macOS Bento KPI card with tinted IconBadge + title + bold 28px number + muted detail."""

    def __init__(
        self,
        title: str,
        value: str = "--",
        detail: str = "",
        icon_name: str = "sparkles",
        tone: str = "blue",
        theme: ThemeColors | None = None,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__("Card", theme=theme, parent=parent)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(16, 15, 16, 15)
        lay.setSpacing(6)

        top = QHBoxLayout()
        top.setContentsMargins(0, 0, 0, 0)
        top.setSpacing(7)
        self.icon_badge = IconBadge(icon_name, tone=tone, theme=theme, size=24, icon_size=13, radius=7)
        top.addWidget(self.icon_badge)
        self.title_label = QLabel(title)
        self.title_label.setObjectName("Secondary")
        self.title_label.setStyleSheet("font-size: 12px; font-weight: 500;")
        top.addWidget(self.title_label, 1)
        lay.addLayout(top)

        self.value_label = QLabel(value)
        self.value_label.setObjectName("MetricValue")
        lay.addWidget(self.value_label)

        self.detail_label = QLabel(detail)
        self.detail_label.setObjectName("Secondary")
        self.detail_label.setWordWrap(True)
        lay.addWidget(self.detail_label)

    def set_theme(self, theme: ThemeColors, highlighted: bool | None = None) -> None:
        super().set_theme(theme, highlighted)
        self.icon_badge.set_theme(theme)

    def set_data(self, title: str, value: str, detail: str) -> None:
        self.title_label.setText(title)
        self.value_label.setText(value)
        self.detail_label.setText(detail)


# ---------------------------------------------------------------------------
# Charts: UsageTrendChartView + ModelDonutChartView + CacheTrack + StorageBar
# ---------------------------------------------------------------------------


class BarTrendChart(QWidget):
    """CoreGraphics-fidelity bar trend chart matching UsageTrendChartView in Charts.swift."""

    point_hovered = pyqtSignal(object)  # emits dict(label, tooltip_label, value, detail, is_future) or None

    def __init__(
        self,
        theme: ThemeColors,
        compact: bool = False,
        value_formatter: Any = None,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self._theme = theme
        self._compact = compact
        self._fmt = value_formatter or format_tokens
        # Each point: (x_label, value, tooltip_label, detail_str, is_future)
        self._points: list[tuple[str, float, str, str, bool]] = []
        self._hover_idx: int = -1
        self.setMinimumHeight(105 if compact else 150)
        self.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Expanding)
        self.setMouseTracking(True)

    def set_theme(self, theme: ThemeColors) -> None:
        self._theme = theme
        self.update()

    def set_points(
        self,
        points: list[tuple[Any, ...]],
        theme: ThemeColors | None = None,
        value_formatter: Any = None,
    ) -> None:
        normalized: list[tuple[str, float, str, str, bool]] = []
        for pt in points:
            if len(pt) >= 5:
                normalized.append((str(pt[0]), float(pt[1]), str(pt[2]), str(pt[3]), bool(pt[4])))
            elif len(pt) == 3:
                normalized.append((str(pt[0]), float(pt[1]), str(pt[0]), str(pt[2]), False))
        self._points = normalized
        if theme is not None:
            self._theme = theme
        if value_formatter is not None:
            self._fmt = value_formatter
        self._hover_idx = -1
        self.update()

    def _chart_geometry(self) -> tuple[float, float, float, float, float, float]:
        left = 44.0 if self._compact else 48.0
        right = 8.0
        top = 14.0 if self._compact else 18.0
        bottom = 22.0
        cw = max(20.0, self.width() - left - right)
        ch = max(24.0, self.height() - top - bottom)
        return left, right, top, bottom, cw, ch

    def mouseMoveEvent(self, event: Any) -> None:
        if not self._points:
            return
        left, _right, _top, _bottom, cw, _ch = self._chart_geometry()
        n = len(self._points)
        idx = int(math.floor((event.x() - left) / (cw / max(1, n))))
        if 0 <= idx < n:
            if idx != self._hover_idx:
                self._hover_idx = idx
                self.update()
                lbl, val, tip_lbl, detail, is_fut = self._points[idx]
                self.point_hovered.emit(
                    {"label": lbl, "tooltip_label": tip_lbl, "value": val, "detail": detail, "is_future": is_fut}
                )
        else:
            if self._hover_idx != -1:
                self._hover_idx = -1
                self.update()
                self.point_hovered.emit(None)

    def leaveEvent(self, _event: Any) -> None:
        if self._hover_idx != -1:
            self._hover_idx = -1
            self.update()
            self.point_hovered.emit(None)

    def paintEvent(self, _event: Any) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        t = self._theme
        left, right, top, bottom, cw, ch = self._chart_geometry()
        base_y = top + ch

        # Solid baseline
        base_pen = QPen(QColor(255, 255, 255, 42) if t.dark else QColor(0, 0, 0, 42), 1.0)
        p.setPen(base_pen)
        p.drawLine(QPointF(left, base_y), QPointF(left + cw, base_y))

        axis_font = QFont()
        axis_font.setPointSizeF(8.5)
        p.setFont(axis_font)
        fm = QFontMetrics(axis_font)

        if not self._points:
            p.setPen(QColor(t.secondary))
            p.drawText(QRectF(left, top, cw, ch), Qt.AlignCenter, "--")
            return

        max_val = max((pt[1] for pt in self._points), default=0.0)
        if max_val <= 0:
            p.setPen(QColor(t.secondary))
            p.drawText(QRectF(left, top, cw, ch), Qt.AlignCenter, "0")
            return

        # Y-axis labels & dashed reference gridlines (0, 50% if tall enough, Peak)
        grid_color = QColor(255, 255, 255, 18) if t.dark else QColor(0, 0, 0, 20)
        dash_pen = QPen(grid_color, 0.85, Qt.CustomDashLine)
        dash_pen.setDashPattern([3.0, 4.0])

        peak_str = self._fmt(max_val)
        p.setPen(QColor(t.secondary))
        p.drawText(QRectF(0, top - 6, left - 8, 16), Qt.AlignRight | Qt.AlignVCenter, peak_str)
        p.drawText(QRectF(0, base_y - 8, left - 8, 16), Qt.AlignRight | Qt.AlignVCenter, "0")

        p.setPen(dash_pen)
        p.drawLine(QPointF(left, top), QPointF(left + cw, top))

        if ch >= 82 and max_val >= 2:
            mid_y = round((top + base_y) / 2.0)
            mid_str = self._fmt(max_val / 2.0)
            p.setPen(QColor(t.secondary))
            p.drawText(QRectF(0, mid_y - 8, left - 8, 16), Qt.AlignRight | Qt.AlignVCenter, mid_str)
            p.setPen(dash_pen)
            p.drawLine(QPointF(left, mid_y), QPointF(left + cw, mid_y))

        n = len(self._points)
        slot_w = cw / max(1, n)
        bar_w = min(20.0 if not self._compact else 13.0, max(4.0, slot_w * 0.58))

        if cw < 300:
            step = 6 if n > 16 else (4 if n > 8 else 2)
        elif cw < 460:
            step = 4 if n > 16 else (2 if n > 8 else 1)
        else:
            step = 3 if n > 16 else (2 if n > 8 else 1)

        base_slot_color = QColor(255, 255, 255, 26) if t.dark else QColor(0, 0, 0, 20)
        hover_col_color = QColor(255, 255, 255, 18) if t.dark else QColor(0, 0, 0, 12)

        last_label_right = -999.0
        for i, (label, val, _tip_lbl, _detail, is_fut) in enumerate(self._points):
            cx = left + (i + 0.5) * slot_w
            bx = cx - bar_w / 2.0
            hovered = i == self._hover_idx

            if hovered and not is_fut:
                p.setPen(Qt.NoPen)
                p.setBrush(hover_col_color)
                p.drawRoundedRect(QRectF(cx - slot_w * 0.44, top, slot_w * 0.88, ch), 4, 4)

            # Subtle flat gray base slot for 0-value non-future hours (matching overview.png)
            if not is_fut:
                slot_path = QPainterPath()
                slot_path.addRoundedRect(QRectF(bx, base_y - 3.2, bar_w, 2.6), 1.3, 1.3)
                p.fillPath(slot_path, base_slot_color)

            if not is_fut and val > 0:
                ratio = max(0.06, min(1.0, val / max_val))
                bh = max(4.0, ch * ratio)
                by = base_y - bh - 0.5
                r = min(3.5, bar_w / 2.0)

                bar_path = QPainterPath()
                bar_path.moveTo(bx, base_y - 0.5)
                bar_path.lineTo(bx, by + r)
                bar_path.quadTo(bx, by, bx + r, by)
                bar_path.lineTo(bx + bar_w - r, by)
                bar_path.quadTo(bx + bar_w, by, bx + bar_w, by + r)
                bar_path.lineTo(bx + bar_w, base_y - 0.5)
                bar_path.closeSubpath()

                grad = QLinearGradient(bx, by, bx, base_y)
                top_c = QColor("#2E8FFF" if t.dark else "#2B80F5")
                bot_c = QColor("#0070E8" if t.dark else "#1362DA")
                if hovered:
                    top_c = top_c.lighter(115)
                    bot_c = bot_c.lighter(108)
                grad.setColorAt(0.0, top_c)
                grad.setColorAt(1.0, bot_c)
                p.fillPath(bar_path, grad)

            # X-axis labels with anti-collision guard
            is_step = (i % step == 0)
            is_last = (i == n - 1)
            is_near_last = (n - 1 - i < max(1, step // 2))
            if (is_step and not is_near_last) or (is_last and not is_step):
                lw = float(fm.horizontalAdvance(label))
                dx = max(left - 4.0, min(self.width() - lw - 2.0, cx - lw / 2.0))
                if dx >= last_label_right + 8.0:
                    p.setPen(QColor(t.secondary))
                    p.drawText(QRectF(dx, base_y + 4, lw + 2, 16), Qt.AlignCenter, label)
                    last_label_right = dx + lw

        # Floating hover pill capsule above the active bar (matching Charts.swift lines 726-755)
        if 0 <= self._hover_idx < n:
            lbl, val, _tip_lbl, _detail, is_fut = self._points[self._hover_idx]
            cx = left + (self._hover_idx + 0.5) * slot_w
            ratio = max(0.06, min(1.0, val / max_val)) if (not is_fut and val > 0) else 0.0
            bh = ch * ratio
            cap_text = "--" if is_fut else self._fmt(val)
            cap_font = QFont()
            cap_font.setPointSizeF(9.0)
            cap_font.setBold(True)
            p.setFont(cap_font)
            cfm = QFontMetrics(cap_font)
            cap_w = float(cfm.horizontalAdvance(cap_text)) + 14.0
            cap_h = 20.0
            cap_x = max(left, min(left + cw - cap_w, cx - cap_w / 2.0))
            cap_y = max(2.0, min(base_y - cap_h - 6.0, base_y - bh - cap_h - 6.0))
            cap_rect = QRectF(cap_x, cap_y, cap_w, cap_h)
            p.setBrush(QColor(44, 44, 50, 240) if t.dark else QColor(29, 29, 31, 228))
            p.setPen(QPen(QColor(255, 255, 255, 42) if t.dark else QColor(0, 0, 0, 25), 0.7))
            p.drawRoundedRect(cap_rect, cap_h / 2.0, cap_h / 2.0)
            p.setPen(QColor("#FFFFFF"))
            p.drawText(cap_rect, Qt.AlignCenter, cap_text)


DONUT_PALETTE_LIGHT = ["#2563EB", "#0D9488", "#7C3AED", "#D97706", "#4F46E5", "#DB2777"]
DONUT_PALETTE_DARK = ["#3B82F6", "#2DD4BF", "#A78BFA", "#FBBF24", "#818CF8", "#F472B6"]


class ModelDonutChart(QWidget):
    """Multi-segment donut chart matching ModelDonutChartView in Charts.swift."""

    def __init__(self, theme: ThemeColors, caption: str = "", parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self._theme = theme
        self._caption = caption
        self._total_usd = 0.0
        # Each slice: (name, usd, color_hex)
        self._slices: list[tuple[str, float, str]] = []
        self._hover_idx: int = -1
        self.setFixedSize(116, 116)
        self.setMouseTracking(True)

    def set_data(
        self,
        slices: list[tuple[str, float, str]],
        total_usd: float,
        caption: str,
        theme: ThemeColors | None = None,
    ) -> None:
        self._slices = [s for s in slices if s[1] > 0]
        self._total_usd = float(total_usd or 0.0)
        self._caption = caption
        if theme is not None:
            self._theme = theme
        self._hover_idx = -1
        self.update()

    def set_theme(self, theme: ThemeColors) -> None:
        self._theme = theme
        self.update()

    def _compute_angles(self) -> list[tuple[float, float]]:
        valid = self._slices
        total = sum(s[1] for s in valid)
        if not valid or total <= 0:
            return []
        if len(valid) == 1:
            return [(0.0, 360.0)]
        n = len(valid)
        gap = 3.5
        min_sweep = 3.0
        avail = max(n * min_sweep, 360.0 - gap * n)
        sweeps = [(s[1] / total) * avail for s in valid]
        fixed = [False] * n
        for _ in range(n):
            deficit = 0.0
            flex = 0.0
            for i in range(n):
                if not fixed[i]:
                    if sweeps[i] < min_sweep:
                        deficit += min_sweep - sweeps[i]
                        sweeps[i] = min_sweep
                        fixed[i] = True
                    else:
                        flex += sweeps[i]
            if deficit <= 1e-4 or flex <= 1e-4:
                break
            scale = max(0.0, (flex - deficit) / flex)
            for i in range(n):
                if not fixed[i]:
                    sweeps[i] *= scale
        cursor = 0.0
        out: list[tuple[float, float]] = []
        for sw in sweeps:
            out.append((cursor, sw))
            cursor += sw + gap
        return out

    def mouseMoveEvent(self, event: Any) -> None:
        cx, cy = self.width() / 2.0, self.height() / 2.0
        dx, dy = event.x() - cx, event.y() - cy
        dist = math.hypot(dx, dy)
        rad = min(self.width(), self.height()) / 2.0 - 11.0
        if not self._slices or not (rad - 12 <= dist <= rad + 12):
            if self._hover_idx != -1:
                self._hover_idx = -1
                self.update()
            return
        # Clockwise angle from top (12 o'clock)
        deg = math.degrees(math.atan2(dy, dx)) + 90.0
        if deg < 0:
            deg += 360.0
        angles = self._compute_angles()
        hit = -1
        for i, (start, sw) in enumerate(angles):
            if start - 1.5 <= deg <= start + sw + 1.5:
                hit = i
                break
        if hit != self._hover_idx:
            self._hover_idx = hit
            self.update()

    def leaveEvent(self, _event: Any) -> None:
        if self._hover_idx != -1:
            self._hover_idx = -1
            self.update()

    def paintEvent(self, _event: Any) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        t = self._theme
        side = min(self.width(), self.height())
        stroke = 9.5
        margin = 10.0
        arc_rect = QRectF(margin, margin, side - 2 * margin, side - 2 * margin)

        # Background track ring
        track_pen = QPen(QColor(t.track), stroke, Qt.SolidLine, Qt.FlatCap)
        p.setPen(track_pen)
        p.drawEllipse(arc_rect)

        angles = self._compute_angles()
        for i, ((_name, _usd, col), (start_cw, sweep)) in enumerate(zip(self._slices, angles)):
            w = stroke + (2.0 if i == self._hover_idx else 0.0)
            c = QColor(col)
            if self._hover_idx >= 0 and i != self._hover_idx:
                c.setAlphaF(0.45)
            pen = QPen(c, w, Qt.SolidLine, Qt.FlatCap)
            p.setPen(pen)
            # Qt drawArc uses 1/16th deg, counter-clockwise from 3 o'clock (0 deg).
            # 12 o'clock is 90 deg; clockwise sweep is negative!
            qt_start = int(round((90.0 - start_cw) * 16.0))
            qt_span = int(round(-sweep * 16.0))
            p.drawArc(arc_rect, qt_start, qt_span)

        # Center text
        if 0 <= self._hover_idx < len(self._slices):
            name, usd, _col = self._slices[self._hover_idx]
            total = sum(s[1] for s in self._slices) or 1.0
            pct = int(round((usd / total) * 100))
            main_txt = format_usd(usd)
            sub_txt = f"{pct}%"
        else:
            main_txt = format_usd(self._total_usd)
            sub_txt = self._caption

        val_font = QFont()
        val_font.setPointSizeF(11.5 if len(main_txt) <= 7 else 10.0)
        val_font.setBold(True)
        p.setFont(val_font)
        p.setPen(QColor(t.text))
        p.drawText(QRectF(14, side * 0.30, side - 28, 24), Qt.AlignCenter, main_txt)

        sub_font = QFont()
        sub_font.setPointSizeF(8.5)
        p.setFont(sub_font)
        p.setPen(QColor(t.secondary))
        p.drawText(QRectF(14, side * 0.54, side - 28, 18), Qt.AlignCenter, sub_txt)


class CacheTrackBar(QWidget):
    """Blue cache-hit progress bar with 0% and 100% micro-labels below (matching usage.png)."""

    def __init__(self, theme: ThemeColors, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self._theme = theme
        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(4)
        self.bar = ProgressBarWidget(0.0, theme, height=7, semantic_color=False)
        lay.addWidget(self.bar)
        labels = QHBoxLayout()
        labels.setContentsMargins(0, 0, 0, 0)
        self.lbl_0 = QLabel("0%")
        self.lbl_0.setObjectName("Tertiary")
        self.lbl_100 = QLabel("100%")
        self.lbl_100.setObjectName("Tertiary")
        labels.addWidget(self.lbl_0)
        labels.addStretch(1)
        labels.addWidget(self.lbl_100)
        lay.addLayout(labels)

    def set_percent(self, percent: float, theme: ThemeColors | None = None) -> None:
        if theme is not None:
            self._theme = theme
        self.bar.set_value(max(0.0, min(1.0, float(percent) / 100.0)), self._theme)


class StorageCompositionBar(QWidget):
    """3-segment stacked storage bar (Runtime Cache blue / Logs orange / Protected Core gray)."""

    def __init__(self, theme: ThemeColors, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self._theme = theme
        self._runtime = 0
        self._logs = 0
        self._protected = 0
        self.setFixedHeight(9)
        self.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Fixed)

    def set_values(self, runtime_bytes: int, logs_bytes: int, protected_bytes: int, theme: ThemeColors | None = None) -> None:
        self._runtime = max(0, int(runtime_bytes))
        self._logs = max(0, int(logs_bytes))
        self._protected = max(0, int(protected_bytes))
        if theme is not None:
            self._theme = theme
        self.update()

    def paintEvent(self, _event: Any) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        t = self._theme
        w, h = float(self.width()), float(self.height())
        r = h / 2.0
        track = QPainterPath()
        track.addRoundedRect(QRectF(0, 0, w, h), r, r)
        p.fillPath(track, QColor(t.track))

        total = self._runtime + self._logs + self._protected
        if total <= 0:
            return
        segs = [
            (self._runtime, QColor(t.blue)),
            (self._logs, QColor(t.orange)),
            (self._protected, QColor("#7C7E87" if t.dark else "#B3B6BF")),
        ]
        active = [(v, c) for v, c in segs if v > 0]
        gap = 2.0
        avail = max(1.0, w - gap * max(0, len(active) - 1))
        p.setClipPath(track)
        x = 0.0
        for idx, (val, col) in enumerate(active):
            sw = max(6.0, avail * (val / total))
            if idx == len(active) - 1:
                sw = max(0.0, w - x)
            p.fillRect(QRectF(x, 0, sw, h), col)
            x += sw + gap
