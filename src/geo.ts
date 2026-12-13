export const anchor = [6.6323, 46.5197]
export const envelope = [6.52, 46.47, 6.73, 46.59]
// WGS84 camera positions, ellipsoidal height, heading and pitch in degrees.
export type View = [number, number, number, number, number]
export const opening: View = [6.62867, 46.51061, 430, 200, -11.7]
export const views: Record<string, View> = {
  Ouchy: [6.6267, 46.4973, 1170, 5, -28.8],
  Gare: [6.6271, 46.51195, 837, 16, -40],
  Flon: [6.6244, 46.5179, 800, 45, -38],
  Cathédrale: [6.6354, 46.5243, 842, 184, -13.6],
  CHUV: [6.6387, 46.5206, 1040, 23, -36],
  Sauvabelin: [6.6359, 46.534, 1070, 11, -35],
  'La Blécherette': [6.6233, 46.5391, 1070, -21, -26],
  EPFL: [6.5686, 46.5145, 878, -11, -36],
}
export const cameraView = (v: string | null): View | null => {
  const a = v?.split(',').map(Number)
  if (!a || a.length !== 5 || !a.every(Number.isFinite)) return null
  const [x, y, z, h, p] = a
  return x > 5.5 &&
    x < 7.7 &&
    y > 45.8 &&
    y < 47 &&
    z >= 370 &&
    z < 150000 &&
    Math.abs(h) <= 360 &&
    p <= 85 &&
    p >= -90
    ? (a as View)
    : null
}
