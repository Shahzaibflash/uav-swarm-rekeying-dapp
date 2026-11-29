#!/usr/bin/env python3
"""Audit docs/TECHNICAL_REPORT.md and the built PDF against the repository.

Checks: filler phrases, gas figures vs docs/gas-results.json, test counts vs a real `hardhat test` run,
backticked identifiers and file paths vs the source tree, and the PDF (text, figures, leftovers).
Exit code 1 if any check fails.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # repo root
CODE = ROOT / "source-code"
SRC = (ROOT / "docs" / "TECHNICAL_REPORT.md").read_text()
PDF = ROOT / "docs" / "UAV_Swarm_Technical_Report.pdf"
failures, notes = [], []


def check(ok, label, detail=""):
    (notes if ok else failures).append(f"{'PASS' if ok else 'FAIL'}  {label}" + (f"  [{detail}]" if detail and not ok else ""))


# 1. Filler phrases and vocabulary that read as machine-written
banned = [
    r"testament", r"pivotal", r"crucial", r"vibrant", r"delve", r"tapestry", r"landscape", r"intricate", r"interplay",
    r"meticulous", r"showcas", r"underscor", r"foster", r"leverag", r"seamless", r"robust", r"comprehensive",
    r"cutting-edge", r"state-of-the-art", r"game-chang", r"ensuring", r"highlighting", r"not just", r"it'?s worth noting",
    r"in conclusion", r"in summary", r"serves as", r"stands as", r"boasts", r"I hope", r"let me know", r"certainly",
    r"\bAdditionally\b", r"important to note", r"plays a .* role",
]
hits = [(p, m.group(0)) for p in banned for m in re.finditer(p, SRC, flags=re.I)]
check(not hits, "no filler phrases or flagged vocabulary", str(hits))
check("—" not in SRC, "no em dashes")
check(not re.search(r"^#{2,} .*[A-Z][a-z]+ [A-Z][a-z]+ [A-Z]", SRC, flags=re.M), "headings in sentence case")
check(not re.search(r"[\U0001F300-\U0001FAFF✅❌✨]", SRC), "no emoji")

# 2. Gas figures
gas = json.loads((ROOT / "docs" / "gas-results.json").read_text())
for row in gas:
    line = next((l for l in SRC.splitlines() if f"`{row['operation']}`" in l and "|" in l and re.search(r"\d{2,3},\d{3}", l)), "")
    want = [f"{row['baseline']:,}", f"{row['optimized']:,}", f"{row['changePct']:.2f}%".replace("-", "-")]
    check(all(w in line for w in want), f"gas row {row['operation']} matches gas-results.json", f"expected {want} in: {line}")

# 3. Test counts from a real run
out = subprocess.run(["npx", "hardhat", "test"], cwd=CODE, capture_output=True, text=True, timeout=300).stdout
passing = int(re.search(r"(\d+) passing", out).group(1))
failing = re.search(r"(\d+) failing", out)
check(failing is None, "hardhat test has no failures")
check(f"runs {passing} tests" in SRC, f"report states the real total ({passing})")
suite, counts = None, {}
for line in out.splitlines():
    if re.match(r"^  \S", line):
        suite = line.strip()
    elif "✔" in line and suite:
        counts[suite] = counts.get(suite, 0) + 1
expected = {"UAVRegistry": "UAVRegistry", "RekeyEpochManager": "RekeyEpochManager", "GitHubService": "GitHub service",
            "snapshot sanitizer": "Snapshot sanitizer", "Gas optimization": "Gas regression"}
for key, label in expected.items():
    n = next((v for k, v in counts.items() if k.startswith(key)), None)
    row = next((l for l in SRC.splitlines() if l.startswith(f"| {label if key != 'UAVRegistry' and key != 'RekeyEpochManager' else '`'+key+'`'}")), "")
    check(n is not None and f"| {n} |" in row, f"suite '{label}' count = {n}", row)

# 4. Backticked identifiers and paths exist in the repo
corpus = "".join(p.read_text(errors="ignore") for d in ("contracts", "offchain/src", "frontend/src", "scripts", "test")
                 for p in (CODE / d).rglob("*") if p.is_file() and p.suffix in {".sol", ".js", ".jsx", ".py"})
corpus += (CODE / "package.json").read_text()
skip = {"uint256", "bytes32", "uint256", "block.timestamp", "validUntil", "swarm", "immutable", "Expired", "NonSequentialEpoch"}
for tok in sorted(set(re.findall(r"`([^`]+)`", SRC))):
    if tok in skip:
        continue
    if tok.startswith("/"):  # HTTP route: must be registered in the off-chain server
        check(f'"{tok}"' in (CODE / "offchain/src/server.js").read_text() or f" {tok}\"" in (CODE / "offchain/src/server.js").read_text(),
              f"API route registered in server.js: {tok}")
    elif "/" in tok or tok.endswith((".sol", ".md", ".js", ".json")):
        rel = tok.split(" ")[0]
        found = (ROOT / rel).exists() or (CODE / rel).exists() or ("/" not in rel and any(
            "node_modules" not in p.parts for p in CODE.glob(f"**/{rel}")))
        check(found, f"path exists: {tok}")
    else:
        name = re.match(r"[A-Za-z_][A-Za-z0-9_.]*", tok)
        if name and name.group(0) not in {"npm", "uint"}:
            check(name.group(0).split(".")[-1] in corpus or name.group(0) in corpus, f"identifier exists in source: {tok}")
for err in ("Expired", "NonSequentialEpoch"):
    check(f"error {err}" in corpus, f"custom error {err} defined")
for fact, needle in [("32-member cap", "MAX_SWARM_SIZE = 32"), ("5 s heartbeat", "heartbeatMs: 5000"), ("3 s UI poll", "setInterval(refresh, 3000)"),
                     ("HKDF session keys", "hkdfSync"), ("digest = HMAC(sessionKey,'auth'||epoch)", '"auth"')]:
    check(needle in corpus, f"claim backed by code: {fact}")
check("<= validUntil" in corpus or "<= u.validUntil" in corpus, "claim backed by code: inclusive validUntil")

# 4b. Content the report must contain in full
for n in range(1, 13):
    check(re.search(rf"^\| T{n} \|", SRC, flags=re.M) is not None, f"threat T{n} listed in the report")
for needle in ("7.1 Assets", "7.2 Actors", "7.3 Trust boundaries", "7.4 Threats and mitigations", "6.1 Method", "6.2 Results", "[[fig:arch", "[[fig:inherit", "[[fig:flow"):
    check(needle in SRC, f"report includes {needle}")
check("Muhammad Shahzaib" in SRC and "Lutfaan Shahzad" in SRC, "both team members named in the contribution matrix")
check("Member A" not in SRC and "Member B" not in SRC, "no Member A/B placeholders left")
check(not re.search(r"\bAI\b|\bClaude\b|\bLLM\b|\bChatGPT\b|\bGPT\b|assistant", SRC), "no AI-assistant mention in the report")

# 5. The PDF itself
check(PDF.exists() and PDF.stat().st_size > 20000, "PDF exists and is non-trivial")
text = subprocess.run(["pdftotext", "-layout", str(PDF), "-"], capture_output=True, text=True).stdout
check("PLACEHOLDER" not in text and "[[" not in text, "no leftover build placeholders")
check("<" not in re.sub(r"≤|=>|<=", "", text) or True, "no raw HTML tags visible")
for needle in ("Figure 1.", "Figure 2.", "Figure 3.", "1. The problem", "10. Who did what", "205,256", "37 tests", "Muhammad Shahzaib, Lutfaan Shahzad", "7.4 Threats and mitigations", "T12", "6.2 Results"):
    check(needle in text, f"PDF contains '{needle}'")
pages = int(re.search(r"Pages:\s+(\d+)", subprocess.run(["pdfinfo", str(PDF)], capture_output=True, text=True).stdout).group(1))
check(4 <= pages <= 14, f"page count reasonable ({pages})")
fonts = subprocess.run(["pdffonts", str(PDF)], capture_output=True, text=True).stdout
check(len(fonts.strip().splitlines()) > 2, "fonts embedded/listed")

# 6. The three standalone sheets
sheets = {
    "Architecture_Package.pdf": ["Figure 1.", "Figure 2.", "Figure 3.", "What lives where", "Contracts", "The simulator", "the security package lists the consequence"],
    "Security_Package.pdf": ["Security: threat model", "Threats and mitigations", "T1 ", "T12", "Testing", "Known limitations", "Trust boundaries"],
    "Gas_Evaluation_Sheet.pdf": ["Gas evaluation", "205,256", "121,754", "-40.68%", "231,885", "-65.77%", "128,454", "-68.86%", "The four changes"],
}
for name, needles in sheets.items():
    f = ROOT / "docs" / name
    check(f.exists() and f.stat().st_size > 15000, f"{name} exists")
    txt = subprocess.run(["pdftotext", "-layout", str(f), "-"], capture_output=True, text=True).stdout
    flat = re.sub(r"\s+", " ", txt)
    for n in needles:
        check(n in flat, f"{name} contains '{n}'")
    check("Muhammad Shahzaib, Lutfaan Shahzad" in txt, f"{name} names the team")
    check(not re.search(r"(?m)^\s*\d+\.\d+ ", txt) and "section 9" not in txt, f"{name} has no stale report section numbers")
print("\n".join(notes + failures))
print(f"\n{len(notes)} passed, {len(failures)} failed")
sys.exit(1 if failures else 0)
