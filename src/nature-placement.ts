import { biomeSampler, biomeSeed, clamp01, habitat, smooth, type Biome, type BiomePlan, type NatureSettings } from './biomes';
import { landscapeNoise } from './terrain-noise';
import type { readTerrain } from './terrain-field';
import { randomWorld, type Decoration } from './world-layout';

export type NaturalForm = 'pine' | 'spruce' | 'fir' | 'oak' | 'birch' | 'maple' | 'palm' | 'snag' |
  'grass' | 'bush' | 'bloom' | 'fern' | 'reeds' | 'rock' | 'ridge' | 'log' | 'stump' | 'root' |
  'twigs' | 'litter' | 'mushrooms' | 'moss' | 'vines' | 'drift';
export type NaturalObject = Decoration & { form: NaturalForm; biome: Biome; age: number; width: number; tint: number };
type Land = ReturnType<typeof readTerrain>;
const treeSpecies: Record<Biome, readonly NaturalForm[]> = {
  conifer:['spruce','pine','fir'], broadleaf:['oak','birch','maple'], mixed:['spruce','oak','birch','pine','maple'],
  autumn:['maple','birch','oak'], snow:['fir','spruce','pine'], tropical:['palm','oak','palm'],
  meadow:['pine','birch','fir'], tundra:['birch','pine'], canyon:['snag'], coast:['pine','birch','palm'],
};
const bounds: Record<NaturalForm, number> = {
  pine:3.2,spruce:3.1,fir:3.2,oak:4,birch:3.6,maple:4.1,palm:4,snag:2.2,
  grass:1.3,bush:1.65,bloom:1.1,fern:1.5,reeds:1.2,rock:1.65,ridge:7.4,log:4.4,stump:1.25,
  root:2,twigs:1.3,litter:1.5,mushrooms:.6,moss:1.55,vines:2,drift:1.8,
};
const forms = {
  undergrowth: ['moss','fern','mushrooms','root','twigs','log','stump','snag','litter'],
  arid: ['rock','twigs','log','snag'], tropical:['fern','vines','moss','log','stump','root'],
  snow:['drift','drift','moss','snag','stump'], coast:['reeds','rock','log','twigs','moss'],
  meadow:['bloom','bloom','bloom','rock','moss','fern'], tundra:['moss','rock','drift','twigs'],
} as const;

function waterIndex(field: Land) {
  const bins = new Map<string, typeof field.river>();
  const unit=48;
  const key=(x:number,z:number)=>Math.floor(x/unit)+':'+Math.floor(z/unit);
  for(const point of [...field.river,...(field.stream??[])]) {
    const spread=point.width+62;
    for(let x=point.x-spread;x<=point.x+spread+unit;x+=unit) {
      for(let z=point.z-spread;z<=point.z+spread+unit;z+=unit) {
        const id=key(x,z);
        const list=bins.get(id);
        if(list) list.push(point);
        else bins.set(id,[point]);
      }
    }
  }
  const {lake,ocean}=field;
  return (x:number,z:number,y:number,radius:number) => {
    let distance=64, submerged=false;
    if(lake){
      const radial=Math.hypot((x-lake.x)/lake.radiusX,(z-lake.z)/lake.radiusZ);
      const bank=(radial-1.03)*Math.min(lake.radiusX,lake.radiusZ);
      distance=Math.min(distance,Math.max(0,bank));
      submerged=bank<radius && y<lake.level+.48;
    }
    if(ocean && y<Math.max(6,ocean.level+1.6)) {
      distance=Math.min(distance, y*8);
      submerged ||= y<ocean.level+.6;
    }
    for(const p of bins.get(key(x,z))??[]){
      const bank=Math.hypot(x-p.x,z-p.z)-p.width;
      distance=Math.min(distance,Math.max(0,bank));
      submerged ||= bank < radius && y < (p.level??.65)+.38;
    }
    return submerged ? -1 : distance;
  };
}

