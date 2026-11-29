#!/usr/bin/env python3
"""Build a submission-ready PDF from the maintained project report sections."""
from pathlib import Path
import html
from html.parser import HTMLParser
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
OUTPUT = DOCS / "UAV_Swarm_Technical_Report.pdf"

ARCH = (DOCS / "ARCHITECTURE.md").read_text()
GAS = (DOCS / "GAS_REPORT.md").read_text()
SEC = (DOCS / "SECURITY.md").read_text()
CONTRIB = (DOCS / "CONTRIBUTIONS.md").read_text()
ATTR = (DOCS / "ATTRIBUTION.md").read_text()

# Keep the report self-contained and avoid duplicating the gas table, already
# included in Architecture's results section.
content = f"""# UAV Swarm Authentication and Rekey Governance

## Technical Report

**Submission draft**  
**Course / section:** ______________________________  
**Team members:** ______________________________  
**Date:** November 2026

<div class="notice">This report describes the implementation in this repository. Fill in the cover fields and replace contribution placeholders with the team's actual names and evidence before submission.</div>

{ARCH}

{SEC}

## Gas benchmark detail

{GAS}

{CONTRIB}

{ATTR}
"""
content = content.replace("# Technical report draft: UAV swarm authentication and rekey governance", "# System architecture and implementation", 1)

architecture_svg = r'''<svg class="diagram" viewBox="0 0 1000 450" role="img" aria-label="System architecture and trust boundaries">
<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="#53677c"/></marker></defs>
<rect x="18" y="34" width="232" height="376" rx="16" fill="#f3f6fb" stroke="#8ca3bc"/><text x="134" y="62" text-anchor="middle" class="boundary">WALLET / BROWSER</text>
<rect x="280" y="34" width="340" height="376" rx="16" fill="#effaf6" stroke="#6eaa92"/><text x="450" y="62" text-anchor="middle" class="boundary">OFF-CHAIN TRUST BOUNDARY</text>
<rect x="650" y="34" width="332" height="376" rx="16" fill="#f7f3ff" stroke="#9c87bc"/><text x="816" y="62" text-anchor="middle" class="boundary">PUBLIC EVM CHAIN</text>
<rect x="48" y="106" width="172" height="78" rx="12" class="node blue"/><text x="134" y="139" text-anchor="middle">React + ethers.js</text><text x="134" y="161" text-anchor="middle" class="small">roles, status, transactions</text>
<rect x="48" y="242" width="172" height="76" rx="12" class="node blue"/><text x="134" y="276" text-anchor="middle">MetaMask</text><text x="134" y="298" text-anchor="middle" class="small">operator signs actions</text>
<rect x="316" y="102" width="268" height="100" rx="12" class="node green"/><text x="450" y="136" text-anchor="middle">Node simulator + HTTP API</text><text x="450" y="159" text-anchor="middle" class="small">5 UAVs · HMAC challenges · local keys</text><text x="450" y="180" text-anchor="middle" class="small">quarantine trigger · live status</text>
<rect x="316" y="270" width="268" height="82" rx="12" class="node green"/><text x="450" y="304" text-anchor="middle">Event listener</text><text x="450" y="327" text-anchor="middle" class="small">UAVStatusChanged · EpochCommitted</text>
<rect x="688" y="102" width="256" height="96" rx="12" class="node purple"/><text x="816" y="137" text-anchor="middle">UAVRegistry</text><text x="816" y="161" text-anchor="middle" class="small">roles · membership · lifecycle</text><text x="816" y="181" text-anchor="middle" class="small">identity commitments only</text>
<rect x="688" y="270" width="256" height="96" rx="12" class="node purple"/><text x="816" y="305" text-anchor="middle">RekeyEpochManager</text><text x="816" y="329" text-anchor="middle" class="small">sequential epochs · auth digests</text><text x="816" y="349" text-anchor="middle" class="small">key commitment only</text>
<path d="M134 184 L134 242" class="edge" marker-end="url(#arrow)"/><text x="145" y="219" class="small">wallet request</text>
<path d="M220 280 C266 280 270 150 316 150" class="edge" marker-end="url(#arrow)"/><text x="236" y="223" class="small">HTTP</text>
<path d="M220 152 C488 30 610 80 688 142" class="edge" marker-end="url(#arrow)"/><text x="462" y="87" class="small">signed transaction</text>
<path d="M584 150 C642 150 640 316 688 316" class="edge" marker-end="url(#arrow)"/><text x="604" y="235" class="small">gateway tx</text>
<path d="M816 198 L816 270" class="edge" marker-end="url(#arrow)"/><text x="828" y="240" class="small">registry views</text>
<path d="M688 166 C616 204 617 311 584 311" class="edge dashed" marker-end="url(#arrow)"/><text x="592" y="354" class="small">events</text>
</svg>'''

