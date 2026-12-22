import { questionCard } from "./question.tsx";
import { TutorCard } from "./tutor.tsx";
import { NoteCard } from "./note.tsx";
import { PagesCard } from "./pages.tsx";
import type { Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";

/** The lesson's questions, group by group, once the computer has sent them. */
export function lessonPage(lesson: { title: string; questions: Question[] }, phone: PhoneState) {
  const { error } = phone;
  if (phone.pagesSent !== null) {
    return (
      <main className="phone">
        <h1>{lesson.title}</h1>
        {error && <p className="alert error" role="alert">{error}</p>}
        <PagesCard phone={phone} />
      </main>
    );
  }
  const groups = [...new Set(lesson.questions.map((q) => q.group))];
  return (
    <main className="phone">
      <h1>{lesson.title}</h1>
      {phone.homework ? <p className="hint">Write your working here{phone.canRead ? ", or take a photo of it," : ""} and send it to your computer: it shows beside the question there, for you to use. Nothing is graded.</p> : <p className="hint">Submit grades an answer now, and how it went shows here and on your computer. A photo of handwritten work can be submitted as it is, or read into the answer box for you to check first, when your models can see pictures.{lesson.questions.some((q) => q.key === "teach") ? " A teach-back is done on your computer." : ""}</p>}
      {error && <p className="alert error" role="alert">{error}</p>}
      {phone.waiting && (
        <button type="button" className="btn small asked-go" onClick={phone.goToAsked}>
          Your computer asked for a question: go to it
        </button>
      )}
      <TutorCard phone={phone} />
      <NoteCard phone={phone} />
      {groups.map((g) => (
        <section key={g}>
          <h2>{g}</h2>
          {lesson.questions.filter((q) => q.group === g).map((q) => questionCard(q, phone))}
        </section>
      ))}
    </main>
  );
}
