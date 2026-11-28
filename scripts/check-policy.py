#!/usr/bin/env python3
"""Repository policy gate for the ZNKernel-II open-source tree.

Fails (exit 1) when the tree contains:
  * forbidden files/directories: licence/key file extensions, revocation lists,
    backup files, or the internal customer/audit/source locations listed below;
  * sensitive text patterns: private-key headers, cloud access-key ids, or
    password assignments.

This is the local equivalent of the security/ CI job. It prints paths and pattern
names only — never the matched value. Usage: python scripts/check-policy.py
"""
from __future__ import annotations

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SELF = os.path.abspath(__file__)

FORBIDDEN_SUFFIXES = (".lic", ".pem", ".key", ".p12", ".pfx")
FORBIDDEN_PREFIXES = ("revoke",)
FORBIDDEN_BASENAMES = {"15" + ".step"}
FORBIDDEN_PART_SEQUENCES = (
    ("ca" + "ses", "de" + "ke"),
    ("so" + "urce", "de" + "ep"),
    ("docs", "comp" + "liance"),
    ("docs", "au" + "dit"),
    ("src", "pro" + "tect"),
)
BINARY_SUFFIXES = (
    ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp",
    ".zip", ".gz", ".tgz", ".7z", ".pdf", ".stl",
)
# The patterns are assembled from fragments so that this file itself does not
# contain a complete secret literal (a plain grep of the tree stays clean).
SECRET_PATTERNS = (
    ("private-key", re.compile(r"-----BEGIN (?:[A-Z0-9 ]+ )?" + "PRIVATE" + r" KEY-----")),
    ("cloud-key-id-1", re.compile(r"\b" + "AK" + r"ID[0-9A-Za-z]{8,}\b")),
    ("cloud-key-id-2", re.compile(r"\b" + "LT" + r"AI[0-9A-Za-z]{8,}\b")),
    ("password-assign", re.compile(r"(?i)\b" + "pass" + r"word\s*=")),
)


def norm(rel: str) -> str:
    return rel.replace("\\", "/").lower()


def forbidden_path(rel: str):
    low = norm(rel)
    parts = low.split("/")
    base = parts[-1]
    for suffix in FORBIDDEN_SUFFIXES:
        if base.endswith(suffix):
            return f"forbidden-suffix:{suffix}"
    if base.startswith(FORBIDDEN_PREFIXES):
        return "forbidden-prefix:revocation-list"
    if base.endswith(".bak") or ".bak-" in base:
        return "forbidden-suffix:.bak"
    if base in FORBIDDEN_BASENAMES:
        return "forbidden-basename:step-file"
    for seq in FORBIDDEN_PART_SEQUENCES:
        for i in range(len(parts) - len(seq) + 1):
            if tuple(parts[i:i + len(seq)]) == seq:
                return "forbidden-path:" + "/".join(seq)
    return None


def main() -> int:
    violations = []
    files = 0
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d != ".git"]
        for name in filenames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, ROOT)
            files += 1
            bad = forbidden_path(rel)
            if bad:
                violations.append(f"{rel}: {bad}")
                continue
            if full == SELF or os.path.splitext(name)[1].lower() in BINARY_SUFFIXES:
                continue
            try:
                with open(full, "r", encoding="utf-8", errors="ignore") as fh:
                    for lineno, line in enumerate(fh, 1):
                        for label, rx in SECRET_PATTERNS:
                            if rx.search(line):
                                violations.append(f"{rel}:{lineno}: secret-pattern:{label}")
                                break
            except OSError as exc:
                violations.append(f"{rel}: unreadable ({exc.__class__.__name__})")

    license_path = os.path.join(ROOT, "LICENSE")
    notice_path = os.path.join(ROOT, "NOTICE")
    license_ok = False
    if os.path.isfile(license_path):
        with open(license_path, "r", encoding="utf-8", errors="ignore") as fh:
            text = fh.read()
        license_ok = len(text) > 10000 and "Apache License" in text and "Version 2.0" in text
    if not license_ok:
        violations.append("LICENSE: missing or not the full Apache-2.0 text")
    if not os.path.isfile(notice_path):
        violations.append("NOTICE: missing")

    print("ZNK tree policy")
    print(f"  root : {ROOT}")
    print(f"  files: {files}")
    print(f"  violations: {len(violations)}")
    for item in violations:
        print(f"  FAIL {item}")
    if violations:
        return 1
    print("  OK: no forbidden paths, no secret patterns, Apache-2.0 LICENSE present")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # pragma: no cover - fail closed
        print(f"POLICY ERROR {exc.__class__.__name__}: {exc}")
        sys.exit(2)
