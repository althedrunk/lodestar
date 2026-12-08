#!/usr/bin/env python3
"""Reads android/whats-new.md for the Android build (.github/workflows/android.yml).

  whats-new.py top                 the newest version in the file
  whats-new.py check 0.2.0         fails unless 0.2.0 has a section with at least one change
  whats-new.py json                every version's changes as JSON, newest first
  whats-new.py release 0.2.0       the text for that version's GitHub release
"""
import json
import pathlib
import re
import sys

FILE = pathlib.Path(__file__).resolve().parent.parent / "android" / "whats-new.md"


def sections():
    text = re.sub(r"<!--.*?-->", "", FILE.read_text(encoding="utf-8"), flags=re.S)
    out, current = [], None
    for line in text.splitlines():
        heading = re.match(r"^##\s+v?(\d+\.\d+\.\d+)\s*$", line)
        if heading:
            current = {"version": heading.group(1), "items": []}
            out.append(current)
        elif current and line.startswith("- "):
            current["items"].append(line[2:].strip())
        elif current and line.strip() and current["items"] and not line.startswith("#"):
            current["items"][-1] += " " + line.strip()   # a change written over several lines
    return out


def find(version):
    return next((s for s in sections() if s["version"] == version), None)


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "top":
        print(sections()[0]["version"])
    elif command == "check":
        found = find(sys.argv[2])
        if not found or not found["items"]:
            sys.exit(f"android/whats-new.md has no changes listed for {sys.argv[2]}. Add them before releasing.")
    elif command == "json":
        print(json.dumps(sections()[:20], ensure_ascii=False))
    elif command == "release":
        found = find(sys.argv[2])
        print(f"## What's new in {sys.argv[2]}\n")
        for item in found["items"] if found else []:
            print(f"- {item}")
        print()
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
