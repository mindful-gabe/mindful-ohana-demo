import type { JSX } from 'preact';

type P = { size?: number } & JSX.SVGAttributes<SVGSVGElement>;

const base = (size: number, props: JSX.SVGAttributes<SVGSVGElement>) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 1.8,
  'stroke-linecap': 'round' as const,
  'stroke-linejoin': 'round' as const,
  'aria-hidden': true,
  ...props,
});

export const GearIcon = ({ size = 20, ...p }: P) => (
  <svg {...base(size, p)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export const LockIcon = ({ size = 14, ...p }: P) => (
  <svg {...base(size, p)}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

/** v1.14.19 (design round 2): the date header's "open the calendar" chevron (was the text glyph ⌄, which sat low). */
export const ChevronDownIcon = ({ size = 12, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2.4, ...p })}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const PlusIcon = ({ size = 18, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2.2, ...p })}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const BackIcon = ({ size = 22, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2.2, ...p })}>
    <path d="M15 18l-6-6 6-6" />
  </svg>
);

export const CameraIcon = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
    <circle cx="12" cy="13.5" r="3.5" />
  </svg>
);

export const PersonIcon = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <circle cx="12" cy="8" r="3.6" />
    <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
  </svg>
);

/** Hourglass-style glyph used for "Coach view" in the gear menu mockup. */
export const CoachIcon = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M7 3h10M7 21h10" />
    <path d="M8 3v3.5L12 11l4-4.5V3M8 21v-3.5L12 13l4 4.5V21" />
  </svg>
);

export const PhoneIcon = ({ size = 16, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />
  </svg>
);

export const MessageIcon = ({ size = 16, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M4 5h16v11H8l-4 3.5V5z" />
    <path d="M8 9h8M8 12.5h5" />
  </svg>
);

export const CloseIcon = ({ size = 16, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2.2, ...p })}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const RetryIcon = ({ size = 14, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2.2, ...p })}>
    <path d="M3 12a9 9 0 1 0 3-6.7" />
    <path d="M3 4v5h5" />
  </svg>
);

/** v1.5.1-dev Present mark (v9/v10 mockups): bold white check in a solid green circle, top right of the photo. */
export const PresentCheck = () => (
  <svg class="present-check" viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r="17" fill="#159A45" />
    <circle cx="18" cy="18" r="17" fill="none" stroke="#ffffff" stroke-width="1.6" />
    <path d="M10.2 18.6l5.4 6.1L26.2 12.2" fill="none" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
);

/** v1.5.1-dev Absent mark: small muted slate circle with a dash, top right of the photo (never green). */
export const AbsentMark = () => (
  <span class="absent-mark" aria-hidden="true">
    <svg viewBox="0 0 36 36">
      <circle cx="18" cy="18" r="17" fill="#6b7380" />
      <circle cx="18" cy="18" r="17" fill="none" stroke="#ffffff" stroke-width="1.6" />
      <path d="M11 18h14" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round" />
    </svg>
    <b>Absent</b>
  </span>
);

export const BellIcon = ({ size = 16, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5H4.5S6 13 6 9z" />
    <path d="M10 18.5a2 2 0 0 0 4 0" />
  </svg>
);

/** v1.5.3-dev button icons. */
export const CheckCircleIcon = ({ size = 22, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2.2, ...p })}>
    <circle cx="12" cy="12" r="9.5" />
    <path d="M7.6 12.4l3 3 5.8-6.4" />
  </svg>
);

export const UnlockIcon = ({ size = 20, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2, ...p })}>
    <rect x="4.5" y="10.5" width="15" height="10" rx="2.2" />
    <path d="M8 10.5V7.4a4 4 0 0 1 7.6-1.7" />
    <circle cx="12" cy="15.5" r="1.3" />
  </svg>
);

export const ArrowRightIcon = ({ size = 20, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2.2, ...p })}>
    <path d="M5 12h13M13 6.5 18.5 12 13 17.5" />
  </svg>
);

export const ClipboardIcon = ({ size = 22, ...p }: P) => (
  <svg {...base(size, { 'stroke-width': 2, ...p })}>
    <rect x="5" y="4.5" width="14" height="17" rx="2.2" />
    <path d="M9 4.5V3.6c0-.6.5-1.1 1.1-1.1h3.8c.6 0 1.1.5 1.1 1.1v.9" />
    <path d="M8.5 11.5l1.8 1.8 3.4-3.6M8.5 17h7" />
  </svg>
);

/** v1.6.0: the card "i" (info / student view). */
export const InfoIcon = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v6" stroke-width="2.2" />
    <circle cx="12" cy="7.6" r="1.25" fill="currentColor" stroke="none" />
  </svg>
);

/** v1.6.0: Hide from roster (eye with a slash). */
export const EyeOffIcon = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M3 3l18 18" />
    <path d="M10.6 5.1A9.9 9.9 0 0 1 12 5c5 0 9 4.5 10 7-0.4 1-1.3 2.4-2.6 3.7M6.4 6.4C4.3 7.8 2.7 9.9 2 12c1 2.5 5 7 10 7 1.8 0 3.4-.6 4.8-1.4" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  </svg>
);

/** v1.12.0 (Gabe t266u): the ONE larger eye on each card (Students' View in Student mode, Coach view in Coach mode). */
export const EyeIcon = ({ size = 18, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M2 12c1.2-2.8 5-7 10-7s8.8 4.2 10 7c-1.2 2.8-5 7-10 7s-8.8-4.2-10-7z" />
    <circle cx="12" cy="12" r="3.2" />
  </svg>
);

/** v1.12.0 (Gabe t266u): three-line menu for the Coach-mode tools. */
export const MenuIcon = ({ size = 20, ...p }: P) => (
  <svg {...base(size, p)}>
    <path d="M4 6.5h16M4 12h16M4 17.5h16" stroke-width="2.2" />
  </svg>
);

/** v1.12.0 (Gabe t268u): Move of the Day star. */
export const StarIcon = ({ size = 18, filled = false, ...p }: P & { filled?: boolean }) => (
  <svg {...base(size, p)}>
    <path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z" fill={filled ? 'currentColor' : 'none'} />
  </svg>
);
