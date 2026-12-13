export function tint(d: Uint8ClampedArray, lake: Uint8ClampedArray) {
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i],
      g = d[i + 1],
      b = d[i + 2]
    const l = r * 0.28 + g * 0.56 + b * 0.16
    if (lake[i + 3] > 120 && g - r > 3 && b - r > 0 && b >= g - 28 && l < 162) {
      d[i] = 10 + l * 0.17
      d[i + 1] = 55 + l * 0.73
      d[i + 2] = 97 + l * 0.71
    } else if (g > r * 1.01 && g > b * 1.08) {
      d[i] = 45 + r * 0.89
      d[i + 1] = 63 + g * 0.86
      d[i + 2] = 47 + b * 0.78
    } else {
      d[i] = 58 + l * 0.54 + r * 0.24
      d[i + 1] = 53 + l * 0.54 + g * 0.24
      d[i + 2] = 48 + l * 0.52 + b * 0.24
    }
  }
}
