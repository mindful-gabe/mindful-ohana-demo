import type { ComponentChildren, VNode } from 'preact';
import { useId, useState } from 'preact/hooks';

export function AdminFilters({ search, active, children }: {
  search?: VNode;
  active?: number;
  children: ComponentChildren;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);

  return (
    <div class="mima-admin-filters">
      <div class="mima-admin-filter-bar">
        {search}
        <button class="mima-admin-filter-toggle" type="button" aria-expanded={open} aria-controls={id}
          onClick={() => setOpen(!open)}>Filters{active ? ` (${active})` : ''}</button>
      </div>
      <div id={id} class="mima-admin-filter-panel" data-open={open}>
        {children}
      </div>
    </div>
  );
}
