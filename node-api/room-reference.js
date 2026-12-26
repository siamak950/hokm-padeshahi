window.hkRoom=(()=>{const R=document.getElementById('hkR'),B=document.getElementById('hkB'),$$=s=>R.querySelector(s);const prompt=window.prompt.bind(window);let d,send,pick=['','','',''],sel=[];
const e=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),btn=(a,t,v='')=>`<button data-a="${a}" data-v="${v}">${t}</button>`;
function draw(){const me=d.me,logo=d.logo?`<img src="${e(d.logo)}">`:'🏰';
  $$('.hd').innerHTML=`${logo}<b>${e(d.title)} <small>کد ${d.code}</small></b><span>🪙 ${d.chest}</span>${btn('set',$$('#hkS').hidden?'⚙':'💬')}${btn('out','خروج')}`;
  const can=me.mod&&!d.playing;pick=pick.map(p=>d.users.some(x=>x.pid===p&&x.ready)?p:'');
  $$('#hkT').innerHTML=d.seats.map((n,i)=>{const p=d.users.find(x=>x.pid===pick[i]);return `<span data-seat="${i}" style="left:${[50,84,50,16][i]}%;top:${[80,50,20,50][i]}%">${e(n||(p&&p.name)||'＋ خالی')}</span>`}).join('');
  $$('#hkGo').hidden=!(can&&pick.some(Boolean));if(!can)$$('#hkC').hidden=true;
  $$('[data-a=ready]').textContent=me.ready?'✅ آماده‌ام (لغو)':'اعلام آمادگی';
  $$('#hkN').innerHTML=d.reqs.map(q=>`<div class="hkc row">🔔 ${e(q.name)}: ${q.kind==='end'?'پایان بازی':'شرط '+q.amount+' سکه'} ${btn('yes','تأیید',q.id)}${btn('no','رد',q.id)}</div>`).join('');
  R._d=d;R._send=send;
  const users=d.users.map(u=>`<div class="row">${u.boss?'👑':u.dep?'⭐':'👤'} ${e(u.name)} (${u.coins}) ${u.ready?'✅':''}${u.muted?'🔇':''}${me.mod&&u.pid!==me.pid&&!u.boss&&(me.boss||!u.dep)?(me.boss?btn('rg','🎁',u.pid):'')+btn('rmute',u.muted?'رفع سکوت':'ساکت',u.pid)+btn('rk','اخراج',u.pid)+btn('rban','مسدود',u.pid):''}${me.boss&&!u.boss?btn('rdep',u.dep?'برکنار':'معاون',u.pid):''}</div>`).join('');
  const ready=d.users.filter(u=>u.ready);
  const seats=pick.map((p,i)=>`<label>${['تیم ۱','تیم ۲','تیم ۱','تیم ۲'][i]}<select data-s="${i}"><option value="">ربات</option>${ready.map(u=>`<option value="${u.pid}" ${u.pid===p?'selected':''}>${e(u.name)}</option>`).join('')}</select></label>`).join('');
  const nm=id=>d.users.find(u=>u.pid===id)?.name||'؟';
  const cups=d.cups.map(c=>`<div class="hkc"><b>🏆 ${e(c.name)}</b>${c.champ!==null?`<p>قهرمان: ${e(c.names[c.champ])}</p>`:''}${c.rounds.map((r,k)=>`<p>دور ${k+1}</p>`+r.map((g,j)=>g.b===null?`<div>${e(c.names[g.a])} (استراحت)</div>`:`<div class="row">${e(c.names[g.a])} ⚔ ${e(c.names[g.b])} ${g.winner!==null?'✔ '+e(c.names[g.winner]):me.mod&&k===c.rounds.length-1?btn('rcm','شروع',c.id+':'+j):''}</div>`).join('')).join('')}${me.mod?btn('rcd','حذف جام',c.id):''}</div>`).join('');
  $$('#hkS').innerHTML=(me.mod?`<div class="hkc row"><b>تنظیمات کلی اتاق</b>${btn('rchat',d.chatOn?'بستن چت':'باز کردن چت')}${btn('rname','تغییر نام')}${btn('logo','تغییر آرم')}${btn('rd','واریز به صندوق')}${me.boss?btn('rclose','بستن اتاق')+btn('rdel','حذف اتاق'):''}</div>`:'')+`<div class="hkc"><b>اعضا</b>${users}${me.mod?btn('rinv','دعوت'):''}${d.banned.map(u=>`<div class="row">🚫 ${e(u.name)} ${btn('ri','رفع مسدودی',u.pid)}</div>`).join('')}${btn('copy','کپی کد دعوت')}</div>`+(me.mod?`
    <div class="hkc"><b>چیدن مسابقه (از آماده‌ها)</b><div class="row">${seats}</div>${d.playing?btn('rstop','توقف بازی'):btn('rs','شروع مسابقه')}</div>
    <div class="hkc"><b>جام جدید</b> <small>به ترتیب انتخاب، هر دو نفر یک تیم</small><div class="row">${d.users.map(u=>btn('pl',(sel.includes(u.pid)?(Math.floor(sel.indexOf(u.pid)/2)+1)+'✓ ':'')+e(u.name),u.pid)).join('')}</div>
    <p>${sel.length>>1} تیم: ${sel.map(nm).map(e).join('، ')}</p>${btn('rcup','ساخت جام')}</div>`:'')+cups}
const num=q=>+String(prompt(q)||'').replace(/[۰-۹]/g,c=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(c));
function logo(){const f=document.createElement('input');f.type='file';f.accept='image/*';f.onchange=()=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=c.height=64;const s=Math.min(i.width,i.height);c.getContext('2d').drawImage(i,(i.width-s)/2,(i.height-s)/2,s,s,0,0,64,64);send({t:'rlogo',img:c.toDataURL('image/jpeg',.6)})};i.src=URL.createObjectURL(f.files[0])};f.click()}
const P=document.getElementById('hkP');function hide(){R.hidden=true;B.hidden=true;P.innerHTML=''}
P.onclick=ev=>{const b=ev.target.closest('button');if(b)send({t:'ra',id:b.dataset.v,ok:b.dataset.a==='yes'})};
function out(){window.hkMusicOff?.();hide();document.getElementById('rooms').hidden=false}
R.onchange=ev=>{if(ev.target.dataset.s!==undefined)pick[ev.target.dataset.s]=ev.target.value};
function choose(i){const C=$$('#hkC'),free=d.users.filter(x=>x.ready&&!pick.includes(x.pid));
  C.innerHTML=`<b>صندلی ${i+1} (تیم ${i%2+1})</b>`+(free.map(x=>btn('sit',e(x.name),i+':'+x.pid)).join('')||'<p>بازیکن آماده‌ی دیگری نیست</p>')+(pick[i]?btn('sit','خالی کردن صندلی',i+':'):'')+btn('cx','بستن');C.hidden=false}
