import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

function vram() {
  try {
    return execFileSync('nvidia-smi',['--query-gpu=memory.used','--format=csv,noheader,nounits'],{windowsHide:true,encoding:'utf8'}).trim();
  } catch { return 'n/a'; }
}

test('Graphics 2.0 matched cameras, driving and fixed scale benchmark', async ({ browser },info)=>{
  test.setTimeout(180000);
  const baseline = process.env.CARDRIVE_BASELINE || '.npm-cli/before-graphics.html';
  const builds = existsSync(baseline) ? [baseline,'CarDrive.html'] : ['CarDrive.html'];
  let lane:string|null= null;
  for (const file of builds){
    const current=file==='CarDrive.html';
    const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'){errors.push(m.text()); console.log(m.text().slice(0,1600));}});
    await page.addInitScript(()=>{
      localStorage.clear();
      let seed=313;
      // UUID generation consumes random numbers while rendering. Restart just the test RNG
      // on user actions so a changed mesh count cannot move the vehicle to a different lane.
      window.addEventListener('click',()=>{seed=313;},true);
      Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
      for(const [k,v] of Object.entries({worldDiagnostics:'true',quality:'high',resolution:'1',raceMap:'hidden',rivals:'0'}))
        localStorage.setItem('cardrive.rails.'+k,v);
    });
    const start=vram();
    await page.goto(pathToFileURL(resolve(file)).href);
    const renderer=await page.locator('#scene canvas').evaluate((canvas:HTMLCanvasElement)=>{
      const gl=canvas.getContext('webgl2')!;
      const ext=gl.getExtension('WEBGL_debug_renderer_info');
      return [ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),canvas.width,canvas.height];
    });
    console.log('Renderer',renderer);
    expect(renderer.slice(1)).toEqual([1920,1080]);
    await page.getByRole('button',{name:'Генерация трассы',exact:true}).click();
    const form=page.locator('#generate');
    await form.getByText('Окружение',{exact:true}).click();
    await page.locator('#world-theme').selectOption('alpine');
    await page.locator('#world-quality').selectOption('high');
    for(const [id,value] of Object.entries({'world-terrain':'94','world-density':'80','world-foliage':'92','world-seed':'Альпийский перевал','piece-count':'100','difficulty':'8','track-seed':'98765'}))
      await page.locator('#'+id).fill(value);
    await page.locator('#generator-lanes').selectOption('4');
    await page.locator('#no-styles').click();
    await page.locator('#generator-styles input[value="speed"]').check();
    await page.locator('#run-generation').click();
    await expect(page.locator('#generate-info')).toContainText('замкнута',{timeout:35000});
    await expect(page.locator('#scene canvas')).toHaveAttribute('data-landscape','ready',{timeout:18000});
    const photo=async (angle:string)=>{
      await page.screenshot({path:info.outputPath((current?'after-':'before-')+angle+'.png')});
    };
    await page.waitForTimeout(2500);
    await photo('overview');
    await form.getByRole('button',{name:'Играть',exact:true}).click();
    await page.waitForTimeout(4200);
    const slot=await page.locator('#lane').textContent();
    if(lane!==null) expect(slot).toBe(lane);
    lane=slot;
    await photo('chase');
    await page.locator('#camera').click();
    await expect(page.locator('#camera')).toHaveText('Первое лицо');
    await page.waitForTimeout(550);
    await photo('first');
    await page.locator('#camera').click();
    await expect(page.locator('#camera')).toHaveText('Свободная камера');
    await page.locator('#camera').click();
    await page.waitForTimeout(1250);
    const memory=vram();
    await page.keyboard.down('w');
    await expect.poll(async()=>Number(await page.locator('#speed').textContent())).toBeGreaterThan(10);
    const fps=await page.evaluate(()=>new Promise(resolve=>{
      const dt:number[]=[];
      let last=0;
      function frame(now:number){
        if(last) dt.push(now-last);
        last=now;
        if(dt.length<1440 && dt.reduce((a,b)=>a+b,0)<7500) return requestAnimationFrame(frame);
        dt.sort((a,b)=>a-b);
        resolve({fps:1000*dt.length/dt.reduce((a,b)=>a+b,0),frames:dt.length,p95ms:dt[Math.floor(dt.length*.95)]});
      }
      requestAnimationFrame(frame);
    }));
    await page.keyboard.up('w');
    const session=await page.context().newCDPSession(page);
    const heap=await session.send('Runtime.getHeapUsage');
    let browserWorkingSetMiB:number|undefined;
    if (process.platform==='win32') {
      const devtools=await browser.newBrowserCDPSession();
      const {processInfo}=await devtools.send('SystemInfo.getProcessInfo');
      await devtools.detach();
      const pids=new Set(processInfo.map(p=>p.id));
      const rows=execFileSync('tasklist.exe',['/FO','CSV','/NH'],{encoding:'utf8',windowsHide:true}).split(/\r?\n/);
      let kb=0;
      for(const row of rows){
        const fields=row.split('","');
        if(pids.has(Number(fields[1]))) kb+=Number(fields[4]?.replace(/[^0-9]/g,'')||0);
      }
      browserWorkingSetMiB=Math.round(kb/1024);
    }
    console.log(file,JSON.stringify({fps,heap,browserWorkingSetMiB,globalVramMiB:[start,memory,vram()],stats:await page.locator('.world-diagnostics').textContent()}));
    await photo('drive');
    expect(errors).toEqual([]);
    await page.close();
  }
});

test('extreme rain, wet reflections, lighting and saved overrides',async({page})=>{
  test.setTimeout(60000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button',{name:'Генерация трассы',exact:true}).click();
  const form=page.locator('#generate');
  await form.getByText('Окружение',{exact:true}).click();
  await page.locator('#world-theme').selectOption('coast');
  await page.locator('#world-quality').selectOption('extreme');
  await page.locator('#world-weather').selectOption('rain');
  await page.locator('#world-time').selectOption('sunset');
  await form.getByText('Дополнительная графика',{exact:true}).click();
  await page.locator('#level-cloudDetail').selectOption('ultra');
  await page.locator('#world-effects-list').getByLabel('Экранные отражения SSR').selectOption('on');
  await page.locator('#apply-world').click();
  await expect(page.locator('#scene canvas')).toHaveAttribute('data-landscape','ready',{timeout:18000});
  await form.getByRole('button',{name:'Играть',exact:true}).click();
  await page.waitForTimeout(4800);
  await page.reload();
  await expect(page.locator('#level-cloudDetail')).toHaveValue('ultra');
  expect(errors).toEqual([]);
});
