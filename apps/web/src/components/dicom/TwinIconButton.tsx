import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  tooltipAbove?: boolean;
};

export const twinIconControl = "inline-grid size-10 shrink-0 place-items-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 sm:size-9";

export function TwinIconButton({ icon: Icon, label, active, tooltipAbove, className = "", ...props }: Props) {
  return (
    <span className={`group/twin-icon relative inline-flex shrink-0 ${className}`}>
      <button
        {...props}
        type="button"
        aria-label={label}
        className={`peer/twin-icon ${twinIconControl} disabled:opacity-40 ${active
          ? "border-sky-800 bg-sky-950 text-sky-200"
          : "border-transparent text-slate-300 hover:border-slate-700 hover:bg-slate-800 hover:text-white"}`}
      >
        <Icon className="size-4" aria-hidden="true" />
      </button>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute right-0 z-20 hidden w-max rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-medium text-slate-100 shadow-lg peer-focus-visible/twin-icon:block group-hover/twin-icon:block ${tooltipAbove ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}
      >
        {label}
      </span>
    </span>
  );
}
