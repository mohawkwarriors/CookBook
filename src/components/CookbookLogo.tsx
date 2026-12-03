import React from "react";

interface CookbookLogoProps {
  className?: string;
}

export default function CookbookLogo({ className = "w-6 h-6" }: CookbookLogoProps) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      {/* Bold diagonal saffron pestle */}
      <line
        x1="48"
        y1="12"
        x2="34.8"
        y2="25.2"
        stroke="var(--primary)"
        strokeWidth="8.8"
        strokeLinecap="round"
      />
      {/* Solid sculpted geometric mortar bowl */}
      <path
        d="M13.5 32 H50.5 C52.3 32 53.6 33.5 53.4 35.3 C52.4 43.9 46.8 49.6 39.5 51.4 L41 53.6 C41.4 54.3 40.9 55 40.1 55 H23.9 C23.1 55 22.6 54.3 23 53.6 L24.5 51.4 C17.2 49.6 11.6 43.9 10.6 35.3 C10.4 33.5 11.7 32 13.5 32 Z"
        fill="currentColor"
      />
    </svg>
  );
}
