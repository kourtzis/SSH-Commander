import { useTheme } from "@/contexts/theme-context";

export function MakerCredit({ compact = false }: { compact?: boolean }) {
  const { theme } = useTheme();
  const variant = theme === "dark" ? "-Inverse" : "";

  return (
    <a
      href="https://itsf.tech"
      target="_blank"
      rel="noopener noreferrer"
      className={`mx-auto flex w-fit items-center rounded-lg text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring ${
        compact ? "mt-1 gap-3 px-2" : "mt-5 gap-4 px-4 py-2"
      }`}
    >
      <span className="whitespace-nowrap">Developed by</span>
      <img
        src={`${import.meta.env.BASE_URL}images/itsf/ITSF-International${variant}.svg`}
        alt="ITSF International"
        width={926}
        height={450}
        className={compact ? "h-12 w-auto" : "h-14 w-auto"}
      />
    </a>
  );
}
