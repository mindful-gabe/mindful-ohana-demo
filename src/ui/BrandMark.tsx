import { LOGO_PATH, LOGO_VIEWBOX } from './logoPath';
import { studio } from '../config/studio';

export function LogoMark({
  className,
  title,
  etched,
}: {
  className?: string;
  title?: string;
  /** Stroke-only mark for the laser-etch intro. */
  etched?: boolean;
}) {
  // Platform phase 3: a studio without an SVG mark gets a monogram (branding.logo.text, e.g. "SD").
  if (studio.branding.logo.kind === 'monogram') {
    return (
      <svg class={className} viewBox="0 0 100 100" role={title ? 'img' : 'presentation'} aria-hidden={title ? undefined : true}>
        {title && <title>{title}</title>}
        <circle cx="50" cy="50" r="46" style={{ fill: studio.branding.colors.logoFill }} />
        <text x="50" y="50" text-anchor="middle" dominant-baseline="central" font-size="40" font-weight="700" fill="var(--brand-blue)" font-family="Outfit Variable, Outfit, sans-serif">
          {studio.branding.logo.text ?? studio.shortName.slice(0, 2)}
        </text>
      </svg>
    );
  }
  return (
    <svg class={className} viewBox={LOGO_VIEWBOX} role={title ? 'img' : 'presentation'} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <path
        class={etched ? 'logo-mark__path logo-mark__path--etch' : 'logo-mark__path'}
        d={LOGO_PATH}
        pathLength="1"
      />
    </svg>
  );
}

export function BrandWordmark({ compact }: { compact?: boolean }) {
  return (
    <div class={compact ? 'brand-wordmark brand-wordmark--compact' : 'brand-wordmark'}>
      <div class="brand-wordmark__name">{studio.branding.wordmark}</div>
      <div class="brand-wordmark__tagline">{studio.branding.tagline}</div>
    </div>
  );
}
