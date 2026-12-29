import { useState, useCallback, useMemo } from "react";

export function useSelection<T extends number | string>(allIds: T[], initial: T[] = []) {
  const [selected, setSelected] = useState<Set<T>>(() => new Set(initial));

  const toggle = useCallback((id: T) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    setSelected(prev => {
      if (allIds.length > 0 && allIds.every(id => prev.has(id))) return new Set();
      return new Set(allIds);
    });
  }, [allIds]);

  const clear = useCallback(() => setSelected(new Set()), []);

  const isAllSelected = allIds.length > 0 && allIds.every(id => selected.has(id));
  const isSomeSelected = !isAllSelected && allIds.some(id => selected.has(id));
  const count = selected.size;
  const ids = useMemo(() => Array.from(selected), [selected]);

  return { selected, toggle, toggleAll, clear, isAllSelected, isSomeSelected, count, ids };
}
