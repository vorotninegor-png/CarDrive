import { describe, expect, it } from 'vitest';
import { biomeIds, biomeSampler, defaultBiome, natureDefaults, parseNature, planBiomes, type NatureSettings } from '../src/biomes';
import { naturePlacement, natureChunk } from '../src/nature-placement';
import { readTerrain } from '../src/terrain-field';
import { defaults, parseWorld } from '../src/world-layout';
import { forestCanopy } from '../src/forest-canopy';

const route=Array.from({length:361},(_,i)=>({x:1500*Math.cos(i*.0174533),y:5,z:1350*Math.sin(i*.0174533)}));
const board:[number,number]=[0,0];
const extent=5040;
const setup: NatureSettings={...natureDefaults,mode:'mixed',count:10,selected:['conifer','mixed','meadow','tundra','snow','coast']};
const flat=readTerrain({left:-2520,near:-2520,divisions:144,size:extent,height:new Float32Array(145**2).fill(22),
  roadDistance:new Float32Array(145**2).fill(100),river:[],snowline:156});

describe('nature planning',()=>{
  it('supports every single biome and keeps saved world settings compatible',()=>{
    for(const type of biomeIds) {
      const settings={...setup,mode:'single' as const,selected:[type]};
      expect(planBiomes(settings,'alpha','empty',board,extent,route,9000).sites.map(site=>site.type)).toEqual([type]);
      expect(parseWorld({...defaults,nature:settings})?.nature).toEqual(settings);
    }
    expect(parseWorld(defaults)?.nature).toBeUndefined();
    expect(defaultBiome('desert')).toBe('canyon');
    expect(parseNature({...setup,count:100,growth:-10,selected:['meadow','meadow','bad']}))
      .toMatchObject({count:10,growth:0,selected:['meadow']});
  });
  it('puts compatible, reproducible regions on the route and blends their borders',()=>{
    const plan=planBiomes(setup,'mixed-19','alpine',board,extent,route,9000);
    expect(plan.sites).toHaveLength(6);
    expect(plan).toEqual(planBiomes(setup,'mixed-19','alpine',board,extent,route,9000));
    expect(planBiomes(setup,'mixed-21','alpine',board,extent,route,9000)).not.toEqual(plan);
    const sample=biomeSampler(plan);
    expect(new Set(route.map(p=>{
      const w=sample(p.x,p.z);
      return w.indexOf(Math.max(...w));
    })).size).toBe(6);
    for(const p of route){
      const a=[...sample(p.x,p.z)], b=[...sample(p.x+.25,p.z+.25)];
      expect(a.reduce((sum,w)=>sum+w,0)).toBeCloseTo(1);
      expect(Math.max(...a.map((w,i)=>Math.abs(w-b[i])))).toBeLessThan(.01);
    }
    expect(route.some(p=>[...sample(p.x,p.z)].filter(w=>w>.10).length>1)).toBe(true);
    const all=planBiomes({...setup,selected:biomeIds},'omega','tropical',board,extent,route,9000);
    expect(all.sites.some(site=>['snow','tundra','canyon','conifer'].includes(site.type))).toBe(false);
    const short=planBiomes(setup,'mixed-19','alpine',board,extent,route.slice(0,3),100);
    expect(short.sites.length).toBeLessThan(plan.sites.length);
  });
  it('uses the full compatible catalog for random mode independent of old checkboxes',()=>{
    const options={...setup,mode:'random' as const,selected:['snow' as const]};
    expect(planBiomes(options,'omega','empty',board,extent,route,9000))
      .toEqual(planBiomes({...options,selected:[]},'omega','empty',board,extent,route,9000));
  });
});

it('places deterministic flora without violating the clearance radius, water or density controls',()=>{
  const plan=planBiomes({...setup,mode:'single',selected:['conifer']},'north','conifer',board,extent,route,9000);
  const accepts=(object:{x:number;scale:number})=>Math.abs(object.x-48)>1.5*object.scale+3;
  const a=naturePlacement(plan,setup,flat,'north',100,100,accepts);
  const points=a(0,0,5,false);
  expect(points.length).toBeGreaterThan(60);
  expect(points).toEqual(a(0,0,5,false));
  expect(points.every(point=>Math.abs(point.x-48)>3)).toBe(true);
  expect(a(0,0,0,false).length).toBeLessThan(points.length);
  expect(a(0,0,5,true).length).toBeLessThan(points.length);
  expect(new Set(points.map(point=>point.form)).size).toBeGreaterThan(7);
  expect(naturePlacement(plan,setup,flat,'north',0,100,accepts)(0,0,5,false)).toEqual([]);
  const flooded={...flat,ocean:{level:24,coast:[]}};
  expect(naturePlacement(plan,setup,flooded,'north',100,100,accepts)(0,0,5,false)).toEqual([]);
});

it('measures the extreme conifer population in contiguous suitable sectors',()=>{
  const settings={...setup,mode:'single' as const,selected:['conifer' as const],variety:100};
  const plan=planBiomes(settings,'north','conifer',board,extent,route,9000);
  const plants=naturePlacement(plan,settings,flat,'north',100,100,()=>true);
  const counts:Record<string,number>={trees:0,shrubs:0,grass:0,rocks:0,details:0};
  const cells=10;
  for(let row=0;row<cells;row++) for(let col=0;col<cells;col++) for(const plant of plants(col,row,5,false)){
    const type=['pine','spruce','fir','oak','maple','birch','palm'].includes(plant.form)?'trees':
      plant.form==='bush'?'shrubs':plant.form==='grass'?'grass':plant.form==='rock'||plant.form==='ridge'?'rocks':'details';
    counts[type]++;
  }
  const oldRoots=forestCanopy('conifer','north',100,5,0,0,cells*natureChunk,()=>22,()=>true,()=>true).length;
  const oldTrees=oldRoots*5; // Original extreme LOD could add up to four satellite trees per root.
  console.log('92.16 ha conifer sample:', JSON.stringify({counts,oldRoots,oldTrees}));
  expect(counts.trees).toBeGreaterThan(3*oldTrees);
  expect(counts.grass).toBeGreaterThan(30000);
});
