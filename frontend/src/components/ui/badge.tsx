import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded border px-2 py-0.5 text-[12px] font-medium tracking-wide",
  {
    variants: {
      variant: {
        default: "border-[#292929] bg-[#171717] text-[#A1A1AA]",
        solid: "border-[#F5F5F5] bg-[#F5F5F5] text-[#080808]",
        muted: "border-[#202020] bg-[#111111] text-[#A1A1AA]",
        outline: "border-[#3F3F46] bg-transparent text-[#F5F5F5]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
