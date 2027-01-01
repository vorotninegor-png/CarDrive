import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three';

export function surfaceGrain(initialSeed: number, contrast: number) {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  let seed = initialSeed;
  for (let i = 0; i < pixels.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const grain = Math.min(255, 173 + ((seed >>> 24) - 128) * contrast);
    pixels[i] = pixels[i + 1] = pixels[i + 2] = grain;
    pixels[i + 3] = 255;
  }
  const texture = new DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Packed aggregate, roughness and fracture mask with repeatable tile edges.
export function asphalt() {
  const n = 512, data = new Uint8Array(n*n*4);
  let seed = 5837;
  const rng = () => ((seed = Math.imul(seed,1664525)+1013904223 >>> 0) / 4294967296);
  for (let i=0; i<data.length; i+=4) {
    const value = rng();
    data[i] = 77 + value*110 + (value>.94 ? 67 : 0);
    data[i+1] = 165 + rng()*89;
    data[i+2]=data[i+3]=255;
  }
  for(let k=0;k<6;k++) {
    let x=rng()*n, y=rng()*n, angle=rng()*6.28;
    for(let j=0;j<92;j++){
      angle += (rng()-.5)*.95;
      x+=Math.cos(angle); y+=Math.sin(angle);
      const index=4*(((Math.floor(y)+n)%n)*n+((Math.floor(x)+n)%n));
      data[index+2]=Math.floor(90+rng()*65);
      data[index]>>=1;
    }
  }
  const map=new DataTexture(data,n,n);
  map.wrapS=map.wrapT=RepeatWrapping;
  map.anisotropy=8;
  map.generateMipmaps=true;
  map.magFilter=LinearFilter;
  map.minFilter=LinearMipmapLinearFilter;
  map.needsUpdate=true;
  return map;
}
