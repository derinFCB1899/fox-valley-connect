// Run from the repository root with Playwright and Chromium available.
const fs = require('node:fs');
const {chromium} = require('playwright');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN,
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage();
    const svg = fs.readFileSync('index.html','utf8');
    const roads = ['local-roads','major-roads'].flatMap(id => {
      const start = svg.indexOf('id="'+id+'"'), end = svg.indexOf('</g>',start);
      return [...svg.slice(start,end).matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map(match => match[1]);
    });
    if (roads.length < 2) throw Error('Missing SVG road layers');
    // Hand-placed from the airport stop screenshot minimap; the visible SVG
    // path is also the source of routing geometry.
    const airport = fs.readFileSync('assets/airport-access.js','utf8');
    const accessPath = JSON.parse(airport.match(/const airportAccess = (\{[^\n]+\});/)[1]);
    const shieldStart = svg.indexOf('id="road-shields"'), shieldEnd = svg.indexOf('</g>',shieldStart);
    const shields = [...svg.slice(shieldStart,shieldEnd).matchAll(/<image x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)]
      .map(match => match.slice(1).map(Number));
    const links = JSON.parse(fs.readFileSync('tools/road-shield-links.json','utf8'));
    const grid = await page.evaluate(({roads,shields,links,access}) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200; canvas.height = 1035;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(1/2,0,0,1/2,-500/2,0);
      for (const d of roads) ctx.fill(new Path2D(d),'evenodd');
      if(access){
        ctx.lineCap=access.lineCap;ctx.lineJoin='round';ctx.lineWidth=access.strokeWidth;
        ctx.stroke(new Path2D(access.path));
      }
      // These signs were overlaid before the artwork was traced, leaving
      // holes. Restore only individually inspected approaches under each sign.
      // Parallel carriageways are painted separately where visible.
      for(const {shield,strokes} of links){
        const [x,y,w,h]=shields[shield];
        ctx.save();
        ctx.beginPath();ctx.rect(x-4,y-4,w+8,h+8);ctx.clip();
        ctx.lineCap='round';ctx.lineJoin='round';
        for(const [width,points] of strokes){
          ctx.lineWidth=width;ctx.beginPath();
          points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
          ctx.stroke();
        }
        ctx.restore();
      }
      return Array.from(ctx.getImageData(0,0,1200,1035).data.filter((_,i)=>i%4===3), x=>x>=104 ? 1 : 0);
    },{roads,shields,links,access:accessPath});
    process.stdout.write(Buffer.from(grid));
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
