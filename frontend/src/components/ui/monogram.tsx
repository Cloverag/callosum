import { cn } from "@/lib/utils";

const SHADES = ["bg-person-1", "bg-person-2", "bg-person-3", "bg-person-4", "bg-person-5"];

/** A person's initials, in a colour that stays theirs. The name is always written beside it. */
export function Monogram({ name, size = "md", className }: { name: string; size?: "sm" | "md"; className?: string }) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = [words[0], words.length > 1 ? words[words.length - 1] : ""].map((w) => [...(w ?? "")][0] ?? "").join("").toUpperCase();
  const shade = SHADES[[...name].reduce((sum, c) => (sum * 7 + c.charCodeAt(0)) % 9973, 7) % SHADES.length];
  return (
    <span
      aria-hidden
      className={cn("grid shrink-0 place-items-center rounded-full font-semibold text-person-foreground select-none", size === "sm" ? "size-6 text-[0.625rem]" : "size-8 text-xs", shade, className)}
    >
      {initials}
    </span>
  );
}
