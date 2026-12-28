// 仅保留排序后的前 limit 项。比较相同时插在已有项之后，等价于稳定 sort 再 slice。
// 用于只展示十几到三十项的列表；不创建与全部候选等长的排序数组。
export function insertRanked(rows, item, limit, compare) {
  let lo = 0, hi = rows.length;
  if (hi === limit && compare(item, rows[hi - 1]) >= 0) return;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compare(item, rows[mid]) < 0) hi = mid;
    else lo = mid + 1;
  }
  rows.splice(lo, 0, item);
  if (rows.length > limit) rows.pop();
}
