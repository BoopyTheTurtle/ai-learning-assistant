# AI-literacy briefing for staff and reviewers

Admins, developers, and reviewing teachers read this before they run École Online or
review its content. Article 4 of the AI Act
asks the association to support the AI literacy of everyone who runs the system on its
behalf; this page is that measure. It takes five minutes.

**The tutor is a language model, not a teacher.** It sends the student's message, recent
turns, the exercise, and programme extracts to Mistral's model, which writes the reply.
The model predicts plausible text. It can state a wrong result with confidence, misread a
student's working, or drift outside the programme.

**The app limits what the model can do.** The server, not the browser, decides what the
model sees. The tutor gives hints on a ladder. It shows a worked solution after a real attempt,
or when the student asks a second time, and records that the solution was revealed. A separate SymPy service, not the model, checks maths answers. During the weekly
checkpoint, all help is off. Usage caps and a monthly spending limit bound what the
model costs.

**The model's known failure modes are these.** It may:
- give a hint that reveals the answer, a leak the evaluation's leakage gate measures;
- accept a wrong step or reject a right one, when the student's notation is unusual;
- explain a notion beyond the programme;
- misjudge whether a message is a real attempt;
- miss distress, or see it where there is none.

**What is kept, and who sees it.** The app keeps each tutor conversation for 90 days. A
reply a student flags, and a message the distress check catches, reaches the reviewers'
queue without the student's address or pseudonym. The dashboard counts requests,
revealed solutions, and spending, never a named student.

**The tutor never grades.** Its output must never feed a mark, a report, or any decision
about a student. Mastery and checkpoint results serve the student's own revision only (see
`intended-purpose.md`).

**Students know they talk to an AI.** The tutor page says so before the first message, and
every reply carries "Réponse générée par une IA". Keep that label on any new AI feature.

**Your part as a reviewer or admin:**
- Read flagged replies and the distress queue; fix or withdraw content that misleads.
- Watch the alpha dashboard and the evaluation reports; report anything odd to the admins.
- Never paste a student's personal data into another AI tool.
- Never add a feature that infers emotion from typing, camera, or voice.

## Record

Each reader adds a line when they have read this page.

| Name | Role | Date read |
|---|---|---|
| | | |
