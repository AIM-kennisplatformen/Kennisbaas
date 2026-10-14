#!/usr/bin/env python3
"""Build the progress overview for the product owner.

Reads four sources and writes one self-contained HTML page:

  1. the user stories in user-stories/NNN-*.md (title, user story, acceptance criteria);
  2. register.json in this folder (persona, part, function or technique, evidence per criterion);
  3. the GitHub project board (status per issue), fetched with `gh` unless --board is given;
  4. the output of the Knowledge Cloud e2e run (`node knowledge-cloud/e2e.mjs`), optional;
  5. the assessment of the 62 stories of the old PRD (docs/prd-vs-poc/matrix/stories.md), optional.

Usage (from the repository root):

  python3 user-stories/voortgang/build.py --e2e-log /tmp/cloud-e2e.log --out /tmp/voortgang.html

Nothing is sent anywhere; the page is published as a claude.ai artifact by hand or by Claude.
"""
import argparse, datetime, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))

BOARD_STATUS = {'Done': 'werkt', 'Review': 'review', 'AI Review': 'review', 'In Progress': 'bouw',
                'Ready': 'gepland', 'Backlog': 'idee'}


def sh(*cmd):
    return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True).stdout.strip()


def parse_story(path):
    text = open(path, encoding='utf-8').read()
    m = re.match(r'#\s*(\d{3}):\s*(.+)', text)
    sid, title = (m.group(1), m.group(2).strip()) if m else (os.path.basename(path)[:3], os.path.basename(path))
    us = ''
    um = re.search(r'## User Story\s*\n(.*?)(?=\n## )', text, re.S)
    if um:
        us = ' '.join(l.strip() for l in um.group(1).strip().splitlines() if l.strip())
        us = re.sub(r'\*\*(.+?)\*\*', r'\1', us)
    acs = [{'id': a, 'name': n.strip()} for a, n in re.findall(r'^###\s*(AC-\d+):\s*(.+)$', text, re.M)]
    return {'id': sid, 'title': title, 'story': us, 'acs': acs,
            'file': os.path.relpath(path, ROOT)}


def load_board(path):
    if path:
        raw = json.load(open(path))
    else:
        out = subprocess.run(['gh', 'project', 'item-list', '2', '--owner', 'AIM-kennisplatformen',
                              '--limit', '300', '--format', 'json'], cwd=ROOT, capture_output=True, text=True)
        if out.returncode:
            sys.exit('Could not read the board with gh: ' + out.stderr.strip())
        raw = json.loads(out.stdout)
    items = []
    for it in raw.get('items', []):
        c = it.get('content') or {}
        if c.get('number') is None:
            continue
        items.append({'n': c['number'], 'title': c.get('title') or it.get('title') or '',
                      'status': it.get('status'), 'labels': it.get('labels') or []})
    return items


def load_e2e(path):
    if not path:
        return None
    ok, fail = set(), set()
    for line in open(path, encoding='utf-8'):
        m = re.match(r'^\s*(ok|FAIL)\s{2,}(.+?)(?:\s{2}\(.*\))?\s*$', line)
        if m:
            (ok if m.group(1) == 'ok' else fail).add(m.group(2).strip())
    when = datetime.datetime.fromtimestamp(os.path.getmtime(path)).strftime('%Y-%m-%d %H:%M')
    return {'ok': ok, 'fail': fail, 'when': when}


