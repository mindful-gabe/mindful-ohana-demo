import { gymConfig } from '../config/gymConfig';
import { beltShapes, beltSpokenName, resolveBelt } from '../domain/belt';

/**
 * The belt bar under a roster photo, drawn to IBJJF proportions from the gym's
 * belt system (config data). It is not filtered with the photo, so it stays
 * legible on greyed Present cards. Unknown or missing ranks draw a quiet empty band
 * so every card keeps the same height. Its accessible name is the drawn belt's name (beltSpokenName), so spellings
 * that draw the same belt read the same; ranks that draw no belt read "No rank on file".
 */
export function BeltBar({ rank, class: cls }: { rank: string | null; class?: string }) {
  const system = gymConfig.beltSystem;
  const render = resolveBelt(rank, system);
  if (!render) {
    return <div class={`belt belt--none ${cls ?? ''}`} aria-label="No rank on file" />;
  }
  const { width, height, shapes } = beltShapes(render, system.geometry);
  return (
    <svg
      class={`belt ${cls ?? ''}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={beltSpokenName(rank, system) ?? undefined}
    >
      {shapes.map((s, i) => (
        <rect
          key={i}
          x={s.x}
          y={s.y}
          width={s.w}
          height={s.h}
          fill={s.fill}
          stroke={s.stroke}
          stroke-width={s.stroke ? 1.2 : undefined}
          vector-effect={s.stroke ? 'non-scaling-stroke' : undefined}
          data-part={s.part}
          data-slot={s.slot}
          shape-rendering="crispEdges"
        />
      ))}
    </svg>
  );
}
