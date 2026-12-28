import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import * as api from "../api.ts";

function useFolders() {
  const [folders, setFolders] = useState<api.GoalFolder[]>([]);
  const [status, setStatus] = useState("loading");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    api
      .listGoalFolders()
      .then((list) => {
        if (live) {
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
  }, [attempt]);
  const sorted = [...folders].sort((a, b) => a.name.localeCompare(b.name));
  return { sorted, setFolders, retry, status };
}

const FolderContext = createContext<ReturnType<typeof useFolders> | null>(null);

export function FolderProvider({ children }: { children: ReactNode }) {
  const value = useFolders();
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
