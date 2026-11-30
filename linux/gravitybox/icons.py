from __future__ import annotations

from pathlib import Path

from PyQt5.QtCore import QByteArray, QRectF, Qt
from PyQt5.QtGui import QColor, QIcon, QImage, QPainter, QPainterPath, QPixmap
from PyQt5.QtSvg import QSvgRenderer
from PyQt5.QtWidgets import QWidget

from .theme import ThemeColors

# Clean SF-Symbol-inspired 24x24 vector icons rendered via PyQt5.QtSvg.
_SVG_PATHS: dict[str, str] = {
    "overview": (
        '<rect x="3" y="3" width="7.5" height="7.5" rx="2" fill="none" stroke="{c}" stroke-width="1.9"/>'
        '<rect x="13.5" y="3" width="7.5" height="7.5" rx="2" fill="none" stroke="{c}" stroke-width="1.9"/>'
        '<rect x="3" y="13.5" width="7.5" height="7.5" rx="2" fill="none" stroke="{c}" stroke-width="1.9"/>'
        '<rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" fill="none" stroke="{c}" stroke-width="1.9"/>'
    ),
    "overview_solid": (
        '<rect x="3" y="3" width="7.5" height="7.5" rx="2" fill="{c}"/>'
        '<rect x="13.5" y="3" width="7.5" height="7.5" rx="2" fill="{c}"/>'
        '<rect x="3" y="13.5" width="7.5" height="7.5" rx="2" fill="{c}"/>'
        '<rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" fill="{c}"/>'
    ),
    "accounts": (
        '<circle cx="9.2" cy="8" r="3.2" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<path d="M3.2 19.2c0-3.1 2.7-5.2 6-5.2s6 2.1 6 5.2" fill="none" stroke="{c}" stroke-width="1.85" stroke-linecap="round"/>'
        '<circle cx="16.4" cy="9.2" r="2.4" fill="none" stroke="{c}" stroke-width="1.75"/>'
        '<path d="M16.2 14.3c2.4.2 4.6 1.7 4.6 4.4" fill="none" stroke="{c}" stroke-width="1.75" stroke-linecap="round"/>'
    ),
    "accounts_solid": (
        '<circle cx="9.2" cy="7.8" r="3.3" fill="{c}"/>'
        '<path d="M3 19.4c0-3.3 2.8-5.4 6.2-5.4s6.2 2.1 6.2 5.4v.6H3z" fill="{c}"/>'
        '<circle cx="16.6" cy="9.1" r="2.5" fill="{c}"/>'
        '<path d="M16.1 14.1c2.8.2 4.9 1.9 4.9 4.7v.6h-4.3c-.1-1.9-.9-3.6-2.1-4.8.5-.3 1-.5 1.5-.5z" fill="{c}"/>'
    ),
    "usage": (
        '<rect x="4" y="12.5" width="3.8" height="7.5" rx="1.4" fill="none" stroke="{c}" stroke-width="1.8"/>'
        '<rect x="10.1" y="8.2" width="3.8" height="11.8" rx="1.4" fill="none" stroke="{c}" stroke-width="1.8"/>'
        '<rect x="16.2" y="4.2" width="3.8" height="15.8" rx="1.4" fill="none" stroke="{c}" stroke-width="1.8"/>'
    ),
    "usage_solid": (
        '<rect x="3.8" y="12.2" width="4.2" height="8" rx="1.5" fill="{c}"/>'
        '<rect x="9.9" y="8" width="4.2" height="12.2" rx="1.5" fill="{c}"/>'
        '<rect x="16" y="4" width="4.2" height="16.2" rx="1.5" fill="{c}"/>'
    ),
    "settings": (
        '<circle cx="12" cy="12" r="3.1" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" '
        'fill="none" stroke="{c}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "about": (
        '<circle cx="12" cy="12" r="8.6" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<line x1="12" y1="11" x2="12" y2="16.2" stroke="{c}" stroke-width="2" stroke-linecap="round"/>'
        '<circle cx="12" cy="8.1" r="1.15" fill="{c}"/>'
    ),
    "about_solid": (
        '<circle cx="12" cy="12" r="9.2" fill="{c}"/>'
        '<line x1="12" y1="10.8" x2="12" y2="16.4" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>'
        '<circle cx="12" cy="7.8" r="1.25" fill="#FFFFFF"/>'
    ),
    "external_box": (
        '<rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="{c}" stroke-width="1.8"/>'
        '<path d="M9.5 14.5L15 9M10.5 9H15v4.5" fill="none" stroke="{c}" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "sparkles": (
        '<path d="M12 3.2l1.8 5.2L19 10.2l-5.2 1.8-1.8 5.2-1.8-5.2L5 10.2l5.2-1.8z" fill="{c}"/>'
        '<path d="M18.2 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" fill="{c}"/>'
    ),
    "dollar_circle": (
        '<circle cx="12" cy="12" r="8.8" fill="none" stroke="{c}" stroke-width="1.9"/>'
        '<path d="M12 7.2v9.6M14.7 9.7c0-1.1-1.2-1.8-2.7-1.8s-2.6.7-2.6 1.7c0 1.2 1.1 1.6 2.7 1.9 1.6.3 2.7.8 2.7 2 0 1.1-1.2 1.9-2.8 1.9-1.5 0-2.7-.7-2.8-1.8" '
        'fill="none" stroke="{c}" stroke-width="1.8" stroke-linecap="round"/>'
    ),
    "paper_plane": (
        '<path d="M20.2 4.3L3.9 10.7c-.7.3-.6 1.3.1 1.5l6.1 2 2 6.1c.2.7 1.2.8 1.5.1l6.6-15.4c.2-.5-.3-1-.9-.7z" fill="{c}"/>'
    ),
    "bar_chart": (
        '<rect x="4.5" y="12" width="3.5" height="7.5" rx="1.2" fill="{c}"/>'
        '<rect x="10.2" y="7.5" width="3.5" height="12" rx="1.2" fill="{c}"/>'
        '<rect x="16" y="4.5" width="3.5" height="15" rx="1.2" fill="{c}"/>'
    ),
    "layers": (
        '<path d="M12 4.2L3.8 8.8 12 13.4l8.2-4.6z" fill="{c}"/>'
        '<path d="M4.5 13l7.5 4.2 7.5-4.2" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
        '<path d="M4.5 16.8L12 21l7.5-4.2" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "refresh_arrows": (
        '<path d="M20 11a8 8 0 0 0-14.3-4.8L4 8" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
        '<path d="M4 4v4h4" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
        '<path d="M4 13a8 8 0 0 0 14.3 4.8L20 16" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
        '<path d="M20 20v-4h-4" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "sliders": (
        '<line x1="4" y1="7" x2="20" y2="7" stroke="{c}" stroke-width="1.9" stroke-linecap="round"/>'
        '<circle cx="9" cy="7" r="2.2" fill="{c}"/>'
        '<line x1="4" y1="12" x2="20" y2="12" stroke="{c}" stroke-width="1.9" stroke-linecap="round"/>'
        '<circle cx="15.5" cy="12" r="2.2" fill="{c}"/>'
        '<line x1="4" y1="17" x2="20" y2="17" stroke="{c}" stroke-width="1.9" stroke-linecap="round"/>'
        '<circle cx="10.5" cy="17" r="2.2" fill="{c}"/>'
    ),
    "globe": (
        '<circle cx="12" cy="12" r="8.6" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<ellipse cx="12" cy="12" rx="3.9" ry="8.6" fill="none" stroke="{c}" stroke-width="1.7"/>'
        '<line x1="3.6" y1="9.2" x2="20.4" y2="9.2" stroke="{c}" stroke-width="1.6"/>'
        '<line x1="3.6" y1="14.8" x2="20.4" y2="14.8" stroke="{c}" stroke-width="1.6"/>'
    ),
    "power": (
        '<line x1="12" y1="3.8" x2="12" y2="11.5" stroke="{c}" stroke-width="2" stroke-linecap="round"/>'
        '<path d="M6.8 6.8a7.8 7.8 0 1 0 10.4 0" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round"/>'
    ),
    "link": (
        '<path d="M10.2 13.8a4.2 4.2 0 0 0 6 0l2.8-2.8a4.2 4.2 0 0 0-6-6l-1.5 1.5" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round"/>'
        '<path d="M13.8 10.2a4.2 4.2 0 0 0-6 0L5 13a4.2 4.2 0 0 0 6 6l1.5-1.5" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round"/>'
    ),
    "drive": (
        '<rect x="3.5" y="13" width="17" height="6.2" rx="2.2" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<path d="M5.2 13L7.2 6.8A2 2 0 0 1 9.1 5.4h5.8a2 2 0 0 1 1.9 1.4l2 6.2" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<circle cx="16.5" cy="16.1" r="1.1" fill="{c}"/>'
    ),
    "cpu": (
        '<rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<rect x="9.6" y="9.6" width="4.8" height="4.8" rx="0.8" fill="{c}"/>'
        '<path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3" stroke="{c}" stroke-width="1.8" stroke-linecap="round"/>'
    ),
    "folder": (
        '<path d="M3.5 7.5a2 2 0 0 1 2-2h4.2l2 2.2h6.8a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" '
        'fill="none" stroke="{c}" stroke-width="1.85" stroke-linejoin="round"/>'
    ),
    "cube": (
        '<path d="M12 3.4l7.6 4.4v8.4L12 20.6 4.4 16.2V7.8z" fill="none" stroke="{c}" stroke-width="1.85" stroke-linejoin="round"/>'
        '<path d="M4.6 8l7.4 4.3L19.4 8M12 12.3v8.2" fill="none" stroke="{c}" stroke-width="1.7" stroke-linejoin="round"/>'
    ),
    "shield_check": (
        '<path d="M12 3.3l7.2 3v5.4c0 4.6-3.1 8-7.2 9.2-4.1-1.2-7.2-4.6-7.2-9.2V6.3z" fill="none" stroke="{c}" stroke-width="1.85" stroke-linejoin="round"/>'
        '<path d="M8.8 12.2l2.2 2.2 4.3-4.5" fill="none" stroke="{c}" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "history": (
        '<path d="M4.2 12a7.8 7.8 0 1 0 2.3-5.5L4.5 8.5" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
        '<path d="M4.5 4.5v4h4" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
        '<path d="M12 7.8V12l3 1.8" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "undo": (
        '<circle cx="12" cy="12" r="8.6" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<path d="M9.8 9.2L7.2 11.6l2.6 2.4" fill="none" stroke="{c}" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>'
        '<path d="M7.6 11.6h5.5a2.6 2.6 0 1 1 0 5.2H11" fill="none" stroke="{c}" stroke-width="1.85" stroke-linecap="round"/>'
    ),
    "ellipsis": (
        '<circle cx="6.2" cy="12" r="1.55" fill="{c}"/>'
        '<circle cx="12" cy="12" r="1.55" fill="{c}"/>'
        '<circle cx="17.8" cy="12" r="1.55" fill="{c}"/>'
    ),
    "chevron_up": (
        '<path d="M6.5 14.5L12 9l5.5 5.5" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "chevron_down": (
        '<path d="M6.5 9.5L12 15l5.5-5.5" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "star": (
        '<path d="M12 3.2l2.1 6.2 6.2 2.1-6.2 2.1L12 19.8l-2.1-6.2-6.2-2.1 6.2-2.1z" fill="{c}"/>'
    ),
    "check_circle": (
        '<circle cx="12" cy="12" r="9.2" fill="{c}"/>'
        '<path d="M8.3 12.2l2.5 2.5 5-5.2" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "circle_outline": (
        '<circle cx="12" cy="12" r="8.4" fill="none" stroke="{c}" stroke-width="1.8"/>'
    ),
    "person_card": (
        '<rect x="3.5" y="5" width="17" height="14" rx="2.6" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<circle cx="9.2" cy="10.4" r="2.1" fill="none" stroke="{c}" stroke-width="1.7"/>'
        '<path d="M6 15.8c.5-1.7 1.7-2.6 3.2-2.6s2.7.9 3.2 2.6" fill="none" stroke="{c}" stroke-width="1.7" stroke-linecap="round"/>'
        '<line x1="14.2" y1="10" x2="17.8" y2="10" stroke="{c}" stroke-width="1.7" stroke-linecap="round"/>'
        '<line x1="14.2" y1="13.8" x2="17.2" y2="13.8" stroke="{c}" stroke-width="1.7" stroke-linecap="round"/>'
    ),
    "doc_plus": (
        '<path d="M6.5 3.8h7.2l4.3 4.3v11.1a1.5 1.5 0 0 1-1.5 1.5h-10a1.5 1.5 0 0 1-1.5-1.5V5.3a1.5 1.5 0 0 1 1.5-1.5z" fill="none" stroke="{c}" stroke-width="1.85" stroke-linejoin="round"/>'
        '<line x1="12" y1="10.8" x2="12" y2="16.4" stroke="{c}" stroke-width="1.9" stroke-linecap="round"/>'
        '<line x1="9.2" y1="13.6" x2="14.8" y2="13.6" stroke="{c}" stroke-width="1.9" stroke-linecap="round"/>'
    ),
    "share_up": (
        '<path d="M12 14.5V4.5M8.2 8.2L12 4.4l3.8 3.8" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
        '<path d="M5.5 12.5v5.3a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-5.3" fill="none" stroke="{c}" stroke-width="1.85" stroke-linecap="round"/>'
    ),
    "sun_moon": (
        '<circle cx="12" cy="12" r="8.2" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<path d="M12 3.8a8.2 8.2 0 0 1 0 16.4z" fill="{c}"/>'
    ),
    "terminal": (
        '<rect x="3.5" y="4.8" width="17" height="14.4" rx="2.6" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<path d="M7.5 9.6L10.5 12l-3 2.4M12.5 14.4h4" fill="none" stroke="{c}" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>'
    ),
    "bolt_clock": (
        '<path d="M11.2 4.2L5.5 13h4.6l-1 6.8 6.4-9.3h-4.6z" fill="none" stroke="{c}" stroke-width="1.85" stroke-linejoin="round"/>'
    ),
    "key": (
        '<circle cx="8.5" cy="12" r="3.6" fill="none" stroke="{c}" stroke-width="1.85"/>'
        '<path d="M12.1 12h7.6M17.2 12v2.6M19.6 12v2" fill="none" stroke="{c}" stroke-width="1.85" stroke-linecap="round"/>'
    ),
}