def load_prd(path):
    if path and os.path.exists(path):
        text = open(path, encoding='utf-8').read()
    else:
        for ref in ('docs/prd-vs-poc/matrix/stories.md',):
            if os.path.exists(os.path.join(ROOT, ref)):
                text = open(os.path.join(ROOT, ref), encoding='utf-8').read()
                break
        else:
            text = sh('git', 'show', 'origin/docs/prd-gap-analysis:docs/prd-vs-poc/matrix/stories.md')
    rows, epic = [], None
    for line in text.splitlines():
        m = re.match(r'## (Epic [^:]+): (.*)', line)
        if m:
            epic = (m.group(1), m.group(2).strip())
            continue
        if epic and line.startswith('| ') and not line.startswith('| Story') and not line.startswith('|---'):
            c = [x.strip() for x in line.strip().strip('|').split('|')]
            if len(c) >= 9 and re.match(r'^\d', c[0]):
                rows.append({'epic': epic[0], 'epicTitle': epic[1], 'id': c[0], 'title': c[1],
                             'cov': c[3].strip('`'), 'app': c[4].strip('`'), 'issues': c[7] if c[7] != '—' else '',
                             'evidence': c[8]})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--board', help='board JSON from `gh project item-list` (default: fetch now)')
    ap.add_argument('--e2e-log', help='output of node knowledge-cloud/e2e.mjs')
    ap.add_argument('--prd', help='docs/prd-vs-poc/matrix/stories.md (default: repo or gap-analysis branch)')
    ap.add_argument('--out', required=True)
    a = ap.parse_args()

    reg = json.load(open(os.path.join(HERE, 'register.json'), encoding='utf-8'))
    stories = [parse_story(os.path.join(ROOT, 'user-stories', f))
               for f in sorted(os.listdir(os.path.join(ROOT, 'user-stories'))) if re.match(r'\d{3}-.*\.md$', f)]
    board = load_board(a.board)
    e2e = load_e2e(a.e2e_log)
    prd = load_prd(a.prd)
    warnings = []

    linked = set()
    items = []
    for s in stories:
        meta = reg['stories'].get(s['id'], {})
        issues = list(meta.get('issues', []))
        bstat = None
        # an issue whose title carries this story's number AND the same title is the same story
        for b in board:
            m = re.match(r'(\d{3}):\s*(.+)', b['title'])
            if m and m.group(1) == s['id'] and m.group(2).strip().lower().replace('—', '-') == s['title'].lower().replace('—', '-'):
                issues = [b['n']] + [i for i in issues if i != b['n']]
                bstat = b['status']
                linked.add(b['n'])
        acs = []
        for ac in s['acs']:
            ev = (meta.get('acs') or {}).get(ac['id'])
            row = {'id': ac['id'], 'name': ac['name']}
            if ev:
                row['werkt'], row['bewijs'] = ev['status'], ev.get('bewijs', '')
                if e2e and row['bewijs'].startswith('test:'):
                    names = [x.strip() for x in row['bewijs'][5:].split(';')]
                    seen = [n for n in names if n in e2e['ok'] or n in e2e['fail']]
                    for name in names:
                        if name not in seen:
                            warnings.append(f"{s['id']} {ac['id']}: named check '{name}' not found in the e2e log")
                    if any(n in e2e['fail'] for n in seen):
                        row['werkt'], row['bewijs'] = 'nee', 'test faalt in de laatste run: ' + '; '.join(n for n in seen if n in e2e['fail'])
            acs.append(row)
        if meta.get('acs'):
            vals = [x.get('werkt') for x in acs]
            status = 'werkt' if vals and all(v == 'ja' for v in vals) else ('deels' if any(v in ('ja', 'deels') for v in vals) else 'gepland')
            bron = 'tests'
        else:
            status = BOARD_STATUS.get(bstat, 'onbekend') if bstat else 'onbekend'
            bron = 'bord' if bstat else 'geen'
        items.append({'key': 'S' + s['id'], 'label': 'Story ' + s['id'], 'title': s['title'], 'story': s['story'],
                      'file': s['file'], 'persona': meta.get('persona', 'maker'), 'onderdeel': meta.get('onderdeel', 'editor'),
                      'soort': meta.get('soort', 'functie'), 'issues': issues, 'status': status, 'bron': bron,
                      'boardStatus': bstat, 'acs': acs, 'perAc': bool(meta.get('acs'))})

    bugs, epics = [], []
    over = reg.get('bord', {})
    for b in board:
        if b['n'] in linked:
            continue
        labels = [l.lower() for l in b['labels']]
        title = re.sub(r'^\d{3}:\s*', '', b['title'])
        if 'bug' in labels:
            bugs.append({'n': b['n'], 'title': title, 'status': BOARD_STATUS.get(b['status'], 'onbekend')})
            continue
        if 'epic' in labels:
            epics.append({'n': b['n'], 'title': re.sub(r'^Epic:\s*', '', title)})
            continue
        o = over.get(str(b['n']), {})
        soort = o.get('soort') or ('techniek' if any(l in labels for l in ('task', 'question', 'documentation')) or not labels else 'functie')
        epic = next((l.split(':', 1)[1] for l in b['labels'] if l.startswith('epic:')), '')
        items.append({'key': 'I' + str(b['n']), 'label': '#' + str(b['n']), 'title': title, 'story': '',
                      'persona': o.get('persona', 'maker'), 'onderdeel': o.get('onderdeel', 'editor'), 'soort': soort,
                      'issues': [b['n']], 'status': BOARD_STATUS.get(b['status'], 'onbekend'), 'bron': 'bord',
                      'boardStatus': b['status'], 'acs': [], 'perAc': False, 'epic': epic})

    # the old PRD: technique, decision, covered, open (in themes)
    pr = reg['prd']
    for r in prd:
        if r['epic'] == 'Epic 1' or r['id'] in pr.get('techniek_extra', []) or r['app'] == 'superseded-rejected' and r['cov'] != 'decision':
            r['groep'] = 'techniek'
        elif r['cov'] == 'decision':
            r['groep'] = 'beslissing'
        elif r['cov'] in ('implemented', 'partial'):
            r['groep'] = 'gedekt'
        else:
            r['groep'] = 'open'
        r['thema'] = pr['themas'].get(r['id'], '')
        r['opmerking'] = pr['opmerkingen'].get(r['id'], '')
        r['zieOok'] = pr.get('zie_ook_story', {}).get(r['id']) or pr['zie_ook'].get(r['epic'], '')
        if r['groep'] == 'open' and not r['thema']:
            warnings.append(f"PRD {r['id']} is open but has no theme in register.json")

    head = sh('git', 'rev-parse', '--short', 'HEAD')
    data = {
        'meta': {
            'gemaakt': datetime.datetime.now().strftime('%Y-%m-%d %H:%M'),
            'commit': head, 'commitTitel': sh('git', 'log', '-1', '--format=%s'),
            'bord': {'items': len(board)},
            'e2e': ({'ok': len(e2e['ok']), 'fail': len(e2e['fail']), 'wanneer': e2e['when']} if e2e else None),
            'prdBron': 'k-baas-2 PRD, beoordeeld op 27 augustus 2026 (docs/prd-vs-poc)',
        },
        'labels': reg['labels'], 'items': items, 'bugs': bugs, 'epics': epics, 'prd': prd,
    }
    tpl = open(os.path.join(HERE, 'template.html'), encoding='utf-8').read()
    blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    open(a.out, 'w', encoding='utf-8').write(tpl.replace('__DATA__', blob))
    fn = sum(1 for i in items if i['soort'] == 'functie')
    print(f"wrote {os.path.relpath(a.out)}: {len(items)} items ({fn} function), {len(bugs)} known bugs, {len(prd)} old PRD stories")
    for w in warnings:
        print('warning:', w)


if __name__ == '__main__':
    main()
