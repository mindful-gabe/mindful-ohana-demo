// v1.14.129: a person shown like the roster: photo (initials when none), name, belt and "Member since 2024 (2 yrs, 3 mos)".
// Used by Check-ins and Messages / Action items (Gabe: any screen that lists people shows their photos, belt and tenure).
import type { ComponentChildren } from 'preact';
import type { Attachment } from '../api';
import { memberSinceLine } from '../domain/tenure';
import { today } from '../state/store';
import { BeltBar } from './BeltBar';
import { PhotoImg } from './Photo';

export function PersonLine({ name, photos, localUrl, rank, startedOn, size = 'md', children }: {
  name: string; photos: Attachment[]; localUrl?: string | null; rank?: string | null; startedOn?: string | null; size?: 'sm' | 'md'; children?: ComponentChildren;
}) {
  const since = memberSinceLine(startedOn, today.value);
  return (
    <div class={`person-line person-line--${size}`} data-testid="person-line">
      <PhotoImg photos={photos} localUrl={localUrl ?? null} name={name} class="person-line__photo" />
      <div class="person-line__text">
        <div class="person-line__name">{children ?? <b>{name}</b>}</div>
        {rank !== undefined && <BeltBar rank={rank ?? null} class="person-line__belt" />}
        {since && <small class="person-line__since">{since}</small>}
      </div>
    </div>
  );
}
