import { cn } from "@/lib/utils";

/** One of a few views, all of them in sight. */
export function Segmented<V extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly (readonly [V, string])[];
  value: V;
  onChange: (value: V) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex w-fit shrink-0 rounded-(--radius-control) bg-surface-sunken p-1 text-sm">
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={v === value}
          className={cn(
            "rounded-(--radius-control) px-3 py-1 transition-colors duration-(--duration-hover) max-sm:py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
            v === value ? "bg-surface-raised font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
