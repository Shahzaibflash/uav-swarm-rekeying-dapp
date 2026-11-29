#!/usr/bin/env python3
"""Render docs/TECHNICAL_REPORT.md to the full report PDF plus three standalone sheets
(architecture package, security package, gas evaluation sheet), all from the same source.

Chromium prints the PDF; LibreOffice is the fallback. Run: python3 source-code/scripts/build-report.py
"""
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

import markdown

ROOT = Path(__file__).resolve().parents[2]  # repo root (parent of source-code/)
SOURCE = ROOT / "docs" / "TECHNICAL_REPORT.md"
OUTPUT = ROOT / "docs" / "UAV_Swarm_Technical_Report.pdf"

ARROW = '<defs><marker id="a" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto"><path d="M0,0 L0,6 L8,3 z" fill="#444"/></marker></defs>'

FIGURES = {
    "arch": f'''<svg viewBox="0 0 1000 400" role="img" aria-label="Components and trust boundaries">{ARROW}
<rect x="10" y="20" width="240" height="360" fill="none" stroke="#777" stroke-dasharray="6 4"/><text x="130" y="44" text-anchor="middle" class="b">Browser and wallet</text>
<rect x="290" y="20" width="330" height="360" fill="none" stroke="#777" stroke-dasharray="6 4"/><text x="455" y="44" text-anchor="middle" class="b">Off-chain service (Node.js)</text>
<rect x="660" y="20" width="330" height="360" fill="none" stroke="#777" stroke-dasharray="6 4"/><text x="825" y="44" text-anchor="middle" class="b">Chain (Hardhat / EVM)</text>
<rect x="40" y="90" width="180" height="70" class="n"/><text x="130" y="120" text-anchor="middle">React + ethers.js</text><text x="130" y="140" text-anchor="middle" class="s">roles, status, tx feed</text>
<rect x="40" y="240" width="180" height="70" class="n"/><text x="130" y="270" text-anchor="middle">MetaMask</text><text x="130" y="290" text-anchor="middle" class="s">signs operator actions</text>
<rect x="320" y="90" width="270" height="90" class="n"/><text x="455" y="120" text-anchor="middle">Simulator + HTTP API</text><text x="455" y="141" text-anchor="middle" class="s">5 UAVs, HMAC challenges</text><text x="455" y="159" text-anchor="middle" class="s">keys in memory only</text>
<rect x="320" y="250" width="270" height="70" class="n"/><text x="455" y="280" text-anchor="middle">Event listener</text><text x="455" y="300" text-anchor="middle" class="s">UAVStatusChanged, EpochCommitted</text>
<rect x="690" y="90" width="270" height="80" class="n"/><text x="825" y="120" text-anchor="middle">UAVRegistry</text><text x="825" y="141" text-anchor="middle" class="s">membership, lifecycle, commitments</text>
<rect x="690" y="250" width="270" height="80" class="n"/><text x="825" y="280" text-anchor="middle">RekeyEpochManager</text><text x="825" y="301" text-anchor="middle" class="s">epochs, auth digests</text>
<path d="M130 160 L130 240" class="e" marker-end="url(#a)"/>
<path d="M220 125 L320 125" class="e" marker-end="url(#a)"/><text x="270" y="116" text-anchor="middle" class="s">HTTP</text>
<path d="M130 310 V358 H660" class="e" marker-end="url(#a)"/><text x="400" y="352" text-anchor="middle" class="s">operator transactions, signed in MetaMask, to both contracts</text>
<path d="M590 118 H690" class="e" marker-end="url(#a)"/><text x="640" y="108" text-anchor="middle" class="s">gateway txs</text>
<path d="M590 160 C640 160 640 265 690 265" class="e" marker-end="url(#a)"/>
<path d="M825 170 L825 250" class="e" marker-end="url(#a)"/><text x="837" y="215" class="s">view calls</text>
<path d="M690 305 H590" class="e d" marker-end="url(#a)"/><text x="640" y="298" text-anchor="middle" class="s">events</text>
</svg>''',
    "inherit": f'''<svg viewBox="0 0 1000 300" role="img" aria-label="Contract inheritance">{ARROW}
<rect x="90" y="20" width="250" height="50" class="n"/><text x="215" y="50" text-anchor="middle">AccessControl (OpenZeppelin)</text>
<rect x="660" y="20" width="250" height="50" class="n"/><text x="785" y="50" text-anchor="middle">Pausable (OpenZeppelin)</text>
<rect x="330" y="120" width="340" height="60" class="n"/><text x="500" y="146" text-anchor="middle">SwarmAccessBase (abstract)</text><text x="500" y="166" text-anchor="middle" class="s">GOVERNOR, GATEWAY, PAUSER roles; pause and unpause</text>
<rect x="60" y="230" width="300" height="55" class="n"/><text x="210" y="255" text-anchor="middle">UAVRegistry</text><text x="210" y="273" text-anchor="middle" class="s">lifecycle, validUntil, memberInfo</text>
<rect x="640" y="230" width="300" height="55" class="n"/><text x="790" y="255" text-anchor="middle">RekeyEpochManager</text><text x="790" y="273" text-anchor="middle" class="s">commitRekeyEpoch, submitAuthDigest</text>
<path d="M215 70 L430 120" class="e" marker-end="url(#a)"/><path d="M785 70 L570 120" class="e" marker-end="url(#a)"/>
<path d="M430 180 L260 230" class="e" marker-end="url(#a)"/><path d="M570 180 L740 230" class="e" marker-end="url(#a)"/>
<path d="M640 258 L360 258" class="e d" marker-end="url(#a)"/><text x="500" y="250" text-anchor="middle" class="s">immutable registry, view calls</text>
</svg>''',
    "flow": f'''<svg viewBox="0 0 1000 330" role="img" aria-label="Authentication and rekey flow">{ARROW}
<text x="100" y="24" text-anchor="middle" class="b">Operator</text><text x="330" y="24" text-anchor="middle" class="b">UAVRegistry</text>
<text x="590" y="24" text-anchor="middle" class="b">Simulator</text><text x="860" y="24" text-anchor="middle" class="b">RekeyEpochManager</text>
<path d="M100 34 V320 M330 34 V320 M590 34 V320 M860 34 V320" stroke="#bbb"/>
<path d="M100 62 H330" class="e" marker-end="url(#a)"/><text x="215" y="54" text-anchor="middle" class="s">registerUAV(... validUntil)</text>
<path d="M590 98 H610 V112 H590" class="e" marker-end="url(#a)"/><text x="620" y="108" class="s">HMAC challenge-response</text>
<path d="M590 142 H610 V156 H590" class="e" marker-end="url(#a)"/><text x="620" y="152" class="s">new group key (memory)</text>
<path d="M590 190 H860" class="e" marker-end="url(#a)"/><text x="725" y="182" text-anchor="middle" class="s">commitRekeyEpoch(N+1, hash)</text>
<path d="M860 218 H590" class="e d" marker-end="url(#a)"/><text x="725" y="210" text-anchor="middle" class="s">EpochCommitted</text>
<path d="M590 250 H860" class="e" marker-end="url(#a)"/><text x="725" y="242" text-anchor="middle" class="s">submitAuthDigest (active UAVs)</text>
<path d="M330 290 H590" class="e d" marker-end="url(#a)"/><text x="460" y="282" text-anchor="middle" class="s">UAVStatusChanged (quarantine)</text>
<text x="590" y="316" text-anchor="middle" class="s">next rekey skips the quarantined UAV</text>
</svg>''',
}

