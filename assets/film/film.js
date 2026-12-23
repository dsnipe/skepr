// The Skepr launch film: every frame is a pure function of time, render(t). Day by default, ?dark for night.
import { C, DARK, CSS, mark, pie, check, dot, star, branch, coil, wave, skipper, agent } from './art.js';
const DUR = 19.9;
const clamp = x => Math.max(0, Math.min(1, x)), seg = (t, a, b) => clamp((t-a)/(b-a)), mix = (a, b, k) => a+(b-a)*k;
const out = x => 1-(1-x)**3, inn = x => x**3, io = x => x<.5 ? 4*x**3 : 1-(-2*x+2)**3/2;
const OFF = 700, LAST = 19; // how far a window sinks below deck; when the last scene lets go
const rise = (t, a) => OFF*(1-out(seg(t, a, a+.55))), sink = (t, a) => OFF*inn(seg(t, a, a+.38));
const $ = id => document.getElementById(id);
const row = (id, icon, title, sub, right) => '<div class="row" id="'+id+'"><span id="'+id+'i">'+icon+'</span><div class="rt"><b id="'+id+'t">'+title+'</b><div class="subs">'+sub+'</div></div><span class="rr" id="'+id+'r">'+right+'</span></div>';
const sub = (ref, txt, id='') => '<p id="'+id+'"><code>'+ref+'</code>'+txt+'</p>';
const HEADS = [['Tell your lead|what you want',0,3],['The lead splits the work',3.3,5.75],['Workers build in parallel',6.05,8.7],['A reviewer checks it',8.95,11.15],['One question reaches you',11.45,14.15],['You accept the work',14.45,16.15]];
const own = String.raw`
.body{overflow:visible}.w{will-change:transform}.subs{position:relative;height:45px}.subs p{position:absolute;left:0;top:0;white-space:nowrap}.br{display:flex!important;gap:12px;align-items:center}#h h1 span{display:inline-block;white-space:pre}
.lead2{position:absolute;left:28px;top:284px;background:${C.raised};border:2px solid ${C.line};border-radius:26px 26px 26px 8px;padding:12px 26px;font-size:36px}.dots{display:flex;gap:10px;padding:22px 26px}.dots b{width:12px;height:12px;border-radius:50%;background:${C.dim}}
#w3 .row{padding:28px 32px}#w3 .row+.row{border-top:2px solid ${C.line}}#w3 .own{margin-left:auto}#w4 .diff{position:relative}#hl{position:absolute;left:32px;right:32px;height:44px;border-left:6px solid ${C.blue};background:${C.blue}38}.dl s{transform-origin:0 50%}
#none{position:absolute;left:0;right:0;top:270px;text-align:center;font-size:38px;color:${C.muted};display:flex;gap:14px;justify-content:center;align-items:center}#none .ic{margin:0}
#go{min-width:310px;text-align:center;display:inline-flex;gap:12px;align-items:center;justify-content:center}#go .ic{margin:0;width:34px;height:34px}
#end{position:absolute;inset:0;text-align:center}#end img{position:absolute;left:260px;top:56px;width:560px}#end p{position:absolute;left:0;right:0;font-size:54px;font-weight:600;letter-spacing:-.025em}
.f.sq{border-radius:0}`;
document.head.insertAdjacentHTML('beforeend', '<style>'+CSS+own+'</style>');
document.body.innerHTML = '<div class="f sq" id="f"><svg class="layer" id="sky" width="1080" height="864"></svg><svg class="layer" id="crew" width="1080" height="864"></svg><div class="body">'
+ '<div class="win w" id="w1" style="top:330px;height:494px;display:flex"><aside><div class="brand">'+mark(40,[C.cell,C.ink,C.ink,C.ink,C.ink,C.ink])+'<b>Skepr</b></div><div class="pr on">'+star+'<b>Project A</b></div><div class="sp"># shop-site</div><div class="sp"># shop-api</div></aside><main><div class="bar"><b>Project A</b><span>Lead</span></div><div class="me">Add a checkout<br>to the shop.</div><div class="lead2 dots" id="dots"><b></b><b></b><b></b></div><div class="lead2" id="reply">On it.</div><div class="box">Message…<span class="send">↑</span></div></main></div>'
+ '<svg class="wires w" id="wires" width="1080" height="80" style="top:396px" viewBox="0 0 1080 80"><path pathLength="1" d="M540 0V26Q540 40 526 40H303Q289 40 289 54V80"/><path pathLength="1" d="M540 0V26Q540 40 554 40H777Q791 40 791 54V80"/></svg>'
+ '<div class="win pad w" id="w2" style="top:246px;height:150px;left:140px;right:140px;display:flex;align-items:center;gap:24px">'+star+'<div class="say">The pages go to <b>shop-site</b>,<br>the payments to <b>shop-api</b>.</div></div>'
+ '<div class="win pad col w" id="w2a" style="top:476px;height:348px;left:48px;width:482px"><h2># shop-site</h2><p class="sub">Assistant</p><div class="chip" id="c1"><code>SITE-12</code>Checkout page</div><div class="chip" id="c2"><code>SITE-13</code>Order status</div></div>'
+ '<div class="win pad col w" id="w2b" style="top:476px;height:348px;left:550px;width:482px"><h2># shop-api</h2><p class="sub">Assistant</p><div class="chip" id="c3"><code>API-7</code>Take payments</div></div>'
+ '<div class="win w" id="w3" style="top:246px;height:578px"><div class="bar" id="bar3"><b>Working</b><span>3</span><span class="own">each in its own worktree</span></div>'+row('a',pie(.2),'Checkout page',branch('task/12-checkout-page').replace('<p ','<p id="abr" ')+sub('SITE-12','Review round 1','aalt'),'14 m')+row('b',pie(.1),'Order status',branch('task/13-order-status'),'9 m')+row('c',pie(.4),'Take payments',branch('task/7-take-payments'),'17 m')+'</div>'
+ '<div class="win w" id="w4" style="top:246px;height:578px">'+row('d',pie(.6),'Checkout page',sub('SITE-12','Review round 1','d1')+sub('SITE-12','Fixing round 1 findings','d2'),'21 m')+'<div class="diff" id="diff"><div class="dl" id="l0"><s style="width:52%"></s></div><div class="dl add" id="l1"><s style="width:74%"></s></div><div class="dl add" id="l2"><s style="width:61%"></s></div><div id="hl"></div><div class="find" id="find"><b>Reviewer</b><span class="ok" id="fixed">'+check()+'Fixed</span><p>A declined card shows no message.</p></div><div class="dl add" id="l3"><s style="width:44%"></s></div><div class="dl" id="l4"><s style="width:66%"></s></div></div></div>'
+ '<div class="win w" id="w5" style="top:246px;height:578px"><div class="bar"><b>Waits on you</b><span id="n5">1</span></div><div id="ask">'+row('e',dot(C.red),'Order status',sub('SITE-13','Asks a question'),'question · 1 m')+'<div class="card" id="card"><h3>Email people when an order ships?</h3><div class="opt" id="yes">Yes, email them</div><div class="opt">No, the page is enough</div></div></div><div id="none">'+check(C.dim)+'Nothing waits on you</div></div>'
+ '<div class="win pad w" id="w6" style="top:246px;height:578px;left:110px;right:110px"><h2 class="big">Accept SITE-12?</h2><p class="lead">Checkout page</p><p class="sum">People can now pay for a cart<br>right on the page.</p><div class="kv"><span>Changes</span><b>6 files changed</b></div><div class="kv"><span>Proof</span><b>A test order goes through</b></div><div class="btns"><span class="btn" id="no">Cancel</span><span class="btn go" id="go">Accept and merge</span></div></div>'
+ '</div><svg class="layer" id="front" width="1080" height="864"></svg><div id="h">'+HEADS.map(([s],i)=>'<div class="s'+(i+1)+'"><h1 id="h'+i+'">'+s.split('|').map(l=>l.split(' ').map((w,j,a)=>'<span>'+w+(j<a.length-1?' ':'')+'</span>').join('')).join('<br>')+'</h1></div>').join('')+'</div>'
+ '<div id="end"><img id="logo" src="../../brand/github/logo-'+C.logo+'.svg"><p id="p1" style="top:222px">A crew of agents.</p><p id="p2" style="top:290px">You’re the skipper.</p></div>'
+ '<svg class="ptr" id="ptr" style="left:0;top:0" width="58" height="66" viewBox="0 0 29 33"><path d="M3 2L3 25L9 19.5L13 29L17.5 27L13.5 17.8L22 17.5Z" fill="#fff" stroke="#0B0F13" stroke-width="2" stroke-linejoin="round"/></svg></div>';
document.querySelectorAll('#wires path').forEach(p => { p.setAttribute('fill','none'); p.setAttribute('stroke',C.cell); p.setAttribute('stroke-width','4'); p.setAttribute('stroke-linecap','round'); p.setAttribute('stroke-dasharray','1 1'); });
const STARS = [[60,44,3],[330,30,2.4],[560,52,3],[700,28,2.4],[1040,40,3],[1052,210,2.4],[24,210,2.6],[640,24,2]];
const set = (id, o) => { const e = $(id); if (o.y !== undefined || o.x !== undefined || o.s !== undefined) e.style.transform = 'translate('+(o.x||0).toFixed(2)+'px,'+(o.y||0).toFixed(2)+'px) scale('+(o.s ?? 1)+')'; if (o.o !== undefined) { e.style.opacity = o.o; e.style.visibility = o.o <= 0 ? 'hidden' : 'visible'; } };
const pop = (id, t, a, d=.3) => { const k = out(seg(t, a, a+d)); set(id, { o:k, y:12*(1-k) }); };
const blink = (t, ph) => { const u = (t+ph)%3.3; return u < .16 ? 1-Math.abs(u-.08)/.08 : 0; };
const hop = (t, a, h=16, d=.36) => { const k = seg(t, a, a+d); return -h*4*k*(1-k); };
let dy34 = 0, findH = 0;
function init() { const r = id => $(id).getBoundingClientRect(); dy34 = r('dt').top-r('at').top; findH = $('find').offsetHeight+32; }
function render(t) {
  // windows come up from below deck and go back there
  const y1 = t < 10 ? sink(t,3) : rise(t,LAST+.33), y2 = t < 5.7 ? 0 : sink(t,5.7), y2c = t < 5.7 ? rise(t,3.95) : sink(t,5.7), y3 = rise(t,6), y4 = sink(t,11.15), y5 = t < 14.1 ? rise(t,11.4) : sink(t,14.1), y6 = t < 16.15 ? rise(t,14.4) : sink(t,16.15);
  const show = (id, y, on) => set(id, { y, o: on && y < OFF-1 ? 1 : 0 });
  const k2 = out(seg(t,3.25,3.6));
  show('w1',y1,t<3.5||t>LAST); set('w2',{ y:y2+(1-k2)*24, o:t<6.1?k2:0 }); show('w2a',y2c,t<6.1); show('w2b',y2c,t<6.1); show('w3',y3,t>=6&&t<9.12); show('w4',y4,t>=9.12&&t<11.6); show('w5',y5,t>11.3&&t<14.5); show('w6',y6,t>14.3&&t<16.6);
  // 1: the lead answers
  const d = t > 10 ? 0 : seg(t,.9,1.1)*(1-seg(t,1.75,1.85)); set('dots',{ o:d, y:0 }); [...$('dots').children].forEach((b,i) => { b.style.transform = 'translateY('+(-7*Math.max(0,Math.sin((t-.9)*9-i*.9))).toFixed(2)+'px)'; });
  if (t > 10) set('reply',{ o:0, y:0 }); else pop('reply',t,1.8);
  // 2: wires and chips
  const wk = io(seg(t,3.65,4.15)); set('wires',{ y:y2, o:t>3.65&&t<5.9?1-seg(t,5.65,5.75):0 }); document.querySelectorAll('#wires path').forEach(p => p.setAttribute('stroke-dashoffset', 1-wk));
  pop('c1',t,4.4); pop('c2',t,4.62); pop('c3',t,4.84);
  // 3: three tasks at once, then the first one opens
  const m = io(seg(t,8.72,9.12)), work = seg(t,6.3,8.7);
  $('ai').innerHTML = pie(mix(.14,.62,work)); $('bi').innerHTML = pie(mix(.06,.38,work)); $('ci').innerHTML = pie(mix(.34,.8,work));
  for (const [id,a] of [['a',6.3],['b',6.45],['c',6.6]]) { const k = out(seg(t,a,a+.3)); set(id, { o: id==='a' ? k : k*(1-seg(t,8.72,8.92)), y: 14*(1-k) + (id==='a' ? dy34*m : 0) }); }
  set('bar3',{ o:1-seg(t,8.72,8.92) }); set('abr',{ o:1-seg(t,8.72,8.92) }); set('aalt',{ o:seg(t,8.92,9.12) }); set('ar',{ o:1-seg(t,8.75,8.9) });
  // 4: the review
  $('di').innerHTML = pie(mix(.62,.92,seg(t,9.1,11))); set('dr',{ o:seg(t,9.12,9.3) }); set('d1',{ o:1-seg(t,10.35,10.45) }); set('d2',{ o:seg(t,10.45,10.55) }); set('diff',{ o:seg(t,9.12,9.3) });
  [0,1,2,3,4].forEach(i => { $('l'+i).firstChild.style.transform = 'scaleX('+out(seg(t,9.15+i*.05,9.5+i*.05))+')'; });
  const step = io(seg(t,9.55,9.75))+io(seg(t,9.85,10.05)); set('hl',{ o:seg(t,9.4,9.55), y:0 }); $('hl').style.top = ($('l0').offsetTop+44*step)+'px';
  const f = io(seg(t,10.1,10.4)); set('find',{ o:seg(t,10.2,10.4), y:-14*(1-f) }); set('l3',{ y:-findH*(1-f) }); set('l4',{ y:-findH*(1-f) }); const fx = out(seg(t,10.7,10.9)); set('fixed',{ o:fx, s:mix(.8,1,fx) });
  // 5: the question
  const ck = out(seg(t,12.1,12.45)), gone = seg(t,13.55,13.75); set('ask',{ o:1-gone }); set('card',{ o:ck, y:-24*(1-ck) }); set('none',{ o:seg(t,13.7,13.9), y:0 }); $('n5').textContent = t < 13.65 ? '1' : '0';
  const yes = t > 13.12; Object.assign($('yes').style, { background: yes ? C.me : '', borderColor: yes ? C.blue : '', fontWeight: yes ? 600 : 400 }); set('yes',{ s:1-.02*(seg(t,13.05,13.12)-seg(t,13.16,13.26)) });
  // 6: accept
  const go = $('go'), st = t < 15.42 ? 0 : t < 15.62 ? 1 : 2; if (go.dataset.st !== ''+st) { go.dataset.st = st; go.innerHTML = ['Accept and merge','Accepting…',check('#fff').replace('stroke="'+C.panel+'"','stroke="#1F9D61"')+'Done'][st]; go.style.background = st === 2 ? '#1F9D61' : ''; go.style.color = st === 2 ? '#fff' : ''; }
  set('go',{ s:1-.03*(seg(t,15.3,15.37)-seg(t,15.41,15.5)) });
  // the pointer
  const p5 = io(seg(t,12.45,13)), p6 = io(seg(t,14.75,15.25)), five = t < 14; const px = five ? mix(1010,800,p5) : mix(1030,902,p6), py = five ? mix(850,572,p5) : mix(850,712,p6);
  const press = five ? seg(t,13.05,13.12)-seg(t,13.16,13.26) : seg(t,15.3,15.37)-seg(t,15.41,15.5); set('ptr',{ x:px, y:py, s:1-.14*press, o: five ? seg(t,12.45,12.55)*(1-seg(t,13.5,13.65)) : seg(t,14.75,14.85)*(1-seg(t,15.8,15.95)) }); $('ptr').style.transformOrigin = '6px 4px';
  // headlines, word by word
  HEADS.forEach(([,a,b],i) => { const w = [...$('h'+i).querySelectorAll('span')]; const t0 = i === 0 && t > 10 ? LAST+.4 : a; const off = i === 0 && t > 10 ? 0 : seg(t,b-.2,b); const always = i === 0 && t < 10;
    w.forEach((e,j) => { const k = always ? 1 : out(seg(t,t0+j*.05,t0+j*.05+.24)); e.style.opacity = k*(1-off); e.style.transform = 'translateY('+(16*(1-k)-8*off).toFixed(2)+'px)'; }); $('h'+i).style.visibility = (always ? t < b : t >= t0 && (t < b || t0 !== a)) ? 'visible' : 'hidden'; });
  // the end
  const bye = 1-seg(t,LAST,LAST+.18); for (const [id,a] of [['logo',16.75],['p1',17.05],['p2',17.35]]) { const k = out(seg(t,a,a+.35)); set(id,{ o:k*bye, y:14*(1-k) }); }
  // deck, boat and sea
  const bt = io(seg(t,16.4,17))*(1-io(seg(t,LAST+.12,LAST+.52))), rock = bt*1.1*Math.sin((t-16.4)*2.3), bob = bt*5*Math.sin((t-16.4)*2.3+1);
  const X = mix(-40,150,bt), W = mix(1160,780,bt), Y = mix(766,618,bt), H = mix(58,68,bt);
  const hull = (bt > .01 ? coil(mix(-20,214,bt),mix(770,738,bt),mix(1120,652,bt),68,C.straw)+coil(mix(-30,176,bt),mix(768,678,bt),mix(1140,728,bt),68,C.straw2) : '')+coil(X,Y,W,H,C.straw);
  const boat = 'rotate('+rock.toFixed(3)+' 540 800) translate(0 '+bob.toFixed(2)+')', u = t/DUR;
  const sea = (y, c, ph) => '<g transform="translate('+(((ph%120)+120)%120-120).toFixed(2)+' 0)">'+wave(y,c,0).replace('H-120','H-240')+'</g>';
  $('front').innerHTML = '<g transform="'+boat+'">'+hull+'</g>'+sea(mix(811,774,bt),C.sea1,600*u)+sea(mix(836,808,bt),C.sea2,-480*u-50);
  $('sky').innerHTML = DARK ? STARS.map(([x,y,r],i) => '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="#7F9BB0" />').join('')+(bt > 0 ? '<g opacity="'+bt+'"><circle cx="956" cy="'+(352+20*(1-bt))+'" r="50" fill="#F6E7B4"/><circle cx="934" cy="'+(338+20*(1-bt))+'" r="45" fill="'+C.stage+'"/></g>' : '') : '';
  // the crew stands behind the windows' top edges, so everyone can duck
  const c = []; const up = (a, z=99) => out(seg(t,a,a+.35))*(1-inn(seg(t,z,z+.22)));
  const sk = (x,y,s,k,p) => k > 0 && c.push(skipper(x,y+(1-k)*102*s,s,p)), ag = (kind,x,y,s,k,p) => k > 0 && c.push(agent(kind,x,y+(1-k)*84*s,s,p));
  if (y1 < OFF && (t < 3.5 || t > LAST)) { const w = 274+y1, nod = t < 10 ? hop(t,.55,12)+hop(t,1.85,14) : 0; sk(850,w,1.72,1,{ look:1, blink:blink(t,1.2) }); if (t < 3 || t > LAST) ag('lead',985,w+nod,1.5,1,{ look:-1, blink:blink(t,2.4) }); }
  if (t >= 3 && t < 6.1) { const k = io(seg(t,3,3.4)); ag('lead',mix(985,886,k),mix(274,190,k)-60*4*k*(1-k)*.6+y2,mix(1.5,1.6,k),1,{ look:t<3.7?-1:Math.sin((t-3.7)*2.6)*-1, blink:blink(t,2.4) });
    if (y2c < OFF) { ag('assistant',112,420+y2c+hop(t,4.42,10),1.02,up(4.3),{ look:1, blink:blink(t,.2) }); ag('assistant',968,420+y2c+hop(t,4.86,10),1.02,up(4.42),{ look:-1, blink:blink(t,.9) }); } }
  if (t >= 6 && t < 11.6) { const w = 190+(t < 9.12 ? y3 : y4); [822,908,994].forEach((x,i) => { const b = t > 6.8 && t < 8.7 ? -9*Math.abs(Math.sin((t-6.8)*5+i*1.05))*seg(t,6.8,7)*(1-seg(t,8.5,8.7)) : 0; ag('worker',x,w+b,1.2,up(6.3+i*.1,8.72+i*.05),{ look:i-1, blink:blink(t,i*.7) }); });
    ag('reviewer',900,w,1.62,up(9.05),{ look:mix(-.9,.1,Math.abs(Math.sin((t-9.4)*2.4))), rot:-4*seg(t,9.4,9.7), happy:t>10.75 }); }
  if (t > 11.3 && t < 14.5) { const w = 190+y5; const h = t > 13.7; sk(984,w+(h?hop(t,13.72,10):0),1.28,up(11.75),{ look:-1, blink:blink(t,1.9), happy:h }); ag('worker',890,w+(h?hop(t,13.78,14):hop(t,12.02,12)),1.05,up(11.9),{ look:1, blink:blink(t,.4), happy:h });
    const q = out(seg(t,12,12.2))*(1-seg(t,13.3,13.45)); if (q > 0) c.push('<g opacity="'+q+'" transform="translate(0 '+(y5+10*(1-q)).toFixed(2)+')"><path d="M826 30h44a16 16 0 0 1 16 16v32a16 16 0 0 1-16 16h-4l-6 14-14-14h-20a16 16 0 0 1-16-16v-32a16 16 0 0 1 16-16z" fill="#FDFFF9"/><text x="848" y="79" font-size="46" font-weight="700" text-anchor="middle" fill="#E5484D" font-family="Inter">?</text></g>'); }
  if (t > 14.3 && t < 16.6) { const w = 190+y6, h = t > 15.62; sk(800,w+hop(t,15.64,14),1.5,up(14.75),{ look:h?0:.6, blink:blink(t,.6), happy:h }); ag('worker',910,w+hop(t,15.7,20),1.3,up(14.85),{ look:-1, blink:blink(t,1.5), happy:h }); }
  if (bt > .5) { const g = []; const E = LAST; const b = (f, a) => { const n = c.length; f(up(a,E-.02)); g.push(...c.splice(n)); };
    const wv = (i) => 3*Math.sin((t-17)*2.3+i*.8);
    [['assistant',204],['worker',288],['worker',374],['lead',676],['worker',756],['reviewer',832],['assistant',898]].forEach(([kind,x],i) => b(k => ag(kind,x,634+wv(i),1.42,k,{ look:x<540?1:-1, blink:blink(t,i*.45) }), 16.95+Math.abs(x-540)/1400));
    b(k => sk(526,640,2.25,k,{ happy:true }), 16.85); c.push('<clipPath id="hold"><rect x="0" y="0" width="1080" height="655"/></clipPath><g transform="'+boat+'" clip-path="url(#hold)">'+g.join('')+'</g>'); }
  $('crew').innerHTML = c.join('');
}
window.film = { init, render, DUR };
