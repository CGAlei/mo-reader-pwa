interface TimedItem {
  start: number;
  end: number;
}

export function findActiveIndex(items: readonly TimedItem[], time: number): number {
  let low = 0;
  let high = items.length - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const item = items[middle];
    if (time >= item.start && time < item.end) return middle;
    if (time < item.start) high = middle - 1;
    else low = middle + 1;
  }

  return -1;
}

export function centeredScrollTop(
  elementTop: number,
  elementHeight: number,
  viewportHeight: number,
  maxScrollTop: number,
): number {
  const target = elementTop + elementHeight / 2 - viewportHeight / 2;
  return Math.max(0, Math.min(target, maxScrollTop));
}

export function anchoredScrollTop(
  elementTop: number,
  viewportOffset: number,
  maxScrollTop: number,
): number {
  const target = elementTop - viewportOffset;
  return Math.max(0, Math.min(target, Math.max(0, maxScrollTop)));
}
