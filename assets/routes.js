'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const key = 'fox-valley-connect.routes.v2';
  const oldKey = 'fox-valley-connect.routes.v1';
  const ns = 'http://www.w3.org/2000/svg';
  const markers = [...svg.querySelectorAll('[data-stop]')];
  const coords = new Map([...layers.get('overview').querySelectorAll('[data-stop]')]
    .map(marker => [marker.dataset.stop, [+marker.dataset.sourceX, +marker.dataset.sourceY]]));
  const overlays = [...layers.values()].map(layer => {
    const geography = layer.firstElementChild;
    const matrix = geography.transform.baseVal.consolidate().matrix;
    const group = document.createElementNS(ns, 'g');
    group.setAttribute('aria-hidden', 'true');
    const lines = document.createElementNS(ns, 'g');
    const dots = document.createElementNS(ns, 'g');
    group.append(lines);
    geography.after(group);
    layer.append(dots); // Draw waypoint handles over the basemap and stops.

    const hover = document.createElementNS(ns,'circle');
    hover.setAttribute('class','route-hover');hover.setAttribute('r','5');
    hover.style.display='none';dots.after(hover);
    return {matrix, lines, dots, hover};
  });

  const savedMenu = $('route-saved');
  const status = $('route-status');
  const name = $('route-name');
  const list = $('route-stops');
  const format = 'fox-valley-connect-route';
  const maxPoints = 150;
  const embeddedRoute = $('fox-valley-default-route');
  const viewer = Boolean(embeddedRoute);
  let routes = [], draft = null, dirty = false, moving = -1, inserting = -1, broken = false, legs = [], history = [];
  const record=()=>{history.push(draft.points.map(p=>({...p})));if(history.length>60)history.shift();};
  const message = text => { status.textContent = text; };
  function showPane(which){
    for(const button of document.querySelectorAll('[data-pane]')){
      const active=button.dataset.pane===which;
      button.setAttribute('aria-pressed',String(active));$('pane-'+button.dataset.pane).hidden=!active;
    }
  }
  for(const button of document.querySelectorAll('[data-pane]')){
    button.addEventListener('click',()=>showPane(button.dataset.pane));
  }
  function guidance(){
    $('map-action').textContent= moving>=0?'Choose the new location for point '+(moving+1)+'.'
      :inserting>=0?'Click the road for the new point.'
      :draft?draft.points.length===0?'Click the road where your route starts.':'Tap a road to add a point · Drag any waypoint to move it'
      :'Drag to pan · Scroll or pinch to zoom';
  }
  const validPoint = p => p && typeof p.x === 'number' && Number.isFinite(p.x) && p.x>=0 && p.x<=3300 &&
    typeof p.y === 'number' && Number.isFinite(p.y) && p.y>=0 && p.y<=2400 && ['road','manual'].includes(p.mode) &&
    (p.lap==null || Number.isInteger(p.lap)&&p.lap>=2&&p.lap<=5) &&
    (p.stop==null || (typeof p.stop==='string' && stops.has(p.stop)));
  const valid = route => route && typeof route.name === 'string' &&
    route.name.trim().length > 0 && route.name.trim().length <= 100 &&
    Array.isArray(route.points) && route.points.length >= 2 && route.points.length <= maxPoints &&
    route.points.every(validPoint);
  function migrate(route){
    if(!Array.isArray(route?.stops)||!route.stops.every(id=>coords.has(id)))return null;
    return {id:route.id,name:route.name,points:route.stops.map(id=>{
      const [x,y]=coords.get(id);return {x,y,mode:'manual',stop:id};
    })};
  }
  if(!viewer) try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    const old = saved===null ? JSON.parse(localStorage.getItem(oldKey) || '[]') : [];
    const candidates = saved ?? (Array.isArray(old)?old.map(migrate):[]);
    if (Array.isArray(candidates)) routes = candidates.filter(r => valid(r) && typeof r.id === 'string' && r.id);
  } catch (_) {
    message('Browser storage is unavailable. You can still import and export route files.');
  }
  const canReplace = () => !dirty || confirm('Discard unsaved changes to this route?');
  function fillMenu(selected) {
    savedMenu.replaceChildren(new Option('Saved routes', ''));
    routes.forEach(route => savedMenu.add(new Option(route.name, route.id)));
    savedMenu.value = selected || '';
    $('route-open').disabled = !savedMenu.value;
  }
  const xy = p => [p.x,p.y];
  const labelFor = p => p.stop ? 'Stop '+p.stop+', '+stops.get(p.stop).name : 'Map point';
  function pinRadius(){
    const scale=Math.min(svg.clientWidth/box.w,svg.clientHeight/box.h);
    return Math.max(1,9/Math.max(.08,scale));
  }
  svg.addEventListener('map-view-change',()=>{
    const radius=pinRadius();
    for(const pin of svg.querySelectorAll('.route-pin')){
      pin.firstElementChild.setAttribute('r',radius);
      pin.querySelector('.waypoint-dot').setAttribute('r',radius*.32);
      const label=pin.lastElementChild;
      label.setAttribute('font-size',radius*(label.textContent.startsWith('×')?.78:1.12));
    }
    for(const arrow of svg.querySelectorAll('.route-arrow-wing'))arrow.setAttribute('transform','scale('+radius*(viewer ? .84 : .96)+')');
    for(const {hover} of overlays)hover.setAttribute('r',radius*.61);
  });
  function legFor(from,to){
    const anchor=p=>roadPath.onRoad(xy(p))?roadPath.snap(xy(p),4)
      :p.stop?roadPath.snap(xy(p),22):null;
    const a=anchor(from),b=anchor(to);
    return a&&b?roadPath.drivenPath(a,b,to.mode==='manual'):null;
  }
  const paintCache = new WeakMap();
  const blend = (a,b,t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];

  // This is only the painted line. Routing, joins, waypoint positions and
  // export continue to use the exact original points and traced leg geometry.
  function paintedLeg(points) {
    if(paintCache.has(points))return paintCache.get(points);
    const commands=[['M',points[0]]];
    for(let i=1;i<points.length-1;i++){
      const a=points[i-1],b=points[i],c=points[i+1];
      const ab=Math.hypot(b[0]-a[0],b[1]-a[1]),bc=Math.hypot(c[0]-b[0],c[1]-b[1]);
      const dot=(b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1]);
      let corner=null;
      // Leave hairpins and nearly straight runs alone. Clip only a small
      // part of either segment, keeping the same road through each bend.
      if(ab&&bc&&dot/(ab*bc)>-.5&&dot/(ab*bc)<.999){
        for(const max of [5,2.5,1]){
          const inset=Math.min(max,ab*.36,bc*.36);
          if(inset<.3)continue;
          const from=blend(b,a,inset/ab),to=blend(b,c,inset/bc);
          let last=from,clear=roadPath.onRoad(last);
          const n=Math.ceil(inset*20);
          for(let j=1;clear&&j<=n;j++){
            const t=j/n,next=blend(blend(from,b,t),blend(b,to,t),t);
            clear=roadPath.segmentOnRoad(last,next);last=next;
          }
          if(clear){corner=[['L',from],['Q',b,to]];break;}
        }
      }
      if(corner)commands.push(...corner);else commands.push(['L',b]);
    }
    commands.push(['L',points.at(-1)]);
    paintCache.set(points,commands);
    return commands;
  }
  function arrowSamples(path){
    const length=path.getTotalLength();
    if(length<6)return [];
    const n=Math.min(12,Math.max(1,Math.round(length/48)));
    return Array.from({length:n},(_,i)=>{
      const at=length*(i+.38)/n;
      const point=path.getPointAtLength(at);
      const a=path.getPointAtLength(Math.max(0,at-.6));
      const b=path.getPointAtLength(Math.min(length,at+.6));
      return {x:point.x,y:point.y,degrees:Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI};
    });
  }
  function viewerArrows(path,scale,occupied){
    const total=path.getTotalLength(), screen=total*scale;
    if(screen<11)return [];
    const n=Math.min(20,Math.max(1,Math.round(screen/52))), result=[];
    for(let i=0;i<n;i++){
      // Stagger arrows along their own paths where repeated passes overlap.
      // Reposition along the route, never away from it into another lane.
      for(const f of [.47,.25,.72,.12,.86]){
        const at=total*(i+f)/n;
        const p=path.getPointAtLength(at);
        if(occupied.some(q=>Math.hypot(p.x-q.x,p.y-q.y)*scale<12))continue;
        const delta=Math.min(1.6/scale,total/7);
        const a=path.getPointAtLength(Math.max(0,at-delta)),b=path.getPointAtLength(Math.min(total,at+delta));
        if(Math.hypot(b.x-a.x,b.y-a.y)<.03)continue;
        occupied.push(p);
        result.push({x:p.x,y:p.y,degrees:Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI});
        break;
      }
    }
    return result;
  }
  function draw() {
    const sequence = draft?.points || [];
    const radius=pinRadius();
    for(const {hover} of overlays)hover.setAttribute('r',radius*.61);
    const grouped=new Map();
    sequence.forEach((p,i)=>{
      const key=Math.round(p.x*2)+':'+Math.round(p.y*2);
      if(!grouped.has(key))grouped.set(key,[]);
      grouped.get(key).push(i);
    });
    const included = new Set(sequence.map(p=>p.stop));
    for (const marker of markers) marker.classList.toggle('route-member', included.has(marker.dataset.stop));
    broken=false;
    legs=sequence.slice(1).map((p,i)=>{
      const match=legFor(sequence[i],p);
      if(!match){broken=true;return {points:[],type:'broken'};}
      return {points:match,type:'road'};
    });
    const joins=legs.slice(1).flatMap((leg,i)=>{
      const a=legs[i].points.at(-1),b=leg.points[0];
      return a&&b&&Math.hypot(a[0]-b[0],a[1]-b[1])>1&&roadPath.segmentOnRoad(a,b)?[{points:[a,b],type:'join'}]:[];
    });
    for (const {matrix, lines, dots} of overlays) {
      const transform=([x,y])=>new DOMPoint(x,y).matrixTransform(matrix);
      lines.replaceChildren();dots.replaceChildren();
      const arrows=[], mainLines=[], shown=new Set(), occupied=[];
      const scale=Math.min(svg.clientWidth/box.w,svg.clientHeight/box.h);
      for(const {points,type} of [...legs,...joins]){
        if(type==='broken')continue;
        const value=paintedLeg(points).map(([command,...vertices])=>command+
          vertices.map(v=>{const q=transform(v);return q.x.toFixed(5)+','+q.y.toFixed(5);}).join(' ')).join(' ');
        if(shown.has(value))continue; // Repeated laps remain separate visits, not thicker artwork.
        shown.add(value);
        const makeLine=(className)=>{
          const line=document.createElementNS(ns,'path');
          line.setAttribute('class',className);line.setAttribute('d',value);
          return line;
        };
        const outline=makeLine('route-line route-outline');
        lines.append(outline);
        mainLines.push(makeLine('route-line '+(type==='join'?'route-join':'route-road')));
        const candidates=viewer?(type==='join'?[]:viewerArrows(outline,scale,occupied)):arrowSamples(outline);
        for(const p of candidates){
          const group=document.createElementNS(ns,'g');
          group.setAttribute('class','route-arrow');
          group.setAttribute('transform','translate('+p.x.toFixed(2)+' '+p.y.toFixed(2)+') rotate('+p.degrees.toFixed(1)+')');
          const wing=document.createElementNS(ns,'path');
          wing.setAttribute('class','route-arrow-wing');
          wing.setAttribute('d','M-.50-.60L.62 0-.50.60-.24 0Z');
          wing.setAttribute('transform','scale('+radius*(viewer ? .84 : .96)+')');group.append(wing);arrows.push(group);
        }
      }
      lines.append(...mainLines,...arrows);
      if(viewer)continue;
      for(const indices of grouped.values()){
        const i=indices.includes(moving)?moving:indices[0];
        const q=transform(xy(sequence[i]));
        const pin=document.createElementNS(ns,'g');
        pin.setAttribute('class','route-pin'+((moving===i||inserting===i)?' active':'')+(!roadPath.onRoad(xy(sequence[i]))?' off-road':''));
        pin.setAttribute('data-route-index',i);
        pin.setAttribute('role','button');
        pin.setAttribute('tabindex','0');
        pin.setAttribute('aria-label','Revisit point '+(i+1)+(indices.length>1?', '+indices.length+' visits here':'')+'. Drag to move.');
        const dot=document.createElementNS(ns,'circle');
        dot.setAttribute('cx',q.x);dot.setAttribute('cy',q.y);dot.setAttribute('r',radius);
        dot.setAttribute('class','waypoint-target');
        const compact=dot.cloneNode(false);
        compact.setAttribute('class','waypoint-dot');
        compact.setAttribute('r',radius*.32);
        const text=document.createElementNS(ns,'text');
        text.setAttribute('x',q.x);text.setAttribute('y',q.y);
        text.setAttribute('font-size',radius*(indices.length>1?.78:1.12));
        text.textContent=indices.length>1?'×'+indices.length:i+1;
        pin.append(dot,compact,text);dots.append(pin);
      }
    }
  }
  if(viewer){
    document.documentElement.classList.add('is-route-viewer');
    const error=$('route-view-error');
    const report=text=>{error.textContent=text;error.hidden=false;};
    const switchTheme=$('theme-toggle');
    document.querySelector('.map-top').append(switchTheme);
    svg.classList.add('show-road-labels');
    $('zoom-fit').setAttribute('aria-label','Fit full map');
    $('zoom-fit').title='Fit full map';
    let data;
    try { data=JSON.parse(embeddedRoute.textContent); } catch (_) {}
    if(!valid(data)||data.format!==format||data.version!==2){
      report('Route unavailable.');
      return;
    }
    draft=data;
    let renderedScale=null, timer;
    function update(){
      const scale=Math.min(svg.clientWidth/box.w,svg.clientHeight/box.h);
      if(scale===renderedScale)return;
      renderedScale=scale;
      draw();
      if(broken)report('Some parts of this route could not be drawn.');
    }
    svg.addEventListener('map-view-change',()=>{
      clearTimeout(timer);timer=setTimeout(update,85);
    });
    update();
    return;
  }
  function rows() {
    const sequence = draft?.points || [];
    list.replaceChildren();
    $('route-empty').hidden = sequence.length !== 0;
    guidance();$('route-point-count').textContent=sequence.length;
    $('route-undo').disabled = !history.length;
    $('route-unpick').hidden = moving<0 && inserting<0;
    $('lap-tools').hidden=sequence.length<3;
    const startMenu=$('lap-start'),endMenu=$('lap-end');
    const previousStart=+startMenu.value,previousEnd=+endMenu.value;
    const wasAtTail=previousEnd===endMenu.options.length-1;
    for(const menu of [startMenu,endMenu]){
      menu.replaceChildren(...sequence.map((p,i)=>new Option((i+1)+'. '+labelFor(p)+(p.lap?' · lap '+p.lap:''),i)));
    }
    startMenu.value=String(Math.min(previousStart,Math.max(0,sequence.length-2)));
    endMenu.value=String(wasAtTail||!previousEnd?sequence.length-1:Math.min(previousEnd,sequence.length-1));
    sequence.forEach((p, index) => {
      const row = document.createElement('li'), body = document.createElement('div');
      body.className = 'route-row';body.dataset.selected=String(moving===index||inserting===index);
      const label = document.createElement('span');
      label.className='route-label';
      const num=document.createElement('span');num.className='route-number';num.textContent=index+1;
      const desc=document.createElement('span');
      desc.textContent = labelFor(p)+(index>0 ? ' · '+(legs[index-1]?.type==='broken'?'No road connection':p.mode==='road'?'Follow roads':'Trace roads'):' · Start')+(p.lap?' · Lap '+p.lap:'');
      label.append(num,desc);
      const more=document.createElement('details');more.className='point-more';
      const summary=document.createElement('summary');summary.textContent='⋯';summary.setAttribute('aria-label','Options for point '+(index+1));
      const controls = document.createElement('div');more.append(summary,controls);
      const actions=[
        ['Move', () => {
          inserting=-1;moving=index;
          $('route-mode').value=p.mode;
          draw();rows();
          message('Click the new location for point '+(index+1)+'.');
          svg.focus({preventScroll:true});
        }],
        ...(index<sequence.length-1 ? [['Insert after', () => {
          moving=-1;inserting=index;
          draw();rows();message('Click the map to insert a point after point '+(index+1)+'.');
          svg.focus({preventScroll:true});
        }]] : []),
        ...(index>0 ? [[p.mode==='road'?'Trace roads':'Follow roads', () => {
          record();p.mode=p.mode==='road'?'manual':'road';changed();
        }]] : []),
        ['Remove', () => {
          record();sequence.splice(index, 1);
          moving=-1;inserting=-1;
          changed();
          (list.children[Math.min(index, sequence.length - 1)]?.querySelector('[data-route-action="Remove"]') || $('route-save')).focus();
        }]
      ];
      for (const [action, handler] of actions) {
        const button = document.createElement('button');
        button.type = 'button';button.textContent = action;button.dataset.routeAction = action;
        button.setAttribute('aria-label', action+' for point '+(index+1));
        button.addEventListener('click', handler);controls.append(button);
      }
      body.append(label, more);row.append(body);list.append(row);
    });
  }
  function changed() {
    dirty = true;
    draw();
    rows();
    message(broken ? 'A leg has no road connection. Move an off-road point or insert a point along the connecting road.' : draft.points.length+' route '+(draft.points.length===1?'point.':'points.'));

  }
  function edit(route, edited = false) {
    draft = route ? {id: route.id || null, name: route.name, points: route.points.map(p=>({...p}))} : null;
    moving=-1;inserting=-1;
    $('route-mode').value='road';
    $('route-drawing').hidden=!draft;
    svg.classList.toggle('route-drawing',Boolean(draft));
    dirty = edited;history=[];
    $('route-idle').hidden=Boolean(draft);
    $('route-phase').textContent=draft?'Editing a route':'Plan a route on the Greenville roads.';
    $('lap-tools').open=false;
    if(draft)showPane('routes');
    name.value = draft?.name || '';
    $('route-editor').hidden = !draft;
    $('route-help').hidden = !draft;
    draw();
    rows();
  }
  function current() {
    if (!draft) return null;
    const data = {name: name.value.trim(), points: draft.points.map(p=>({...p}))};
    if (!data.name) { message('Enter a route name first.'); name.focus(); return null; }
    if (!valid(data)) { message('Add at least two points to your route.'); return null; }
    if (broken) { message('Fix disconnected road legs before saving or exporting.'); return null; }
    return data;
  }
  function save() {
    const data = current();
    if (!data) return;
    const id = draft.id || (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2));
    const next = routes.some(r => r.id === id)
      ? routes.map(r => r.id === id ? {id, ...data} : r)
      : [...routes, {id, ...data}];
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch (_) {
      message('Could not save in this browser. Use Export route to keep a copy.');
      return;
    }
    routes = next;
    draft.id = id;
    dirty = false;
    fillMenu(id);
    message('Saved “' + data.name + '” in this browser.');
  }
  function exportRoute() {
    const data = current();
    if (!data) return;
    const href = URL.createObjectURL(new Blob([JSON.stringify({format, version: 2, ...data}, null, 2)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = href;
    link.download = (data.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'route') + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
    message('Downloaded a route file for “' + data.name + '”.');
  }
  $('route-new').addEventListener('click', () => {
    if (!canReplace()) return;
    fillMenu('');
    edit({name: '', points: []});
    message('');
  });
  $('route-open').addEventListener('click', () => {
    const route = routes.find(r => r.id === savedMenu.value);
    if (!route || !canReplace()) return;
    edit(route);
    message('Opened “' + route.name + '”. Click the map to extend it, or edit points in the list below.');
  });
  $('route-cancel').addEventListener('click', () => {
    if (!canReplace()) return;
    edit(null);
    message('');
    $('route-new').focus();
  });
  $('route-import').addEventListener('click', () => $('route-file').click());
  $('route-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 100_000) throw new Error();
      const raw = JSON.parse(await file.text());
      if (raw?.format !== format || ![1,2].includes(raw.version)) throw new Error();
      const data=raw.version===1?migrate(raw):raw;
      if(!valid(data))throw new Error();
      if (!canReplace()) return;
      fillMenu('');
      edit({name: data.name.trim(), points: data.points}, true);
      message('Route file opened. Select Save route to keep a copy in this browser.');
    } catch (_) {
      message('This file is not a valid Fox Valley Connect route.');
    }
  });
  $('route-save').addEventListener('click', save);
  $('route-export').addEventListener('click', exportRoute);
  savedMenu.addEventListener('change', () => { $('route-open').disabled = !savedMenu.value; });
  name.addEventListener('input', () => { dirty = true; });
  function place(point, radius, stop=null, fromDrag=false){
    if(!draft)return;
    if(moving<0&&draft.points.length>=maxPoints){message('A route can have up to '+maxPoints+' points.');return;}
    const mode=$('route-mode').value;
    const location=(stop||roadPath.onRoad(point))?roadPath.snap(point,stop?radius:5):null;
    if(!location){
      message('That point is off-road. Click a gray or yellow road.');
      if(fromDrag){moving=-1;draw();rows();}
      return;
    }
    const pin={x:+location[0].toFixed(2),y:+location[1].toFixed(2),mode,...(stop?{stop}:{})};
    if(!validPoint(pin)){message('Choose a point inside the mapped area.');return;}
    const previous=inserting<0?draft.points.at(-1):draft.points[inserting];
    if(moving<0&&previous&&Math.hypot(previous.x-pin.x,previous.y-pin.y)<1){
      message('Choose a different point.');return;
    }
    const proposed=[...draft.points];
    const index=moving>=0?moving:inserting>=0?inserting+1:proposed.length;
    if(moving>=0){
      if(proposed[moving].lap)pin.lap=proposed[moving].lap;
      proposed[moving]=pin;
    }else proposed.splice(index,0,pin);
    for(const next of [index,index+1]){
      if(next<1||next>=proposed.length)continue;
      if(!legFor(proposed[next-1],proposed[next])&&
         !(moving>=0&&legs[next-1]?.type==='broken')){
        message(mode==='manual'?'No direct road trace to that point. Add a closer point along the turn.':'No connected road to that point. Try another point on a connecting road.');
        if(fromDrag){moving=-1;draw();rows();}
        return;
      }
    }
    record();
    draft.points=proposed;
    moving=-1;inserting=-1;changed();
  }
  const previewOff = () => {
    for(const view of overlays)view.hover.style.display='none';
  };
  svg.addEventListener('pointermove',e=>{
    previewOff();
    if(!draft || e.pointerType==='touch' || e.buttons)return;
    const hit=toSourcePoint(e);if(!hit)return;
    const point=roadPath.onRoad(hit.point)?roadPath.snap(hit.point,5):null;
    if(!point)return;
    const view=overlays[[...layers.keys()].indexOf(area)];
    const p=new DOMPoint(...point).matrixTransform(view.matrix);
    view.hover.setAttribute('cx',p.x);view.hover.setAttribute('cy',p.y);view.hover.style.display='';
  });
  svg.addEventListener('pointerleave',previewOff);
  $('route-mode').addEventListener('change',previewOff);
  $('route-cancel').addEventListener('click',previewOff);
  svg.addEventListener('map-route-point',e=>{
    const {point,scale}=e.detail;
    place(point,Math.min(27,Math.max(5,12/scale)));
  });
  svg.addEventListener('map-stop-selected',e=>{
    if(draft && coords.has(e.detail))place(coords.get(e.detail),26,e.detail);
  });
  $('lap-repeat').addEventListener('click',()=>{
    if(!draft)return;
    const points=draft.points, first=+$('lap-start').value,last=+$('lap-end').value,total=+$('lap-total').value;
    if(!points[first]||!points[last]||last-first<2){
      message('Choose at least three ordered points for the loop, including its closing point.');return;
    }
    const a=points[first],b=points[last];
    if(Math.hypot(a.x-b.x,a.y-b.y)>6){
      message('The last point must return to the first. Add a point at your starting location, or move the last point there.');return;
    }
    if(legs.slice(first,last).some(leg=>leg.type==='broken')){
      message('Fix disconnected road legs in this loop before repeating it.');return;
    }
    const loop=points.slice(first+1,last+1);
    if(points.length+loop.length*(total-1)>maxPoints){
      message('This repetition would exceed '+maxPoints+' route points. Choose fewer laps or a shorter loop.');return;
    }
    const repeats=[];
    for(let lap=2;lap<=total;lap++)for(const p of loop)repeats.push({...p,lap});
    record();points.splice(last+1,0,...repeats);moving=-1;inserting=-1;changed();
    $('lap-end').value=String(last);
    message('Added '+(total-1)+' repeat '+(total===2?'lap':'laps')+' for '+total+' total. The point list shows every visit.');
  });
  function undo(){
    if(!draft||!history.length)return;
    draft.points=history.pop();moving=-1;inserting=-1;changed();
    if(!broken)message('Last route edit undone.');
  }
  $('route-undo').addEventListener('click',undo);
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&e.key.toLowerCase()==='z'&&draft&&history.length&&!e.target.closest('input, textarea, [contenteditable]')){
      e.preventDefault();undo();
    }
  });
  $('route-unpick').addEventListener('click',()=>{
    moving=-1;inserting=-1;draw();rows();message('Point edit canceled.');
  });
  let pinDrag=null;
  function selectVisit(index){
    moving=index;inserting=-1;
    $('route-mode').value=draft.points[index].mode;
    draw();rows();
  }
  svg.addEventListener('pointerdown',e=>{
    const pin=e.target.closest('[data-route-index]');
    if(!draft||!pin||e.button!==0||e.shiftKey)return;
    e.stopPropagation();
    pinDrag={id:e.pointerId,index:+pin.dataset.routeIndex,x:e.clientX,y:e.clientY,moved:false};
  });
  svg.addEventListener('pointermove',e=>{
    if(!pinDrag||pinDrag.id!==e.pointerId)return;
    if(!pinDrag.moved&&Math.hypot(e.clientX-pinDrag.x,e.clientY-pinDrag.y)>5){
      pinDrag.moved=true;svg.setPointerCapture(e.pointerId);selectVisit(pinDrag.index);
    }
    if(!pinDrag.moved)return;
    const hit=toSourcePoint(e);if(!hit)return;
    const p=roadPath.onRoad(hit.point)?roadPath.snap(hit.point,5):null;
    if(!p)return;
    const view=overlays[[...layers.keys()].indexOf(area)];
    const pos=new DOMPoint(...p).matrixTransform(view.matrix);
    const circle=view.dots.querySelector('.route-pin.active circle');
    const dot=circle?.nextElementSibling,text=dot?.nextElementSibling;
    if(circle&&text){
      for(const handle of [circle,dot]){handle.setAttribute('cx',pos.x);handle.setAttribute('cy',pos.y);}
      text.setAttribute('x',pos.x);text.setAttribute('y',pos.y);
    }
  });
  window.addEventListener('pointerup',e=>{
    if(!pinDrag||pinDrag.id!==e.pointerId)return;
    const drag=pinDrag;pinDrag=null;
    if(drag.moved){
      gesture={id:e.pointerId,moved:true};
      const hit=toSourcePoint(e);
      if(hit)place(hit.point,Math.min(27,Math.max(5,12/hit.scale)),null,true);
      else {moving=-1;draw();rows();}
    }else if(e.target.closest('[data-route-index]')){
      gesture={id:e.pointerId,moved:true};
      const at=draft.points[drag.index];
      place(xy(at),9,at.stop||null);
    }
  });
  svg.addEventListener('pointercancel',()=>{
    if(pinDrag?.moved){moving=-1;draw();rows();}
    pinDrag=null;
  });
  svg.addEventListener('keydown',e=>{
    const pin=e.target.closest('[data-route-index]');
    if(pin&&draft&&['Enter',' '].includes(e.key)){
      e.preventDefault();const at=draft.points[+pin.dataset.routeIndex];place(xy(at),9,at.stop||null);
    }
  });
  let resizeTimer;
  new ResizeObserver(()=>{
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(()=>{if(draft)draw();},85);
  }).observe(frame);
  window.addEventListener('beforeunload', e => {
    if (dirty) { e.preventDefault(); e.returnValue = true; }
  });
  fillMenu('');
})();
