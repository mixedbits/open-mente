import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import * as api from "../api.ts";

type RefreshGoals = (goals: Awaited<ReturnType<typeof api.listGoals>>) => void;
type Kind = "goal" | "research";
type Lists = { goal: api.GoalFolder[]; research: api.ResearchFolder[] };

function useFolders(refreshGoals: RefreshGoals) {
  const [folders, setFolders] = useState<Lists>({ goal: [], research: [] });
  const [status, setStatus] = useState("loading");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setStatus("loading");
    Promise.all([api.listGoalFolders(), api.listResearchFolders(), attempt ? api.listGoals() : null])
      .then(([goal, research, goals]) => {
        if (live) {
          if (goals) refreshGoals(goals);
          setFolders({ goal, research });
          setStatus("ready");
        }
      })
      .catch(() => {
        if (live) setStatus("failed");
      });
    return () => {
      live = false;
    };
  }, [attempt, refreshGoals]);
  const sorted = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));
  const setKind = (kind: Kind) => (update: (list: Lists[Kind]) => Lists[Kind]) =>
    setFolders((current) => ({ ...current, [kind]: update(current[kind]) }));
  return { sorted: { goal: sorted(folders.goal), research: sorted(folders.research) }, setKind, retry, status };
}

const FolderContext = createContext<ReturnType<typeof useFolders> | null>(null);

export function FolderProvider({ children, refreshGoals }: { children: ReactNode; refreshGoals: RefreshGoals }) {
  const value = useFolders(refreshGoals);
  return <FolderContext.Provider value={value}>{children}</FolderContext.Provider>;
}

export function useGoalFolderList() {
  const list = useContext(FolderContext);
  if (!list) return { sorted: [] as api.GoalFolder[], setFolders: (_: (folders: api.GoalFolder[]) => api.GoalFolder[]) => {}, retry: (_: (n: number) => number) => {}, status: "ready" };
  return { sorted: list.sorted.goal, setFolders: list.setKind("goal"), retry: list.retry, status: list.status };
}

export function useResearchFolderList() {
  const list = useContext(FolderContext);
  if (!list) return { sorted: [] as api.ResearchFolder[], setFolders: (_: (folders: api.ResearchFolder[]) => api.ResearchFolder[]) => {}, retry: (_: (n: number) => number) => {}, status: "ready" };
  return { sorted: list.sorted.research, setFolders: list.setKind("research"), retry: list.retry, status: list.status };
}

export function useGoalFolders() {
  return useGoalFolderList().sorted;
}

export function useResearchFolders() {
  return useResearchFolderList().sorted;
}

export function useRefreshFolders() {
  const list = useContext(FolderContext);
  return () => list?.retry((n) => n + 1);
}

export const useRefreshResearchFolders = useRefreshFolders;
