export const range = (n: number, step = 1, start = 0) =>
  Array.from({ length: Math.floor(n / step) }, (_, i) => start + i * step);
