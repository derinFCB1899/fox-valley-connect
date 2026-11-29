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
let area, box, extent, zoom, drag, lastTrigger, gesture;
const maxZoom=16;
const limit = (n, low, high) => Math.max(low, Math.min(high,n));
const artDefs=svg.querySelector('defs');
{
  const g=document.createElementNS(svg.namespaceURI,'g'),path=document.createElementNS(svg.namespaceURI,'path');
  g.id='airport-access';g.setAttribute('aria-label','Airport access road');
  for(const [k,v] of Object.entries({d:airportAccess.path,fill:'none',stroke:'#596A68','stroke-width':airportAccess.strokeWidth,'stroke-linecap':airportAccess.lineCap,'stroke-linejoin':'round'}))path.setAttribute(k,v);
  g.append(path);svg.querySelector('#major-roads').after(g);
}

const themeButton=document.getElementById('theme-toggle');
const scheme=matchMedia('(prefers-color-scheme: dark)');
const prefKey={theme:'fox-valley-connect.theme',waypoint:'fox-valley-connect.waypoint-labels',road:'fox-valley-connect.road-labels'};
const readPref=key=>{try{return localStorage.getItem(key)}catch(_){return null}};
const writePref=(key,value)=>{try{localStorage.setItem(key,value)}catch(_){}};
// Set actual SVG presentation attributes: the map artwork is rendered through
// <use>, whose shadow tree does not match ancestor CSS consistently in all browsers.
const mapPaints = {
  'green-space':'#1e2c40', buildings:'#2a384c', water:'#203755',
  airport:'#394963','local-roads':'#798da9','major-roads':'#b99356',
  'secondary-line':'#a78db0','lake-label':'#a5b8d8'
};
const mapPaintLayers=Object.entries(mapPaints).map(([id,night])=>{
  const el=document.getElementById(id);
  return {el,day:el.getAttribute('fill'),night};
});
const dayPaintById=new Map(mapPaintLayers.map(({el,day})=>[el.id,day]));
const airportStroke=svg.querySelector('#airport-access path');
const airportDay=airportStroke.getAttribute('stroke');
function paintMap(dark){
  for(const {el,day,night} of mapPaintLayers)el.setAttribute('fill',dark?night:day);
  airportStroke.setAttribute('stroke',dark?mapPaints['local-roads']:airportDay);
  for(const edge of svg.querySelectorAll('#geography [data-map-paint]')){
    const id=edge.dataset.mapPaint;
    edge.setAttribute('stroke',dark?mapPaints[id]:dayPaintById.get(id));
  }
}
function setTheme(dark){
  document.documentElement.dataset.theme=dark?'dark':'light';
  paintMap(dark);
  document.querySelector('meta[name="theme-color"]').content=dark?'#0d172c':'#f2f6f3';
  themeButton.setAttribute('aria-pressed',String(dark));
  themeButton.title=dark?'Switch to light mode':'Switch to dark mode';
  themeButton.querySelector('use').setAttribute('href',dark?'#sun-icon':'#moon-icon');
}
setTheme((readPref(prefKey.theme)??(scheme.matches?'dark':'light'))==='dark');
scheme.addEventListener('change',e=>{if(!readPref(prefKey.theme))setTheme(e.matches)});
themeButton.addEventListener('click',()=>{
  const dark=document.documentElement.dataset.theme!=='dark';
  writePref(prefKey.theme,dark?'dark':'light');setTheme(dark);
});
for(const [id,key,className,initial] of [
  ['waypoint-label-toggle',prefKey.waypoint,'show-waypoint-labels',false],
  ['road-label-toggle',prefKey.road,'show-road-labels',true],
]){
  const toggle=document.getElementById(id);
  toggle.checked=(readPref(key)??String(initial))==='true';
  const sync=()=>svg.classList.toggle(className,toggle.checked);
  sync();
  toggle.addEventListener('change',()=>{sync();writePref(key,String(toggle.checked));});
}
const mapOptions=document.getElementById('map-options');
document.addEventListener('click',e=>{if(mapOptions.open&&!mapOptions.contains(e.target))mapOptions.open=false});
mapOptions.addEventListener('keydown',e=>{if(e.key==='Escape'&&mapOptions.open){mapOptions.open=false;mapOptions.querySelector('summary').focus();}});