STYLE = '''<style>
@page { size: A4; margin: 22mm 20mm 22mm; @bottom-center { content: counter(page); font-size: 9pt; color: #555; } }
body { font-family: "Liberation Serif", "Times New Roman", serif; font-size: 11pt; line-height: 1.42; color: #111; }
.title { font-size: 20pt; font-weight: bold; margin: 0 0 2pt; }
.subtitle { font-size: 12pt; color: #444; margin: 0 0 12pt; }
table.meta { width: 100%; margin: 0 0 14pt; font-size: 10.5pt; }
table.meta td { border: 0; border-bottom: 0.6pt solid #777; padding: 5pt 2pt 2pt; }
table.meta td:first-child { width: 28%; color: #444; }
h2 { font-size: 14pt; margin: 16pt 0 5pt; page-break-after: avoid; }
p { margin: 0 0 7pt; text-align: left; }
ul, ol { margin: 0 0 8pt; padding-left: 18pt; } li { margin: 0 0 3pt; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0 10pt; font-size: 9.6pt; page-break-inside: auto; }
tr { page-break-inside: avoid; } th, td { border: 0.6pt solid #888; padding: 3pt 5pt; vertical-align: top; text-align: left; }
th { background: #eee; }
td:nth-child(n+2):not(:last-child) { }
code { font-family: "Liberation Mono", monospace; font-size: 9pt; }
figure { margin: 8pt 0 10pt; page-break-inside: avoid; } figure svg { width: 100%; height: auto; }
figcaption { font-size: 9.5pt; color: #333; margin-top: 3pt; }
svg text { font-family: "Liberation Sans", Arial, sans-serif; font-size: 14px; fill: #111; }
svg .s { font-size: 11px; fill: #444; } svg .b { font-size: 13px; font-weight: bold; fill: #333; }
svg .n { fill: #f4f4f4; stroke: #555; stroke-width: 1.2; } svg .e { fill: none; stroke: #444; stroke-width: 1.4; } svg .d { stroke-dasharray: 6 4; }
</style>'''

