import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import * as api from "../api.ts";

type RefreshGoals = (goals: Awaited<ReturnType<typeof api.listGoals>>) => void;

function useFolders(refreshGoals: RefreshGoals) {
  const [folders, setFolders] = useState<api.GoalFolder[]>([]);
  const [status, setStatus] = useState("loading");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setStatus("loading");
    Promise.all([api.listGoalFolders(), attempt ? api.listGoals() : null])
      .then(([list, goals]) => {
        if (live) {
          if (goals) refreshGoals(goals);
          setFolders(list);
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
  const sorted = [...folders].sort((a, b) => a.name.localeCompare(b.name));
  return { sorted, setFolders, retry, status };
}

const FolderContext = createContext<ReturnType<typeof useFolders> | null>(null);

export function FolderProvider({ children, refreshGoals }: { children: ReactNode; refreshGoals: RefreshGoals }) {
  const value = useFolders(refreshGoals);
  return <FolderContext.Provider value={value}>{children}</FolderContext.Provider>;
}

export function useFolderList() {
  const value = useContext(FolderContext);
  if (!value) throw new Error("FolderProvider missing");
  return value;
}

export function useGoalFolders() {
  return useContext(FolderContext)?.sorted ?? [];
}

export function useRefreshFolders() {
  const list = useContext(FolderContext);
  return () => list?.retry((n) => n + 1);
}
