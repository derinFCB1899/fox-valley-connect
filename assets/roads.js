'use strict';
// The SVG stores filled road shapes, not a navigation network. This grid is
// derived from those shapes and cannot determine legal turns or grade separation.
const roadPath = (() => {
  const {width:w,height:h,x,y,step,rle} = roadGrid;
  const weights = new Uint8Array(w*h);
  const bytes = atob(rle);
  for (let i=0,pos=0;i<bytes.length;i+=2) {
    const end = pos+bytes.charCodeAt(i);
    weights.fill(bytes.charCodeAt(i+1),pos,end);
    pos=end;
  }
  const point = id => [x+(id%w+0.5)*step, y+(Math.floor(id/w)+0.5)*step];
  const cell = ([a,b]) => {
    const col=Math.floor((a-x)/step),row=Math.floor((b-y)/step);
    return col>=0&&row>=0&&col<w&&row<h?col+row*w:-1;
  };
  const onRoad = p => Boolean(weights[cell(p)]);
  const distance = (a,b) => Math.hypot(b[0]-a[0],b[1]-a[1]);
  function segmentOnRoad(a,b){
    const n=Math.max(1,Math.ceil(distance(a,b)/.8));
    for(let i=0;i<=n;i++)if(!onRoad([a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n]))return false;
    return true;
  }
  function snap([a,b],radius) {
    const cx=Math.floor((a-x)/step), cy=Math.floor((b-y)/step), n=Math.ceil(radius/step);
    let id=-1,best=Infinity;
    for(let j=Math.max(0,cy-n);j<Math.min(h,cy+n+1);j++){
      for(let i=Math.max(0,cx-n);i<Math.min(w,cx+n+1);i++){
        const k=j*w+i;
        if(!weights[k])continue;
        const [px,py]=point(k), d=Math.hypot(px-a,py-b);
        if(d>radius)continue;
        const rank=d+12/(weights[k]*step/3+1);
        if(rank<best){id=k;best=rank;}
      }
    }
    return id<0?null:point(id);
  }
  class Queue {
    a=[];
    push(id,score) {
      const a=this.a, item={id,score};
      let i=a.length;
      while(i){const p=(i-1)>>1;if(a[p].score<=score)break;a[i]=a[p];i=p;}
      a[i]=item;
    }
    pop(){
      const a=this.a, root=a[0], item=a.pop();
      if(a.length){
        let i=0;
        while(i*2+1<a.length){let c=i*2+1;if(c+1<a.length&&a[c+1].score<a[c].score)c++;
          if(a[c].score>=item.score)break;a[i]=a[c];i=c;}
        a[i]=item;
      }
      return root.id;
    }
  }
  const cache = new Map();
  function connect(a,b) {
    const start=cell(a),end=cell(b);
    if(!weights[start]||!weights[end])return null;
    const reverse=start>end,from=reverse?end:start,to=reverse?start:end,key=from+':'+to;
    if(!cache.has(key)){
      if(cache.size>=400)cache.delete(cache.keys().next().value);
      cache.set(key,search(from,to));
    }
    const found=cache.get(key);
    return reverse&&found?[...found].reverse():found;
  }
  function search(start,end) {
    if(!weights[start]||!weights[end])return null;
    if(start===end)return [point(start)];
    const cost=new Float32Array(w*h);cost.fill(Infinity);
    const prev=new Int32Array(w*h), visited=new Uint8Array(w*h);
    const q=new Queue();
    const ex=end%w, ey=Math.floor(end/w);
    const dirs=[[0,1],[1,0],[0,-1],[-1,0],[1,1],[-1,1],[1,-1],[-1,-1]];
    cost[start]=0;q.push(start,0);
    while(q.a.length){
      const at=q.pop();
      if(visited[at])continue;
      if(at===end){
        const route=[end];while(route.at(-1)!==start)route.push(prev[route.at(-1)]);
        route.reverse();
        const ids=[route[0]];
        for(let i=1;i<route.length;i++){
          const a=route[i-1],b=route[i],dx=b%w-a%w,dy=Math.floor(b/w)-Math.floor(a/w);
          if(dx&&dy&&(!weights[a+dx]||!weights[a+dy*w]))
            ids.push(weights[a+dx]?a+dx:a+dy*w);
          ids.push(b);
        }
        // Remove only collinear grid steps, rather than shortcutting road bends.
        return ids.filter((id,i)=>!i||i===ids.length-1||id-ids[i-1]!==ids[i+1]-id).map(point);
      }
      visited[at]=1;
      const cx=at%w,cy=Math.floor(at/w);
      for(const [dx,dy] of dirs){
        const nx=cx+dx,ny=cy+dy,j=ny*w+nx;
        if(nx<0||nx>=w||ny<0||ny>=h||visited[j]||!weights[j])continue;
        if(dx&&dy&&!weights[at+dx]&&!weights[at+dy*w])continue;
        const v=cost[at]+(dx&&dy?Math.SQRT2:1)*(1+2.8/(1+Math.min(weights[at],weights[j])*step/3));
        if(v>=cost[j])continue;
        cost[j]=v;prev[j]=at;q.push(j,v+Math.hypot(nx-ex,ny-ey));
      }
    }
    return null;
  }
  function sample(points,spacing){
    const out=[points[0]];
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],n=Math.ceil(distance(a,b)/spacing);
      for(let j=1;j<=n;j++)out.push([a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n]);
    }
    return out;
  }
  const lanes=new Map();
  function drivenPath(a,b,manual){
    const key=cell(a)+':'+cell(b)+':'+manual;
    if(!lanes.has(key)){
      if(lanes.size>=480)lanes.delete(lanes.keys().next().value);
      const middle=connect(a,b);
      let result=null;
      if(middle?.length>1){
        const length=middle.slice(1).reduce((n,p,i)=>n+distance(middle[i],p),0);
        if(!manual||length<=Math.max(68,distance(a,b)*2+24))
          result=rightSide(middle);
      }
      lanes.set(key,result);
    }
    return lanes.get(key);
  }
  const lerp=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  function deviation(p,a,b){
    const dx=b[0]-a[0],dy=b[1]-a[1],denom=dx*dx+dy*dy;
    if(!denom)return distance(p,a);
    const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/denom));
    return distance(p,lerp(a,b,t));
  }
  function cleanTrack(route){
    // Drop raster steps only if the replacement is still entirely on-road.
    const keep=new Set([0,route.length-1]), stack=[[0,route.length-1]];
    while(stack.length){
      const [i,j]=stack.pop();if(j-i<2)continue;
      let split=(i+j)>>1,max=0;
      for(let k=i+1;k<j;k++){
        const off=deviation(route[k],route[i],route[j]);
        if(off>max){max=off;split=k;}
      }
      if(max<=1.55&&segmentOnRoad(route[i],route[j]))continue;
      keep.add(split);stack.push([i,split],[split,j]);
    }
    const pts=route.filter((_,i)=>keep.has(i)),out=[pts[0]];
    for(let i=1;i<pts.length-1;i++){
      const a=pts[i-1],b=pts[i],c=pts[i+1],ab=distance(a,b),bc=distance(b,c);
      let rounded=false;
      for(const limit of [7,4,2]){
        const r=Math.min(limit,ab*.30,bc*.30);
        if(r<.75)continue;
        const from=lerp(b,a,r/ab),to=lerp(b,c,r/bc);
        const curve=Array.from({length:7},(_,j)=>{
          const t=j/6;
          return lerp(lerp(from,b,t),lerp(b,to,t),t);
        });
        if(!segmentOnRoad(out.at(-1),from)||!curve.slice(1).every((p,i)=>segmentOnRoad(curve[i],p))||!segmentOnRoad(to,c))continue;
        out.push(...curve);rounded=true;break;
      }
      if(!rounded)out.push(b);
    }
    out.push(pts.at(-1));
    return out.slice(1).every((p,i)=>segmentOnRoad(out[i],p))?out:route;
  }
  function rightSide(middle){
    const samples=sample(middle,3.5);
    // At every sample, estimate the two edges locally and aim for the
    // right half (SVG y increases downwards). Keep only on-road placements.
    const tracks=samples.map((p,i)=>{
      const a=samples[Math.max(0,i-3)],b=samples[Math.min(samples.length-1,i+3)];
      const mag=distance(a,b)||1,nx=-(b[1]-a[1])/mag,ny=(b[0]-a[0])/mag;
      const at=t=>[p[0]+nx*t,p[1]+ny*t];
      function reach(sign){
        let d=0;for(let n=1;n<=15;n++){if(!onRoad(at(sign*n)))break;d=n;}return d;
      }
      const left=reach(-1),right=reach(1);
      const center=Math.max(-4,Math.min(4,(right-left)/2));
      const ideal=Math.max(-left+.3,Math.min(right-.3,center+Math.min(5.4,(left+right)*.25)));
      const offsets=[ideal,ideal*.75,ideal*.5,ideal*.25,0];
      return offsets.map((offset,i)=>({p:at(offset),penalty:(i*.8)**2,cost:Infinity,parent:-1})).filter(c=>onRoad(c.p));
    });
    for(const c of tracks[0])c.cost=c.penalty;
    for(let i=1;i<tracks.length;i++){
      const prior=tracks[i-1];
      for(const c of tracks[i])for(let j=0;j<prior.length;j++){
        const prev=prior[j],cost=prev.cost+c.penalty+distance(prev.p,c.p)*.06;
        if(cost<c.cost&&segmentOnRoad(prev.p,c.p)){c.cost=cost;c.parent=j;}
      }
    }
    const last=tracks.at(-1);
    let n=last.reduce((best,c,i)=>c.cost<(last[best]?.cost??Infinity)?i:best,-1);
    if(n<0)return null;
    const result=[];
    for(let i=tracks.length-1;i>=0;i--){const c=tracks[i][n];result.push(c.p);n=c.parent;}
    return cleanTrack(result.reverse());
  }
  return {snap,connect,onRoad,segmentOnRoad,drivenPath};
})();