const stopMarkers=[...svg.querySelectorAll('g[data-stop]')].map(el=>{const foot=el.querySelector('circle');return {el,x:+foot.getAttribute('cx'),y:+foot.getAttribute('cy'),r:+el.querySelector('.stop-badge').getAttribute('r')};});
const vectorSigns=[];
for(const [name,layer] of layers){
  const [x,y,w,h]=views[name],ns=svg.namespaceURI;
  const clip=document.createElementNS(ns,'clipPath'),rect=document.createElementNS(ns,'rect');
  clip.id='workspace-clip-'+name;
  for(const [key,value] of Object.entries({x,y,width:w,height:h}))rect.setAttribute(key,value);
  clip.append(rect);artDefs.append(clip);layer.setAttribute('clip-path','url(#'+clip.id+')');
}
function redraw() {
  const {x,y,w,h}=extent;
  box.x=limit(box.x,x,x+w-box.w);
  box.y=limit(box.y,y,y+h-box.h);
  svg.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));
  svg.dataset.zoomed=String(zoom>1);
  svg.classList.toggle('vector-labels',zoom>=2.2);
  const px=Math.min(svg.clientWidth/box.w,svg.clientHeight/box.h);
  if(px>0){
    for(const {el,x,y,r} of stopMarkers){
      const ratio=limit(px*r,8.5,15)/(px*r);
      el.setAttribute('transform','translate('+x+' '+y+') scale('+ratio+') translate('+(-x)+' '+(-y)+')');
    }
    const artScale=+layers.get(area).firstElementChild.transform.baseVal.consolidate().matrix.a;
    for(const {badge,x,y,w,h} of vectorSigns){
      const z=Math.min(1,43/(Math.max(w,h)*px*artScale));
      badge.setAttribute('transform','translate('+(x+w*(1-z)/2)+' '+(y+h*(1-z)/2)+') scale('+w*z/100+' '+h*z/100+')');
    }
  }
  minus.disabled=fit.disabled=zoom<=1;plus.disabled=zoom>=maxZoom;
  document.getElementById('map-zoom-label').textContent=Math.round(zoom*100)+'%';
  svg.dispatchEvent(new Event('map-view-change'));
}
function refreshExtent(center) {
  const [x,y,w,h]=views[area],aspect=svg.clientWidth/Math.max(1,svg.clientHeight)||w/h;
  const ew=Math.max(w,h*aspect),eh=Math.max(h,w/aspect);
  extent={x:x+(w-ew)/2,y:y+(h-eh)/2,w:ew,h:eh};
  const bw=ew/zoom,bh=eh/zoom;
  box={x:(center?.x??x+w/2)-bw/2,y:(center?.y??y+h/2)-bh/2,w:bw,h:bh};
  redraw();
}
function fitArea(){zoom=1;refreshExtent();}
function setArea(next) {
  area=next;
  for(const [k,layer] of layers)layer.style.display=k===next?'inline':'none';
  for(const tab of document.querySelectorAll('[data-area]'))tab.setAttribute('aria-pressed',String(tab.dataset.area===next));
  fitArea();
}
function setZoom(value,anchor){
  value=limit(value,1,maxZoom);
  if(value===zoom)return;
  const cx=anchor?.x??box.x+box.w/2,cy=anchor?.y??box.y+box.h/2;
  const fx=(cx-box.x)/box.w,fy=(cy-box.y)/box.h;
  zoom=value;box.w=extent.w/value;box.h=extent.h/value;
  box.x=cx-box.w*fx;box.y=cy-box.h*fy;redraw();
}
for(const tab of document.querySelectorAll('[data-area]'))tab.addEventListener('click',()=>setArea(tab.dataset.area));
document.getElementById('airport-focus').addEventListener('click',()=>{
  setArea('overview');
  const m=layers.get('overview').firstElementChild.transform.baseVal.consolidate().matrix;
  const center=new DOMPoint(1318,264).matrixTransform(m);
  zoom=4.8;refreshExtent(center);
});

