// One command: bun assets/film/build.js [day|night|stills t1,t2,…]  -> assets/skepr-launch[-night].mp4 and .webp
// OUT=<folder> writes them there instead; stills go to OUT, else to .build/
// Needs bun, ffmpeg, img2webp and a Chromium (CHROME=<path>, else Playwright's headless shell, else Google Chrome).
import { mkdirSync, rmSync, writeFileSync, existsSync, readdirSync } from 'fs';
import { homedir } from 'os';
const ROOT = import.meta.dir, FPS = 30, [mode='all', arg=''] = process.argv.slice(2), OUT = process.env.OUT || ROOT+(mode === 'stills' ? '/.build' : '/..');
if (!['all','day','night','stills'].includes(mode)) { console.error('usage: bun assets/film/build.js [day|night|stills t1,t2,…]'); process.exit(2); }
const pw = homedir()+'/Library/Caches/ms-playwright';
const CHROME = process.env.CHROME ?? (existsSync(pw) ? readdirSync(pw).filter(d => d.startsWith('chromium_headless_shell')).sort().map(d => pw+'/'+d+'/chrome-headless-shell-mac-arm64/chrome-headless-shell').filter(existsSync).at(-1) : null) ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const run = async (...a) => { const p = Bun.spawn(a, { stdout:'pipe', stderr:'pipe' }); const e = await new Response(p.stderr).text(); if (await p.exited) throw new Error(a[0]+': '+e.slice(-900)); };
mkdirSync(OUT, { recursive:true }); mkdirSync(ROOT+'/.build', { recursive:true });
const b = await Bun.build({ entrypoints:[import.meta.dir+'/film.js'], outdir:ROOT+'/.build', format:'iife' }); if (!b.success) throw new Error(b.logs.join('\n'));
writeFileSync(ROOT+'/.build/film.html', '<!doctype html><meta charset="utf-8"><style>@font-face{font-family:Inter;src:url(../fonts/Inter.ttf);font-weight:100 900}@font-face{font-family:"JetBrains Mono";src:url(../fonts/JetBrainsMono.ttf)}body{margin:0;overflow:hidden}</style><body><script>onerror=(m,s,l,c)=>{window.err=m+" "+l+":"+c}</script><script src="film.js"></script>');
const prof = ROOT+'/.build/profile'; rmSync(prof, { recursive:true, force:true });
const chrome = Bun.spawn([CHROME,'--headless','--no-sandbox','--hide-scrollbars','--allow-file-access-from-files','--force-color-profile=srgb','--remote-debugging-port=0','--user-data-dir='+prof,'--window-size=1080,864','about:blank'], { stdout:'ignore', stderr:'pipe' });
let url = '', buf = ''; const rd = chrome.stderr.getReader(); while (!url) { const { value, done } = await rd.read(); if (done) throw new Error('Chromium did not start: '+buf.slice(-400)); buf += new TextDecoder().decode(value); url = buf.match(/ws:\/\/[^\s]+/)?.[0] ?? ''; } (async () => { while (!(await rd.read()).done); })();
const ws = new WebSocket(url); await new Promise((y,n) => { ws.onopen = y; ws.onerror = n; }); let n = 0; const wait = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (wait.has(m.id)) { const [y,x] = wait.get(m.id); wait.delete(m.id); m.error ? x(new Error(m.error.message)) : y(m.result); } };
const send = (method, params={}, sessionId) => new Promise((y,x) => { wait.set(++n,[y,x]); ws.send(JSON.stringify({ id:n, method, params, sessionId })); });
async function open(dark, page) { const { targetId } = await send('Target.createTarget', { url: page ?? 'file://'+ROOT+'/.build/film.html'+(dark?'?dark':'') }); const { sessionId } = await send('Target.attachToTarget', { targetId, flatten:true });
  await send('Emulation.setDeviceMetricsOverride', { width:1080, height:864, deviceScaleFactor:1, mobile:false }, sessionId);
  if (page) { await Bun.sleep(300); return { shot: async () => Buffer.from((await send('Page.captureScreenshot', { format:'png' }, sessionId)).data, 'base64') }; }
  const ev = async x => { const r = await send('Runtime.evaluate', { expression:x, awaitPromise:true, returnByValue:true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  for (let i=0; i<100 && !(await ev('!!window.film && document.readyState==="complete"')); i++) await Bun.sleep(50);
  if (!(await ev('!!window.film'))) throw new Error('film.js: '+await ev('window.err')); await ev('Promise.all([400,500,600,700].map(w => document.fonts.load(w+" 30px Inter")).concat(document.fonts.load("30px JetBrains Mono"))).then(() => document.fonts.ready).then(() => { film.init(); film.render(0); })'); const dur = await ev('film.DUR');
  return { dur, shot: async t => { await ev('film.render('+t+')'); return Buffer.from((await send('Page.captureScreenshot', { format:'png', optimizeForSpeed:true }, sessionId)).data, 'base64'); } }; }
try {
  if (mode === 'stills') { for (const dark of [false,true]) { if (process.env.ONLY && (process.env.ONLY==='night') !== dark) continue; const p = await open(dark); for (const t of arg.split(',')) writeFileSync(OUT+'/still-'+(dark?'night':'day')+'-'+(+t).toFixed(2).padStart(5,'0')+'.png', await p.shot(+t)); } }
  else for (const dark of mode === 'all' ? [false,true] : [mode === 'night']) { const name = 'skepr-launch'+(dark?'-night':''), dir = ROOT+'/.build/'+name; rmSync(dir, { recursive:true, force:true }); mkdirSync(dir, { recursive:true });
    const p = await open(dark), N = Math.round(p.dur*FPS); for (let i=0; i<N; i++) writeFileSync(dir+'/'+String(i).padStart(4,'0')+'.png', await p.shot(i/FPS));
    await run('ffmpeg','-y','-v','error','-framerate',''+FPS,'-i',dir+'/%04d.png','-an','-c:v','libx264','-preset','slow','-crf','17','-pix_fmt','yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-vf','scale=out_color_matrix=bt709','-movflags','+faststart','-map_metadata','-1','-fflags','+bitexact','-flags:v','+bitexact',OUT+'/'+name+'.mp4');
    // the README's looping picture: 900 px, 15 fps, rounded corners, a small palette without loss (sharp text, under 3 MB)
    const w = dir+'-w'; rmSync(w, { recursive:true, force:true }); mkdirSync(w);
    writeFileSync(w+'/mask.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="720"><rect width="900" height="720" fill="#000"/><rect width="900" height="720" rx="30" fill="#fff"/></svg>');
    const m = await open(false, 'file://'+w+'/mask.svg'); writeFileSync(w+'/mask.png', await m.shot());
    for (const colours of [128,96,64]) { for (const f of readdirSync(w)) if (/^\d+\.png$/.test(f)) rmSync(w+'/'+f);
    await run('ffmpeg','-y','-v','error','-framerate',''+FPS,'-i',dir+'/%04d.png','-loop','1','-framerate',''+FPS,'-i',w+'/mask.png','-filter_complex','[1:v]crop=900:720:0:0,format=gray[m];[0:v]scale=900:720:flags=lanczos,format=rgba[c];[c][m]alphamerge=shortest=1,fps=15,split[a][b];[a]palettegen=max_colors='+colours+':stats_mode=full:reserve_transparent=1[p];[b][p]paletteuse=dither=none:alpha_threshold=128','-frames:v',''+Math.floor(N/2),w+'/%04d.png');
    await run('img2webp','-loop','0','-min_size','-lossless','-q','80','-m','4','-d','67',...readdirSync(w).filter(f => /^\d+\.png$/.test(f)).sort().map(f => w+'/'+f),'-o',OUT+'/'+name+'.webp');
    const size = Bun.file(OUT+'/'+name+'.webp').size; console.log(name, N, 'frames,', colours, 'colours,', 'mp4', (Bun.file(OUT+'/'+name+'.mp4').size/1e6).toFixed(2), 'MB, webp', (size/1e6).toFixed(2), 'MB'); if (size <= 3e6) break; if (colours === 64) throw new Error(name+'.webp is over 3 MB'); } }
} finally { chrome.kill(); }
