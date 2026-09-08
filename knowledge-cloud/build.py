#!/usr/bin/env python3
"""Build the Knowledge Cloud: cloud.template.html + knowledge-graph/demand-seed-data.json -> my-react-flow-app/public/cloud.html (served by Vite at /cloud.html)."""
import json,os
here=os.path.dirname(os.path.abspath(__file__)); root=os.path.dirname(here)
d=json.load(open(os.path.join(root,'knowledge-graph/demand-seed-data.json')))
N=d['nuggets']; R=d['relationships']
palette={'Data Semantics Description':'#b77cff','Data Governance':'#5cc8ff','AI Engineering':'#ff8a5c','DataOps':'#7ee0a5','Data Spaces':'#ffd166','Cross-cutting':'#f06cb0','Responsible Data':'#8fa7ff','Data Quality':'#5ff2e0'}
dom=lambda n:(n.get('domain') or ['Cross-cutting'])[0] if len(n.get('domain') or [1])==1 else 'Cross-cutting'
nodes=[{'id':n['id'],'t':'p' if n['type']=='problem' else 's','n':n['title'],'d':dom(n),'desc':(n.get('description') or '').strip(),'w':(n.get('wiki_content') or '').strip()} for n in N]
cnt={}
for n in nodes: cnt[n['d']]=cnt.get(n['d'],0)+1
domains=[{'name':k,'color':palette[k],'count':cnt[k]} for k in sorted(cnt,key=lambda k:-cnt[k])]
links=[{'s':r['source_id'],'t':r['target_id'],'l':r['label_backward']} for r in R]
data=json.dumps({'domains':domains,'nodes':nodes,'links':links},ensure_ascii=False,separators=(',',':')).replace('</script','<\\/script')
out=os.path.join(root,'my-react-flow-app','public','cloud.html')
open(out,'w').write(open(os.path.join(here,'cloud.template.html')).read().replace('__DATA__',data))
print('built',os.path.relpath(out,root)+':',len(nodes),'nodes',len(links),'links')