R.onclick=ev=>{const seat=ev.target.closest('[data-seat]');if(seat&&d.me.mod&&!d.playing)return choose(+seat.dataset.seat);
  if(ev.target.closest('#hkT')){R.dataset.z=R.dataset.z==='0'?1:0;return}
  const b=ev.target.closest('button');if(!b)return;const a=b.dataset.a,v=b.dataset.v,I=$$('#hkI');
  if(a==='sit'){const [i,p]=v.split(':');pick[i]=p;$$('#hkC').hidden=true;draw()}
  else if(a==='cx')$$('#hkC').hidden=true;
  else if(a==='full')R.dataset.z=R.dataset.z==='2'?0:2;
  else if(a==='set'){const s=$$('#hkS');s.hidden=!s.hidden;$$('#hkL').hidden=!s.hidden;R.dataset.z=0;draw()}
  else if(a==='out'){send({t:'leave'});out()}
  else if(a==='say'){if(I.value.trim())send({t:'chat',text:I.value.trim()});I.value=''}
  else if(a==='ready')send({t:'ready'});
  else if(a==='bots')window.hkAddBots(d.code);
  else if(a==='copy')navigator.clipboard?.writeText(d.code);
  else if(a==='yes'||a==='no')send({t:'ra',id:v,ok:a==='yes'});
  else if(a==='rg'||a==='rd'){const n=num('چند سکه؟');if(n>0)send({t:a,pid:v,n})}
  else if(a==='rinv')send({t:a,user:v});
  else if(['rk','rban','rmute','rdep','ri'].includes(a)){if((a!=='rk'&&a!=='rban')||confirm(a==='rk'?'اخراج شود؟':'مسدود شود؟'))send({t:a,pid:v})}
  else if(a==='rname'){const name=prompt('نام اتاق',d.title);if(name)send({t:a,name})}
  else if(a==='logo')logo();
  else if(a==='rs')send({t:a,seats:pick});
  else if(a==='pl'){sel=sel.includes(v)?sel.filter(x=>x!==v):sel.length<20?[...sel,v]:sel;draw()}
  else if(a==='rcup'){if(sel.length<4||sel.length%2)return alert('حداقل ۲ تیم کامل انتخاب کن');const teams=[];for(let i=0;i<sel.length;i+=2)teams.push([sel[i],sel[i+1]]);send({t:a,teams,name:prompt('نام جام')||''});sel=[]}
  else if(a==='rcm'){const [cup,j]=v.split(':');send({t:a,cup,match:+j})}
  else if(a==='rcd'){if(confirm('جام حذف شود؟'))send({t:a,cup:v})}
  else if(a==='rclose'||a==='rdel'){if(confirm('مطمئنی؟')){send({t:a});out()}}
  else send({t:a})};
document.getElementById('hkI').onkeydown=ev=>{if(ev.key==='Enter')$$('[data-a=say]').click()};
B.onclick=()=>{const n=num('شرط جدید: 50، 100، 200، 500 یا 1000');if(n)send({t:'rq',kind:'bet',n})};
return{show(m,s){d=m;send=s;R._d=m;R._send=s;window.hkMusic?.(m);document.getElementById('lobby').hidden=true;document.getElementById('rooms').hidden=true;B.hidden=!m.me.seated;P.innerHTML=m.me.seated?m.reqs.map(q=>`<p style="background:#222b5c;padding:8px;border-radius:12px">🔔 ${e(q.name)}: ${q.kind==='end'?'پایان بازی':'شرط '+q.amount+' سکه'} ${btn('yes','تأیید',q.id)} ${btn('no','رد',q.id)}</p>`).join(''):'';R.hidden=m.me.seated;if(!R.hidden)draw()},game(){R.hidden=true},rout(m){out();alert(m.msg)}}})();