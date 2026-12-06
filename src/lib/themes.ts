export const THEMES = [
  { id: "paper", label: "Paper" },
  { id: "slate", label: "Slate" },
  { id: "moss", label: "Moss" },
  { id: "contrast", label: "Contrast" },
] as const;
export type ThemeId = (typeof THEMES)[number]["id"];
export const isTheme = (v: unknown): v is ThemeId => THEMES.some((t) => t.id === v);
