// Judge Dean LLC — per-contact road materials for the LC100 solver.
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const surfaces = {
  asphalt: {soft: 0, grip: 1},
  gravel: {soft: 0.14, grip: 0.91},
  grass: {soft: 0.22, grip: 0.81},
  mud: {soft: 0.58, grip: 0.69},
  snow: {soft: 0.48, grip: 0.67}
};

// Softness and grip are dimensionless tuning values, not measured coefficients.
// An optional wetness or snow cover in [0,1] modulates each wheel independently.
export function tyreSurface(value) {
  const kind = typeof value === 'string' ? value : value?.kind;
  const base = surfaces[kind] ?? surfaces.asphalt;
  const snow = kind === 'snow' ? 1 : clamp(value?.snow || 0, 0, 1);
  const wet = clamp(value?.wet || 0, 0, 1) * (1 - snow);
  const grass = kind === 'grass' ? 1 - snow : 0;
  const mud = kind === 'mud' ? 1 - snow : 0;
  const gravel = kind === 'gravel' ? 1 - snow : 0;
  const soft = base.soft + (surfaces.snow.soft - base.soft) * snow;
  return {
    kind: kind || 'asphalt',
    snow,
    wet,
    mud,
    grass,
    gravel,
    soft: clamp(soft * (1 + wet * (mud + 0.3 * grass) * 0.2), 0, 1),
    grip:
      (base.grip + (surfaces.snow.grip - base.grip) * snow) * (1 - wet * (0.065 + 0.08 * grass + 0.055 * mud))
  };
}
