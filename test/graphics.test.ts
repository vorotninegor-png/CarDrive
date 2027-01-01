import { expect, test } from 'vitest';
import { terrainLod } from '../src/graphics-budget';
import { landscapePixels } from '../src/landscape-textures';
import { defaults, level, parseWorld } from '../src/world-layout';
import { naturalShapes } from '../src/vegetation';
import { erodeTerrain } from '../src/terrain-noise';

test('near terrain gives four times the old density without increasing distant coverage',()=>{
  for(const [tier,old] of [[3,1],[4,.5],[5,.25]]){
    expect((old/terrainLod(tier,0,1,1))**2).toBe(4);
    expect(terrainLod(tier,1200,4,1)).toBe(4);
    expect(terrainLod(tier,1200,1,1)).toBe(1);
  }
  expect(terrainLod(5,0,1,4)).toBe(.25);
  expect(terrainLod(0,0,2,1)).toBe(2);
});
test('preset defaults and overrides round trip independently',()=>{
  expect(level(defaults,'groundDetail')).toBe(3);
  const world=parseWorld({...defaults, quality:'extreme',levels:{groundDetail:'low',waterDetail:'bad',random:'high'}});
  expect(world?.levels).toEqual({groundDetail:'low'});
  expect(level(world,'waterDetail')).toBe(5);
  expect(level(world,'groundDetail')).toBe(1);
  expect(parseWorld(JSON.parse(JSON.stringify(world)))?.levels).toEqual(world?.levels);
});
test('terrain preview packs all maps, includes relief and uses wrapped gutters',()=>{
  const p=landscapePixels(64);
  expect(p.width).toBe(288);
  expect(p.height).toBe(144);
  for(const data of [p.albedo,p.normal]){
    expect(data.length).toBe(p.width*p.height*4);
    expect(data.slice(0,16)).toEqual(data.slice(256,272));
    expect(new Set(data.filter((_,i)=>i%4===3)).size).toBeGreaterThan(20);
  }
});
test('erosion routes water diagonally and does not destabilise flats',()=>{
  const height=new Float32Array(49).fill(15);
  erodeTerrain(height,7,2,3);
  expect([...height].every(v=>v===15)).toBe(true);
  height[24]=4;
  erodeTerrain(height,7,2,3);
  expect(height[16]).toBeLessThan(15);
  expect(height[24]).toBeGreaterThan(4);
});
test('shared forest assets have distinct LODs and dense near grass',()=>{
  const shapes=naturalShapes();
  const faces=(g:typeof shapes.blades)=>(g.index?.count??g.getAttribute('position').count)/3;
  expect(faces(shapes.blades)).toBeGreaterThanOrEqual(3*13*6);
  expect(faces(shapes.pineLeaves)).toBeGreaterThan(3*faces(shapes.lowPineLeaves));
  for(const g of Object.values(shapes)){
    expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count);
    g.dispose();
  }
});
