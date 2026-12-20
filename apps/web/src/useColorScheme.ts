import { useEffect, useState } from "react";

/** Light or dark, as the computer is, changing when it changes over: a figure (FE4) is drawn again in the other theme. */
export function useColorScheme(): "light" | "dark" {
  const query = "(prefers-color-scheme: dark)";
  const [dark, setDark] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const scheme = matchMedia(query);
    const changed = () => setDark(scheme.matches);
    scheme.addEventListener("change", changed);
    return () => scheme.removeEventListener("change", changed);
  }, []);
  return dark ? "dark" : "light";
}
