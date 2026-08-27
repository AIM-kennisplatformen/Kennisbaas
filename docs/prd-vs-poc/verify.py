#!/usr/bin/env python3
"""Verification gates for the PRD-versus-POC audit.

Run from this directory:

    python3 verify.py

Requires PyYAML and an authenticated `gh`. Exits non-zero if any gate fails.

The gates check internal consistency and source fidelity, not product judgement.
They answer "did we skip anything, and does the manifest hold together" — they
cannot tell you whether a status is the right call.

When re-running the audit after a merge (see README, "Re-running this after the
merge"), run this first: if gate 1 fails, the upstream sources changed and the
snapshot must be refreshed before anything else is trusted.
"""

import json
import pathlib
import re
import subprocess
import sys
from collections import Counter

try:
    import yaml
except ImportError:
    sys.exit("PyYAML is required: pip3 install --user pyyaml")

HERE = pathlib.Path(__file__).parent
SOURCES = HERE / "sources"
COVERAGE = HERE / "matrix"

SOURCE_REPO = "AIM-kennisplatformen/k-baas-2"
SOURCE_COMMIT = "a523fd65770bfa7f84f5ed6cf99eaa8b46d97e45"
POC_REPO = "AIM-kennisplatformen/Kennisbaas"
POC_COMMIT = "e2625a9c5f6aa9392b603da111b6023ee2c56f79"  # editing, round two

failures: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    print(f"{'PASS' if ok else 'FAIL'} {name}" + (f" — {detail}" if detail else ""))
    if not ok:
        failures.append(name)


def gh(*args: str) -> str:
    return subprocess.run(["gh", *args], capture_output=True, text=True).stdout


def local_path(upstream: str) -> pathlib.Path:
    name = upstream.split("/")[-1]
    return SOURCES / ("prd/" + name if upstream.startswith("docs/prd/") else name)


def gate_sources() -> None:
    print("=== Gate 1: sources ===")
    tree = gh(
        "api",
        f"repos/{SOURCE_REPO}/git/trees/{SOURCE_COMMIT}?recursive=1",
        "--jq",
        '.tree[] | select(.type=="blob") '
        '| select(.path=="docs/User-Stories-Acceptance-Criteria-Deliverables.md" '
        'or .path=="docs/knowledge-graph-wiki-ui-ux-spec.md" '
        'or (.path|startswith("docs/prd/"))) | [.path,.sha] | @tsv',
    )
    entries = [line.split("\t") for line in tree.splitlines() if line]
    if not entries:
        check("upstream tree reachable", False, "gh returned nothing")
        return

    prd = [e for e in entries if e[0].startswith("docs/prd/")]
    check("15 files in docs/prd/", len(prd) == 15, str(len(prd)))
    check("2 sibling documents", len(entries) - len(prd) == 2)

    mismatched = []
    for path, sha in entries:
        copy = local_path(path)
        if not copy.exists():
            mismatched.append(f"{copy.name} missing")
            continue
        actual = subprocess.check_output(["git", "hash-object", str(copy)], text=True).strip()
        if actual != sha:
            mismatched.append(f"{copy.name} changed upstream")
    check("all snapshots match upstream blob SHAs", not mismatched, "; ".join(mismatched))

    register = (COVERAGE / "source-register.md").read_text()
    absent = [p for p, _ in entries if p not in register]
    check("every source has a register row", not absent, str(absent))


def gate_stories() -> None:
    print("=== Gate 2: stories ===")
    src = (SOURCES / "User-Stories-Acceptance-Criteria-Deliverables.md").read_text()
    ids = re.findall(r"^### Story ([0-9.]+):", src, re.M)
    epics = re.findall(r"^## (Epic [0-9.]+):", src, re.M)

    check("62 story headings", len(ids) == 62, str(len(ids)))
    check("no duplicate story ids", len(set(ids)) == len(ids))
    check("13 epics", len(epics) == 13, str(len(epics)))

    coverage = (COVERAGE / "stories.md").read_text()
    absent = [i for i in ids if not re.search(r"^\| " + re.escape(i) + r" \|", coverage, re.M)]
    check("every story appears in coverage", not absent, str(absent))


def gate_requirements() -> None:
    print("=== Gate 3: requirements ===")
    fr_src = (SOURCES / "prd/functional-requirements-mvp.md").read_text()
    nfr_src = (SOURCES / "prd/non-functional-requirements-mvp.md").read_text()
    pm_src = (SOURCES / "prd/out-of-scope-ideas-post-mvp.md").read_text()

    fr_bullets = len(re.findall(r"^- ", fr_src, re.M))
    nfr_bullets = len(re.findall(r"^\s*- ", nfr_src, re.M))
    pm_bullets = len(re.findall(r"^- ", pm_src, re.M))

    check("53 functional bullets upstream", fr_bullets == 53, str(fr_bullets))
    check("57 non-functional bullets upstream", nfr_bullets == 57, str(nfr_bullets))
    check("31 post-MVP bullets upstream", pm_bullets == 31, str(pm_bullets))

    def rows(name: str) -> int:
        return len(re.findall(r"^\| \d+ \|", (COVERAGE / name).read_text(), re.M))

    check("53 rows in functional.md", rows("functional.md") == 53, str(rows("functional.md")))
    check("57 rows in non-functional.md", rows("non-functional.md") == 57, str(rows("non-functional.md")))

    for name in ("ux-and-future.md", "poc-only.md", "pending-branches.md"):
        check(f"{name} present", (COVERAGE / name).stat().st_size > 500)


