import React from "react";

/**
 * Iconic HERITAGE / HEOSL subsurface seismic strata & vertical drill-shaft watermark
 * used as an executive translucent backdrop on deep Heritage Navy panels.
 */
export function HeritageStrataBackdrop({
  className = "",
  opacity = 0.14,
}: {
  className?: string;
  opacity?: number;
}) {
  return (
    <svg
      viewBox="0 0 1200 720"
      fill="none"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
      style={{ opacity }}
    >
      {/* Left side strata bands */}
      <g fill="#FFFFFF">
        <path d="M0 190 H410 V206 H0 Z" />
        <path d="M0 245 H410 V265 H0 Z" />
        <path d="M0 308 H410 V333 H0 Z" />
        <path d="M0 378 H410 V410 H0 Z" />
        <path d="M0 456 Q205 456 410 442 V480 Q205 494 0 494 Z" />
        <path d="M0 542 Q205 542 410 520 V568 Q205 590 0 590 Z" />
        <path d="M0 636 Q205 636 410 606 V670 Q205 696 0 696 Z" />
      </g>
      {/* Right side strata bands (separated by iconic vertical drill shaft gap) */}
      <g fill="#FFFFFF">
        <path d="M448 190 H1200 V206 H448 Z" />
        <path d="M448 245 H1200 V265 H448 Z" />
        <path d="M448 308 H1200 V333 H448 Z" />
        <path d="M448 378 Q824 398 1200 388 V420 Q824 430 448 410 Z" />
        <path d="M448 442 Q824 478 1200 462 V500 Q824 516 448 480 Z" />
        <path d="M448 520 Q824 566 1200 546 V594 Q824 614 448 568 Z" />
        <path d="M448 606 Q824 662 1200 638 V700 Q824 720 448 670 Z" />
      </g>
      {/* Subtle top dual ocean waves */}
      <g stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" fill="none">
        <path d="M0 132 Q65 110 130 132 T260 132 T390 132" />
        <path d="M0 152 Q65 130 130 152 T260 152 T390 152" />
        <path d="M460 132 Q535 110 610 132 T760 132 T910 132 T1060 132 T1200 132" />
        <path d="M460 152 Q535 130 610 152 T760 152 T910 152 T1060 152 T1200 152" />
      </g>
    </svg>
  );
}

/**
 * Signature HERITAGE double-wave horizontal divider (as seen on the login card & hero).
 */
export function HeritageWaveDivider({
  color = "#1D306C",
  width = 148,
  split = false,
  className = "",
}: {
  color?: string;
  width?: number;
  split?: boolean;
  className?: string;
}) {
  if (split) {
    return (
      <svg
        width={width}
        height="16"
        viewBox="0 0 260 16"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <g stroke={color} strokeWidth="2.1" strokeLinecap="round">
          <path d="M2 5 Q18 1 34 5 T66 5 T98 5 T130 5 T146 5" />
          <path d="M2 11 Q18 7 34 11 T66 11 T98 11 T130 11 T146 11" />
          <path d="M164 5 Q180 1 196 5 T228 5 T258 5" />
          <path d="M164 11 Q180 7 196 11 T228 11 T258 11" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      width={width}
      height="14"
      viewBox="0 0 150 14"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <g stroke={color} strokeWidth="2" strokeLinecap="round">
        <path d="M2 4.5 Q14 1 26 4.5 T50 4.5 T74 4.5 T98 4.5 T122 4.5 T148 4.5" />
        <path d="M2 10 Q14 6.5 26 10 T50 10 T74 10 T98 10 T122 10 T148 10" />
      </g>
    </svg>
  );
}
