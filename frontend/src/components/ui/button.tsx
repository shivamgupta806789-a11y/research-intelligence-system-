import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-[14px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F5F5F5] disabled:pointer-events-none disabled:opacity-40 cursor-pointer",
  {
    variants: {
      variant: {
        default: "bg-[#F5F5F5] text-[#080808] hover:bg-[#E4E4E7] active:bg-[#D4D4D8]",
        outline:
          "border border-[#292929] bg-[#111111] text-[#F5F5F5] hover:bg-[#242424] hover:border-[#71717A] active:bg-[#1D1D1D]",
        ghost:
          "text-[#A1A1AA] hover:bg-[#242424] hover:text-[#F5F5F5] active:bg-[#1D1D1D]",
        subtle:
          "border border-[#202020] bg-[#171717] text-[#F5F5F5] hover:bg-[#242424] active:bg-[#1D1D1D]",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 px-3.5 text-[13px]",
        lg: "h-11 px-5 text-[14px]",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
