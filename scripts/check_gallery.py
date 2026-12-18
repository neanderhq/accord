"""Compare hosted capture order with the gallery committed to the checkout."""
import argparse
import json
import re
from pathlib import Path

import yaml


def check_gallery(root: Path, captures: Path) -> None:
    manifest = yaml.safe_load((root / ".neander/template.yaml").read_text())
    paths = [manifest["thumbnail"], *manifest["screenshots"]]
    if not all(re.fullmatch(r"\.neander/screenshots/[A-Za-z0-9_-]+\.png", path) for path in paths):
        raise ValueError("Gallery images must be PNGs directly under .neander/screenshots")
    if len(paths) != len(set(paths)):
        raise ValueError("The manifest declares duplicate gallery paths")

    expected = [Path(path).name for path in paths]
    generated = json.loads((captures / "capture-order.json").read_text())
    if generated != expected:
        raise ValueError(f"Capture order differs from the manifest. Expected {expected}, got {generated}")

    missing_captures = [name for name in expected if not (captures / name).is_file()]
    if missing_captures:
        raise ValueError(f"Missing generated gallery PNGs: {', '.join(missing_captures)}")
    missing_assets = [path for path in paths if not (root / path).is_file()]
    if missing_assets:
        raise ValueError(f"Missing gallery PNGs in the checkout: {', '.join(missing_assets)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("captures", type=Path)
    args = parser.parse_args()
    try:
        check_gallery(Path(__file__).resolve().parents[1], args.captures)
    except (KeyError, OSError, ValueError, yaml.YAMLError) as error:
        parser.exit(1, f"Gallery check failed: {error}\n")
    print("Gallery capture order and all declared PNGs verified")
