// Minimal stand-in for the website's shadcn Button (only the variants the calculator panel uses).
import type { ButtonHTMLAttributes } from "react";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "ghost" | "outline"; size?: "default" | "icon" | "sm" };
export function Button({ variant = "default", size = "default", className = "", ...rest }: Props) {
  const v = variant === "ghost" ? "hover:bg-muted" : variant === "outline" ? "border bg-white hover:bg-muted" : "bg-primary text-primary-foreground hover:opacity-90";
  const z = size === "icon" ? "inline-grid h-9 w-9 place-items-center [&_svg]:h-4 [&_svg]:w-4" : size === "sm" ? "h-8 px-3 text-xs" : "h-9 px-4 text-sm";
  return <button type="button" className={`rounded-md font-medium transition disabled:opacity-50 ${v} ${z} ${className}`} {...rest} />;
}