flow_svg = r'''<svg class="diagram" viewBox="0 0 1000 270" role="img" aria-label="Authentication and rekey workflow">
<defs><marker id="arrow2" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="#53677c"/></marker></defs>
<rect x="20" y="78" width="170" height="110" rx="13" class="node blue"/><text x="105" y="111" text-anchor="middle">Operator / wallet</text><text x="105" y="138" text-anchor="middle" class="small">register identity</text><text x="105" y="158" text-anchor="middle" class="small">commit lifecycle action</text>
<rect x="260" y="78" width="190" height="110" rx="13" class="node purple"/><text x="355" y="111" text-anchor="middle">UAVRegistry</text><text x="355" y="138" text-anchor="middle" class="small">Active / Quarantined /</text><text x="355" y="158" text-anchor="middle" class="small">Revoked + validity</text>
<rect x="520" y="78" width="210" height="110" rx="13" class="node green"/><text x="625" y="111" text-anchor="middle">Simulator</text><text x="625" y="138" text-anchor="middle" class="small">mutual HMAC auth</text><text x="625" y="158" text-anchor="middle" class="small">derive keys off-chain</text>
<rect x="800" y="78" width="180" height="110" rx="13" class="node purple"/><text x="890" y="111" text-anchor="middle">Epoch manager</text><text x="890" y="138" text-anchor="middle" class="small">commit N+1</text><text x="890" y="158" text-anchor="middle" class="small">accept authorized digests</text>
<path d="M190 132 L260 132" class="edge" marker-end="url(#arrow2)"/><path d="M450 132 L520 132" class="edge" marker-end="url(#arrow2)"/><path d="M730 132 L800 132" class="edge" marker-end="url(#arrow2)"/>
<text x="225" y="115" text-anchor="middle" class="small">identity commitment</text><text x="485" y="115" text-anchor="middle" class="small">status events</text><text x="765" y="115" text-anchor="middle" class="small">key commitment</text>
<text x="500" y="234" text-anchor="middle" class="small">On compromise: failed challenge → quarantine event → next epoch excludes quarantined UAV → session keys remain off-chain</text>
</svg>'''

def replace_mermaid(match):
    source = match.group(1)
    if "flowchart LR" in source:
        return architecture_svg
    if "sequenceDiagram" in source:
        return flow_svg
    # Class diagram is represented in the architecture flow above; preserve a
    # concise inheritance summary as accessible text rather than raw syntax.
    return '<div class="diagram-note"><b>Contract structure:</b> OpenZeppelin AccessControl and Pausable → SwarmAccessBase → UAVRegistry and RekeyEpochManager. The manager holds an immutable registry reference for read-only membership checks.</div>'

content = re.sub(r"```mermaid\s*\n(.*?)\n```", replace_mermaid, content, flags=re.S)
content = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", content)
content = content.replace("# Technical report draft: UAV swarm authentication and rekey governance", "")
content = content.replace("# UAV Swarm Authentication and Rekey Governance", '<div class="cover-title">UAV Swarm Authentication<br>and Rekey Governance</div>')
content = content.replace("## Technical Report", '<div class="cover-subtitle">Technical Report</div>')