def cover(title, subtitle):
    return f'''<div class="title">{title}</div>
<div class="subtitle">{subtitle}, November 2026</div>
<table class="meta">
<tr><td>Course and section</td><td>&nbsp;</td></tr>
<tr><td>Team members</td><td>Muhammad Shahzaib, Lutfaan Shahzad</td></tr>
<tr><td>Repository</td><td>github.com/Shahzaibflash/uav-swarm-rekeying-dapp</td></tr>
</table>
'''


FULL = ("UAV Swarm Mutual Authentication and Dynamic Rekeying Governance", "Technical report", "UAV_Swarm_Technical_Report.pdf", None)
# name, subtitle, file, sections taken from the report (by leading section number)
SHEETS = [
    ("UAV Swarm Rekeying: Architecture Package", "Architecture package", "Architecture_Package.pdf", ["2", "3", "4"]),
    ("UAV Swarm Rekeying: Security Package", "Security package: threat model, mitigations, test evidence, limitations", "Security_Package.pdf", ["7", "8", "9"]),
    ("UAV Swarm Rekeying: Gas Evaluation Sheet", "Gas evaluation sheet", "Gas_Evaluation_Sheet.pdf", ["6"]),
]


def render_figures(text: str) -> str:
    def sub(match):
        return f'<figure>{FIGURES[match.group(1)]}<figcaption>{match.group(2)}</figcaption></figure>'
    return re.sub(r"\[\[fig:(\w+)\|(.+?)\]\]", sub, text)


def sections_of(text: str, wanted):
    parts = re.split(r"(?m)^(?=## \d+\. )", text)
    keep = [p for p in parts if re.match(r"## (\d+)\. ", p) and re.match(r"## (\d+)\. ", p).group(1) in wanted]
    body = "".join(keep)
    body = re.sub(r"(?m)^## \d+\. ", "## ", body)          # sheets are not numbered like the report
    body = re.sub(r"\*\*\d+\.\d+ ", "**", body)
    body = body.replace(" and we list the consequence in section 9.", " and the security package lists the consequence.")
    return body


def build_html(text: str, title: str, subtitle: str) -> str:
    placeholders = {}
    def stash(match):
        key = f"FIGURE{len(placeholders)}PLACEHOLDER"
        placeholders[key] = render_figures(match.group(0))
        return key
    text = re.sub(r"\[\[fig:\w+\|.+?\]\]", stash, text)
    body = markdown.markdown(text, extensions=["tables", "sane_lists"])
    for key, html in placeholders.items():
        body = body.replace(f"<p>{key}</p>", html)
    body = body.replace('<th style="text-align: right;">', "<th>")
    return f"<!doctype html><html><head><meta charset='utf-8'><title>{title}</title>{STYLE}</head><body>{cover(title, subtitle)}{body}</body></html>"


def to_pdf(page: str, output: Path) -> bool:
    with tempfile.TemporaryDirectory(prefix="uav-report-") as temp:
        html_path = Path(temp) / "doc.html"
        html_path.write_text(page)
        if output.exists():
            output.unlink()
        subprocess.run(
            ["/usr/bin/chromium", "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
             f"--user-data-dir={Path(temp) / 'profile'}", "--no-pdf-header-footer", f"--print-to-pdf={output}", html_path.as_uri()],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        if not output.exists() or output.stat().st_size < 1000:
            subprocess.run(
                ["/usr/bin/libreoffice", f"-env:UserInstallation={(Path(temp) / 'lo').as_uri()}", "--headless",
                 "--convert-to", "pdf", "--outdir", temp, str(html_path)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            rendered = Path(temp) / "doc.pdf"
            if rendered.exists():
                shutil.copyfile(rendered, output)
    return output.exists() and output.stat().st_size >= 1000


def main() -> int:
    source = SOURCE.read_text()
    jobs = [(FULL[0], FULL[1], FULL[2], source)] + [
        (title, sub, name, sections_of(source, wanted)) for title, sub, name, wanted in SHEETS
    ]
    ok = True
    for title, sub, name, text in jobs:
        out = ROOT / "docs" / name
        if to_pdf(build_html(text, title, sub), out):
            print(f"Created {out}")
        else:
            print(f"PDF build failed for {name}", file=sys.stderr)
            ok = False
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
