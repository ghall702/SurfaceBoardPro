// Stand-in for the website's CopilotLogo (its source wasn't in the Lovable export): a colourful sparkle mark.
export function CopilotLogo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="ght-copilot-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0ea5e9" /><stop offset="0.5" stopColor="#8b5cf6" /><stop offset="1" stopColor="#ec4899" />
        </linearGradient>
      </defs>
      <path d="M12 2c.6 4.6 2.4 6.4 7 7-4.6.6-6.4 2.4-7 7-.6-4.6-2.4-6.4-7-7 4.6-.6 6.4-2.4 7-7z" fill="url(#ght-copilot-g)" />
      <path d="M19 14.5c.3 2 1 2.7 3 3-2 .3-2.7 1-3 3-.3-2-1-2.7-3-3 2-.3 2.7-1 3-3z" fill="url(#ght-copilot-g)" />
    </svg>
  );
}
