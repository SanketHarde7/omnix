import * as React from "react";
import { cn } from "../../lib/utils";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "dead" | "accent" | "subtle";
}

export function Badge({
  className,
  variant = "default",
  ...props
}: BadgeProps) {
  const variants: Record<NonNullable<BadgeProps["variant"]>, string> = {
    default:
      "bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-default)]",
    subtle:
      "bg-white/[0.04] text-[var(--text-muted)] border-[var(--border-subtle)]",
    accent:
      "bg-[var(--accent-soft)] text-[#a5b4fc] border-[rgba(94,106,210,0.35)]",
    dead:
      "bg-[rgba(248,113,113,0.12)] text-[var(--kind-dead)] border-[rgba(248,113,113,0.35)]",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium leading-none rounded-[5px] border",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