import markdown
body = markdown.markdown(content, extensions=["tables", "fenced_code", "sane_lists", "nl2br"])
style = r'''<style>
@page { size: A4; margin: 18mm 17mm 20mm; @bottom-center { content: "UAV Swarm Technical Report  ·  " counter(page); color:#64748b; font-size:8pt; } }
@page:first { margin: 0; @bottom-center { content:""; } }
* { box-sizing:border-box; }
body { font-family: "Arial", "Liberation Sans", sans-serif; color:#172337; font-size:9.4pt; line-height:1.48; }
.cover-title { height:154mm; padding:52mm 24mm 0; background:linear-gradient(135deg,#10243d,#175b68); color:#fff; font-size:31pt; line-height:1.18; font-weight:700; }
.cover-subtitle { background:#175b68; color:#c9eff0; padding:0 24mm 10mm; font-size:18pt; }
body > h1:first-of-type { display:none; }
body > p { margin:5mm 24mm; }
body > .notice { display:block; margin:6mm 24mm 0; padding:4mm; border-left:3px solid #d38e39; background:#fff7e8; break-after:page; }
h1 { font-size:21pt; color:#123451; border-bottom:1.5px solid #3f8a91; padding-bottom:4pt; margin:18pt 0 9pt; page-break-after:avoid; }
h2 { font-size:14pt; color:#176276; margin:14pt 0 6pt; page-break-after:avoid; }
h3 { font-size:11pt; color:#294962; margin:10pt 0 4pt; page-break-after:avoid; }
p { margin:5pt 0 7pt; }
ul,ol { padding-left:19pt; }
li { margin:2pt 0; }
table { width:100%; border-collapse:collapse; margin:8pt 0 12pt; font-size:8.1pt; page-break-inside:auto; }
thead { display:table-header-group; } tr { page-break-inside:avoid; }
th { background:#17485c; color:#fff; text-align:left; } th,td { border:0.5pt solid #cbd5e1; padding:5pt; vertical-align:top; }
tr:nth-child(even) td { background:#f5f8fb; }
code { font-family: "Liberation Mono", monospace; font-size:8pt; background:#eef2f7; padding:1pt 2pt; }
pre { white-space:pre-wrap; background:#f2f5f8; border:1px solid #d8e0e9; padding:8pt; font-size:7.5pt; }
.diagram { width:100%; height:auto; margin:8pt 0 13pt; page-break-inside:avoid; }
.node { stroke-width:1.5; } .blue { fill:#e6f0fb; stroke:#7298bd; } .green { fill:#e2f4ed; stroke:#72aa90; } .purple { fill:#eee8f7; stroke:#9c83bc; }
.diagram text { font-family:Arial,sans-serif; fill:#193247; font-size:14px; font-weight:600; } .diagram .small { font-size:10px; font-weight:400; fill:#486075; } .diagram .boundary { font-size:12px; letter-spacing:1px; fill:#43576c; }
.edge { fill:none; stroke:#53677c; stroke-width:1.8; } .dashed { stroke-dasharray:6 4; }
.diagram-note { padding:8pt; border:1px solid #cbd5e1; border-radius:5pt; background:#f5f8fb; margin:6pt 0 10pt; }
a { color:#126b83; text-decoration:none; }
blockquote { border-left:3px solid #6d9aa7; margin:8pt 0; padding:3pt 10pt; color:#40576c; }
</style>'''
page = f"<!doctype html><html><head><meta charset='utf-8'><title>UAV Swarm Technical Report</title>{style}</head><body>{body}</body></html>"