def gate_manifest() -> None:
    print("=== Gate 4: manifest ===")
    data = yaml.safe_load((HERE / "backlog.yaml").read_text())
    items = data["items"]
    ids = [i["id"] for i in items]
    caps = [i["capability_id"] for i in items]

    check("manifest parses", True, f"{len(items)} items")
    check("unique item ids", len(set(ids)) == len(ids))
    check("unique capability ids", len(set(caps)) == len(caps),
          str([c for c in set(caps) if caps.count(c) > 1]))
    creatable = {i["id"] for i in items if i.get("import") == "create"}
    # A reference to a skipped item is a real bug: the importer's second pass
    # would try to link a parent or blocker that was never created.
    check("parent references resolve to an item that will be created",
          all(i.get("parent_id") in creatable for i in items if i.get("parent_id")))
    check("dependencies resolve to items that will be created",
          all(x in creatable for i in items for x in (i.get("depends_on") or [])))
    retired = {a for i in items for a in (i.get("absorbed") or [])}
    refs = {x for i in items for x in (i.get("depends_on") or [])}
    refs |= {i["parent_id"] for i in items if i.get("parent_id")}
    check("no reference to a retired id", not (refs & retired), str(sorted(refs & retired)))
    check("every item names a BDD target",
          all(i.get("bdd_target") for i in items))
    check("every item declares a review route",
          all(i.get("review_route") in ("human", "automated") for i in items))

    check("no superseded-rejected rows",
          not [i["id"] for i in items if i["approach"] == "superseded-rejected"])
    check("no implemented or decision rows",
          not [i["id"] for i in items if i["coverage"] in ("implemented", "decision")])
    check("every item has acceptance criteria",
          all(i.get("acceptance_criteria") for i in items))
    check("every item declares criteria provenance",
          all(i.get("acceptance_criteria_source") in ("quoted", "mixed", "derived")
              for i in items))

    caps_in_manifest = {i["capability_id"] for i in items}
    cited = set()
    for name in ("stories.md", "functional.md", "non-functional.md", "ux-and-future.md"):
        cited |= set(re.findall(r"CAP-\d+", (COVERAGE / name).read_text()))
    cited.discard("CAP-000")
    check("every manifest capability is cited in the matrix",
          not (caps_in_manifest - cited), str(sorted(caps_in_manifest - cited)))
    check("every cited capability exists in the manifest",
          not (cited - caps_in_manifest), str(sorted(cited - caps_in_manifest)))
    check("every item declares an import decision",
          all(i.get("import") in ("create", "skip") for i in items))
    check("every skip has a reason",
          all(i.get("skip_reason") for i in items if i.get("import") == "skip"))

    # Anything already owned by an issue, or already built on an unmerged branch,
    # must be skip — otherwise an importer creates duplicates.
    should_skip = [
        i["id"] for i in items
        if (i.get("pending_work")
            or any(r["relation"] == "tracks" for r in (i.get("related_issues") or [])))
        and i.get("import") != "skip"
    ]
    check("owned or pending items are marked skip", not should_skip, str(should_skip))

    numbers = sorted({r["number"] for i in items for r in (i.get("related_issues") or [])})
    raw = gh("api", f"repos/{POC_REPO}/issues?state=all&per_page=100", "--paginate",
             "--jq", ".[]|[.number,.state]|@tsv")
    states = {int(n): s for n, s in (l.split("\t") for l in raw.splitlines() if l)}
    stale = [n for n in numbers if states.get(n) != "open"]
    check(f"all {len(numbers)} referenced issues exist and are open", not stale, str(stale))

    index = (HERE / "backlog-index.md").read_text()
    listed = set(re.findall(r"^\| (\d{3}) \|", index, re.M))
    expected = {i["id"].replace("PRD-GAP-", "") for i in items}
    check("index lists every manifest item", not (expected - listed),
          str(sorted(expected - listed)))
    # Retired ids may also appear, but only in the retirement table.
    resolved_ids = {r["id"].replace("PRD-GAP-", "") for r in (data.get("resolved") or [])}
    stray = listed - expected - resolved_ids - {a.replace("PRD-GAP-", "") for a in retired}
    check("index lists nothing unknown", not stray, str(sorted(stray)))

    resolved = {r["id"] for r in (data.get("resolved") or [])}
    check("resolved items are out of the manifest", not (resolved & set(ids)),
          str(sorted(resolved & set(ids))))
    check("every resolved item cites evidence and a commit",
          all(r.get("evidence") and r.get("poc_commit") for r in (data.get("resolved") or [])))

    print()
    print("import:", dict(Counter(i["import"] for i in items)))
    print("horizon:", dict(Counter(i["horizon"] for i in items)))
    print("kind:   ", dict(Counter(i["item_kind"] for i in items)))
    print("coverage:", dict(Counter(i["coverage"] for i in items)))


def main() -> int:
    gate_sources()
    gate_stories()
    gate_requirements()
    gate_manifest()
    print()
    if failures:
        print(f"RESULT: {len(failures)} failure(s): {failures}")
        return 1
    print("RESULT: all gates pass")
    return 0


if __name__ == "__main__":
    sys.exit(main())
