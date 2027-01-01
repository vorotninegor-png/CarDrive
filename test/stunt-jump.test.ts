import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Driver } from '../src/driver';
import { CAR_HEIGHT, JUMP_LANDING, JUMP_LIP, RUNWAY, StuntFlight } from '../src/jump';
import { compileLayout } from '../src/network';
import { RoadCollision } from '../src/road-collision';
import { stockPiece } from '../src/stock';
import { vehicleContacts } from '../src/vehicle-contacts';

const coast = { gas: false, brake: false };
const dt = 1 / 120;

function fixture(lanes: number) {
  const net = compileLayout({ name: 'Stunt', lanes, pieces: [stockPiece('swapJump'),stockPiece('long')] });
  expect([...net.problems]).toEqual([]);
  const routes = net.courses.map(course => ({ ...course, closed: true }));
  const collision = new RoadCollision(routes);
  const index = routes[0].points.findIndex(p=>p.gap) - 1;
  const padIndex = routes[0].points.findIndex((p,i)=> i > index && !p.gap);
  const cars = routes.map((route, rail) => {
    const driver = new Driver(routes, null, 50, 1, rail, net.permutation, collision);
    driver.state = 'driving';
    driver.distance = route.points[index].s;
    return driver;
  });
  return { cars, routes, collision, index, padIndex };
}

for (const lanes of [1,2,3,4]) {
  it('takes off under motor power from a standstill on all ' + lanes + ' rails', () => {
    const { cars, routes, index, padIndex, collision } = fixture(lanes);
    expect(collision.sweep(new Vector3(0,80,260),new Vector3(0,-2,260),new Vector3(0,0,1))).toBeUndefined();
    const contacts = vehicleContacts(cars);
    for (const [i,car] of cars.entries()) {
      const rail = routes[i].points;
      car.distance = rail.find(p=>p.t === RUNWAY)!.s;
      expect(rail[index].t).toBe(JUMP_LIP);
      expect(rail[padIndex].t).toBe(JUMP_LANDING);
      expect(rail[padIndex].position.z - rail[index].position.z).toBeCloseTo(40);
      expect(rail[index].position.y).toBeCloseTo(10 + 6.4*(lanes-1) + 4.8*i);
      expect(rail.filter(p=>p.t>=RUNWAY && p.t<=.36 && p.piece===0).every(p=>p.position.y===0)).toBe(true);
    }
    const seen = new Set<number>();
    for (let frame=0;frame<1600;frame++) {
      cars.forEach((car,i)=>{
        car.step({ gas:true,brake:false },dt);
        if (car.jumping) {
          expect(car.speed*3.6).toBeGreaterThanOrEqual(100);
          seen.add(i);
        }
        if(car.state==='crashed') throw Error(car.reason);
      });
      contacts();
      if(seen.size===lanes && cars.every(c=>!c.jumping)) break;
    }
    expect(seen.size).toBe(lanes);
    expect(cars.every((c,i)=>!c.jumping && c.lane===lanes-1-i && c.state==='driving')).toBe(true);
  });

  it('mirrors rails and completes opposite rotations for ' + lanes + ' lanes',()=>{
    const { routes,index,padIndex } = fixture(lanes);
    const turns = routes.map((route,i)=>{
      const lip = route.points[index], pad = route.points[padIndex];
      const jump = new StuntFlight(lip,pad,40,lanes);
      expect(jump.roll).toBe(lanes>1 && (i===0 || i===lanes-1));
      const pos = new Vector3(), velocity = new Vector3(), heading = new Vector3(), up = new Vector3();
      const advance = (u:number)=>jump.advance(jump.duration*u,pos,velocity,heading,up);
      advance(.465);
      expect(up.y).toBeLessThan(-.8);
      expect(heading.dot(lip.forward)*(jump.roll ? 1 : -1)).toBeGreaterThan(.8);
      advance(.45);
      expect(up.dot(pad.up)).toBeGreaterThan(.99);
      advance(.085);
      expect(pos.distanceTo(pad.position.clone().addScaledVector(pad.up,CAR_HEIGHT))).toBeLessThan(1e-6);
      expect(velocity.normalize().dot(pad.forward)).toBeCloseTo(1,6);
      return jump.direction;
    });
    for(let i=0;i<Math.floor(lanes/2);i++) expect(turns[i]).toBe(-turns[lanes-1-i]);
  });

  for (const speed of [90,99,100,120,150,200,'mixed'] as const) {
    it('checks '+speed+' km/h at the lip with '+lanes+' lanes',()=>{
      const { cars,routes,padIndex } = fixture(lanes);
      const detect = vehicleContacts(cars);
      for(const [i,car] of cars.entries()) {
        car.speed = (speed==='mixed' ? [100,200,120,150][i] : speed)/3.6;
        car.step(coast,dt);
        expect(car.motion).toBe('AIRBORNE');
        expect(car.balance).toBeNull();
      }
      for(let f=0;f<250 && cars.some(c=>c.jumping);f++) {
        cars.forEach(car=>car.step(coast,dt));
        detect();
      }
      if(speed!=='mixed' && speed<100) {
        for(const car of cars) {
          expect(car.state).toBe('crashed');
          expect(car.reason).toContain('Недолёт');
          for(let f=0;f<200 && car.state==='crashed';f++) car.step(coast,dt);
          expect(car.state).toBe('driving');
          expect(car.distance).toBeCloseTo(car.course.points.find(p=>p.t===RUNWAY)!.s);
          expect(car.speed).toBe(0);
        }
      } else cars.forEach((car,i)=>{
        expect(car.state,car.reason).toBe('driving');
        expect(car.jumping).toBe(false);
        expect(car.lane).toBe(lanes-1-i);
        expect(car.distance).toBeGreaterThanOrEqual(routes[i].points[padIndex].s);
      });
    });
  }
}
