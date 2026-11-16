// The workshop's icons: one 16px grid, 1.75px round strokes in currentColor,
// drawn like pen marks in a notebook margin.
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function Icon({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export const Check = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 8.6 6.4 12 13 4.4" />
  </Icon>
);

export const Cross = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Icon>
);

export const Play = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 3.5v9l7-4.5z" fill="currentColor" strokeWidth={1.25} />
  </Icon>
);

export const ArrowLeft = (p: IconProps) => (
  <Icon {...p}>
    <path d="M13 8H3.5M7.5 4 3.5 8l4 4" />
  </Icon>
);

export const ArrowRight = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 8h9.5M8.5 4l4 4-4 4" />
  </Icon>
);

export const Reset = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.2 6.5A5 5 0 1 1 3 9.5" />
    <path d="M3 3v3.6h3.6" />
  </Icon>
);