plus.addEventListener('click',()=>setZoom(zoom*1.5));
minus.addEventListener('click',()=>setZoom(zoom/1.5));fit.addEventListener('click',fitArea);
function toMapPoint(e){
  const m=svg.getScreenCTM();
  return m?new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse()):null;
}
function toSourcePoint(e){
  const hit=toMapPoint(e),[x,y,w,h]=views[area];
  if(!hit||hit.x<x||hit.y<y||hit.x>x+w||hit.y>y+h)return null;
  const m=layers.get(area).firstElementChild.transform.baseVal.consolidate().matrix;
  const q=new DOMPoint(hit.x,hit.y).matrixTransform(m.inverse());
  return {point:[q.x,q.y],scale:Math.abs(svg.getScreenCTM().a*m.a)};
}
new ResizeObserver(()=>{if(box)refreshExtent({x:box.x+box.w/2,y:box.y+box.h/2});}).observe(frame);
frame.addEventListener('wheel',e=>{
  const anchor=toMapPoint(e);
  if(!anchor || !e.deltaY)return;
  e.preventDefault();
  const delta=e.deltaMode===1?e.deltaY*18:e.deltaMode===2?e.deltaY*220:e.deltaY;
  setZoom(zoom*Math.exp(limit(-delta*.0022,-.46,.46)),anchor);
},{passive:false});
const touches=new Map();
let pinch=null;
const midpoint=()=>{
  const [[ax,ay],[bx,by]]=[...touches.values()];
  return {clientX:(ax+bx)/2,clientY:(ay+by)/2,distance:Math.hypot(ax-bx,ay-by)};
};
frame.addEventListener('pointerdown',e=>{
  if(e.pointerType==='touch'){
    touches.set(e.pointerId,[e.clientX,e.clientY]);
    if(touches.size===2){
      const mid=midpoint(),anchor=toMapPoint(mid);
      if(anchor && mid.distance>1){
        pinch={anchor,distance:mid.distance,zoom};
        drag=null;gesture={id:e.pointerId,moved:true};
        for(const key of touches.keys())frame.setPointerCapture(key);
      }
      return;
    }
    if(touches.size>2)return;
  }
  if(e.button!==0)return;
  gesture={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
  if(zoom<=1||e.target.closest('[data-stop]'))return;
  const hit=toMapPoint(e);
  if(!hit)return;
  drag={id:e.pointerId,hit,x:box.x,y:box.y};
});
frame.addEventListener('pointermove',e=>{
  if(touches.has(e.pointerId)){
    touches.set(e.pointerId,[e.clientX,e.clientY]);
    if(pinch&&touches.size>=2){
      const mid=midpoint(),hit=toMapPoint(mid);
      if(hit){
        const {w,h}=extent,fx=(hit.x-box.x)/box.w,fy=(hit.y-box.y)/box.h;
        zoom=limit(pinch.zoom*mid.distance/pinch.distance,1,maxZoom);
        box.w=w/zoom;box.h=h/zoom;box.x=pinch.anchor.x-box.w*fx;box.y=pinch.anchor.y-box.h*fy;redraw();
      }
      return;
    }
  }
  if(!gesture||gesture.id!==e.pointerId)return;
  if(Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)>5)gesture.moved=true;
  if(!drag || e.pointerId!==drag.id || !gesture.moved)return;
  if(!frame.hasPointerCapture(e.pointerId))frame.setPointerCapture(e.pointerId);
  svg.classList.add('dragging');
  const hit=toMapPoint(e);if(!hit)return;
  box.x=drag.x-((hit.x-box.x)-(drag.hit.x-drag.x));
  box.y=drag.y-((hit.y-box.y)-(drag.hit.y-drag.y));redraw();
});
function endDrag(e){if(drag?.id!==e.pointerId)return;drag=null;svg.classList.remove('dragging');}
function endTouch(e){touches.delete(e.pointerId);if(touches.size<2)pinch=null;endDrag(e);}
frame.addEventListener('pointerup',endTouch);frame.addEventListener('lostpointercapture',endDrag);
frame.addEventListener('pointercancel',e=>{endTouch(e);gesture=null;});
function showStop(trigger){
  const id=trigger.dataset.stop, stop=stops.get(id);
  if (!stop) return;
  lastTrigger=trigger;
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
for(const marker of svg.querySelectorAll('[data-stop]')){
  marker.removeAttribute('aria-haspopup');
  marker.setAttribute('aria-controls','selected-stop');
  marker.setAttribute('aria-expanded','false');
  const stop=stops.get(marker.dataset.stop);
  marker.setAttribute('aria-label','Stop '+stop.id+', '+stop.name);
}
const stopDetails=document.getElementById('selected-stop');
const stopText=document.getElementById('selected-stop-text');
const stopPhoto=document.getElementById('selected-stop-photo');
const stage=frame.parentElement;
let selectedStop=null;
function positionStopCard(){
  if(!selectedStop||stopDetails.hidden)return;
  const marker=layers.get(area).querySelector('g[data-stop="'+selectedStop+'"]');
  const rect=stage.getBoundingClientRect();
  const badge=marker?.querySelector('.stop-badge');
  const center=badge?.getScreenCTM();
  if(!center){stopDetails.style.visibility='hidden';return;}
  const pt=new DOMPoint(badge.cx.baseVal.value,badge.cy.baseVal.value).matrixTransform(center);
  const x=pt.x-rect.left,y=pt.y-rect.top;
  const visible=x>=0&&x<=rect.width&&y>=0&&y<=rect.height;
  stopDetails.style.visibility=visible?'':'hidden';
  if(!visible)return;
  const w=stopDetails.offsetWidth,h=stopDetails.offsetHeight;
  stopDetails.style.setProperty('--popup-x',limit(x-w/2,12,rect.width-w-12)+'px');
  const above=y-h-25;
  stopDetails.style.setProperty('--popup-y',limit(above>=58?above:y+24,60,Math.max(60,rect.height-h-12))+'px');
}
function setStopSelection(id){
  selectedStop=id;
  for(const marker of svg.querySelectorAll('[data-stop]')){
    const active=marker.dataset.stop===id;
    marker.classList.toggle('selected',active);
    marker.setAttribute('aria-expanded',String(active));
  }
}
function selectMapStop(trigger){
  const id=trigger.dataset.stop, stop=stops.get(id);
  if(!stop)return;
  setStopSelection(id);
  document.getElementById('selected-stop-title').textContent=id+'. '+stop.name;
  stopText.textContent=stop.landmark;
  stopPhoto.hidden=!stop.photo;
  stopPhoto.alt=stop.photo?stop.alt:'';
  if(stop.photo)stopPhoto.src=stop.photo;
  else stopPhoto.removeAttribute('src');
  stopDetails.hidden=false;
  positionStopCard();
  svg.dispatchEvent(new CustomEvent('map-stop-selected',{detail:id}));
}
function closeStopCard(restoreFocus){
  const marker=selectedStop&&layers.get(area).querySelector('g[data-stop="'+selectedStop+'"]');
  stopDetails.hidden=true;setStopSelection(null);
  if(restoreFocus&&marker?.getScreenCTM())marker.focus({preventScroll:true});
}
svg.addEventListener('map-view-change',positionStopCard);
stage.addEventListener('keydown',e=>{if(e.key==='Escape'&&!stopDetails.hidden){e.preventDefault();closeStopCard(true);}});
svg.addEventListener('click',e=>{
  if(e.target.closest('[data-route-index]'))return;
  const trigger=e.target.closest('[data-stop]');
  if(gesture?.moved){gesture=null;return;}
  gesture=null;
  if(trigger) selectMapStop(trigger);
  else {
    if(document.documentElement.classList.contains('is-route-viewer')){closeStopCard(false);return;}
    const detail=toSourcePoint(e);
    if(detail)svg.dispatchEvent(new CustomEvent('map-route-point',{detail}));
  }
});
directory.addEventListener('click',e=>{
  const trigger=e.target.closest('button[data-stop]');
  if(trigger) showStop(trigger);
});
document.getElementById('selected-stop-close').addEventListener('click',()=>closeStopCard(true));
svg.setAttribute('tabindex','0');
svg.addEventListener('keydown',e=>{
  if(e.altKey||e.metaKey||e.ctrlKey)return;
  const trigger=e.target.closest('[data-stop]');
  if(trigger && (e.key==='Enter'||e.key===' ')){e.preventDefault();selectMapStop(trigger);return;}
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
// At close zoom labels are lettered as vectors in the same original positions.
(() => {
  const signs=svg.querySelector('#road-shields'),ns=svg.namespaceURI;
  const guides=new Map(shieldLinks.map(l=>[l.shield,l]));
  const artwork=['major-roads','local-roads'].map(id=>{
    const layer=svg.querySelector('#'+id);
    return {id,paths:[...layer.querySelectorAll('path')].map(path=>new Path2D(path.getAttribute('d')))};
  });
  const context=document.createElement('canvas').getContext('2d');
  const bridges=document.createElementNS(ns,'g');bridges.classList.add('vector-bridge');
  signs.prepend(bridges);
  [...signs.querySelectorAll('image')].forEach((asset,i)=>{
    const guide=guides.get(i);if(!guide)return;
    const legend=guide.road==='I-41'?'41':guide.road;
    const [x,y,w,h]=['x','y','width','height'].map(k=>+asset.getAttribute(k));
    const badge=document.createElementNS(ns,'g');badge.classList.add('vector-shield');
    vectorSigns.push({badge,x,y,w,h});
    const mask=document.createElementNS(ns,'clipPath'),rect=document.createElementNS(ns,'rect');
    mask.id='label-continuity-'+i;
    for(const [k,v] of Object.entries({x:x-4,y:y-4,width:w+8,height:h+8}))rect.setAttribute(k,v);
    mask.append(rect);artDefs.append(mask);
    for(const [width,track] of guide.strokes){
      const stroke=document.createElementNS(ns,'polyline');
      const tests=[track[0],track.at(-1)].flatMap(([x,y])=>[[x,y],[x+2,y],[x-2,y],[x,y+2],[x,y-2]]);
      const votes=artwork.map(({paths})=>tests.filter(([x,y])=>paths.some(path=>context.isPointInPath(path,x,y,'evenodd'))).length);
      const roadId=(legend==='CB'||legend==='JJ'||votes[1]>votes[0])?artwork[1].id:artwork[0].id;
      const color=document.documentElement.dataset.theme==='dark'?mapPaints[roadId]:dayPaintById.get(roadId);
      stroke.dataset.mapPaint=roadId;
      for(const [k,v] of Object.entries({points:track.map(ab=>ab.join(',')).join(' '),fill:'none',stroke:color,'stroke-width':width,'stroke-linecap':'round','stroke-linejoin':'round','clip-path':'url(#'+mask.id+')'}))stroke.setAttribute(k,v);
      bridges.append(stroke);
    }
    const add=(tag,attrs,content)=>{
      const e=document.createElementNS(ns,tag);
      for(const [key,value] of Object.entries(attrs))e.setAttribute(key,value);
      if(content)e.textContent=content;badge.append(e);
    };
    if(legend==='41'){
      add('path',{d:'M10 14Q28 9 50 16Q72 9 90 14L93 49Q88 80 50 92Q12 80 7 49Z',fill:'#164e87',stroke:'#fff','stroke-width':4});
      add('path',{d:'M10 14Q28 9 50 16Q72 9 90 14L92 33H8Z',fill:'#a7383b'});
      add('text',{x:50,y:28,fill:'#fff','font-size':12,'text-anchor':'middle'},'INTERSTATE');
      add('text',{x:50,y:72,fill:'#fff','font-size':43,'font-weight':700,'text-anchor':'middle'},legend);
    }else{
      const county=/[A-Z]/.test(legend);
      add('rect',{x:9,y:13,width:82,height:73,rx:10,fill:'#fffef8',stroke:'#242e27','stroke-width':5});
      if(county)add('text',{x:50,y:34,fill:'#182321','font-size':13,'font-weight':700,'text-anchor':'middle'},'COUNTY');
      add('text',{x:50,y:county?67:69,fill:'#182321','font-size':county?36:46,'font-weight':750,'text-anchor':'middle'},legend);
    }
    signs.append(badge);
  });
})();
setArea('overview');
