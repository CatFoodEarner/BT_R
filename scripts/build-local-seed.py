"""Build local-only seed bundle in app/public/local-seed/ from existing BabyTime exports.
This folder is gitignored so personal baby records are never committed to Git.
"""
import glob
import json
import os
import re
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_DIR = os.path.join(ROOT, "app", "public", "local-seed")
PHOTOS_DIR = os.path.join(OUT_DIR, "photos")
os.makedirs(PHOTOS_DIR, exist_ok=True)


def main():
    zips = sorted(glob.glob(os.path.join(ROOT, "Activity_*.zip")))
    seen_blocks = set()
    ordered_blocks = []
    baby_photo_saved = False
    extracted_photos = []

    for zp in zips:
        with zipfile.ZipFile(zp) as z:
            names = z.namelist()
            if not baby_photo_saved and "images/baby.jpg" in names:
                with open(os.path.join(OUT_DIR, "baby.jpg"), "wb") as f:
                    f.write(z.read("images/baby.jpg"))
                baby_photo_saved = True

            for n in names:
                if n.startswith("images/") and not n.endswith("/"):
                    base = os.path.basename(n)
                    if base not in ("baby.jpg", "babytime.png"):
                        target = os.path.join(PHOTOS_DIR, base)
                        if not os.path.exists(target):
                            with open(target, "wb") as f:
                                f.write(z.read(n))
                        if base not in extracted_photos:
                            extracted_photos.append(base)

            asc_files = [n for n in names if n.endswith("_asc.txt")]
            if not asc_files:
                continue
            text = z.read(asc_files[0]).decode("utf-8-sig", errors="replace")
            blocks = [b.strip() for b in re.split(r"={5,}", text) if b.strip()]
            for b in blocks:
                norm = "\n".join(line.rstrip() for line in b.splitlines()).strip()
                if norm and norm not in seen_blocks:
                    seen_blocks.add(norm)
                    ordered_blocks.append(norm)

    raw_text = "\n====================\n".join(ordered_blocks) + "\n====================\n"
    raw_path = os.path.join(OUT_DIR, "babytime_seed_all.txt")
    with open(raw_path, "w", encoding="utf-8") as f:
        f.write(raw_text)

    baby_name = "우리 아기"
    if zips:
        m = re.match(r"Activity_([^_]+)_\d{6}", os.path.basename(zips[0]))
        if m:
            baby_name = m.group(1)

    manifest = {
        "babyName": baby_name,
        "sourceZipCount": len(zips),
        "uniqueBlockCount": len(ordered_blocks),
        "textFile": "babytime_seed_all.txt",
        "babyPhoto": "baby.jpg" if baby_photo_saved else None,
        "photos": extracted_photos,
    }
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print(f"Local seed built: {len(ordered_blocks)} unique blocks from {len(zips)} zips, {len(extracted_photos)} activity photos.")


if __name__ == "__main__":
    main()
