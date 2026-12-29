#!/usr/bin/env python3
"""Encrypt public/data/latest.json so the published site only serves ciphertext.

Reads the password from DASHBOARD_PASSWORD. Without it the script exits with an
error, so the deploy fails and the live site keeps its previous (encrypted)
version instead of publishing readable data.

Output keeps the same path (data/latest.json) with only `generated_at` in the
clear (the deploy gate reads it). The browser asks for the password and decrypts
with Web Crypto: PBKDF2-SHA256 -> AES-256-GCM over the gzipped JSON.
"""
import base64, gzip, hashlib, json, os, pathlib, shutil, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data"
ITERATIONS = 600_000
# Fixed per-site salt so a browser can remember the derived key between refreshes.
SALT = hashlib.sha256((os.environ.get("GITHUB_REPOSITORY") or "creative-dashboard").encode() + b"/v1").digest()[:16]


def main():
    pw = os.environ.get("DASHBOARD_PASSWORD", "")
    if not pw:
        sys.exit("DASHBOARD_PASSWORD is not set; refusing to publish unencrypted data")
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "cryptography"], check=True)
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    key = hashlib.pbkdf2_hmac("sha256", pw.encode(), SALT, ITERATIONS, 32)
    b64 = lambda b: base64.b64encode(b).decode()
    for src in sorted(OUT.glob("*.json")):
        raw = src.read_bytes()
        meta = json.loads(raw)
        if meta.get("encrypted"):  # last published copy, reused after a failed refresh
            print(f"{src.name}: already encrypted (kept the last published data)")
            continue
        iv = os.urandom(12)
        ct = AESGCM(key).encrypt(iv, gzip.compress(raw, 9), None)
        src.write_text(json.dumps({
            "encrypted": 1, "generated_at": meta.get("generated_at"),
            "kdf": "PBKDF2-SHA256", "iterations": ITERATIONS, "salt": b64(SALT), "iv": b64(iv),
            "data": b64(ct),
        }, separators=(",", ":")))
        print(f"encrypted {src.relative_to(OUT.parent)}: {len(raw) / 1e6:.1f} MB -> {src.stat().st_size / 1e6:.1f} MB")
    # Plain snapshots must not be published either.
    shutil.rmtree(OUT / "history", ignore_errors=True)


if __name__ == "__main__":
    main()
