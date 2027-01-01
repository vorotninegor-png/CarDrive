import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { biomeIds } from '../src/biomes';

const current = 'CarDrive.html';
const canvas = '#scene canvas';
const open = async (page:Page,file=current) => {
  await page.goto(pathToFileURL(resolve(file)).href);
  await page.getByRole('button',{name:'Генерация трассы',exact:true}).click();
  await page.locator('#generate').getByText('Окружение',{exact:true}).click();
};
const ready = async (page:Page) => expect(page.locator(canvas)).toHaveAttribute('data-landscape','ready',{timeout:22000});

test('all biomes render, the catalog controls work, and urban scenery is preserved',async({page},info)=>{
  test.setTimeout(120000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
  await open(page);
  await page.locator('#nature-panel summary').click();
  await page.locator('#nature-mode').selectOption('single');
  await page.locator('#nature-all').click();
  await expect(page.locator('#nature-list input:checked')).toHaveCount(biomeIds.length);
  await page.locator('#nature-none').click();
  await expect(page.locator('#nature-list input:checked')).toHaveCount(0);
  await page.locator('#world-seed').fill('Биомы — 43');
  for(const [index,id] of biomeIds.entries()){
    await page.locator('#nature-none').click();
    await page.locator('#nature-list input[value="'+id+'"]').check();
    await page.locator('#world-quality').selectOption(['minimum','low','medium','high','ultra','extreme'][index%6]);
    await page.locator('#apply-world').click();
    await expect(page.locator(canvas)).toHaveAttribute('data-biomes',id);
    await ready(page);
    await page.waitForTimeout(500);
    await page.screenshot({path:info.outputPath(id+'.png')});
  }
  await page.locator('#world-theme').selectOption('city');
  await expect(page.locator('#nature-mode')).toBeDisabled();
  await page.locator('#apply-world').click();
  await expect(page.locator(canvas)).toHaveAttribute('data-biomes','');
  await ready(page);
  expect(errors).toEqual([]);
});

test('mixed regions survive regeneration for 100, 400, 1000 and 2500 elements',async({page},info)=>{
  test.setTimeout(160000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
  await open(page);
  await page.locator('#nature-panel summary').click();
  await page.locator('#nature-mode').selectOption('mixed');
  await page.locator('#nature-count').fill('6');
  await page.locator('#world-theme').selectOption('alpine');
  await page.locator('#world-quality').selectOption('high');
  await page.locator('#world-seed').fill('Горные биомы');
  await page.locator('#generator-lanes').selectOption('4');
  for(const id of ['meadow','conifer','coast','tundra','mixed','snow'])
    await page.locator('#nature-list input[value="'+id+'"]').check();
  let existing=0;
  const generate=async(count:number)=>{
    await page.locator('#piece-count').fill(String(count));
    await page.locator('#track-seed').fill('92131');
    await page.locator('#run-generation').click();
    await expect(page.locator('#generate-info')).toContainText('задано '+count,{timeout:35000});
    await ready(page);
    const biomes=(await page.locator(canvas).getAttribute('data-biomes'))!.split(',');
    console.log('Regions on '+count+' sections:',biomes.join(', '));
    expect(biomes.every(id=>['meadow','conifer','coast','tundra','mixed','snow'].includes(id))).toBe(true);
    return biomes;
  };
  let last:string[]=[];
  for(const count of [100,400,1000,2500]){
    last=await generate(count);
    expect(last.length).toBeGreaterThanOrEqual(existing);
    existing=last.length;
  }
  expect(last.length).toBeGreaterThanOrEqual(4);
  await page.waitForTimeout(1700);
  await page.screenshot({path:info.outputPath('mixed-2500.png')});
  expect(await generate(2500)).toEqual(last);
  await page.locator('#generate').getByRole('button',{name:'Играть',exact:true}).click();
  await page.keyboard.down('w');
  await expect.poll(async()=>Number(await page.locator('#speed').textContent()),{timeout:15000}).toBeGreaterThan(16);
  await page.keyboard.up('w');
  await page.locator('#camera').click();
  await expect(page.locator('#camera')).toHaveText('Первое лицо');
  await page.locator('#camera').click();
  await expect(page.locator('#camera')).toHaveText('Свободная камера');
  await page.locator('#camera').click();
  expect(errors).toEqual([]);
});

function gpuMemory(){
  try { return Number(execFileSync('nvidia-smi',['--query-gpu=memory.used','--format=csv,noheader,nounits'],{encoding:'utf8',windowsHide:true}).trim()); }
  catch { return null; }
}
test('measures forest throughput and memory at 1080p high',async({browser},info)=>{
  test.setTimeout(120000);
  const baseline=process.env.CARDRIVE_NATURE_BASELINE ?? '.npm-cli/before-nature.html';
  for(const file of existsSync(baseline)?[baseline,current]:[current]){
    const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.addInitScript(()=>{
      for(const [key,value] of Object.entries({worldDiagnostics:'true',quality:'high',resolution:'1',rivals:'0'}))
        localStorage.setItem('cardrive.rails.'+key,value);
      window.addEventListener('click',()=>{
        let seed=353;
        Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
      },true);
    });
    await open(page,file);
    const renderer=await page.locator(canvas).evaluate((c:HTMLCanvasElement)=>{
      const gl=c.getContext('webgl2')!;
      const ext=gl.getExtension('WEBGL_debug_renderer_info');
      return [ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),c.width,c.height];
    });
    expect(renderer.slice(1)).toEqual([1920,1080]);
    for(const [id,value] of Object.entries({'world-theme':'conifer','world-quality':'high'}))
      await page.locator('#'+id).selectOption(value);
    for(const [id,value] of Object.entries({'world-terrain':'88','piece-count':'400','world-density':'80','world-foliage':'94',
      'world-seed':'Хвойное кольцо','track-seed':'123','difficulty':'8'})) await page.locator('#'+id).fill(value);
    await page.locator('#run-generation').click();
    await expect(page.locator('#generate-info')).toContainText('задано 400',{timeout:35000});
    await ready(page);
    await page.locator('#generate').getByRole('button',{name:'Играть',exact:true}).click();
    await page.waitForTimeout(1800);
    await page.screenshot({path:info.outputPath(file===current?'after.png':'before.png')});
    await page.keyboard.down('w');
    await expect.poll(async()=>Number(await page.locator('#speed').textContent()),{timeout:15000}).toBeGreaterThan(12);
    const stats=await page.evaluate(()=>new Promise<{fps:number,p95:number}>(resolve=>{
      let first=0,last=0;
      const frames:number[]=[];
      function frame(t:number){
        if(!first) first=t;
        if(last) frames.push(t-last);
        last=t;
        if(t-first<6500) return requestAnimationFrame(frame);
        frames.sort((a,b)=>a-b);
        resolve({fps:1000*frames.length/(t-first),p95:frames[Math.floor(frames.length*.95)]});
      }
      requestAnimationFrame(frame);
    }));
    await page.keyboard.up('w');
    const session=await page.context().newCDPSession(page);
    const heap=await session.send('Runtime.getHeapUsage');
    console.log(JSON.stringify({file,renderer,stats,heap,vramMiB:gpuMemory(),view:await page.locator('.world-diagnostics').textContent()}));
    expect(errors).toEqual([]);
    await page.close();
  }
});
