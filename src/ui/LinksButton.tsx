import { LINKS_PAGE_URL } from '../config';

/** Opens the configured coach resources in a new tab. */
export function LinksButton() {
  return (
    <a
      class="office-btn links-btn"
      href={LINKS_PAGE_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Coach resources"
      title="Coach resources"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
        <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
      </svg>
      <span class="office-btn__label">Links</span>
    </a>
  );
}
