import { Layers } from "lucide-react";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
}

export function BrandLogo({ size = "md" }: BrandLogoProps) {
  const iconBox =
    size === "lg"
      ? "h-12 w-12 rounded-2xl"
      : size === "sm"
        ? "h-8 w-8 rounded-lg"
        : "h-10 w-10 rounded-xl";
  const iconSize = size === "lg" ? "h-6 w-6" : size === "sm" ? "h-4 w-4" : "h-5 w-5";
  const textSize =
    size === "lg" ? "text-3xl" : size === "sm" ? "text-lg" : "text-xl";

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span
        className={`inline-flex items-center justify-center bg-indigo-600 text-white shadow-sm shadow-indigo-600/25 ${iconBox}`}
      >
        <Layers className={iconSize} strokeWidth={2.25} />
      </span>
      <span className={`font-bold tracking-tight text-slate-900 ${textSize}`}>
        G<span className="text-indigo-600">Flow</span>
      </span>
    </span>
  );
}
