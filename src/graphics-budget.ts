// Grid spacing relative to the 8.75 m base field. Halving spacing quadruples face density.
export function terrainLod(tier: number, distance: number, baseline: number, cameras: number) {
  const maxTier = Math.min(tier, cameras > 1 ? 4 : 5);
  if (distance < 48 && maxTier === 5) return .125;
  if (distance < 95 && maxTier >= 4) return .25;
  if (distance < 146 && maxTier >= 3) return .5;
  if (distance < 240 && maxTier >= 2) return 1;
  if (distance < (maxTier >= 3 ? 540 : 180) && maxTier) return Math.min(2,baseline);
  return baseline;
}
