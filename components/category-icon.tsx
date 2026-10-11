import { Bug, Crown, Puzzle, Scale, Sigma, Users } from "lucide-react";
import { cn } from "@/lib/utils";

const ICONS = { logic: Puzzle, debugging: Bug, community: Users, math: Sigma, chess: Crown, ethics: Scale } as const;
const TINTS: Record<string, string> = {
  logic: "bg-[#e8eefb] text-[#24479b]",
  debugging: "bg-[#fbeee3] text-[#8a3d0b]",
  community: "bg-human-soft text-human-ink",
  math: "bg-ivory-deep text-navy-soft",
  chess: "bg-ivory-deep text-navy-soft",
  ethics: "bg-ivory-deep text-navy-soft",
};

export function CategoryIcon({ category, className }: { category: string; className?: string }) {
  const Icon = ICONS[category as keyof typeof ICONS] ?? Puzzle;
  return (
    <span aria-hidden className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-xl", TINTS[category], className)}>
      <Icon className="size-5" strokeWidth={1.75} />
    </span>
  );
}
