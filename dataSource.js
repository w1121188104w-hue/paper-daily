export function withJournalNames(data) {
  const names=new Map((data.journals||[]).filter(j=>j.display_name).map(j=>[j.key,j.display_name]));
  return {...data,papers:data.papers.map(p=>names.has(p.journal_key)?{...p,journal_display_name:names.get(p.journal_key)}:p)};
}
// Keep only the validator in memory. A failed parse must not advance it.
export async function readLocalSnapshot({fetchImpl=fetch,signal,etag}={}) {
  const response=await fetchImpl('./data.json',{cache:'no-store',signal,headers:etag?{'If-None-Match':etag}:{}});
  if(response.status===304&&etag)return null;
  if(!response.ok)throw Error('WEBSITE_READ_FAILED');
  const data=await response.json();
  return {data:withJournalNames(data),etag:response.headers.get('etag')};
}

// Public delivery: the small index is also the complete default homepage.
// No request for an article, journal or page is needed after the background load.
async function unpack(bytes){
  if(typeof DecompressionStream==='function'){
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  }
  await import('./inflate.js');
  return JSON.parse(new TextDecoder().decode(globalThis.pako.ungzip(new Uint8Array(bytes))));
}
function provisional(index,response){
  if(!index.first_batch)return;
  const stamp=Date.parse(response.headers?.get('last-modified')),batch=index.first_batch;
  if(!Number.isFinite(stamp)||stamp<Date.parse(batch.at)-1000)return;
  const day=t=>new Date(t+8*3600000).toISOString().slice(0,10);
  const old=day(Date.parse(batch.at)),newDay=day(stamp),counts=index.home.counts;
  if(old!==newDay&&batch.research){
    counts[old]-=batch.research;
    if(!counts[old])delete counts[old];
    counts[newDay]=(counts[newDay]||0)+batch.research;
  }
  const ids=new Set(batch.ids),at=new Date(stamp).toISOString();
  return papers=>{for(const p of papers)if(ids.has(p.id)){p.first_seen_at=at;p.first_seen_date=newDay;}};
}
function checkMembership(index,papers,catalogs){
  const tally=new Map(index.journals.map(j=>[j.key,{papers:j.paper_count,catalogs:j.catalog_count}]));
  const ids=new Map(papers.map(p=>[p.id,p])),seen=new Set();
  if(papers.length!==index.paper_count||catalogs.length!==index.catalog_count||ids.size!==papers.length)
    throw Error('WEBSITE_TOTAL_MISMATCH');
  for(const p of papers){
    if(!tally.has(p.journal_key))throw Error('WEBSITE_JOURNAL_INVALID');
    tally.get(p.journal_key).papers--;
  }
  for(const c of catalogs){
    if(!tally.has(c.journal_key)||seen.has(c.id)||c.article_ids.length!==c.paper_count)throw Error('WEBSITE_JOURNAL_INVALID');
    seen.add(c.id);tally.get(c.journal_key).catalogs--;
    for(const id of c.article_ids){
      const p=ids.get(id);
      if(!p||p.journal_key!==c.journal_key||p.catalog_id!==c.id)throw Error('WEBSITE_CATALOG_MISMATCH');
      ids.delete(id);
    }
  }
  if(ids.size||[...tally.values()].some(t=>t.papers||t.catalogs))throw Error('WEBSITE_TOTAL_MISMATCH');
}
export async function loadWebsiteData({split=false,fetchImpl=fetch,signal,cryptoImpl=globalThis.crypto,onHome,refresh=false}={}) {
  if(!split)return (await readLocalSnapshot({fetchImpl,signal})).data;
  async function get(url,cache='no-store'){
    const r=await fetchImpl(url,{cache,signal});if(!r.ok)throw Error('WEBSITE_READ_FAILED');return r;
  }
  const response=await get('./publication-index.json'),index=await response.json();
  const {home,rest,journals}=index;
  if(index.schema_version!==3||index.application!=='paper-daily-publication'||
     !Array.isArray(journals)||!journals.length||!Array.isArray(home?.papers)||!home.counts||
     home.papers.length!==Math.min(20,home.total)||!Number.isInteger(home.total)||
     new Set(journals.map(j=>j.key)).size!==journals.length||
     !/^[a-f0-9]{64}$/.test(rest?.sha256)||rest.file!=='library.'+rest.sha256+'.bin')
    throw Error('WEBSITE_INDEX_INVALID');
  const calibrate=provisional(index,response);
  calibrate?.(home.papers);
  const common={schema_version:1,initialized:true,delivery_mode:'static',publication:{version:index.version,revision:index.revision},
    snapshot_at:null,journals,runs:[],enrichment:{missing_abstracts:home.missing},
    quarantined:[],collection_activity:[],discovery_checks:[]};
  const rss={active_journals:index.active_journals,failures:[],job:null};
  if(onHome)await onHome(withJournalNames({...common,papers:home.papers,pending:{paper_count:home.pending},
    preview:{counts:home.counts,total:home.total,paper_count:index.paper_count,catalog_count:index.catalog_count},
    local_rss:{...rss,catalogs:[]}}));
  const bytes=await (await get('./'+rest.file,refresh?'reload':'force-cache')).arrayBuffer();
  const sha=[...new Uint8Array(await cryptoImpl.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
  if(bytes.byteLength!==rest.bytes||sha!==rest.sha256)throw Error('WEBSITE_LIBRARY_INTEGRITY');
  const restData=await unpack(bytes);
  calibrate?.(restData.papers);
  const papers=home.papers.concat(restData.papers),catalogs=restData.catalogs;
  checkMembership(index,papers,catalogs);
  const stopped=new Set(journals.filter(j=>j.collection_enabled===false).map(j=>j.key));
  const pending=papers.filter(p=>!stopped.has(p.journal_key)&&(p.title_translation_status!=='done'||p.abstract_original&&p.abstract_translation_status!=='done'));
  const fields=pending.reduce((n,p)=>n+(p.title_translation_status!=='done'?1:0)+(p.abstract_original&&p.abstract_translation_status!=='done'?1:0),0);
  return withJournalNames({...common,papers,pending:{paper_count:pending.length,field_count:fields},local_rss:{...rss,catalogs}});
}
