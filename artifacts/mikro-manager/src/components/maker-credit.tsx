import { useTheme } from "@/contexts/theme-context";

export function MakerCredit({ compact = false }: { compact?: boolean }) {
  const { theme } = useTheme();
  const artwork = compact ? "Symbol" : "International";
  const variant = theme === "dark" ? "-Inverse" : "";

  return (
    <a
      href="https://itsf.tech"
      target="_blank"
      rel="noopener noreferrer"
      className={`mx-auto flex w-fit items-center rounded-lg text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring ${
        compact ? "mt-1 min-h-11 gap-2 px-2" : "mt-5 gap-4 px-4 py-2"
      }`}
    >
      {!compact && <span>Made by</span>}
      <img
        src={`${import.meta.env.BASE_URL}images/itsf/ITSF-${artwork}${variant}.svg`}
        alt={compact ? "" : "ITSF International"}
        width={compact ? 273 : 926}
        height={450}
        className={compact ? "h-6 w-auto" : "h-14 w-auto"}
      />
      {compact && <span>Made by ITSF International</span>}
    </a>
  );
}
