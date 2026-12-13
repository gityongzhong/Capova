# 从一张方形源图生成圆角应用图标（Tauri 各尺寸 + 界面 logo）。
# 用法：python tools/make-icon.py <源图>
# 圆角半径按 iOS/macOS 的比例（22.5%），用 4 倍超采样把边缘磨平。
import struct
import os
import sys

from PIL import Image, ImageDraw

RADIUS_RATIO = 0.225
SS = 4  # 超采样倍数

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "src-tauri", "icons")
PUB_DIR = os.path.join(ROOT, "public")


def rounded(img: Image.Image, radius_ratio: float = RADIUS_RATIO) -> Image.Image:
    s = img.size[0]
    big = img.resize((s * SS, s * SS), Image.LANCZOS).convert("RGBA")
    mask = Image.new("L", big.size, 0)
    d = ImageDraw.Draw(mask)
    r = int(big.size[0] * radius_ratio)
    d.rounded_rectangle([0, 0, big.size[0] - 1, big.size[1] - 1], radius=r, fill=255)
    mask = mask.resize((s, s), Image.LANCZOS)
    out = img.convert("RGBA")
    out.putalpha(mask)
    return out


def write_ico(path: str, master: Image.Image, sizes: list[int]) -> None:
    # ICO 里存 PNG 帧（Vista 起支持），比 BMP 帧体积小、缩放质量由我们自己控
    import io

    entries = b""
    blobs = b""
    offset = 6 + 16 * len(sizes)
    for size in sizes:
        buf = io.BytesIO()
        master.resize((size, size), Image.LANCZOS).save(buf, format="PNG")
        png = buf.getvalue()
        w = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", w, w, 0, 0, 1, 32, len(png), offset)
        offset += len(png)
        blobs += png
    with open(path, "wb") as f:
        f.write(struct.pack("<HHH", 0, 1, len(sizes)))
        f.write(entries)
        f.write(blobs)


def normalize(src: Image.Image, size: int = 1024, fill: float = 0.72) -> Image.Image:
    """把图案裁到内容边界、居中、放大到占画布 fill 比例。

    原图往往四周留白不均（这张就上边 171px、下边 231px），直接切圆角会显得图案偏小偏上。
    裁完再居中，小尺寸（16/32px）下才认得出。
    """
    bg = src.getpixel((1, 1))
    gray = src.convert("L").point(lambda v: 255 if v < 245 else 0)
    box = gray.getbbox() or (0, 0, src.width, src.height)
    content = src.crop(box)

    scale = (size * fill) / max(content.width, content.height)
    w = max(1, round(content.width * scale))
    h = max(1, round(content.height * scale))
    content = content.resize((w, h), Image.LANCZOS)

    canvas = Image.new("RGB", (size, size), bg)
    canvas.paste(content, ((size - w) // 2, (size - h) // 2))
    return canvas


def main() -> None:
    src_path = sys.argv[1] if len(sys.argv) > 1 else input("源图路径: ").strip().strip('"')
    src = Image.open(src_path).convert("RGB")

    master = rounded(normalize(src))

    os.makedirs(ICON_DIR, exist_ok=True)
    os.makedirs(PUB_DIR, exist_ok=True)

    targets = {
        "icon.png": 512,
        "32x32.png": 32,
        "64x64.png": 64,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "Square30x30Logo.png": 30,
        "Square44x44Logo.png": 44,
        "Square71x71Logo.png": 71,
        "Square89x89Logo.png": 89,
        "Square107x107Logo.png": 107,
        "Square142x142Logo.png": 142,
        "Square150x150Logo.png": 150,
        "Square284x284Logo.png": 284,
        "Square310x310Logo.png": 310,
        "StoreLogo.png": 50,
    }
    for name, size in targets.items():
        master.resize((size, size), Image.LANCZOS).save(os.path.join(ICON_DIR, name), "PNG")
        print(f"  {name}  {size}x{size}")

    write_ico(
        os.path.join(ICON_DIR, "icon.ico"),
        master,
        [16, 20, 24, 32, 40, 48, 64, 96, 128, 256],
    )
    print("  icon.ico  10 帧")

    master.resize((256, 256), Image.LANCZOS).save(os.path.join(PUB_DIR, "logo.png"), "PNG")
    print("  public/logo.png  256x256")


if __name__ == "__main__":
    main()
