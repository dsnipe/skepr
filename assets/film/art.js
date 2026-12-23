// The film's drawing kit: colours for day and night, the mark, the crew and the window's parts.
// Mark and logo: the approved Skepr set. Invented names only.
export const DARK = typeof location !== 'undefined' && location.search.includes('dark');
const DAY = { stage:'#BFE0F2', ink:'#112028', soft:'#4B5D68', cell:'#72899F', blue:'#2F6FA3', panel:'#FFFFFF', raised:'#F5F6F8', line:'#E1E4E8',
  muted:'#5D6470', dim:'#6B717C', amber:'#D98A1F', green:'#1F9D61', red:'#E5484D',
  side:'#F5F6F8', on:'#E1E4E8', me:'#DCEBF6', edge:'#CFD4DA', bar:'#CDD2D8', add:'#E2F4EA', addbar:'#7CC29E', btn:'#EBEDF0', solid:'#112028', onsolid:'#fff',
  assist:'#2B4A60', sea1:'#72A9CC', sea2:'#2F5F80', straw:'#E3B05A', straw2:'#D9A24A', visor:'#112028', weave:'#A86F28', logo:'light' };
const NIGHT = { stage:'#13222E', ink:'#FAF9F5', soft:'#B2C1C9', cell:'#72899F', blue:'#94C3E4', panel:'#1B1C20', raised:'#26272C', line:'#34353B',
  muted:'#AEB0BB', dim:'#8F929D', amber:'#F2B14C', green:'#5BD69A', red:'#FF6B6B',
  side:'#17181B', on:'#303239', me:'#2B3A4C', edge:'#44464E', bar:'#4A4C55', add:'#1D2F28', addbar:'#5E8D78', btn:'#303239', solid:'#FAF9F5', onsolid:'#14181C',
  assist:'#A9C6DB', sea1:'#2D5470', sea2:'#1B3950', straw:'#C99748', straw2:'#B98739', visor:'#3E5C72', weave:'#7E5220', logo:'dark' };
export const C = DARK ? NIGHT : DAY;
const CELL = 'M44.3627 7.8000Q48.0000 5.7000 51.6373 7.8000L58.4789 11.7500Q62.1162 13.8500 62.1162 18.0500L62.1162 25.9500Q62.1162 30.1500 58.4789 32.2500L51.6373 36.2000Q48.0000 38.3000 44.3627 36.2000L37.5211 32.2500Q33.8838 30.1500 33.8838 25.9500L33.8838 18.0500Q33.8838 13.8500 37.5211 11.7500Z';
const ST = [[35,51,32],[61,51,-32],[22,74,32],[48,74,0],[74,74,-32]];
const mark = (size, fills) => '<svg width="'+size+'" height="'+size+'" viewBox="12 2 72 88">'
  + '<path d="'+CELL+'" fill="'+(fills[0]||C.ink)+'" opacity="'+(fills[0]?1:.13)+'"/>'
  + ST.map(([x,y,r],i)=>'<rect x="-8" y="-12" width="16" height="24" rx="8" transform="translate('+x+' '+y+') rotate('+r+')" fill="'+(fills[i+1]||C.ink)+'" opacity="'+(fills[i+1]?1:.13)+'"/>').join('') + '</svg>';
const pie = (p, c=C.amber) => { const a=2*Math.PI*p, x=20+10*Math.sin(a), y=20-10*Math.cos(a);
  return '<svg class="ic" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="15.5" fill="none" stroke="'+c+'" stroke-width="3"/><path d="M20 20V10A10 10 0 '+(p>.5?1:0)+' 1 '+x+' '+y+'Z" fill="'+c+'"/></svg>'; };
const check = (c=C.green) => '<svg class="ic" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="'+c+'"/><path d="M12.5 20.5L18 26L28 15" fill="none" stroke="'+C.panel+'" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const dot = c => '<svg class="ic" width="40" height="40"><circle cx="20" cy="20" r="10" fill="'+c+'"/></svg>';
const pointer = (x,y) => '<svg class="ptr" style="left:'+x+'px;top:'+y+'px" width="58" height="66" viewBox="0 0 29 33"><path d="M3 2L3 25L9 19.5L13 29L17.5 27L13.5 17.8L22 17.5Z" fill="#fff" stroke="#0B0F13" stroke-width="2" stroke-linejoin="round"/></svg>';
const star = '<svg width="30" height="30" viewBox="0 0 24 24"><path d="M12 2.5l2.9 6.2 6.8.8-5 4.6 1.3 6.7L12 17.4l-6 3.4 1.3-6.7-5-4.6 6.8-.8z" fill="#F4C542"/></svg>';

const branch = b => '<p class="br"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="'+C.blue+'" stroke-width="2.2" stroke-linecap="round"><circle cx="6" cy="5" r="2.6"/><circle cx="6" cy="19" r="2.6"/><circle cx="18" cy="7" r="2.6"/><path d="M6 8v8M18 10c0 5-7 4-11 7"/></svg><code>'+b+'</code></p>';