with tempfile.TemporaryDirectory(prefix="uav-report-") as temp:
    html_path = Path(temp) / "report.html"
    html_path.write_text(page)
    chromium = "/usr/bin/chromium"
    profile = Path(temp) / "chrome-profile"
    chrome = subprocess.run([chromium, "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", f"--user-data-dir={profile}", f"--print-to-pdf={OUTPUT}", html_path.as_uri()], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if chrome.returncode != 0 or not OUTPUT.exists() or OUTPUT.stat().st_size < 1000:
        # LibreOffice is a stable fallback on systems where headless Chromium
        # cannot initialize its profile or sandbox.
        profile_uri = (Path(temp) / "lo-profile").as_uri()
        fallback = subprocess.run(["/usr/bin/libreoffice", "-env:UserInstallation=" + profile_uri, "--headless", "--convert-to", "pdf", "--outdir", temp, str(html_path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        rendered = Path(temp) / "report.pdf"
        if fallback.returncode != 0 or not rendered.exists():
            class TextReport(HTMLParser):
                def __init__(self):
                    super().__init__()
                    self.out, self.buf, self.cell, self.row = [], [], None, []
                    self.heading = 0
                    self.in_svg = False
                    self.listing = 0
                    self.in_table = False
                def handle_starttag(self, tag, attrs):
                    attrs = dict(attrs)
                    if tag in ("h1", "h2", "h3"):
                        self.heading = {"h1": 1, "h2": 2, "h3": 2}[tag]
                        self.buf = []
                    elif tag == "svg":
                        self.in_svg = True
                        label = attrs.get("aria-label", "system workflow")
                        if "architecture" in label.lower():
                            diagram = "Browser: React + ethers.js -> MetaMask -> signed calls -> EVM contracts\nOff-chain: HTTP API <-> 5-UAV simulator and event listener\nChain: UAVRegistry <-> RekeyEpochManager (immutable read-only registry calls)\nEvents: UAVStatusChanged / EpochCommitted -> simulator -> live UI"
                        else:
                            diagram = "Operator registers UAV -> Registry records identity commitment and lifecycle\nSimulator runs mutual HMAC challenge-response and derives local session keys\nManager commits epoch N+1 commitment -> active UAVs submit auth digests\nCompromise: failed challenge -> quarantine event -> rekey excludes quarantined node"
                        self.out.append("\n.PP\n[Diagram: " + label + "]\n.DS\n" + diagram + "\n.DE\n")
                    elif tag == "table": self.in_table = True
                    elif tag == "tr": self.row = []
                    elif tag in ("td", "th"): self.cell = []
                    elif tag == "li": self.listing += 1; self.buf = []
                    elif tag == "br" and not self.in_svg: self.buf.append(" ")
                def handle_endtag(self, tag):
                    if tag == "svg": self.in_svg = False
                    elif tag in ("h1", "h2", "h3"):
                        title = "".join(self.buf).strip()
                        title = re.sub(r"^\d+(?:\.\d+)*\.?\s*", "", title)
                        self.out.append(f"\n.NH {self.heading}\n{title}\n")
                        self.heading = 0
                        self.buf = []
                    elif tag in ("td", "th"):
                        self.row.append("".join(self.cell).strip()); self.cell = None
                    elif tag == "tr":
                        self.out.append("\n.PP\n" + " | ".join(self.row) + "\n")
                    elif tag == "table": self.in_table = False
                    elif tag == "li":
                        self.out.append("\n.IP \\(bu 2\n" + "".join(self.buf).strip() + "\n")
                        self.listing = max(0, self.listing - 1)
                        self.buf = []
                    elif tag in ("p", "blockquote", "pre", "div") and self.buf:
                        self.out.append("\n.PP\n" + "".join(self.buf).strip().replace("→", "inherits") + "\n")
                        self.buf = []
                def handle_data(self, data):
                    if self.in_svg: return
                    target = self.cell if self.in_table and self.cell is not None else self.buf
                    target.append(data)

            parser = TextReport()
            notice_at = body.find('<div class="notice">')
            report_start = body.find("</div>", notice_at) + len("</div>")
            report_html = body[report_start:]
            parser.feed(report_html)
            report_text = ".ce 1\n.ps 18\nUAV Swarm Authentication and Rekey Governance\n.ps 14\n.ce 1\nTechnical Report - Submission Draft\n.ps 10\n.sp 3\n.nf\nCourse / section: ______________________________\nTeam members: ______________________________\nDate: November 2026\n.fi\n.bp\n" + "".join(parser.out)
            safe = []
            for line in report_text.splitlines():
                if re.match(r"^\.(ce|ps|sp|nf|fi|bp|NH|PP|IP|DS|DE)\b", line):
                    pass
                else:
                    line = line.replace("\\", "\\e")
                if line.startswith((".", "'")) and not re.match(r"^\.(ce|ps|sp|nf|fi|bp|NH|PP|IP|DS|DE)\b", line):
                    line = "\\&" + line
                safe.append(line)
            groff_src = Path(temp) / "report.ms"
            groff_src.write_text("\n".join(safe))
            with (Path(temp) / "report.pdf").open("wb") as pdf:
                subprocess.run(["groff", "-Tpdf", "-ms", str(groff_src)], check=True, stdout=pdf)
            shutil.copyfile(Path(temp) / "report.pdf", OUTPUT)
        else:
            shutil.copyfile(rendered, OUTPUT)

print(f"Created {OUTPUT}")