_SVG_CACHE: dict[tuple[str, str, int, int], QPixmap] = {}
_BRAND_CACHE: dict[tuple[str, int], QPixmap] = {}


def svg_pixmap(name: str, color: str, size: int = 16, dpr: int = 2) -> QPixmap:
    key = (name, color, size, dpr)
    cached = _SVG_CACHE.get(key)
    if cached is not None:
        return cached
    body = _SVG_PATHS.get(name, _SVG_PATHS["sparkles"]).format(c=color)
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
        f'width="{size * dpr}" height="{size * dpr}">{body}</svg>'
    )
    renderer = QSvgRenderer(QByteArray(svg.encode("utf-8")))
    pm = QPixmap(size * dpr, size * dpr)
    pm.fill(Qt.transparent)
    painter = QPainter(pm)
    painter.setRenderHint(QPainter.Antialiasing)
    painter.setRenderHint(QPainter.SmoothPixmapTransform)
    renderer.render(painter, QRectF(0, 0, size * dpr, size * dpr))
    painter.end()
    pm.setDevicePixelRatio(float(dpr))
    _SVG_CACHE[key] = pm
    return pm


def svg_icon(name: str, color: str, size: int = 16) -> QIcon:
    return QIcon(svg_pixmap(name, color, size=size))


def extract_brand_mark(app_icon_path: Path | None, size: int = 24) -> QPixmap | None:
    """Strip the white squircle background from master-1024.png to match Design.brandMarkImage()."""
    if not app_icon_path or not app_icon_path.is_file():
        return None
    cache_key = (str(app_icon_path), size)
    if cache_key in _BRAND_CACHE:
        return _BRAND_CACHE[cache_key]

    src = QImage(str(app_icon_path))
    if src.isNull():
        return None
    dim = 128
    img = src.scaled(dim, dim, Qt.KeepAspectRatio, Qt.SmoothTransformation).convertToFormat(QImage.Format_ARGB32)
    min_b = int(dim * 0.18)
    max_b = int(dim * 0.82)
    c_min_x, c_min_y, c_max_x, c_max_y = dim, dim, 0, 0

    for y in range(dim):
        for x in range(dim):
            c = QColor.fromRgba(img.pixel(x, y))
            if x < min_b or x > max_b or y < min_b or y > max_b or c.alpha() <= 200:
                img.setPixelColor(x, y, QColor(0, 0, 0, 0))
                continue
            r, g, b = c.red() / 255.0, c.green() / 255.0, c.blue() / 255.0
            min_c = min(r, g, b)
            max_c = max(r, g, b)
            sat = max_c - min_c
            alpha = min(1.0, max(0.0, max((0.94 - min_c) / 0.36, sat * 1.65)))
            if alpha < 0.05:
                img.setPixelColor(x, y, QColor(0, 0, 0, 0))
            else:
                bg_w = 1.0 - alpha
                pr = min(1.0, max(0.0, (r - bg_w) / alpha))
                pg = min(1.0, max(0.0, (g - bg_w) / alpha))
                pb = min(1.0, max(0.0, (b - bg_w) / alpha))
                img.setPixelColor(
                    x,
                    y,
                    QColor(int(round(pr * 255)), int(round(pg * 255)), int(round(pb * 255)), int(round(alpha * 255))),
                )
                if alpha > 0.12:
                    c_min_x = min(c_min_x, x)
                    c_max_x = max(c_max_x, x)
                    c_min_y = min(c_min_y, y)
                    c_max_y = max(c_max_y, y)

    if c_max_x > c_min_x and c_max_y > c_min_y:
        bw = c_max_x - c_min_x + 1
        bh = c_max_y - c_min_y + 1
        side = max(bw, bh) + 6
        cx = (c_min_x + c_max_x) // 2
        cy = (c_min_y + c_max_y) // 2
        rx = max(0, min(dim - side, cx - side // 2))
        ry = max(0, min(dim - side, cy - side // 2))
        img = img.copy(rx, ry, side, side)

    dpr = 2
    pm = QPixmap.fromImage(img.scaled(size * dpr, size * dpr, Qt.KeepAspectRatio, Qt.SmoothTransformation))
    pm.setDevicePixelRatio(float(dpr))
    _BRAND_CACHE[cache_key] = pm
    return pm


def rounded_app_icon(app_icon_path: Path | None, size: int = 54, radius: int = 13) -> QPixmap | None:
    if not app_icon_path or not app_icon_path.is_file():
        return None
    dpr = 2
    raw = QPixmap(str(app_icon_path))
    if raw.isNull():
        return None
    scaled = raw.scaled(size * dpr, size * dpr, Qt.KeepAspectRatioByExpanding, Qt.SmoothTransformation)
    out = QPixmap(size * dpr, size * dpr)
    out.fill(Qt.transparent)
    p = QPainter(out)
    p.setRenderHint(QPainter.Antialiasing)
    p.setRenderHint(QPainter.SmoothPixmapTransform)
    path = QPainterPath()
    path.addRoundedRect(QRectF(0, 0, size * dpr, size * dpr), radius * dpr, radius * dpr)
    p.setClipPath(path)
    p.drawPixmap(0, 0, scaled)
    p.end()
    out.setDevicePixelRatio(float(dpr))
    return out


class IconBadge(QWidget):
    """Tinted rounded-square icon tile matching macOS iconBadge() in Design.swift."""

    def __init__(
        self,
        icon_name: str,
        tone: str = "blue",
        theme: ThemeColors | None = None,
        size: int = 28,
        icon_size: int | None = None,
        radius: int | None = None,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self._icon_name = icon_name
        self._tone = tone
        self._theme = theme
        self._size = size
        self._icon_size = icon_size or max(12, int(round(size * 0.54)))
        self._radius = radius if radius is not None else max(6, int(round(size * 0.28)))
        self.setFixedSize(size, size)

    def set_theme(self, theme: ThemeColors, tone: str | None = None, icon_name: str | None = None) -> None:
        self._theme = theme
        if tone is not None:
            self._tone = tone
        if icon_name is not None:
            self._icon_name = icon_name
        self.update()

    def _resolve_colors(self) -> tuple[QColor, str]:
        t = self._theme
        if t is None:
            return QColor(0, 104, 230, 28), "#0068E6"
        fg_map = {
            "blue": t.blue,
            "green": t.green,
            "teal": t.teal,
            "amber": t.amber,
            "orange": t.orange,
            "red": t.red,
            "purple": t.purple,
            "indigo": t.indigo,
            "neutral": t.secondary,
        }
        fg = fg_map.get(self._tone, t.blue)
        bg = QColor(fg)
        bg.setAlpha(44 if t.dark else 28)
        return bg, fg

    def paintEvent(self, _event: object) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        bg, fg = self._resolve_colors()
        rect = QRectF(0.5, 0.5, self.width() - 1.0, self.height() - 1.0)
        path = QPainterPath()
        path.addRoundedRect(rect, self._radius, self._radius)
        p.fillPath(path, bg)
        border = QColor(fg)
        border.setAlpha(45 if (self._theme and self._theme.dark) else 34)
        p.setPen(border)
        p.drawPath(path)

        pm = svg_pixmap(self._icon_name, fg, size=self._icon_size)
        x = (self.width() - self._icon_size) / 2.0
        y = (self.height() - self._icon_size) / 2.0
        p.drawPixmap(int(round(x)), int(round(y)), pm)
