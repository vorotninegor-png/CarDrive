import {
  BoxGeometry, BufferGeometry, CanvasTexture, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group,
  Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, TorusGeometry,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const trim = new MeshStandardMaterial({ color: 0x181f27, metalness:.44, roughness:.37 });
const alloy = new MeshStandardMaterial({ color: 0xc6d3dc, metalness:.87, roughness:.21 });
const rubber = new MeshStandardMaterial({color:0x18181a,roughness:.92});
const glass = new MeshPhysicalMaterial({color:0x183443,metalness:.38,roughness:.115,clearcoat:1,clearcoatRoughness:.04});
const spokes = mergeGeometries(Array.from({length:9},(_,i)=>
  new BoxGeometry(.014,.136,.019).translate(0,.082,.01).rotateX(i*Math.PI*2/9)));
const tyre = new TorusGeometry(.196,.054,10,36).rotateY(Math.PI/2);
const rim = new TorusGeometry(.152,.013,7,32).rotateY(Math.PI/2);
const hub = new CylinderGeometry(.05,.05,.224,20).rotateZ(Math.PI/2);
const tread = new CylinderGeometry(.246,.246,.15,40).rotateZ(Math.PI/2);
const disc = new CylinderGeometry(.147,.147,.182,32).rotateZ(Math.PI/2);
const shade = new PlaneGeometry(1.67,2.67).rotateX(-Math.PI/2);
function shadowMap() {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d')!;
  ctx.filter='blur(7px)';
  ctx.fillRect(13,11,70,74);
  return new MeshBasicMaterial({map:new CanvasTexture(canvas),transparent:true,opacity:.67,depthWrite:false});
}
let shadow: MeshBasicMaterial | undefined;

// A stack of superelliptic cross sections, in local vehicle coordinates.
function shell(rows:number[][]) {
  const positions:number[]=[], indices:number[]=[];
  const count=32;
  const profile=(v:number)=>Math.sign(v)*Math.pow(Math.abs(v),.57);
  rows.forEach(([z,w,bottom,top],r)=>{
    for(let k=0;k<count;k++){
      const angle=k*Math.PI*2/count;
      const t=.5+.5*profile(Math.sin(angle));
      positions.push(w*profile(Math.cos(angle))*(1-.09*t*t),bottom+(top-bottom)*t,z);
      if(r){
        const a=r*count+k,b=r*count+(k+1)%count;
        indices.push(a-count,b-count,a,b-count,b,a);
      }
    }
  });
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(positions,3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
const body = shell([[-1.09,0,.22,.22],[-1.07,.51,.103,.33],[-.94,.595,.071,.387],
  [-.64,.595,.066,.402],[-.31,.56,.066,.365],[.18,.557,.071,.349],[.64,.594,.071,.365],[.91,.56,.078,.302],[1.08,.48,.103,.252],[1.09,0,.163,.163]]);
const cockpit = shell([[-.87,0,.31,.31],[-.71,.396,.301,.463],[-.43,.432,.321,.591],
  [-.22,.429,.318,.615],[.036,.417,.309,.58],[.30,.399,.299,.454],[.52,.356,.28,.327],[.54,0,.28,.28]]);

const bodyLow = new RoundedBoxGeometry(1.13, .33, 2.19, 1, .10).translate(0, .17, 0);
const glassLow = new RoundedBoxGeometry(.71, .31, 1.07, 1, .12).translate(0, .395, -.17);
const wheelLow = new CylinderGeometry(.245, .245, .19, 10).rotateZ(Math.PI / 2);
type Panel = 'paint' | 'trim' | 'lights' | 'tails' | 'alloy';
const panelGeometry = new Map<Panel, BufferGeometry>();

export function raceCar(color:number) {
  const car=new Group();
  const paint=new MeshPhysicalMaterial({color,metalness:.48,roughness:.23,clearcoat:1,clearcoatRoughness:.094});
  const lights=new MeshStandardMaterial({color:0xe4f8ff,emissive:0x99dfff,emissiveIntensity:2.1});
  const tails=new MeshStandardMaterial({color:0xdb0a17,emissive:0xff101a,emissiveIntensity:.48});
  const contact=new Mesh(shade,shadow??=shadowMap());
  contact.position.y=-.095;
  car.add(contact);
  const materials = { paint, trim, lights, tails, alloy };
  const pieces = new Map<Panel, BufferGeometry[]>();
  function panel(material: Panel, geo:BufferGeometry) {
    const list=pieces.get(material)??[];
    list.push(geo.index?geo.toNonIndexed():geo);
    pieces.set(material,list);
  }
  function box(material: Panel,w:number,h:number,d:number,x:number,y:number,z:number,tilt=0) {
    panel(material,new RoundedBoxGeometry(w,h,d,2,.019).rotateX(tilt).translate(x,y,z));
  }
  const shellMesh = new Mesh(body, paint), windows = new Mesh(cockpit, glass);
  car.add(shellMesh, windows);
  if (!panelGeometry.size) {
    box('paint',.72,.044,.456,0,.599,-.209);
    box('trim',1.14,.05,.19,0,.085,.994);
    box('trim',1.115,.079,.16,0,.101,-1.011);
    box('trim',1.16,.04,.21,0,.432,-.97,-.08);
    box('trim',.96,.099,.052,0,.245,-1.065);
    box('tails',.88,.016,.022,0,.286,-1.095);
    box('alloy',.127,.058,.027,0,.209,-1.099);
    for(const side of [-1,1]){
      box('paint',.039,.036,.554,side*.376,.455,.222,.55);
      box('paint',.039,.038,.391,side*.38,.491,-.565,-.58);
      box('trim',.045,.228,.052,side*.417,.464,-.29);
      box('paint',.146,.062,.092,side*.516,.401,.115);
      box('trim',.077,.05,1.12,side*.55,.101,0);
      box('lights',.266,.033,.071,side*.365,.252,1.044,.23);
      box('tails',.236,.04,.047,side*.392,.255,-1.077);
      box('trim',.048,.131,.044,side*.331,.371,-.965);
      box('paint',.07,.03,.72,side*.24,.324,.65,.128);
      for(let i=0;i<3;i++) box('trim',.023,.067,.12,side*(.12+.09*i),.093,-1.032);
    }
    for (const [material, parts] of pieces) {
      panelGeometry.set(material, mergeGeometries(parts));
      parts.forEach(geometry => geometry.dispose());
    }
  }
  const details = new Group();
  for (const [name, geometry] of panelGeometry) details.add(new Mesh(geometry, materials[name]));
  car.add(details);
  const simplified = new Group();
  const wheels: Group[] = [];
  for(const x of [-.56,.56]) for(const z of [-.66,.62]){
    const wheel=new Group();
    wheel.position.set(x,.176,z);
    wheel.add(new Mesh(tread,rubber),new Mesh(disc,trim),new Mesh(hub,alloy));
    for(const [geometry,surface,offset] of [[tyre,rubber,.051],[rim,alloy,.095],[spokes,alloy,.101]] as const){
      const part=new Mesh(geometry,surface);
      part.position.x=Math.sign(x)*offset;
      wheel.add(part);
    }
    car.add(wheel);
    wheels.push(wheel);
    const lowWheel = new Mesh(wheelLow, rubber);
    lowWheel.position.copy(wheel.position);
    simplified.add(lowWheel);
  }
  simplified.visible = false;
  car.add(simplified);
  car.traverse(part=>{
    if(part instanceof Mesh && part!==contact){
      part.castShadow=true;
      part.receiveShadow=true;
      part.userData.reflective=part.material===paint || part.material===glass;
    }
  });
  let fullDetail = true, castsShadow = true;
  function detail(full: boolean, shadow: boolean) {
    if (full !== fullDetail) {
      fullDetail = full;
      details.visible = full;
      shellMesh.geometry = full ? body : bodyLow;
      windows.geometry = full ? cockpit : glassLow;
      simplified.visible = !full;
      wheels.forEach(wheel => { wheel.visible = full; });
    }
    if (shadow !== castsShadow) {
      castsShadow = shadow;
      car.traverse(part => {
        if (part instanceof Mesh && part !== contact) part.castShadow = shadow;
      });
    }
  }
  return { car, wheels, tails, paint, contact, lights, detail };
}
