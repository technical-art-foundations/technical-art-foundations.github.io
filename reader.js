(async () => {
  'use strict';
  const entry = document.querySelector('#entrance');
  const offline = document.querySelector('#archive');
  function bytes(str){
    const data=str.replace(/-/g,'+').replace(/_/g,'/');
    if(Uint8Array.fromBase64)return Uint8Array.fromBase64(data);
    const raw=atob(data), result=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)result[i]=raw.charCodeAt(i);
    return result;
  }
  let wiki, key;
  const unlock = async name => {
    if (!/^[a-f0-9]{32}\.bin$/.test(name)) throw Error('Invalid asset');
    const data = await fetch('./'+name, {referrerPolicy:'no-referrer',credentials:'omit'});
    if(!data.ok) throw Error('Missing asset');
    const buffer = new Uint8Array(await data.arrayBuffer());
    return crypto.subtle.decrypt({name:'AES-GCM',iv:buffer.slice(0,12),additionalData:new TextEncoder().encode(name)},key,buffer.slice(12));
  };
  const getSession = () => {try{return sessionStorage.getItem('course-session')}catch{return null}};
  const setSession = value => {try{sessionStorage.setItem('course-session',value)}catch{}};
  const locked = text => {
    entry.querySelector('#status').textContent=text;
    entry.querySelector('#recover').hidden=false;
  };
  if (offline) wiki = JSON.parse(offline.textContent);
  else {
    const token = location.hash.match(/^#key=([a-zA-Z0-9_-]{43})$/)?.[1];
    if (token) history.replaceState(null,'',location.pathname);
    const code = token || getSession();
    if(!code) return locked('This wiki is private. Use the full link from your instructor or open the private course repository and select “Open the full wiki”.');
    try {
      key = await crypto.subtle.importKey('raw',bytes(code),'AES-GCM',false,['decrypt']);
      const plain=await unlock(document.body.dataset.pack);
      wiki=JSON.parse(new TextDecoder().decode(plain));
      setSession(code);
    } catch {
      return locked('The wiki couldn’t open. Check your connection and use the latest private link from GitHub.');
    }
  }
  document.querySelector('style').textContent = wiki.css + '\nhtml{scroll-behavior:auto} .search-results li a{overflow-wrap:anywhere} .download-error{color:#962b20;font-weight:700}';
  const root=document.createElement('div');
  entry.replaceWith(root);
  const objectURLs=new Map();
  async function fileUrl(path) {
    if(!objectURLs.has(path)){
      const f=wiki.files[path];
      const data=offline ? bytes(document.getElementById(f.id).textContent) : await unlock(f.id);
      objectURLs.set(path,URL.createObjectURL(new Blob([data],{type:f.type})));
    }
    return objectURLs.get(path);
  }
  const parser=new DOMParser();
  let index, timer;
  const normalize=s=>s.toLowerCase().normalize('NFKD').replace(/\s+/g,' ');
  function indexPages(){
    const docs=[];
    for(const [route,p] of Object.entries(wiki.pages)){
      const doc=parser.parseFromString(p.body,'text/html');
      const main=doc.querySelector('[data-pagefind-body]');
      if(!main) continue;
      main.querySelectorAll('[data-pagefind-ignore],nav,form,footer,script,style,svg').forEach(el=>el.remove());
      const title=main.querySelector('h1')?.textContent.trim()||p.title;
      const kind=main.dataset.pagefindMeta||'';
      const sections=[{id:'',name:'',text:''}];
      for(const el of main.querySelectorAll('h2,h3,h4,p,li,td,th,summary,a')){
        if(el.closest('li,td,th,p,h2,h3,h4,summary')!==el && el.tagName==='A' && el.closest('li,td,th,p,h2,h3,h4,summary'))continue;
        if(el.tagName==='LI'&&el.querySelector('p,li'))continue;
        if(/^H[234]$/.test(el.tagName))sections.push({id:el.id||el.closest('section[id],article[id]')?.id||'',name:el.textContent.trim(),text:''});
        sections.at(-1).text+=el.textContent.trim()+' ';
      }
      docs.push({route,title,kind:kind.replace(/^kind:/,''),sections});
    }
    return docs;
  }
  const go=(route)=>{if(location.hash==='#'+route)render();else location.hash=route};
  function searchView(params){
    const input=root.querySelector('input[type=search]'), status=root.querySelector('.search-status');
    const list=root.querySelector('.search-results'), more=root.querySelector('[data-more-results]');
    input.value=params.get('q')||'';
    let hits=[],shown=0;
    function append(){
      const start=shown;
      for(const h of hits.slice(start,start+12)){
        const li=document.createElement('li'), head=document.createElement('h2'), link=document.createElement('a'), snippet=document.createElement('p');
        link.href='#'+h.route+(h.sec.id?'#'+h.sec.id:'');
        link.textContent=h.title+(h.sec.name&&h.sec.id?' · '+h.sec.name:'');
        head.append(link);
        const pos=Math.max(0,h.sec.text.toLowerCase().indexOf(h.terms[0])-62);
        const part=(pos?'…':'')+h.sec.text.slice(pos,pos+240)+(h.sec.text.length>pos+240?'…':'');
        for (const token of part.split(/([\p{L}\p{N}_]+)/u)){
          if(h.terms.some(w=>token.toLowerCase().includes(w))){const mark=document.createElement('mark');mark.textContent=token;snippet.append(mark)}
          else snippet.append(token);
        }
        li.append(head,snippet);list.append(li);shown++;
      }
      more.hidden=shown>=hits.length;
      if(start)list.children[start]?.querySelector('a').focus();
    }
    function search(){
      const q=normalize(input.value.trim()), terms=[...new Set(q.match(/[\p{L}\p{N}_]+/gu)||[])].slice(0,12);
      list.replaceChildren();more.hidden=true;shown=0;hits=[];
      if(!terms.length){status.textContent='';return}
      index??=indexPages();
      for(const doc of index){
        let best=0, selected;
        const title=normalize(doc.title);
        for(const sec of doc.sections){
          const text=normalize(sec.text), name=normalize(sec.name);
          if(!terms.every(t=>text.includes(t)||title.includes(t)))continue;
          const score=terms.reduce((s,t)=>s+(title.includes(t)?7:0)+(name.includes(t)?6:0)+(text.includes(t)?2:0),0)+(text.includes(q)?8:0)+(title.includes(q)?10:0);
          if(score>best){selected=sec;best=score}
        }
        if(selected)hits.push({...doc,sec:selected,score:best,terms});
      }
      hits.sort((a,b)=>b.score-a.score);
      status.textContent=hits.length?hits.length+(hits.length===1?' result':' results'):'No matches. Try a shorter or different term.';
      append();
    }
    input.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{history.replaceState(null,'','#/search/?q='+encodeURIComponent(input.value));search()},120)};
    more.onclick=append;
    search();input.focus({preventScroll:true});
  }
  root.addEventListener('submit',e=>{e.preventDefault();clearTimeout(timer);go('/search/?q='+encodeURIComponent(e.target.querySelector('input').value.trim()))});
  root.addEventListener('click',async e=>{
    const a=e.target.closest('a[data-file]');if(!a)return;
    e.preventDefault();
    const path=a.dataset.file;
    if(a.getAttribute('aria-busy')==='true')return;
    a.setAttribute('aria-busy','true');
    const text=a.textContent;
    a.textContent='Opening…';
    try{
      const url=await fileUrl(path);
      if(a.hasAttribute('download')||path.endsWith('.md')){
        const link=document.createElement('a');link.download=path.split('/').pop();link.href=url;document.body.append(link);link.click();link.remove();
      } else {
        const view=window.open(url+(a.dataset.page||''),'_blank');
        if(view)view.opener=null;
        else { const fallback=document.createElement('a');fallback.href=url+(a.dataset.page||'');fallback.target='_blank';fallback.rel='noopener';fallback.textContent=' Open PDF ↗';a.after(fallback); }
      }
    }catch{const msg=document.createElement('span');msg.className='download-error';msg.textContent=' File unavailable. Check your connection and reopen the wiki.';a.after(msg)}
    finally{a.removeAttribute('aria-busy');a.textContent=text}
  });
  function render(){
    clearTimeout(timer);
    const route=location.hash.slice(1)||'/';
    const u=new URL(route,'https://wiki.invalid');
    const path=Object.hasOwn(wiki.pages,u.pathname)?u.pathname:'/404.html';
    const page=wiki.pages[path];document.title=page.title;root.innerHTML=page.body;
    for(const el of root.querySelectorAll('img[data-image]'))if(wiki.images[el.dataset.image]) el.src=wiki.images[el.dataset.image];
    for(const a of root.querySelectorAll('a[href]')){
      const href=a.getAttribute('href');
      if(href.startsWith('#'))a.href='#'+path+href;
      else if(href.startsWith('/')&&!href.startsWith('//')){
        const [file,part]=href.split('#');
        if(Object.hasOwn(wiki.files,file)){
          a.dataset.file=file;a.href='#'+path;if(part)a.dataset.page='#'+part;
        }else a.href='#'+href;
      }else if(/^https?:/.test(href)){a.target='_blank';a.rel='noopener noreferrer'}
    }
    if(path==='/search/')searchView(u.searchParams);
    window.scrollTo(0,0);
    if(u.hash)document.getElementById(decodeURIComponent(u.hash.slice(1)))?.scrollIntoView();
  }
  window.addEventListener('hashchange',render);
  render();
})();
