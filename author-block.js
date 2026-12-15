// The caller supplies only confirmed affiliations for this paper.
// A repeated name in a flat list is ambiguous. Never infer identity by list order.
const clean = value => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';

export function groupByline(paper) {
  const authors = (paper.authors || []).map(a => ({
    name: clean(a.name), contact: a.is_corresponding === true,
    labels: (Array.isArray(a.affiliations) ? a.affiliations : []).map(clean).filter(Boolean)
  })).filter(a => a.name);
  const unlinked = new Set();
  for (const pair of paper.affiliations || []) {
    const unit = clean(pair?.affiliation ?? pair);
    if (!unit) continue;
    const matches = authors.filter(a => a.name === clean(pair.author));
    if (matches.length === 1) matches[0].labels.push(unit);
    else unlinked.add(unit);
  }
  const numbers = new Map();
  const byline = authors.map(({name, contact, labels}) => {
    const ids = [...new Set(labels)].map(label => {
      if (!numbers.has(label)) numbers.set(label, numbers.size + 1);
      return numbers.get(label);
    });
    return {name, contact, ids};
  });
  return {byline, units: [...numbers.keys()], unlinked: [...unlinked]};
}

function element(tag, cls, label = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = label;
  if (tag === 'button') el.type = 'button';
  return el;
}
function envelope() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg'), path = document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('width','16');
  svg.setAttribute('height','16');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label','通讯作者');
  svg.setAttribute('fill','none');
  svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width','1.75');
  svg.setAttribute('stroke-linejoin','round');
  path.setAttribute('d','M2.5 5.5h19v13h-19z M3 6l9 7 9-7');
  svg.append(path);
  return svg;
}

let nextBylineId = 0;
export function renderAuthorBlock(paper) {
  const {byline, units, unlinked} = groupByline(paper);
  const box = element('div','author-block');
  box.setAttribute('role','group');
  box.setAttribute('aria-label','作者及署名单位');
  const top = element('div','ab-names');
  const bottom = element('div','ab-units');
  const panel = element('div','ab-unit-panel');
  panel.id = 'ab-institutions-' + (++nextBylineId);
  panel.hidden = true;
  const toggle = element('button','ab-toggle ab-org-toggle','查看单位');
  toggle.setAttribute('aria-controls',panel.id);
  toggle.setAttribute('aria-expanded','false');
  const more = element('button','ab-toggle ab-more');
  if (!byline.length) top.append(element('span','ab-note','来源未提供作者'));
  const all = [];
  let pinned = null, namesExpanded = false;
  function showNames(open) {
    namesExpanded = open;
    top.querySelectorAll('.ab-author').forEach((el,i)=>{el.hidden=!open&&i>=4;});
    more.setAttribute('aria-expanded',String(open));
    more.textContent = open ? '收起作者' : '全部 '+byline.length+' 位作者';
  }
  function showUnits(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.textContent=open?'收起单位':'查看单位';
    for (const item of all) if(item.kind==='name')item.el.setAttribute('aria-expanded',String(open));
    if(!open){pinned=null;highlight(null);}
  }
  function highlight(entry) {
    if (panel.hidden) entry=null;
    for (const x of all) {
      const match = x === entry || (entry && x.kind !== entry.kind && x.ids.some(n => entry.ids.includes(n)));
      x.el.classList.toggle('ab-lit', Boolean(match));
      x.el.setAttribute('aria-pressed',String(x === pinned));
    }
  }
  function link(el, kind, ids) {
    const item = {el,kind,ids};
    all.push(item);
    el.setAttribute('aria-pressed','false');
    if (kind==='name'){
      el.setAttribute('aria-expanded','false');
      el.setAttribute('aria-controls',panel.id);
    }
    el.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') highlight(item); });
    el.addEventListener('pointerleave', () => highlight(pinned));
    el.addEventListener('focus', () => highlight(item));
    el.addEventListener('blur', () => highlight(pinned));
    el.addEventListener('click', () => {
      if (kind==='name' && pinned===item && !panel.hidden) {showUnits(false);return;}
      if (panel.hidden) showUnits(true);
      pinned = pinned === item ? null : item;
      if (kind==='unit' && byline.slice(4).some(a=>a.ids.some(n=>ids.includes(n)))) showNames(true);
      highlight(pinned);
    });
  }
  box.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) {
      e.preventDefault();
      if(panel.contains(document.activeElement))toggle.focus();
      showUnits(false);
    }
  });
  for (const a of byline) {
    const el = element(a.ids.length ? 'button' : 'span', 'ab-author', a.name);
    if (a.ids.length) {
      el.append(element('sup','ab-ref',a.ids.join(',')));
      link(el,'name',a.ids);
    }
    if (a.contact) el.append(envelope());
    top.append(el);
  }
  units.forEach((unit,i) => {
    const el = element('button','ab-unit');
    el.append(element('span','ab-number',(i+1)+'.'),document.createTextNode(unit));
    el.setAttribute('aria-label','单位 '+(i+1)+'，'+unit);
    el.title = byline.filter(a => a.ids.includes(i+1)).map(a=>a.name).join(' · ');
    link(el,'unit',[i+1]);
    bottom.append(el);
  });
  box.append(top);
  if(byline.length>4){
    more.addEventListener('click',()=>{pinned=null;highlight(null);showNames(!namesExpanded);});
    top.append(more);
    showNames(false);
  }
  if(units.length||unlinked.length){
    toggle.addEventListener('click',()=>showUnits(panel.hidden));
    top.append(toggle);
    if(units.length)panel.append(bottom);
    if(unlinked.length)panel.append(element('p','ab-note','单位与作者的对应关系待核实　'+unlinked.join(' / ')));
    box.append(panel);
  }
  return box;
}
