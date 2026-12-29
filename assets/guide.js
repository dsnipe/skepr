const root=document.documentElement
const theme=document.getElementById('theme')
function swap(){
 const dark=root.dataset.theme==='dark'
 root.dataset.theme=dark?'light':'dark'
 theme.textContent=dark?'Dark theme':'Light theme'
 for(const el of document.querySelectorAll('[data-light]')){
  const src=el.getAttribute('src')
  const video=el.tagName==='VIDEO'
  const time=video?el.currentTime:0,run=video&&!el.paused
  if(video){
   const poster=el.getAttribute('poster')
   el.poster=el.dataset.cover
   el.dataset.cover=poster
   el.onloadedmetadata=null
   if(time>0||run){
    el.preload='metadata'
    el.onloadedmetadata=()=>{el.currentTime=time;if(run)el.play().catch(()=>{});el.onloadedmetadata=null}
   }
  }
  el.src=el.dataset.light
  el.dataset.light=src
 }
}
let saved
try{saved=localStorage.getItem('skepr-guide-theme')}catch{}
if(saved==='light'||(!saved&&matchMedia('(prefers-color-scheme:light)').matches))swap()
theme.hidden=false
theme.onclick=()=>{swap();try{localStorage.setItem('skepr-guide-theme',root.dataset.theme)}catch{}}
for(const el of document.querySelectorAll('.choices')){
 const buttons=el.querySelectorAll(':scope > .options button'),panels=el.querySelectorAll(':scope > .option')
 buttons.forEach((b,i)=>{
  panels[i].hidden=i!==0
  b.onclick=()=>buttons.forEach((other,k)=>{other.setAttribute('aria-pressed',String(i===k));panels[k].hidden=i!==k})
 })
}
for(const btn of document.querySelectorAll('.copy'))btn.onclick=async()=>{
 const p=btn.parentNode.querySelector('p')
 try{await navigator.clipboard.writeText(p.textContent);btn.textContent='Copied'}
 catch{const sel=getSelection(),range=document.createRange();range.selectNodeContents(p);sel.removeAllRanges();sel.addRange(range);btn.textContent='Selected'}
 setTimeout(()=>btn.textContent='Copy',2000)
}
const filter=document.querySelector('input[type=search]')
if(filter){
 filter.hidden=false
 filter.oninput=()=>{
 let n=0
 for(const section of document.querySelectorAll('.situations')){
  let count=0
  for(const a of section.querySelectorAll('a')){
   const hay=(section.querySelector('h2').textContent+' '+a.textContent).toLowerCase()
   a.hidden=!filter.value.toLowerCase().trim().split(/\s+/).every(word=>hay.includes(word))
   if(!a.hidden)count++
  }
  section.hidden=!count
  n+=count
 }
 document.getElementById('empty').hidden=!!n
 }
}
root.classList.add('js')
for(const v of document.querySelectorAll('video')){
 const button=v.nextElementSibling
 v.controls=false
 button.hidden=false
 button.onclick=()=>{
  v.controls=true
  button.hidden=true
  v.focus()
  v.play().catch(()=>{button.hidden=false;v.controls=false})
 }
 v.addEventListener('play',()=>{button.hidden=true;v.controls=true})
}
