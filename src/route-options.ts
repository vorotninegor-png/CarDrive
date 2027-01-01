export const routeStyles = {
  speed: 'Скоростная',
  technical: 'Техническая',
  mixed: 'Смешанная',
  mountain: 'Горный серпантин',
  stunt: 'Трюковая',
} as const;

export type RouteStyle = keyof typeof routeStyles;

export interface RouteOptions {
  styles: RouteStyle[];
  winding: number;
  elevation: number;
  stunts: number;
  density: number;
}

export const routeDefaults: RouteOptions = {
  styles: Object.keys(routeStyles) as RouteStyle[],
  winding: 65,
  elevation: 55,
  stunts: 32,
  density: 70,
};

export function parseRouteOptions(value: Partial<RouteOptions> | null | undefined): RouteOptions {
  const level = (key: 'winding' | 'elevation' | 'stunts' | 'density') => {
    const raw = value?.[key];
    return Number.isFinite(raw) ? Math.max(0, Math.min(100, raw!)) : routeDefaults[key];
  };
  return {
    styles: Array.isArray(value?.styles)
      ? routeDefaults.styles.filter(style => value.styles!.includes(style))
      : [...routeDefaults.styles],
    winding: level('winding'), elevation: level('elevation'), stunts: level('stunts'), density: level('density'),
  };
}
