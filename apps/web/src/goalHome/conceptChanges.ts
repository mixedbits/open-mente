import { useState } from "react";
import * as api from "../api.ts";

type OpenGoal = (slug: string) => void;

/** "Break this down": the concept being given its own roadmap, and what the learner says it should cover. */
export function useBreakDown(onOpenGoal: OpenGoal) {
  const [breaking, setBreaking] = useState<{ id: string; context: string; busy: boolean; error: string | null } | null>(null);
  async function breakDown() {
    if (!breaking) return;
    setBreaking({ ...breaking, busy: true, error: null });
    try {
      const sub = await api.createSubgoal(breaking.id, breaking.context.trim() || null);
      onOpenGoal(sub.goal.slug);
    } catch (e) {
      setBreaking((b) => (b ? { ...b, busy: false, error: (e as Error).message } : b));
    }
  }
  return { breaking, setBreaking, breakDown };
}

type SetBreaking = ReturnType<typeof useBreakDown>["setBreaking"];

/** A big topic that's up next: plan its roadmap (with what the learner says it should cover), or study it as one concept. */
export function useBigTopic(setBreaking: SetBreaking, onChanged: () => void, onOpenGoal: OpenGoal) {
  const [topicContext, setTopicContext] = useState("");
  const [topicBusy, setTopicBusy] = useState(false);
  const [topicError, setTopicError] = useState<string | null>(null);
  async function planTopic(conceptId: string) {
    setTopicBusy(true);
    setTopicError(null);
    try {
      const sub = await api.createSubgoal(conceptId, topicContext.trim() || null);
      onOpenGoal(sub.goal.slug);
    } catch (e) {
      setTopicError((e as Error).message);
      setTopicBusy(false);
    }
  }
  /** Returns whether it worked. */
  async function asOneConcept(conceptId: string): Promise<boolean> {
    setTopicBusy(true);
    setTopicError(null);
    try {
      await api.setConceptSize(conceptId, false);
      onChanged();
      return true;
    } catch (e) {
      setTopicError((e as Error).message);
      setBreaking((b) => (b ? { ...b, error: (e as Error).message } : b));
      return false;
    } finally {
      setTopicBusy(false);
    }
  }
  return { topicContext, setTopicContext, topicBusy, topicError, setTopicError, planTopic, asOneConcept };
}

/** A concept being said to be the same as one in another goal (D93): the others to pick from, once read. Also what went wrong on a concept's row. */
export function useSameAs(setBreaking: SetBreaking, onChanged: () => void) {
  const [linking, setLinking] = useState<{ id: string; candidates: api.SameAsCandidates[] | null; choice: string; busy: boolean; error: string | null } | null>(null);
  async function openLinking(id: string) {
    setBreaking(null);
    setRowError(null);
    setLinking({ id, candidates: null, choice: "", busy: false, error: null });
    try {
      const candidates = await api.sameAsCandidates(id);
      setLinking((l) => (l?.id === id ? { ...l, candidates } : l));
    } catch (e) {
      setLinking((l) => (l?.id === id ? { ...l, candidates: [], error: (e as Error).message } : l));
    }
  }
  async function link() {
    if (!linking?.choice) return;
    setLinking({ ...linking, busy: true, error: null });
    try {
      await api.linkSameAs(linking.id, linking.choice);
      setLinking(null);
      onChanged();
    } catch (e) {
      setLinking((l) => (l ? { ...l, busy: false, error: (e as Error).message } : l));
    }
  }
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  async function studyHere(id: string) {
    setRowError(null);
    try {
      await api.unlinkSameAs(id);
      onChanged();
    } catch (e) {
      setRowError({ id, message: (e as Error).message });
    }
  }
  return { linking, setLinking, rowError, setRowError, openLinking, link, studyHere };
}