const coil = (x, y, w, h, c=C.straw) => { let s='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+h/2+'" fill="'+c+'"/>'; for(let i=x+h*.6;i<x+w-h*.4;i+=h*.86) s+='<rect x="'+(i-4)+'" y="'+(y+h*.16)+'" width="8" height="'+h*.68+'" rx="4" transform="rotate(28 '+i+' '+(y+h/2)+')" fill="'+C.weave+'" opacity=".55"/>'; return s; };
const wave = (y, c, ph) => { let d='M'+(-120+ph)+' '+y; for(let x=-120+ph;x<1240;x+=120) d+='q30 -20 60 0t60 0'; return '<path d="'+d+'V900H-120Z" fill="'+c+'"/>'; };

// The crew. You are the skipper (the mark's cell, with a cap); agents are the mark's stitches.
// pose: look -1..1, blink 0..1 (1 = shut), happy, rot degrees, sq squash (1 = none)
const eyes = (y, look, gap, r, p, fill) => [-1,1].map(s => p.happy ? '<path d="M'+(s*gap+look-r*1.3)+' '+(y+2)+'q'+r*1.3+' '+(-r*2)+' '+r*2.6+' 0" fill="none" stroke="'+fill+'" stroke-width="3.4" stroke-linecap="round"/>'
  : '<ellipse cx="'+(s*gap+look)+'" cy="'+y+'" rx="'+r+'" ry="'+Math.max(.7, r*(1-(p.blink||0)))+'" fill="'+fill+'"/>').join('');
const at = (x, y, s, p, body) => '<g transform="translate('+x.toFixed(2)+' '+y.toFixed(2)+') rotate('+(p.rot||0).toFixed(2)+') scale('+(s*(2-(p.sq||1))).toFixed(4)+' '+(s*(p.sq||1)).toFixed(4)+')">'+body+'</g>';
export const skipper = (x, y, s, p={}) => at(x, y, s, p, '<path d="'+CELL+'" transform="translate(-107.5 -80) scale(2.24 2.1)" fill="#72899F"/>' + eyes(-34, (p.look||0)*6, 11, 4.4, p, '#112028')
  + '<path d="M-33 -66C-46 -84 -30 -98 0 -98S46 -84 33 -66Z" fill="#FDFFF9"/><rect x="-33" y="-72" width="66" height="13" rx="4" fill="'+C.visor+'"/><path d="M-30 -60H30Q26 -50 0 -50T-30 -60Z" fill="'+C.visor+'"/><circle cx="0" cy="-79" r="5.5" fill="#F2C14B"/>');
const KIND = { lead:{ fill:'#3F86BC', eye:'#FDFFF9', star:1 }, assistant:{ fill:C.assist, eye:DARK?'#112028':'#FDFFF9' }, worker:{ hat:1 }, reviewer:{ glasses:1 } };
export const agent = (kind, x, y, s, p={}) => { const k=KIND[kind], l=(p.look||0)*5; return at(x, y, s, p, '<rect x="-24" y="-78" width="48" height="78" rx="24" fill="'+(k.fill||'#FDFFF9')+'"/>' + eyes(-48, l, 8.5, 4, p, k.eye||'#112028')
  + (k.hat ? '<path d="M-25 -58A25 25 0 0 1 25 -58Z" fill="#F2C14B"/><rect x="-31" y="-61" width="62" height="7" rx="3.5" fill="#D9A024"/>' : '')
  + (k.glasses ? '<g fill="none" stroke="#112028" stroke-width="3.2"><circle cx="'+(-9.5+l)+'" cy="-48" r="9"/><circle cx="'+(9.5+l)+'" cy="-48" r="9"/></g>' : '')
  + (k.star ? '<path transform="translate(-10 -30) scale(.84)" d="M12 2.5l2.9 6.2 6.8.8-5 4.6 1.3 6.7L12 17.4l-6 3.4 1.3-6.7-5-4.6 6.8-.8z" fill="#F2C14B"/>' : '')); };
export { mark, pie, check, dot, star, branch, coil, wave };
export const CSS = '.f{position:relative;width:1080px;height:864px;background:'+C.stage+';border-radius:36px;overflow:hidden;text-align:left;color:'+C.ink+';font-family:Inter,sans-serif;font-size:34px;line-height:1.32;letter-spacing:-.01em}'
+'.f *{box-sizing:border-box}.f p,.f h1,.f h2,.f h3{margin:0}.f i{font-style:normal;color:'+C.blue+'}.f code{font-family:"JetBrains Mono",Menlo,monospace;font-size:.86em;letter-spacing:-.03em}'
+'.top{position:absolute;left:48px;top:32px;display:flex;align-items:center;gap:16px;font-size:32px;font-weight:600;color:'+C.soft+'}'
+'.f h1{position:absolute;left:52px;top:80px;font-size:66px;line-height:1.12;font-weight:600;letter-spacing:-.035em;white-space:nowrap}.s1 h1{top:70px;font-size:78px}.layer{position:absolute;left:0;top:0}.body{position:absolute;inset:0;transform:translateY(-56px)}'
+'.win{position:absolute;left:48px;right:48px;background:'+C.panel+';border:2px solid '+C.line+';border-radius:24px;overflow:hidden}.pad{padding:32px 36px}'
+'aside{width:318px;border-right:2px solid '+C.line+';padding:26px 20px;background:'+C.side+'}.brand{display:flex;gap:12px;align-items:center;margin:0 0 26px 10px}.pr{display:flex;gap:12px;align-items:center;padding:12px 12px;border-radius:14px}.pr.on{background:'+C.on+'}.sp{padding:14px 12px 0 54px;color:'+C.muted+'}'
+'main{flex:1;position:relative}.bar{display:flex;gap:16px;align-items:baseline;padding:22px 32px;border-bottom:2px solid '+C.line+'}.bar b{font-size:36px}.bar span{color:'+C.dim+'}'
+'.me{position:absolute;right:28px;top:116px;background:'+C.me+';border-radius:26px 26px 8px 26px;padding:22px 30px;font-size:42px;line-height:1.25;font-weight:500}.box{position:absolute;left:28px;right:28px;bottom:26px;height:84px;border:2px solid '+C.edge+';border-radius:42px;padding:0 14px 0 32px;color:'+C.dim+';display:flex;align-items:center;justify-content:space-between}.send{width:56px;height:56px;border-radius:50%;background:'+C.ink+';color:'+C.onsolid+';display:grid;place-items:center;font-weight:700}'
+'.say{font-size:38px;line-height:1.3}.wires{position:absolute;left:0}.col h2,.big{font-size:42px;letter-spacing:-.02em}.sub{color:'+C.dim+';margin-bottom:16px!important}.chip{display:flex;gap:16px;align-items:center;background:'+C.raised+';border:2px solid '+C.line+';border-radius:18px;padding:16px 20px;margin-top:14px;font-weight:600;white-space:nowrap}.chip code{color:'+C.dim+';font-weight:400}'
+'.row{display:flex;gap:22px;padding:18px 32px;align-items:flex-start}.ic{flex:none;margin-top:5px}.rt{flex:1}.rt b{font-size:38px;font-weight:600}.rt p{color:'+C.muted+'}.rt code{color:'+C.dim+';margin-right:14px}.rr{color:'+C.dim+';white-space:nowrap;padding-top:4px}.br{display:none}.br code{color:'+C.blue+'!important}'
+'.s3 .row{padding:28px 32px}.own{margin-left:auto}.s3 .rt p:not(.br){display:none}.s3 .br{display:flex;gap:12px;align-items:center}.s3 .bar{padding:18px 32px}.s3 .row+.row{border-top:2px solid '+C.line+'}.cap{position:absolute;left:48px;top:776px;font-size:38px;color:'+C.soft+'}'
+'.diff{border-top:2px solid '+C.line+';padding:22px 32px}.dl{height:44px;display:flex;align-items:center;padding-left:26px;border-left:6px solid transparent}.dl s{height:14px;border-radius:7px;background:'+C.bar+'}.dl.add{background:'+C.add+';border-color:'+C.green+'}.dl.add s{background:'+C.addbar+'}.dl.hot{background:'+C.me+';border-color:'+C.blue+'}.dl.hot s{background:'+C.blue+'}'
+'.find{position:relative;margin:16px 0 16px 32px;background:'+C.raised+';border:2px solid '+C.cell+';border-radius:18px;padding:20px 26px;font-size:36px}.find b{color:'+C.blue+'}.ok{position:absolute;right:24px;top:18px;display:flex;gap:10px;align-items:center;color:'+C.green+';font-weight:600}.ok .ic{margin:0}'
+'.card{margin:4px 32px 0;border:2px solid '+C.edge+';border-radius:20px;padding:24px 26px}.card h3{font-size:38px;margin-bottom:18px!important;letter-spacing:-.02em}.opt{border:2px solid '+C.line+';border-radius:16px;padding:18px 24px;margin-top:12px;font-size:36px}.sel{background:'+C.me+';border-color:'+C.blue+';font-weight:600}'
+'.lead{font-size:38px;color:'+C.soft+'}.sum{margin:22px 0 24px!important;font-size:38px}.kv{display:flex;gap:24px;padding:15px 0;border-top:2px solid '+C.line+'}.kv span{width:160px;color:'+C.dim+'}.kv b{font-weight:500}.btns{position:absolute;right:36px;bottom:32px;display:flex;gap:18px}.btn{padding:18px 32px;border-radius:18px;background:'+C.btn+';font-weight:600;font-size:36px}.go{background:'+C.ink+';color:'+C.onsolid+'}'

+'.ptr{position:absolute;filter:drop-shadow(0 4px 8px #0009)}.end{box-sizing:border-box!important;display:flex;flex-direction:column;align-items:center;padding-top:56px;gap:22px}.end p{font-size:54px;line-height:1.25;font-weight:600;text-align:center;letter-spacing:-.025em}';
