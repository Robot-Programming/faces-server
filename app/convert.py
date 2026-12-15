"""Converts an uploaded PNG/TIFF image into a 128x64 1-bit bitmap
suitable for display on a 0.96" OLED driven by an ESP32-C3.
"""
from PIL import Image

OLED_WIDTH, OLED_HEIGHT = 128, 64


def image_to_oled_bitmap(file_stream, threshold=128):
    """Returns (PIL.Image in mode '1', packed bytes for the OLED framebuffer)."""
    img = Image.open(file_stream)
    img = img.convert("L")
    img = img.resize((OLED_WIDTH, OLED_HEIGHT))
    img = img.point(lambda p: 255 if p >= threshold else 0)
    img = img.convert("1")

    packed = _pack_ssd1306(img)
    return img, packed


def _pack_ssd1306(img):
    """Packs a 1-bit 128x64 image into the page-based byte layout
    used by SSD1306-style OLED controllers (8 pages of 128 bytes).
    """
    pixels = img.load()
    pages = OLED_HEIGHT // 8
    buf = bytearray(OLED_WIDTH * pages)

    for page in range(pages):
        for x in range(OLED_WIDTH):
            byte = 0
            for bit in range(8):
                y = page * 8 + bit
                if pixels[x, y]:
                    byte |= 1 << bit
            buf[page * OLED_WIDTH + x] = byte

    return bytes(buf)
