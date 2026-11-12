/* Local read-only trace browser. No simulation, external services, or saved settings. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const cards = ['C1-L1','C2-L1','C3-L1','P1-L1','P2-L1','P3-L1','P4-L1','P5-L1','P6-L1'];
  const groupNames = {lost:'流失 B→A', gained:'補入 A→B', stable_B:'兩組投 B', stable_A:'兩組投 A'};
  const controllers = new Map();
  let generation = 0;
  let current = {seed:null,role:null,card:null};
  let seedData = null;
  let roleData = null;

  function node(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = String(text);
    return e;
  }
  function clear(e) { e.replaceChildren(); }
  function tag(text, cls) { return node('span', 'tag ' + (cls || ''), text); }
  function show(id) {
    ['overview-panel','seed-panel','role-panel'].forEach(p => $(p).classList.toggle('hidden', p !== id));
  }
  function failure(id, error) {
    if (error.name === 'AbortError') return;
    $(id).prepend(node('p','error-box','無法讀取：' + error.message));
  }
  async function api(channel, path) {
    controllers.get(channel)?.abort();
    const controller = new AbortController();
    controllers.set(channel, controller);
    const response = await fetch(path, {signal:controller.signal,cache:'no-store'});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'HTTP ' + response.status);
    return data;
  }
  function route(path) {
    if (location.hash === path) navigate();
    else location.hash = path;
  }
  function parseRoute() {
    const hash = location.hash.replace(/^#/, '') || '/';
    if (hash === '/') return {seed:null,role:null,card:null};
    const m = /^\/seed\/(\d+)(?:\/role\/(role-\d+)(?:\/([CP]\d-L1))?)?$/.exec(hash);
    if (!m || Number(m[1]) > 19) throw new Error('查閱位置不在既有20個種子內');
    if (m[2] && !Array.from({length:120},(_,i) => 'role-' + String(i).padStart(2,'0')).includes(m[2])) throw new Error('查無這個角色');
    if (m[3] && !cards.includes(m[3])) throw new Error('查無這張卡');
    return {seed:Number(m[1]),role:m[2] || null,card:m[3] || null};
  }
  async function navigate() {
    const version = ++generation;
    ['seed','role','card'].forEach(k => controllers.get(k)?.abort());
    document.querySelectorAll('.error-box').forEach(e => e.remove());
    try { current = parseRoute(); }
    catch (error) { show('overview-panel'); failure('overview-panel',error); return; }
    document.querySelectorAll('.case-btn').forEach(b => b.classList.toggle('selected',Number(b.dataset.seed) === current.seed));
    if (current.seed === null) { show('overview-panel'); return; }
    if (!current.role) { show('seed-panel'); await loadSeed(current.seed,version); return; }
    show('role-panel');
    await loadRole({...current},version);
  }

  async function loadOverview() {
    try {
      const data = await api('overview','/api/overview');
      const counts = data.direction_counts;
      $('verification-status').textContent = '來源一致性已核對 · 20對既有結果';
      $('direction-line').textContent = `B票差分布：${counts.positive} 正差／${counts.zero} 零差／${counts.negative} 負差。差值＝回饋β1−均等β0；群體選擇另列。`;
      clear($('limits-list'));
      data.limits.forEach(text => $('limits-list').append(node('li',null,text)));
      clear($('seed-tbody'));
      data.seeds.forEach(row => {
        const tr = node('tr'); tr.tabIndex = 0; tr.setAttribute('aria-label','seed ' + row.seed);
        [row.seed,row.B_votes_beta0,row.B_votes_beta1,row.lost,row.gained,
          (row.net_B_votes > 0 ? '+' : '') + row.net_B_votes,
          {positive:'正差',zero:'零差',negative:'負差'}[row.direction],
          row.choice_beta0 + '→' + row.choice_beta1,
          (row.delta_new_P > 0 ? '+' : '') + row.delta_new_P].forEach((text,i) => {
            const td=node('td');
            td.append(i===5 || i===6 ? tag(text,'tag-'+row.direction) : document.createTextNode(String(text)));
            tr.append(td);
          });
        tr.addEventListener('click',() => route('#/seed/'+row.seed));
        tr.addEventListener('keydown',event => {
          if (['Enter',' '].includes(event.key)) { event.preventDefault(); route('#/seed/'+row.seed); }
        });
        $('seed-tbody').append(tr);
      });
    } catch(error) { $('verification-status').textContent='來源未能載入'; failure('overview-panel',error); }
  }
  async function loadSeed(seed,version) {
    seedData=null;
    $('seed-title').textContent='正在讀取種子 '+seed;
    $('seed-summary-line').textContent=''; clear($('role-grid'));
    $('role-filter').disabled=true;
    try {
      const data=await api('seed','/api/seed?seed='+seed);
      if (version!==generation) return;
      if (data.seed!==seed) throw new Error('回應的種子不一致');
      seedData=data;
      $('seed-title').textContent='種子 '+seed+' · 120 個角色';
      const s=data.summary;
      $('seed-summary-line').textContent=`B票 ${s.B_votes_beta0} → ${s.B_votes_beta1}（${s.net_B_votes>0?'+':''}${s.net_B_votes}）；流失 ${s.lost}／補入 ${s.gained}；群體 ${s.choice_beta0} → ${s.choice_beta1}。`;
      $('role-filter').value='all'; $('role-filter').disabled=false; renderRoles();
    } catch(error) { if(version===generation) failure('seed-panel',error); }
  }
  function renderRoles() {
    clear($('role-grid'));
    if (!seedData) return;
    const filter=$('role-filter').value;
    seedData.roles.forEach(row => {
      if (filter!=='all' && row.group!==filter) return;
      const button=node('button','role-btn'); button.type='button'; button.setAttribute('aria-label',row.role);
      button.append(node('strong',null,row.role),document.createTextNode(' '),tag(groupNames[row.group],'tag-'+(row.group==='gained'?'positive':row.group==='lost'?'negative':'zero')),
        node('br'),node('span','vote-pair',`不同P ${row.m_beta0}／${row.m_beta1} · 投票 ${row.vote_beta0}→${row.vote_beta1}`));
      button.addEventListener('click',() => route('#/seed/'+seedData.seed+'/role/'+row.role));
      const li=node('li');li.append(button);$('role-grid').append(li);
    });
  }
  function dlPairs(parent,pairs) {
    const list=node('dl');
    pairs.forEach(([name,value]) => list.append(node('dt',null,name),node('dd',null,value)));
    parent.append(list);
  }
  async function loadRole(requested,version) {
    const {seed,role}=requested;
    const same=roleData && roleData.seed===seed && roleData.role===role;
    clear($('card-view'));
    if (!same) {
      roleData=null;clear($('role-conditions'));clear($('timeline-tbody'));clear($('card-picker'));clear($('role-badge'));
      $('role-title').textContent='正在讀取種子 '+seed+' · '+role;
    }
    try {
      if (!same) {
        const data=await api('role','/api/role?seed='+seed+'&role='+encodeURIComponent(role));
        if (version!==generation) return;
        if (data.seed!==seed || data.role!==role) throw new Error('回應的角色不一致');
        roleData=data;renderRole(data);
      }
      if (version!==generation) return;
      const rc=roleData.comparison;
      const selected=requested.card || (rc.present_only_beta0 || rc.present_only_beta1 || 'P1-L1').split(';')[0];
      current.card=selected;
      history.replaceState(null,'','#/seed/'+seed+'/role/'+role+'/'+selected);
      await loadCard(seed,role,selected,version);
    } catch(error) { if(version===generation) failure('role-panel',error); }
  }
  function renderRole(data) {
    const rc=data.comparison;
    $('role-title').textContent='種子 '+data.seed+' · '+data.role;
    clear($('role-badge'));
    $('role-badge').append(tag(groupNames[rc.group],'tag-'+(rc.group==='gained'?'positive':rc.group==='lost'?'negative':'zero')),
      document.createTextNode(' · q=1：新收到的卡皆採納；m包含初始的1張P卡。'));
    clear($('role-conditions'));
    [0,1].forEach(beta => {
      const key='beta'+beta,m=rc['m_'+key];
      const panel=node('div','cond-card');panel.append(node('h3',null,beta===0?'均等 β0':'回饋 β1'));
      dlPairs(panel,[['累計收件',rc['received_'+key]],['不同P（含初始）',m],['新增不同P',m-1],
        ['A／B／C 分數','10／'+(3+2*m)+'／4'],['末輪選票',rc['vote_'+key]]]);
      $('role-conditions').append(panel);
    });
    clear($('timeline-tbody'));
    data.timeline.forEach(row => {
      const tr=node('tr');
      [row.t,row.m_beta0,row.vote_beta0,row.m_beta1,row.vote_beta1,row.received_beta0,row.received_beta1,row.new_P_beta0,row.new_P_beta1].forEach(text=>tr.append(node('td',null,text)));
      $('timeline-tbody').append(tr);
    });
    clear($('card-picker'));
    cards.forEach(source => {
      const b=node('button','card-btn',source);b.type='button';
      b.addEventListener('click',() => route('#/seed/'+data.seed+'/role/'+data.role+'/'+source));
      $('card-picker').append(b);
    });
  }
  async function loadCard(seed,role,card,version) {
    clear($('card-view'));$('card-view').append(node('p','hint','正在讀取 '+card+' 的首次送達記錄…'));
    document.querySelectorAll('.card-btn').forEach(b=>b.classList.toggle('selected',b.textContent===card));
    try {
      const data=await api('card','/api/card?seed='+seed+'&role='+encodeURIComponent(role)+'&source_id='+encodeURIComponent(card));
      if (version!==generation) return;
      if (data.seed!==seed || data.role!==role || data.source_id!==card) throw new Error('回應的卡片不一致');
      clear($('card-view'));renderCard(data);
    } catch(error) { if(version===generation) {clear($('card-view'));failure('card-view',error);} }
  }
  function renderCard(data) {
    const view=$('card-view'),meta=data.card_meta;
    view.append(node('h4',null,meta.source_id+' · '+(meta.shared?'共同卡':'分散卡')),
      node('p','hint',`合成點數 A${meta.vector.A}／B${meta.vector.B}／C${meta.vector.C} · ${meta.clue_id} · 初始持有人 ${meta.initial_holder_count} 人。`));
    const columns=node('div','two-col');
    [0,1].forEach(beta => {
      const condition=data.conditions['beta'+beta];
      const box=node('section','chain-block');box.append(node('h4',null,beta===0?'均等 β0':'回饋 β1'));
      if (!condition.contacted) box.append(node('p','never-note','10輪內未接觸此卡，沒有送達路徑。'));
      else {
        box.append(node('p','hint',condition.first_arrival_t===0?'t0 初始化持有':'第'+condition.first_arrival_t+'輪首次接觸'));
        const list=node('ol','path-list');
        condition.path.forEach(n => {
          const item=node('li');item.append(node('strong',null,n.role),document.createTextNode(n.t===0?' · t0 初始化持有':' · 第'+n.t+'輪，由'+n.sender+'送達'));
          list.append(item);
          if (n.kind==='first_delivery') box.append(edge(n));
        });
        box.insertBefore(list,box.children[2] || null);
      }
      columns.append(box);
    });
    view.append(columns,node('p','hint',data.witness_note));
  }
  function edge(n) {
    const details=node('details','edge-details');
    details.append(node('summary',null,'第'+n.t+'輪 '+n.sender+'：對照另一條件'));
    const body=node('div','edge-body'),c=n.counterpart;
    dlPairs(body,[['這條件',n.sender+' → '+n.role+'：'+n.source_id],
      ['另一條件 β'+c.other_beta,n.sender+' → '+c.receiver+'：'+c.source_id],
      ['另一條件接收結果',c.new?'個人首次新卡':'接收者已有／同輪重複'],
      ['發送者輪初持卡',(n.sender_pool || []).join('、')],
      ['另一條件輪初持卡',(c.sender_pool || []).join('、')]]);
    body.append(node('p','loc','原記錄：'+n.trace_location+' · '+n.trace_pointer),
      node('p','loc','另一條件：'+c.trace_location+' · '+c.trace_pointer));
    const raw=node('details','raw-record');raw.append(node('summary',null,'原始訊息與來源指紋'),
      node('pre',null,JSON.stringify({current:{message:n.message,gzip_sha256:n.gzip_sha256,raw_json_sha256:n.raw_json_sha256},counterpart:{message:c.message,gzip_sha256:c.gzip_sha256,raw_json_sha256:c.raw_json_sha256}},null,2)));
    body.append(raw);details.append(body);return details;
  }
  async function loadProvenance() {
    const content=$('provenance-content');if(content.dataset.loaded==='1')return;
    clear(content);content.append(node('p','hint','正在讀取來源核對…'));
    try {
      const data=await api('provenance','/api/provenance');clear(content);content.dataset.loaded='1';
      content.append(node('h3',null,'來源批次與凍結配置'),node('p',null,data.original_batch.note));
      const config=data.config;
      dlPairs(content,[['配置SHA256',config.sha256],['凍結commit',config.freeze_commit],['模型SHA256',config.model_sha256],['材料SHA256',config.material_sha256]]);
      const list=node('ul','prov-list');
      data.verifications.forEach(v=>list.append(node('li',null,(v.anchored===false?'本機清單：':'hash一致：')+v.path+' · '+v.sha256)));
      const detail=node('details');detail.append(node('summary',null,'逐檔來源指紋（啟動時核對）'),list);content.append(detail);
      content.append(node('p','hint','此頁只查閱已核對的來源快照，不執行模擬；首次到達見證不代表唯一必要因果鏈。'));
    } catch(error) {clear(content);failure('provenance-content',error);}
  }
  document.addEventListener('DOMContentLoaded',() => {
    $('back-to-overview').addEventListener('click',()=>route('#/'));
    $('back-to-seed').addEventListener('click',()=>route('#/seed/'+current.seed));
    $('home-link').addEventListener('click',event=>{event.preventDefault();route('#/');});
    $('role-filter').addEventListener('change',renderRoles);
    document.querySelectorAll('.case-btn').forEach(b=>b.addEventListener('click',()=>route('#/seed/'+b.dataset.seed)));
    $('provenance-box').addEventListener('toggle',event=>{if(event.target.open)loadProvenance();});
    window.addEventListener('hashchange',navigate);
    loadOverview();navigate();
  });
})();
