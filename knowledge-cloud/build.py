#!/usr/bin/env python3
"""Build the Knowledge Cloud: cloud.template.html + knowledge-graph/demand-seed-data.json -> my-react-flow-app/public/cloud.html (served by Vite at /cloud.html)."""
import json,os
here=os.path.dirname(os.path.abspath(__file__)); root=os.path.dirname(here)
d=json.load(open(os.path.join(root,'knowledge-graph/demand-seed-data.json')))
N=d['nuggets']; R=d['relationships']
palette={'Data Semantics':'#b77cff','Data Governance':'#5cc8ff','AI Engineering':'#ff8a5c','DataOps':'#7ee0a5','Data Spaces':'#ffd166','Cross-cutting':'#f06cb0','Responsible Data':'#8fa7ff','Data Quality':'#5ff2e0'}
# Display names for domains: the data keeps its own names, the viewer shows the shorter one the client prefers.
DOMAIN_DISPLAY={'Data Semantics Description':'Data Semantics'}
def dom(n):
    d=(n.get('domain') or ['Cross-cutting'])[0] if len(n.get('domain') or [1])==1 else 'Cross-cutting'
    return DOMAIN_DISPLAY.get(d,d)
import re
# The client's titles open with an internal code ("DSD S3y: UFO ..."). The code stays in the data and becomes its own field;
# the viewer shows the name without it. Only a domain abbreviation followed by a P- or S-code counts, so a real title with a colon stays whole.
CODE=re.compile(r'^(?P<code>[A-Za-z]{2,8}\s+[PS](?:-?[A-Za-z0-9]+)?)\s*:\s+(?P<name>\S.*)$')
def split_title(t):
    m=CODE.match(t.strip()); return (m.group('name').strip(),m.group('code')) if m else (t.strip(),'')
def node(n):
    name,code=split_title(n['title'])
    return {'id':n['id'],'t':'p' if n['type']=='problem' else 's','n':name,'code':code,'full':n['title'],'d':dom(n),'desc':(n.get('description') or '').strip(),'w':(n.get('wiki_content') or '').strip()}
nodes=[node(n) for n in N]
print('titles with a code split off:',sum(1 for n in nodes if n['code']),'of',len(nodes))
cnt={}
for n in nodes: cnt[n['d']]=cnt.get(n['d'],0)+1
domains=[{'name':k,'color':palette[k],'count':cnt[k]} for k in sorted(cnt,key=lambda k:-cnt[k])]
links=[{'s':r['source_id'],'t':r['target_id'],'l':r['label_backward']} for r in R]
data=json.dumps({'domains':domains,'nodes':nodes,'links':links},ensure_ascii=False,separators=(',',':')).replace('</script','<\\/script')
out=os.path.join(root,'my-react-flow-app','public','cloud.html')
open(out,'w').write(open(os.path.join(here,'cloud.template.html')).read().replace('__DATA__',data))
print('built',os.path.relpath(out,root)+':',len(nodes),'nodes',len(links),'links')