export const natureChunk = 96;
export function naturePlacement(plan: BiomePlan, settings: NatureSettings, field: Land, seed: string,
  density: number, foliage: number, accepts: (object: Decoration)=>boolean) {
  const biomeAt=biomeSampler(plan);
  const water=waterIndex(field);
  const noise=landscapeNoise(biomeSeed(seed+':vegetation'));
  const activity=clamp01(density/72);
  const vegetation=foliage/100*settings.growth/80*activity;
  const side=field.size/natureChunk;
  return function plants(col:number,row:number,tier:number,impostors:boolean) {
    const result: NaturalObject[]=[];
    if(!activity) return result;
    const left=col*natureChunk, near=row*natureChunk;
    const fraction=(x:number,z:number)=>clamp01(.50+noise.fractal(x/177,z/177)*1.63+noise.perlin(x/47,z/47)*.21);
    const forestBand=fraction(left+48,near+48);
    const categories = impostors ? [0] : [0,1,2,3,4];
    // Only allocate the full lattice in the nearby chunks. Impostor positions use the same
    // climate and clearances, with a coarser lattice that covers whole forests.
    const spacing = [impostors ? 24 : [35,28,20,13,7,2.6][tier], [46,35,27,15,10,5.5][tier],
      [64,45,31,15,8,2.7][tier], [69,58,39,26,17,10][tier], [83,61,43,25,14,5.4][tier]];
    for(const category of categories){
      const rng=randomWorld(seed+':flora:'+col+':'+row+':'+category);
      const cells=Math.max(1,Math.round(natureChunk/spacing[category]));
      for(let j=0;j<cells;j++) for(let i=0;i<cells;i++){
        const x=left+(i+.12+rng()*.76)*natureChunk/cells, z=near+(j+.12+rng()*.76)*natureChunk/cells;
        const mx=(x-field.left)/natureChunk, mz=(z-field.near)/natureChunk;
        if(mx<0 || mz<0 || mx>=side || mz>=side) continue;
        const y=field.heightAt(x,z);
        const slope=Math.hypot(field.heightAt(x+3,z)-field.heightAt(x-3,z),field.heightAt(x,z+3)-field.heightAt(x,z-3))/6;
        const bank=water(x,z,y,1);
        if(bank<0 || field.roadAt(x,z)<3.4) continue;
        const weights=biomeAt(x,z);
        let heat=0, damp=0, cover=0, mineral=0, chosen=plan.sites[0].type, pick=rng();
        for(let k=0;k<weights.length;k++){
          const biome=plan.sites[k].type, w=weights[k], area=habitat[biome];
          if(pick>=0 && pick<w) chosen=biome;
          pick-=w;
          heat+=area.heat*w; damp+=area.damp*w; cover+=area.trees*w; mineral+=area.stone*w;
        }
        const temperature=clamp01(heat-y*.0021+.09*noise.perlin(x/240,z/240));
        const moisture=clamp01(damp+.32*(1-smooth(bank/64))+.46*noise.fractal(x/213,z/213)-slope*.29);
        const soil=clamp01(mineral*.69+slope*.64+(1-moisture)*.21);
        const local=fraction(x,z);
        const forest=cover*smooth((local+.29*forestBand-.25)/.54) * (.48+.57*moisture)
          * (1-.75*smooth((y-134)/200))*(1-.69*smooth((slope-.20)/.58));
        const age=smooth(.5+noise.fractal(x/102+27,z/102)*1.7);
        const green=vegetation*(.18+.94*moisture)*(1-.82*smooth((slope-.26)/.62))*(.38+.64*local);
        const chance=[forest*settings.forests/80*vegetation*(impostors?1.65:1.48),
          green*(.36+forest*.58),green*(1.27-forest*.76),activity*(soil*.65+.11),
          activity*settings.details/80*(.21+.66*local)*(chosen==='canyon'?.46:.90)];
        if(rng()>chance[category]) continue;
        const varieties=settings.variety/100;
        const select = <T>(list: readonly T[])=>list[Math.floor(rng()*(1+Math.round((list.length-1)*varieties)))];
        let kind: Decoration['kind'], form: NaturalForm, scale:number;
        if(category===0){
          if(slope>.85 || temperature<.025 && y>183) continue;
          kind='pine'; form=select(treeSpecies[chosen]); scale=(.56+age*.65+varieties*rng()*.58);
          if(chosen==='tundra') scale*=.46;
          if(form==='palm') scale*=1.22;
        } else if(category===1){
          kind='bush'; form=moisture>.76 && rng()<.37 ? 'fern' : 'bush'; scale=.47+rng()*.87;
        } else if(category===2){
          kind=bank<10 && moisture>.71 ? 'reeds' : 'grass'; form=kind;
          scale=(.36+rng()*.91)*(chosen==='tundra'||chosen==='snow'?.68:1);
        } else if(category===3){
          kind=soil>.57 && rng()>.78 ? 'ridge' : 'rock'; form=kind; scale=.36+rng()**3*1.12;
        } else {
          if(slope>.72) continue;
          const pool=chosen==='canyon'?forms.arid:chosen==='tropical'?forms.tropical:chosen==='snow'?forms.snow:
            chosen==='coast'?forms.coast:chosen==='meadow'?forms.meadow:chosen==='tundra'?forms.tundra:forms.undergrowth;
          form=select(pool);
          if(form==='reeds' && bank>24) form='moss';
          if(chosen==='autumn' && rng()<.52) form='litter';
          if(chosen==='conifer' && rng()<.1) form='bloom';
          kind=form==='bloom'?'flower':'rock';
          scale=.55+rng()*.85;
          if(form!=='rock' && form!=='drift' && (form!=='twigs' || chosen!=='canyon') && rng()>vegetation) continue;
        }
        const width=(.79+.42*rng()*varieties)*(form==='palm'?1.06:1);
        const angle=rng()*Math.PI*2;
        const radius=bounds[form]*scale*Math.max(1,width);
        if(water(x,z,y,radius)<0 || !accepts({kind:'rock',x,z,angle,scale:radius/1.5})) continue;
        result.push({kind,form,biome:chosen,x,z,scale,angle,width,age,tint:rng()});
      }
    }
    return result;
  };
}
