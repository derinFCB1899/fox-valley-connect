'use strict';
const stops = new Map(JSON.parse(document.getElementById('stop-data').textContent).map(s => [s.id,s]));
const svg = document.getElementById('map-svg');
const frame = svg.parentElement;
const layers = new Map([...svg.querySelectorAll('g[data-view]')].map(g => [g.dataset.view,g]));
const views = {"overview": [42.0, 138.0, 957.0, 844.0], "brookmere": [685.5, 184.0, 292.0, 128.5], "lake": [1032.0, 520.0, 559.0, 244.0]};
const directory = document.getElementById('directory');
const preview = document.getElementById('preview');
const photo = document.getElementById('shelter-img');
const plus = document.getElementById('zoom-in');
const minus = document.getElementById('zoom-out');
const fit = document.getElementById('zoom-fit');
let area, box, zoom, drag, lastTrigger;
const limit = (n, low, high) => Math.max(low, Math.min(high,n));
function redraw() {
  const [x,y,w,h] = views[area];
  box.x = limit(box.x,x,x+w-box.w);
  box.y = limit(box.y,y,y+h-box.h);
  svg.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));
  svg.dataset.zoomed = String(zoom>1);
  minus.disabled = fit.disabled = zoom<=1;
  plus.disabled = zoom>=5;
}
function fitArea() {
  const [x,y,w,h]=views[area];
  zoom=1;box={x,y,w,h};redraw();
}
function setArea(next) {
  area=next;
  for (const [k,layer] of layers) layer.style.display=k===next?'inline':'none';
  for (const tab of document.querySelectorAll('[data-area]')) tab.setAttribute('aria-pressed',String(tab.dataset.area===next));
  const [, , w,h]=views[area];frame.style.aspectRatio=w+' / '+h;
  fitArea();
}
function setZoom(value, anchor) {
  value=limit(value,1,5);
  if (value===zoom) return;
  const [, ,w,h]=views[area];
  const cx=anchor?.x ?? box.x+box.w/2;
  const cy=anchor?.y ?? box.y+box.h/2;
  const fx=(cx-box.x)/box.w, fy=(cy-box.y)/box.h;
  zoom=value;box.w=w/value;box.h=h/value;
  box.x=cx-box.w*fx;box.y=cy-box.h*fy;redraw();
}
for (const tab of document.querySelectorAll('[data-area]')) tab.addEventListener('click',()=>setArea(tab.dataset.area));
plus.addEventListener('click',()=>setZoom(zoom*1.5));
minus.addEventListener('click',()=>setZoom(zoom/1.5));fit.addEventListener('click',fitArea);
function toMapPoint(e) {
  return new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
}
svg.addEventListener('wheel',e=>{
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();setZoom(zoom*(e.deltaY<0?1.25:0.8),toMapPoint(e));
},{passive:false});
svg.addEventListener('pointerdown',e=>{
  if (zoom<=1 || e.button!==0 || e.target.closest('[data-stop]')) return;
  const m=svg.getScreenCTM();
  drag={id:e.pointerId,sx:e.clientX,sy:e.clientY,x:box.x,y:box.y,scaleX:m.a,scaleY:m.d};
  svg.setPointerCapture(e.pointerId);svg.classList.add('dragging');
});
svg.addEventListener('pointermove',e=>{
  if (!drag || e.pointerId!==drag.id) return;
  box.x=drag.x-(e.clientX-drag.sx)/drag.scaleX;
  box.y=drag.y-(e.clientY-drag.sy)/drag.scaleY;redraw();
});
function endDrag(e){if(drag?.id!==e.pointerId)return;drag=null;svg.classList.remove('dragging')}
svg.addEventListener('lostpointercapture',endDrag);svg.addEventListener('pointercancel',endDrag);
function showStop(trigger){
  const id=trigger.dataset.stop, stop=stops.get(id);
  if (!stop) return;
  lastTrigger=trigger;
  let marker=layers.get(area).querySelector('[data-stop="'+id+'"]');
  if (!marker){setArea('overview');marker=layers.get(area).querySelector('[data-stop="'+id+'"]');}
  if (zoom>1 && marker){
    const b=marker.getBBox(), cx=b.x+b.width/2,cy=b.y+b.height/2;
    if(cx<box.x || cy<box.y || cx>box.x+box.w || cy>box.y+box.h){
      box.x=cx-box.w/2;box.y=cy-box.h/2;redraw();
    }
  }
  for (const e of document.querySelectorAll('[data-stop]')) e.classList.toggle('selected', e.dataset.stop===id);
  document.getElementById('stop-name').textContent=stop.name;
  document.getElementById('stop-num').textContent=id;
  const label=document.getElementById('stop-area');
  label.textContent=stop.category||'';label.hidden=!stop.category;
  document.getElementById('landmark').textContent=stop.landmark;
  if (stop.photo) {photo.src=stop.photo;photo.alt=stop.alt;photo.hidden=false;}
  else {photo.hidden=true;photo.removeAttribute('src');photo.alt='';}
  preview.classList.toggle('no-photo',!stop.photo);
  preview.showModal();
}
for(const container of [svg,directory]) container.addEventListener('click',e=>{
  const trigger=e.target.closest('[data-stop]');
  if(trigger) showStop(trigger);
});
svg.setAttribute('tabindex','0');
svg.addEventListener('keydown',e=>{
  if(e.altKey||e.metaKey||e.ctrlKey)return;
  const trigger=e.target.closest('[data-stop]');
  if(trigger && (e.key==='Enter'||e.key===' ')){e.preventDefault();showStop(trigger);return;}
  if(e.key==='+'||e.key==='=') {e.preventDefault();setZoom(zoom*1.5);return;}
  if(e.key==='-'){e.preventDefault();setZoom(zoom/1.5);return;}
  const steps={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  if(zoom>1 && steps[e.key]){
    e.preventDefault();const [dx,dy]=steps[e.key];
    box.x+=dx*box.w*.17;box.y+=dy*box.h*.17;redraw();
  }
});
preview.querySelector('.close').addEventListener('click',()=>preview.close());
preview.addEventListener('click', e=>{
  if(e.target!==preview)return;
  const b=preview.getBoundingClientRect();
  if(e.clientX<b.left || e.clientX>b.right || e.clientY<b.top || e.clientY>b.bottom) preview.close();
});
preview.addEventListener('close',()=>{if(lastTrigger?.isConnected)lastTrigger.focus({preventScroll:true});});
const filter=document.getElementById('photos-only');
filter.addEventListener('click',()=>{
  const enabled=filter.getAttribute('aria-pressed')!=='true';
  filter.setAttribute('aria-pressed',String(enabled));directory.classList.toggle('filtered', enabled);
  for(const marker of svg.querySelectorAll('[data-stop]')) marker.style.display=enabled&&!stops.get(marker.dataset.stop).photo?'none':'';
  for(const row of directory.querySelectorAll('li[data-row]')) row.hidden=enabled && !stops.get(row.dataset.row).photo;
});
setArea('overview');
