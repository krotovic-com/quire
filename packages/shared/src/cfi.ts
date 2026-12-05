/** Order two EPUB CFIs by position: compare the numeric steps of the range start. */
export function compareCfi(a: string, b: string): number {
  const steps = (cfi: string) => {
    const inner = cfi.replace(/^epubcfi\(|\)$/g, '');
    const [base, start = ''] = inner.split(',');
    return `${base}${start}`.split(/[/!:]/).filter(Boolean).map((x) => Number.parseFloat(x) || 0);
  };
  const x = steps(a);
  const y = steps(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d) return d;
  }
  return 0;
}
